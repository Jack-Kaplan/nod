export async function playLiveAudio(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  type: string,
  started: () => void,
  opened?: (context: AudioContext) => void,
) {
  signal.throwIfAborted();
  const context = new AudioContext();
  opened?.(context);
  let next = 0;
  let ended: Promise<void> | undefined;
  const close = () => {
    void context.close().catch(() => {});
  };
  signal.addEventListener('abort', close, { once: true });
  const play = (buffer: AudioBuffer) => {
    signal.throwIfAborted();
    if (!ended) started();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    ended = new Promise<void>((resolve) => {
      source.onended = () => resolve();
    });
    next = Math.max(next, context.currentTime + 0.025);
    source.start(next);
    next += buffer.duration;
  };
  try {
    await context.resume();
    if (type === 'audio/pcm') {
      const reader = body.getReader();
      let pending = new Uint8Array(0);
      try {
        while (true) {
          const { value, done } = await reader.read();
          signal.throwIfAborted();
          const bytes = new Uint8Array(pending.length + (value?.length ?? 0));
          bytes.set(pending);
          if (value) bytes.set(value, pending.length);
          if (done && bytes.length % 2) throw new Error('Voice playback stopped during a sample.');
          if (bytes.length >= 1920 || (done && bytes.length)) {
            const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
            const buffer = context.createBuffer(1, samples.length, 24000);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
            play(buffer);
            pending = bytes.slice(samples.byteLength);
          } else pending = bytes;
          if (done) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    } else {
      play(await context.decodeAudioData(await new Response(body).arrayBuffer()));
    }
    if (!ended) throw new Error('The voice service returned no audio.');
    signal.throwIfAborted();
    await Promise.race([
      ended,
      new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      ),
    ]);
  } finally {
    signal.removeEventListener('abort', close);
    if (!signal.aborted) close();
  }
}
