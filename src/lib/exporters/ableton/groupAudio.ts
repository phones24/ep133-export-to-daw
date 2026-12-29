import { Group, GroupAudioClip, TimeSignature } from '../../../types/types';
import { AblScene } from '../../transformers/ableton';
import { ALSAudioClip, ALSAudioClipContent, ALSAudioTrack } from './types/audioTrack';
import { ALSMidiTrack } from './types/midiTrack';
import { loadTemplate, toNativePath } from './utils';

const WARP_MARKER_BEATS = 0.03125;

async function buildAudioClip(
  audio: GroupAudioClip,
  clipId: number,
  sceneName: string,
  bpm: number,
  color: number,
  timeSignature: TimeSignature,
): Promise<ALSAudioClipContent> {
  const template = await loadTemplate<ALSAudioClip>('audioClip');
  const clip = structuredClone(template.AudioClip);
  const { FileRef } = clip.SampleRef;
  const signature = clip.TimeSignature.TimeSignatures.RemoteableTimeSignature;

  clip['@Id'] = clipId;
  clip.Name['@Value'] = `${audio.group.toUpperCase()} ${sceneName}`;
  clip.Color['@Value'] = color;
  signature.Numerator['@Value'] = timeSignature.numerator;
  signature.Denominator['@Value'] = timeSignature.denominator;
  FileRef.RelativePath['@Value'] = toNativePath(`Samples/Imported/${audio.fileName}`);
  FileRef.OriginalFileSize['@Value'] = audio.data.size;
  clip.SampleRef.DefaultDuration['@Value'] = audio.frames;
  clip.SampleRef.DefaultSampleRate['@Value'] = audio.sampleRate;
  clip.WarpMarkers.WarpMarker[1]['@SecTime'] = (WARP_MARKER_BEATS * 60) / bpm;

  return clip;
}

function setClipRange(clip: ALSAudioClipContent, time: number, beats: number, loop: number) {
  clip['@Time'] = time;
  clip.CurrentStart['@Value'] = time;
  clip.CurrentEnd['@Value'] = time + beats;
  clip.Loop.LoopEnd['@Value'] = loop;
  clip.Loop.OutMarker['@Value'] = loop;
  clip.Loop.HiddenLoopEnd['@Value'] = loop;
  clip.ScrollerTimePreserver.RightTime['@Value'] = loop;
}

export async function buildGroupAudioTrack({
  group,
  clips,
  scenes,
  bpm,
  trackId,
  color,
  timeSignature,
  forLauncher,
  slotCount,
}: {
  group: Group;
  clips: GroupAudioClip[];
  scenes: AblScene[];
  bpm: number;
  trackId: number;
  color: number;
  timeSignature: TimeSignature;
  forLauncher: boolean;
  slotCount: number;
}): Promise<ALSAudioTrack> {
  const template = await loadTemplate<ALSMidiTrack>('midiTrack');
  const track: any = structuredClone(template.MidiTrack);
  const name = `${group.toUpperCase()} Audio`;

  track.DeviceChain.MainSequencer = structuredClone(track.DeviceChain.FreezeSequencer);
  delete track.DeviceChain.MainSequencer.BreakoutIsExpanded;
  delete track.ReWireSlaveMidiTargetId;
  delete track.PitchbendRange;

  track['@Id'] = trackId;
  track.Name.EffectiveName['@Value'] = name;
  track.Name.UserName['@Value'] = name;
  track.Color['@Value'] = color;

  for (const sequencer of [track.DeviceChain.MainSequencer, track.DeviceChain.FreezeSequencer]) {
    sequencer.ClipSlotList.ClipSlot = Array.from({ length: slotCount }, (_, slotId) => ({
      '@Id': slotId,
      LomId: { '@Value': 0 },
      ClipSlot: { Value: {} },
      HasStop: { '@Value': 'true' },
      NeedRefreeze: { '@Value': 'true' },
    }));
  }

  const arrangementClips: ALSAudioClipContent[] = [];

  for (const [sceneIndex, scene] of scenes.entries()) {
    const audio = clips.find((clip) => clip.scene === scene.sourceName);
    if (!audio) {
      continue;
    }

    const clip = await buildAudioClip(
      audio,
      forLauncher ? 0 : arrangementClips.length,
      scene.name,
      bpm,
      color,
      timeSignature,
    );

    clip.Loop.LoopOn['@Value'] = 'true';

    if (forLauncher) {
      setClipRange(clip, 0, audio.beats, audio.beats);
      track.DeviceChain.MainSequencer.ClipSlotList.ClipSlot[sceneIndex].ClipSlot.Value = {
        AudioClip: clip,
      };
    } else {
      setClipRange(clip, scene.startBeat, scene.beats, audio.beats);
      arrangementClips.push(clip);
    }
  }

  if (arrangementClips.length > 0) {
    track.DeviceChain.MainSequencer.Sample.ArrangerAutomation.Events = {
      AudioClip: arrangementClips,
    };
  }

  return { AudioTrack: track };
}
