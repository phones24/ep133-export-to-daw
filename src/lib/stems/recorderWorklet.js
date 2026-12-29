const BATCH_FRAMES = 1024;

class StemRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(BATCH_FRAMES);
    this.right = new Float32Array(BATCH_FRAMES);
    this.filled = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const left = input[0];
    const right = input[1] || left;

    if (left) {
      this.left.set(left, this.filled);
      this.right.set(right, this.filled);
    } else {
      this.left.fill(0, this.filled, this.filled + 128);
      this.right.fill(0, this.filled, this.filled + 128);
    }

    this.filled += 128;

    if (this.filled >= BATCH_FRAMES) {
      const batchLeft = this.left;
      const batchRight = this.right;
      this.port.postMessage(
        {
          startFrame: currentFrame + 128 - BATCH_FRAMES,
          left: batchLeft,
          right: batchRight,
        },
        [batchLeft.buffer, batchRight.buffer],
      );
      this.left = new Float32Array(BATCH_FRAMES);
      this.right = new Float32Array(BATCH_FRAMES);
      this.filled = 0;
    }

    return true;
  }
}

registerProcessor('stem-recorder', StemRecorderProcessor);
