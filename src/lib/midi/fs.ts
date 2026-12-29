import {
  TE_SYSEX_FILE,
  TE_SYSEX_FILE_FILE_TYPE_FILE,
  TE_SYSEX_FILE_INIT_FLAG_WRITE,
  TE_SYSEX_FILE_PUT_FLAGS_PROJECT,
} from './constants';
import { sendSysexToDevice } from './device';
import {
  buildSysExFileGetMetadataRequest,
  buildSysExFileInitRequest,
  buildSysExFileListRequest,
  buildSysExFileSetMetadataRequest,
  buildSysExGetFileDataRequest,
  buildSysExGetFileInitRequest,
  buildSysExPutFileDataRequest,
  buildSysExPutFileInitRequest,
  parseGetMetadataResponse,
  parseSysExFileListResponse,
  parseSysExGetFileDataResponse,
  parseSysexGetFileInitResponse,
} from './fsSysex';
import { TEFile, TEFileNode } from './types';
import { crc32, sanitizeBrokenJson } from './utils';

const MAX_RESPONSE_LENGTH = 4 * 1024 * 1024;
const DEFAULT_DEVICE_CHUNK_SIZE = 512;
const WRITE_TIMEOUT_MS = 20_000;
const PUT_FRAME_OVERHEAD = 18;

const fileNodesCache: Record<string, TEFileNode> = {};

export async function getFile(
  nodeId: number,
  progressCallback?: (bytesRead: number, totalBytes: number) => void,
): Promise<TEFile> {
  const offset = 0;
  const options = null;
  const chunks = [];
  let bytesRead = 0;
  let pageIndex = 0;

  const initResponseRaw = await sendSysexToDevice(
    TE_SYSEX_FILE,
    buildSysExGetFileInitRequest(nodeId, offset, options),
  );

  if (!initResponseRaw) {
    throw new Error('Failed to get file init response from device');
  }

  const initResponse = parseSysexGetFileInitResponse(initResponseRaw.rawData);
  const totalRemaining = initResponse.fileSize - offset;

  while (bytesRead < totalRemaining) {
    const chunkResponseRaw = await sendSysexToDevice(
      TE_SYSEX_FILE,
      buildSysExGetFileDataRequest(pageIndex),
    );

    if (!chunkResponseRaw) {
      throw new Error('Failed to get file data response from device');
    }

    const chunkResponse = parseSysExGetFileDataResponse(chunkResponseRaw.rawData);
    if (chunkResponse.page !== pageIndex) {
      throw new Error(`Unexpected page number ${chunkResponse.page}, expected ${pageIndex}`);
    }

    if (chunkResponse.data.byteLength === 0) {
      break;
    }

    chunks.push(chunkResponse.data);

    bytesRead += chunkResponse.data.byteLength;
    progressCallback?.(bytesRead, totalRemaining);
    pageIndex = chunkResponse.nextPage;
  }

  if (bytesRead < totalRemaining) {
    throw new Error(`Incomplete file: got ${bytesRead} of ${totalRemaining} bytes`);
  }

  const length = chunks.reduce((acc, buf) => acc + buf.length, 0);
  const combined = new Uint8Array(length);
  let bufOffset = 0;

  for (const buf of chunks) {
    combined.set(buf, bufOffset);
    bufOffset += buf.length;
  }

  return {
    name: initResponse.fileName,
    size: initResponse.fileSize,
    data: combined,
    crc32: crc32(combined),
  };
}

export async function getFileList(): Promise<TEFileNode[]> {
  await sendSysexToDevice(TE_SYSEX_FILE, buildSysExFileInitRequest(4 * 1024 * 1024, 0));

  return getFileListInternal();
}

async function getFileListInternal(
  nodeId: number = 0,
  filesList: TEFileNode[] = [],
  path = '/',
): Promise<TEFileNode[]> {
  let page = 0;

  while (true) {
    const fileListResponse = await sendSysexToDevice(
      TE_SYSEX_FILE,
      buildSysExFileListRequest(page, nodeId),
    );

    if (!fileListResponse || !fileListResponse.rawData || fileListResponse.rawData.length < 2) {
      break;
    }

    const pageNumber = ((fileListResponse.rawData[0] << 8) | fileListResponse.rawData[1]) & 0xffff;
    if (pageNumber !== page) {
      throw new Error(`Unexpected page ${pageNumber}, expected ${page}`);
    }

    page += 1;

    const payload = fileListResponse?.rawData.slice(2);
    const list = parseSysExFileListResponse(payload);
    if (list.length === 0) {
      break;
    }

    for (const entry of list) {
      const filePath = path === '/' ? `${path}${entry.fileName}` : `${path}/${entry.fileName}`;
      const fileType = entry.flags & TE_SYSEX_FILE_FILE_TYPE_FILE ? 'file' : 'folder';

      const item = {
        ...entry,
        fileName: filePath,
        fileType,
      } as const;

      fileNodesCache[filePath] = item;
      filesList.push(item);

      if (fileType === 'folder') {
        await getFileListInternal(entry.nodeId, filesList, filePath);
      }
    }
  }

  return filesList;
}

