import {
  MIDI_SYSEX_START,
  TE_MIDI_ID_0,
  TE_MIDI_ID_1,
  TE_MIDI_ID_2,
  TE_SYSEX_DEBUG,
} from '../midi/constants';
import { getDeviceInputPort } from '../midi/device';

const NOTE_ON = 0x90;

export class DeviceFaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceFaultError';
  }
}

function isDebugFrame(data: Uint8Array) {
  return (
    data[0] === MIDI_SYSEX_START &&
    data[1] === TE_MIDI_ID_0 &&
    data[2] === TE_MIDI_ID_1 &&
    data[3] === TE_MIDI_ID_2 &&
    data[5] === TE_SYSEX_DEBUG
  );
}

export function createDeviceMonitor() {
  const input = getDeviceInputPort();
  let noteCount = 0;
  let fault: string | null = null;

  if (!input) {
    throw new Error('EP-133 is not connected.');
  }

  const handleMessage = (event: MIDIMessageEvent) => {
    const { data } = event;
    if (!data || data.length === 0) {
      return;
    }

    if ((data[0] & 0xf0) === NOTE_ON && data[2] > 0) {
      noteCount += 1;
    }

    if (isDebugFrame(data)) {
      fault = new TextDecoder().decode(data.subarray(6, data.length - 1)).trim();
    }
  };

  input.addEventListener('midimessage', handleMessage);

  return {
    resetNotes: () => {
      noteCount = 0;
    },
    getNoteCount: () => noteCount,
    hasFault: () => fault !== null,
    assertHealthy: () => {
      if (fault !== null) {
        throw new DeviceFaultError(`The device reported an internal error (${fault}).`);
      }
    },
    dispose: () => {
      input.removeEventListener('midimessage', handleMessage);
    },
  };
}

export type DeviceMonitor = ReturnType<typeof createDeviceMonitor>;
