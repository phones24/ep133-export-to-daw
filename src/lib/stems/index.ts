import { Group, GroupAudioClip } from '../../types/types';
import { GROUPS } from '../constants';
import { getDeviceOutputPort } from '../midi/device';
import {
  getActiveNode,
  getFile,
  getFileNodeByPath,
  putProjectArchive,
  setActiveNode,
} from '../midi/fs';
import { collectPads, collectScenesAndPatterns, collectSettings } from '../parsers';
import { pcmToWavBlob } from '../pcmToWav';
import { untar } from '../untar';
import { AbortError } from '../utils';
import { createDeviceMonitor, DeviceFaultError, DeviceMonitor } from './deviceMonitor';
import { BYTES_PER_FRAME, Capture, StemRecorder } from './recorder';
import {
  buildSoloArchive,
  CLOCKS_PER_QUARTER,
  getSceneTimeSignature,
  planStemPasses,
  StemPass,
} from './soloProject';
import { getClockIntervalMs, MIDI_STOP, playAndCapture } from './transport';

const SETTLE_MS = 6_000;
const SWITCH_MS = 300;
const LATENCY_MARGIN_MS = 250;
const MAX_LATENCY_MS = 150;
const SILENCE_PEAK = 0.0005;
const DEVICE_OVERHEAD_SECONDS = 16;
const TAIL_SECONDS = 2;
const ALL_GROUPS: Group[] = GROUPS.map((group) => group.id);

export type ScratchBackup = {
  projectId: number;
  sourceProjectId: number;
  originalActiveNodeId: number | null;
  data: Uint8Array;
};

export type StemsOptions = {
  sourceProjectId: number;
  scratchProjectId: number;
  scenes: string[];
  expectedArchive: Uint8Array;
  signal: AbortSignal;
  onProgress: (progress: number, status: string) => void;
  onBackup: (backup: ScratchBackup) => void;
};

export type StemsOutcome = {
  clips: GroupAudioClip[];
  missing: string[];
  silent: string[];
  error: Error | null;
  scratchRestored: boolean;
};

type RecordedStem = {
  pass: StemPass;
  capture: Capture;
};

function toError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

function getStemName(pass: StemPass) {
  return `Scene${pass.scene}_${pass.group.toUpperCase()}`;
}

export function estimateStemsSeconds(passes: StemPass[], bpm: number) {
  return passes.reduce(
    (total, pass) =>
      total +
      DEVICE_OVERHEAD_SECONDS +
      (pass.clocks * getClockIntervalMs(bpm)) / 1000 +
      TAIL_SECONDS,
    0,
  );
}

async function findProjectNodes(projectId: number) {
  const name = String(projectId).padStart(2, '0');
  const root = await getFileNodeByPath('/projects');
  const node = await getFileNodeByPath(`/projects/${name}`);

  if (!root || !node) {
    throw new Error(`Project ${projectId} not found on the device.`);
  }

  return { rootId: root.nodeId, nodeId: node.nodeId, name };
}

async function readArchive(nodeId: number) {
  const archive = await getFile(nodeId);

  if (archive.data.length < archive.size) {
    throw new Error('The device returned an incomplete project.');
  }

  return archive.data.slice(0, archive.size);
}