export async function getFileMetadata<T extends Record<string, any>>(
  nodeId: number,
  pages: string[] | null = null,
) {
  const result: T = {} as T;

  for (const pageSelector of pages || [null]) {
    let metadataStr = '';
    let page = 0;

    while (true) {
      const response = await sendSysexToDevice(
        TE_SYSEX_FILE,
        buildSysExFileGetMetadataRequest(nodeId, page, pageSelector),
      );

      if (!response || response?.rawData.byteLength <= 2) {
        break;
      }

      const parsed = parseGetMetadataResponse(response.rawData);
      if (parsed.page !== page) {
        throw new Error(`unexpected page ${parsed.page}, expected ${page}`);
      }

      page += 1;
      metadataStr += parsed.metadata;

      if (response.rawData.slice(-1)[0] === 0) {
        break;
      }
    }

    try {
      Object.assign(result, JSON.parse(sanitizeBrokenJson(metadataStr)));
    } catch (err) {
      throw new Error(`Could not parse ${metadataStr}: ${(err as Error).message}`);
    }
  }
  return result;
}

export async function getFileNodeByPath(path: string) {
  if (fileNodesCache[path]) {
    return fileNodesCache[path];
  }

  const filesList = await getFileList();

  return filesList.find((file) => file.fileName === path) || null;
}

export function resetFileCache() {
  for (const key in fileNodesCache) {
    delete fileNodesCache[key];
  }
}

async function initFileWriteSession() {
  const response = await sendSysexToDevice(
    TE_SYSEX_FILE,
    buildSysExFileInitRequest(MAX_RESPONSE_LENGTH, TE_SYSEX_FILE_INIT_FLAG_WRITE),
  );

  if (!response || response.rawData.length < 5) {
    return DEFAULT_DEVICE_CHUNK_SIZE;
  }

  const { rawData } = response;
  const view = new DataView(rawData.buffer, rawData.byteOffset, rawData.byteLength);

  return view.getUint32(1) || DEFAULT_DEVICE_CHUNK_SIZE;
}

export function getPutPageSize(deviceChunkSize: number) {
  const available = deviceChunkSize - PUT_FRAME_OVERHEAD;

  if (available < 8) {
    throw new Error(`Unsupported device chunk size ${deviceChunkSize}`);
  }

  return available - Math.floor(available / 8);
}

export async function putProjectArchive(
  nodeId: number,
  parentId: number,
  fileName: string,
  data: Uint8Array,
) {
  const pageSize = getPutPageSize(await initFileWriteSession());

  const response = await sendSysexToDevice(
    TE_SYSEX_FILE,
    buildSysExPutFileInitRequest(
      nodeId,
      parentId,
      TE_SYSEX_FILE_PUT_FLAGS_PROJECT,
      data.length,
      fileName,
    ),
    WRITE_TIMEOUT_MS,
  );

  if (response && response.rawData.length >= 2) {
    const returnedId = (response.rawData[0] << 8) | response.rawData[1];
    if (returnedId !== nodeId) {
      throw new Error(`Device opened file ${returnedId} for writing, expected ${nodeId}`);
    }
  }

  let page = 0;

  for (let offset = 0; offset < data.length; offset += pageSize) {
    await sendSysexToDevice(
      TE_SYSEX_FILE,
      buildSysExPutFileDataRequest(page, data.subarray(offset, offset + pageSize)),
      WRITE_TIMEOUT_MS,
    );
    page += 1;
  }

  await sendSysexToDevice(
    TE_SYSEX_FILE,
    buildSysExPutFileDataRequest(page, new Uint8Array()),
    WRITE_TIMEOUT_MS,
  );
  await initFileWriteSession();
}

export async function getActiveNode(nodeId: number) {
  const { active } = await getFileMetadata<{ active?: number }>(nodeId, ['active']);

  return active ?? null;
}

export async function setActiveNode(nodeId: number, activeNodeId: number) {
  await sendSysexToDevice(
    TE_SYSEX_FILE,
    buildSysExFileSetMetadataRequest(nodeId, { active: activeNodeId }),
  );

  const active = await getActiveNode(nodeId);
  if (active !== activeNodeId) {
    throw new Error(`Device did not switch projects (active ${active}, expected ${activeNodeId})`);
  }
}
