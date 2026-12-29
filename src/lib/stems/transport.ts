import { AbortError } from '../utils';
import { StemRecorder } from './recorder';
import { CLOCKS_PER_QUARTER } from './soloProject';

const MIDI_CLOCK = 0xf8;
const MIDI_START = 0xfa;
export const MIDI_STOP = 0xfc;
const PREROLL_CLOCKS = CLOCKS_PER_QUARTER * 2;
const LOOKAHEAD_MS = 500;
const START_LEAD_MS = 200;

export function getClockIntervalMs(bpm: number) {
  return 60_000 / (bpm * CLOCKS_PER_QUARTER);
}

export async function playAndCapture({
  recorder,
  output,
  bpm,
  clocks,
  tailMs,
  signal,
}: {
  recorder: StemRecorder;
  output: MIDIOutput;
  bpm: number;
  clocks: number;
  tailMs: number;
  signal: AbortSignal;
}) {
  const interval = getClockIntervalMs(bpm);
  const startTime = performance.now() + START_LEAD_MS + PREROLL_CLOCKS * interval;
  const clockTime = (index: number) => startTime + index * interval;
  let nextClock = -PREROLL_CLOCKS;

  const schedule = (now: number) => {
    while (nextClock < clocks && clockTime(nextClock) < now + LOOKAHEAD_MS && !signal.aborted) {
      const time = clockTime(nextClock);
      if (nextClock === 0) {
        output.send([MIDI_START], time - 1);
      }
      output.send([MIDI_CLOCK], time);
      nextClock += 1;
    }
  };

  let handleAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    handleAbort = () => reject(new AbortError());
    signal.addEventListener('abort', handleAbort);
  });
  const capture = recorder.startCapture(startTime, clocks * interval + tailMs);
  const removeTickListener = recorder.onTick(schedule);

  try {
    schedule(performance.now());
    return await Promise.race([capture, aborted]);
  } finally {
    removeTickListener();
    signal.removeEventListener('abort', handleAbort);
    recorder.cancelCapture();
    output.send([MIDI_STOP], Math.max(performance.now(), clockTime(nextClock)));
  }
}
