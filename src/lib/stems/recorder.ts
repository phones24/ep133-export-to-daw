import workletUrl from './recorderWorklet.js?url&no-inline';

export const BYTES_PER_FRAME = 6;
const TARGET_SAMPLE_RATE = 48_000;
const ONSET_THRESHOLD = 0.003;
const CLOCK_WINDOW_MS = 10_000;
const STALL_TIMEOUT_MS = 5_000;
const DEVICE_LABEL = /EP[-\u2010-\u2015\s]?133/i;

type AudioBatch = {
  startFrame: number;
  left: Float32Array;
  right: Float32Array;
};

type Waiter = {
  until: number;
  resolve: () => void;
  reject: (error: Error) => void;
};

type ActiveCapture = {
  startFrame: number;
  frames: number;
  pcm: Uint8Array<ArrayBuffer>;
  peak: number;
  onsetFrame: number | null;
  resolve: (capture: Capture) => void;
  reject: (error: Error) => void;
};

export type Capture = {
  pcm: Blob;
  frames: number;
  peak: number;
  onsetFrame: number | null;
};

async function findUsbAudioInput() {
  const findInput = async () => {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.find((d) => d.kind === 'audioinput' && DEVICE_LABEL.test(d.label));
  };

  const knownInput = await findInput();
  if (knownInput) {
    return knownInput;
  }

  const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  permissionStream.getTracks().forEach((track) => {
    track.stop();
  });

  const input = await findInput();
  if (!input) {
    throw new Error(
      'EP-133 USB audio input not found. USB audio needs device OS 2.5 or newer and a USB data cable.',
    );
  }

  return input;
}

function writeSample(pcm: Uint8Array, offset: number, sample: number) {
  const clamped = Math.max(-1, Math.min(1, sample));
  const value = Math.round(clamped * 0x7fffff);

  pcm[offset] = value & 0xff;
  pcm[offset + 1] = (value >> 8) & 0xff;
  pcm[offset + 2] = (value >> 16) & 0xff;
}

export class StemRecorder {
  private context: AudioContext;
  private stream: MediaStream;
  private capture: ActiveCapture | null = null;
  private waiters: Waiter[] = [];
  private tickListeners = new Set<(now: number) => void>();
  private clockOffsets: { at: number; offset: number }[] = [];
  private lastBatchAt = performance.now();
  private failure: Error | null = null;
  private watchdogId: ReturnType<typeof setInterval>;

  private constructor(context: AudioContext, stream: MediaStream) {
    this.context = context;
    this.stream = stream;

    stream.getAudioTracks()[0].addEventListener('ended', () => {
      this.fail(new Error('The EP-133 USB audio input was disconnected.'));
    });

    this.watchdogId = setInterval(() => {
      if (performance.now() - this.lastBatchAt > STALL_TIMEOUT_MS) {
        this.fail(new Error('The EP-133 stopped sending USB audio.'));
      }
    }, 1000);
  }

  static async open() {
    const input = await findUsbAudioInput();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: input.deviceId },
        channelCount: { ideal: 2 },
        sampleRate: { ideal: TARGET_SAMPLE_RATE },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });

    try {
      await context.audioWorklet.addModule(workletUrl);

      const recorder = new StemRecorder(context, stream);
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'stem-recorder', {
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      const silence = context.createGain();

      silence.gain.value = 0;
      node.port.onmessage = (event: MessageEvent<AudioBatch>) => {
        recorder.handleBatch(event.data);
      };
      source.connect(node).connect(silence).connect(context.destination);
      await context.resume();

      return recorder;
    } catch (error) {
      stream.getTracks().forEach((track) => {
        track.stop();
      });
      await context.close();
      throw error;
    }
  }

  get sampleRate() {
    return this.context.sampleRate;
  }

  wait(ms: number) {
    return new Promise<void>((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }
      this.waiters.push({ until: performance.now() + ms, resolve, reject });
    });
  }

  onTick(listener: (now: number) => void) {
    this.tickListeners.add(listener);

    return () => {
      this.tickListeners.delete(listener);
    };
  }

  startCapture(startTime: number, durationMs: number) {
    return new Promise<Capture>((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }

      const offset = Math.min(...this.clockOffsets.map((entry) => entry.offset));
      const frames = Math.ceil((durationMs / 1000) * this.sampleRate);

      this.capture = {
        startFrame: Math.round(((startTime - offset) / 1000) * this.sampleRate),
        frames,
        pcm: new Uint8Array(frames * BYTES_PER_FRAME),
        peak: 0,
        onsetFrame: null,
        resolve,
        reject,
      };
    });
  }

  cancelCapture() {
    this.capture = null;
  }

  async close() {
    clearInterval(this.watchdogId);
    this.capture = null;
    this.waiters = [];
    this.tickListeners.clear();
    this.stream.getTracks().forEach((track) => {
      track.stop();
    });
    await this.context.close();
  }

  private fail(error: Error) {
    if (this.failure) {
      return;
    }

    this.failure = error;
    this.capture?.reject(error);
    this.capture = null;
    this.waiters.forEach((waiter) => {
      waiter.reject(error);
    });
    this.waiters = [];
  }

  private handleBatch(batch: AudioBatch) {
    const now = performance.now();
    const endFrame = batch.startFrame + batch.left.length;

    this.lastBatchAt = now;
    this.clockOffsets.push({ at: now, offset: now - (endFrame / this.sampleRate) * 1000 });
    while (now - this.clockOffsets[0].at > CLOCK_WINDOW_MS) {
      this.clockOffsets.shift();
    }

    this.writeToCapture(batch);
    this.tickListeners.forEach((listener) => {
      listener(now);
    });

    const ready = this.waiters.filter((waiter) => waiter.until <= now);
    this.waiters = this.waiters.filter((waiter) => waiter.until > now);
    ready.forEach((waiter) => {
      waiter.resolve();
    });
  }

  private writeToCapture(batch: AudioBatch) {
    const capture = this.capture;
    if (!capture) {
      return;
    }

    for (let i = 0; i < batch.left.length; i++) {
      const frame = batch.startFrame + i - capture.startFrame;
      if (frame < 0 || frame >= capture.frames) {
        continue;
      }

      const level = Math.max(Math.abs(batch.left[i]), Math.abs(batch.right[i]));
      if (level > capture.peak) {
        capture.peak = level;
      }
      if (capture.onsetFrame === null && level > ONSET_THRESHOLD) {
        capture.onsetFrame = frame;
      }

      writeSample(capture.pcm, frame * BYTES_PER_FRAME, batch.left[i]);
      writeSample(capture.pcm, frame * BYTES_PER_FRAME + 3, batch.right[i]);
    }

    if (batch.startFrame + batch.left.length >= capture.startFrame + capture.frames) {
      this.capture = null;
      capture.resolve({
        pcm: new Blob([capture.pcm]),
        frames: capture.frames,
        peak: capture.peak,
        onsetFrame: capture.onsetFrame,
      });
    }
  }
}
