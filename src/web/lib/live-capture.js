class LiveCapture extends AudioWorkletProcessor {
  block = new Float32Array(320);
  offset = 0;

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    let index = 0;
    while (index < samples.length) {
      const count = Math.min(samples.length - index, this.block.length - this.offset);
      this.block.set(samples.subarray(index, index + count), this.offset);
      index += count;
      this.offset += count;
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('live-capture', LiveCapture);
