import { FaderParam, Group, Pad, Scene, TimeSignature } from '../../types/types';
import { GROUPS } from '../constants';
import { getQuarterNotesPerBar } from '../exporters/utils';
import { TarFile, untar } from '../untar';
import { findSoundIdByPad } from '../utils';

export const CLOCKS_PER_QUARTER = 24;
const TICKS_PER_CLOCK = 4;
const PAD_VOLUME_OFFSET = 16;
const SETTINGS_FADERS_OFFSET = 24;
const SETTINGS_GROUP_SIZE = 48;
const SETTINGS_FADERS_END = SETTINGS_FADERS_OFFSET + SETTINGS_GROUP_SIZE * 4;
const SCENES_OFFSET = 7;
const SCENE_SIZE = 6;
const MAX_SCENES = 99;

export type StemPass = {
  scene: string;
  group: Group;
  clocks: number;
  firstNoteClock: number;
};

function getSceneChunk(scenesData: Uint8Array, sceneNumber: number) {
  const offset = SCENES_OFFSET + (sceneNumber - 1) * SCENE_SIZE;
  return scenesData.subarray(offset, offset + SCENE_SIZE);
}

function isSceneDefined(chunk: Uint8Array) {
  return chunk.length === SCENE_SIZE && chunk.subarray(0, 4).every((pattern) => pattern > 0);
}

function findScenesFile(files: TarFile[]) {
  return files.find((f) => f.name === 'scenes' && f.type === 'file')?.data ?? null;
}

export function getSceneTimeSignature(files: TarFile[], scene: string): TimeSignature {
  const scenesData = findScenesFile(files);
  const chunk = scenesData ? getSceneChunk(scenesData, Number(scene)) : null;

  if (!chunk || !chunk[4] || !chunk[5]) {
    return { numerator: 4, denominator: 4 };
  }

  return { numerator: chunk[4], denominator: chunk[5] };
}

export function planStemPasses(
  scenes: Scene[],
  pads: Record<string, Pad[]>,
  groups: Group[],
  getTimeSignature: (scene: string) => TimeSignature,
): StemPass[] {
  return scenes.flatMap((scene) => {
    const { numerator, denominator } = getTimeSignature(scene.name);
    const bars = Math.max(...scene.patterns.map((pattern) => pattern.bars), 1);
    const clocks = Math.round(
      bars * getQuarterNotesPerBar(numerator, denominator) * CLOCKS_PER_QUARTER,
    );

    return groups.flatMap((group) => {
      const positions = scene.patterns
        .filter((pattern) => pattern.group === group && findSoundIdByPad(pattern.pad, pads))
        .flatMap((pattern) => pattern.notes.map((note) => note.position));

      if (positions.length === 0) {
        return [];
      }

      const firstNoteClock =
        positions.reduce((min, position) => Math.min(min, position)) / TICKS_PER_CLOCK;

      return [{ scene: scene.name, group, clocks, firstNoteClock }];
    });
  });
}

export async function buildSoloArchive(source: Uint8Array, scene: string, soloGroup: Group) {
  const buffer = new Uint8Array(source).buffer;
  const files = await untar(buffer);
  const mutedGroups = GROUPS.filter((group) => group.id !== soloGroup);

  for (const file of files) {
    const padGroup = file.name.match(/^pads\/([abcd])\/p\d+$/)?.[1];
    if (padGroup && padGroup !== soloGroup && file.data && file.data.length > PAD_VOLUME_OFFSET) {
      file.data[PAD_VOLUME_OFFSET] = 0;
    }
  }

  const settings = files.find((f) => f.name === 'settings' && f.type === 'file')?.data;
  if (settings && settings.length >= SETTINGS_FADERS_END) {
    const view = new DataView(settings.buffer, settings.byteOffset, settings.byteLength);
    for (const group of mutedGroups) {
      const groupOffset = SETTINGS_FADERS_OFFSET + GROUPS.indexOf(group) * SETTINGS_GROUP_SIZE;
      view.setFloat32(groupOffset + FaderParam.LVL * 4, 0, true);
    }
  }

  const scenesData = findScenesFile(files);
  if (scenesData) {
    const target = getSceneChunk(scenesData, Number(scene)).slice();
    if (!isSceneDefined(target)) {
      throw new Error(`Scene ${scene} is not committed on the device and cannot be recorded.`);
    }
    for (let i = 1; i <= MAX_SCENES; i++) {
      const chunk = getSceneChunk(scenesData, i);
      if (isSceneDefined(chunk)) {
        chunk.set(target);
      }
    }
  } else if (Number(scene) !== 1) {
    throw new Error(`The project has no committed scenes, so scene ${scene} cannot be recorded.`);
  }

  return new Uint8Array(buffer);
}
