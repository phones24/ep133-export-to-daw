import { ValueElement } from './common';
import { ALSMidiTrackContent } from './midiTrack';

export interface ALSAudioClipContent {
  [key: string]: any;
  '@Id': number;
  '@Time': number;
  CurrentStart: ValueElement;
  CurrentEnd: ValueElement;
  Name: ValueElement;
  Color: ValueElement;
}

export interface ALSAudioClip {
  AudioClip: ALSAudioClipContent;
}

export interface ALSAudioTrack {
  AudioTrack: Omit<ALSMidiTrackContent, 'DeviceChain' | 'ReWireDeviceMidiTargetId'> & {
    DeviceChain: any;
  };
}
