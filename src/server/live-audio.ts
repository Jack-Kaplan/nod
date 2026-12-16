import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import type { ProviderUsageEvent } from '../ports/provider-usage.ts';
import { voiceHeader } from '../shared/voice-header.ts';
import { IntegrationError } from './integration-connection.ts';
import type { SpeechService } from './speech.ts';

const mismatch = () =>
  new IntegrationError('The live recording changed or is incomplete. Speak again.', 409);

export function captureSpeech(
  message: string,
  transcribe: SpeechService['streamTranscribe'],
  session: AbortSignal,
) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, session]);
  const input = new PassThrough();
  const hash = createHash('sha256');
  let length = 0;
  let timer: NodeJS.Timeout | undefined;
  let finished = false;
  let usage: ProviderUsageEvent | undefined;
  const cancel = () => controller.abort(mismatch());
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      input.destroy();
    },
    { once: true },
  );
  const result = transcribe(input, signal, (event) => {
    usage = event;
  });
  void result.catch(() => input.destroy());
  function append(bytes: Buffer) {
    if (bytes.length % 4 || length + bytes.length > 90 * 32_000) throw mismatch();
    length += bytes.length;
    hash.update(bytes);
    input.write(bytes);
  }
  return {
    message,
    cancel,
    async write(offset: number, bytes: Buffer) {
      signal.throwIfAborted();
      if (input.destroyed) await result;
      if (finished || offset !== length) throw mismatch();
      append(bytes);
      clearTimeout(timer);
      timer = setTimeout(cancel, 6000).unref();
    },
    async finish(
      recording: { bytes: Uint8Array; mimeType: string },
      stop: AbortSignal,
      report?: (event: ProviderUsageEvent) => void,
    ) {
      if (finished) throw mismatch();
      finished = true;
      clearTimeout(timer);
      stop.addEventListener('abort', cancel, { once: true });
      try {
        stop.throwIfAborted();
        signal.throwIfAborted();
        const file = Buffer.from(
          recording.bytes.buffer,
          recording.bytes.byteOffset,
          recording.bytes.byteLength,
        );
        const pcm = file.subarray(44);
        if (
          recording.mimeType !== 'audio/wav' ||
          !file.subarray(0, 44).equals(voiceHeader(pcm.length / 2)) ||
          pcm.length < length ||
          pcm.length - length > 16_000 ||
          !hash
            .copy()
            .digest()
            .equals(createHash('sha256').update(pcm.subarray(0, length)).digest())
        )
          throw mismatch();
        if (pcm.length > length && !input.destroyed) append(pcm.subarray(length));
        input.end();
        const text = await result;
        signal.throwIfAborted();
        if (usage) report?.(usage);
        return text;
      } finally {
        stop.removeEventListener('abort', cancel);
        cancel();
      }
    },
  };
}