function isSameData(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

export async function restoreScratchProject(backup: ScratchBackup) {
  const source = await findProjectNodes(backup.sourceProjectId);
  const scratch = await findProjectNodes(backup.projectId);

  await setActiveNode(source.rootId, source.nodeId);
  await putProjectArchive(scratch.nodeId, scratch.rootId, scratch.name, backup.data);

  if (!isSameData(await readArchive(scratch.nodeId), backup.data)) {
    throw new Error(`Project ${backup.projectId} does not match its backup after restoring.`);
  }

  if (backup.originalActiveNodeId !== null) {
    await setActiveNode(source.rootId, backup.originalActiveNodeId);
  }
}

function assertPlaybackStarted(capture: Capture, monitor: DeviceMonitor) {
  if (capture.peak < SILENCE_PEAK && monitor.getNoteCount() === 0) {
    throw new Error(
      'The device did not start playing. Set MIDI clock to IN on the EP-133: press SHIFT + ERASE, type 101, press ENTER.',
    );
  }
}

function measureLatencyFrames(stems: RecordedStem[], bpm: number, sampleRate: number) {
  const candidates = stems.flatMap(({ pass, capture }) => {
    if (capture.onsetFrame === null) {
      return [];
    }
    const expected = ((pass.firstNoteClock * getClockIntervalMs(bpm)) / 1000) * sampleRate;
    const latency = capture.onsetFrame - Math.round(expected);
    return latency >= 0 && latency <= (MAX_LATENCY_MS / 1000) * sampleRate ? [latency] : [];
  });

  return candidates.length > 0 ? Math.min(...candidates) : 0;
}

async function buildClips(
  stems: RecordedStem[],
  bpm: number,
  sampleRate: number,
): Promise<GroupAudioClip[]> {
  const latencyFrames = measureLatencyFrames(stems, bpm, sampleRate);
  const clips: GroupAudioClip[] = [];

  for (const { pass, capture } of stems) {
    const seconds = (pass.clocks * getClockIntervalMs(bpm)) / 1000 + TAIL_SECONDS;
    const frames = Math.round(seconds * sampleRate);
    const pcm = capture.pcm.slice(
      latencyFrames * BYTES_PER_FRAME,
      (latencyFrames + frames) * BYTES_PER_FRAME,
    );

    clips.push({
      scene: pass.scene,
      group: pass.group,
      fileName: `${getStemName(pass)}.wav`,
      data: pcmToWavBlob(new Uint8Array(await pcm.arrayBuffer()), sampleRate, 24, 2),
      beats: pass.clocks / CLOCKS_PER_QUARTER,
      frames,
      sampleRate,
    });
  }

  return clips;
}

export async function recordStems(options: StemsOptions): Promise<StemsOutcome> {
  const { signal, onProgress } = options;
  const stems: RecordedStem[] = [];
  let passes: StemPass[] = [];
  let bpm = 0;
  let sampleRate = 0;
  let backup: ScratchBackup | null = null;
  let scratchDirty = false;
  let error: Error | null = null;
  let recorder: StemRecorder | null = null;
  let monitor: DeviceMonitor | null = null;

  const checkpoint = () => {
    monitor?.assertHealthy();
    if (signal.aborted) {
      throw new AbortError();
    }
  };

  try {
    if (options.sourceProjectId === options.scratchProjectId) {
      throw new Error('The temporary slot must be different from the project being recorded.');
    }

    const output = getDeviceOutputPort();
    if (!output) {
      throw new Error('EP-133 is not connected.');
    }

    onProgress(1, 'Opening USB audio...');
    monitor = createDeviceMonitor();
    recorder = await StemRecorder.open();
    sampleRate = recorder.sampleRate;
    checkpoint();

    onProgress(2, 'Reading project from device...');
    const source = await findProjectNodes(options.sourceProjectId);
    const scratch = await findProjectNodes(options.scratchProjectId);
    const sourceArchive = await readArchive(source.nodeId);
    checkpoint();

    if (!isSameData(sourceArchive, options.expectedArchive.slice(0, sourceArchive.length))) {
      throw new Error('The project was changed on the device. Reload it in the app and try again.');
    }

    const files = await untar(sourceArchive);
    const settings = collectSettings(files);
    bpm = settings.bpm;
    if (!(bpm >= 40 && bpm <= 400)) {
      throw new Error(`Could not read the project tempo (got ${bpm}).`);
    }

    passes = planStemPasses(
      collectScenesAndPatterns(files, '').filter((scene) => options.scenes.includes(scene.name)),
      collectPads(files, []),
      ALL_GROUPS,
      (scene) => getSceneTimeSignature(files, scene),
    );
    if (passes.length === 0) {
      throw new Error('The selected scenes and groups have no notes to record.');
    }
    for (const pass of passes) {
      await buildSoloArchive(sourceArchive, pass.scene, pass.group);
    }

    onProgress(3, `Backing up project ${options.scratchProjectId}...`);
    backup = {
      projectId: options.scratchProjectId,
      sourceProjectId: options.sourceProjectId,
      originalActiveNodeId: await getActiveNode(source.rootId),
      data: await readArchive(scratch.nodeId),
    };
    options.onBackup(backup);
    output.send([MIDI_STOP]);

    for (const [index, pass] of passes.entries()) {
      const label = `scene ${pass.scene}, group ${pass.group.toUpperCase()} (${index + 1}/${passes.length})`;
      const progress = 5 + (index / passes.length) * 85;

      checkpoint();
      onProgress(progress, `Preparing ${label}...`);
      await setActiveNode(source.rootId, source.nodeId);
      await recorder.wait(SWITCH_MS);
      checkpoint();

      scratchDirty = true;
      await putProjectArchive(
        scratch.nodeId,
        scratch.rootId,
        scratch.name,
        await buildSoloArchive(sourceArchive, pass.scene, pass.group),
      );
      checkpoint();
      await setActiveNode(source.rootId, scratch.nodeId);
      await recorder.wait(SETTLE_MS);
      checkpoint();

      onProgress(progress + 42 / passes.length, `Recording ${label}...`);
      monitor.resetNotes();
      const capture = await playAndCapture({
        recorder,
        output,
        bpm,
        clocks: pass.clocks,
        tailMs: TAIL_SECONDS * 1000 + LATENCY_MARGIN_MS,
        signal,
      });
      if (stems.length === 0) {
        assertPlaybackStarted(capture, monitor);
      }
      stems.push({ pass, capture });
      await recorder.wait(SWITCH_MS);
    }
  } catch (err) {
    error = monitor?.hasFault()
      ? new DeviceFaultError(
          'The device reported an internal error. Turn it off and on again, then restore the temporary slot.',
        )
      : toError(err);
  }

  let scratchRestored = !scratchDirty;

  if (scratchDirty && backup && !monitor?.hasFault()) {
    try {
      onProgress(92, `Restoring project ${backup.projectId}...`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await restoreScratchProject(backup);
      scratchRestored = true;
    } catch (err) {
      console.error(err);
      error = error ?? toError(err);
    }
  }

  monitor?.dispose();
  await recorder?.close();

  const recorded = new Set(stems.map(({ pass }) => pass));

  return {
    clips: await buildClips(stems, bpm, sampleRate),
    missing: passes.filter((pass) => !recorded.has(pass)).map(getStemName),
    silent: stems
      .filter(({ capture }) => capture.peak < SILENCE_PEAK)
      .map(({ pass }) => getStemName(pass)),
    error,
    scratchRestored,
  };
}
