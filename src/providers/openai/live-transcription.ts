import { WebSocket } from 'undici';
import { SpeechProviderError } from '../../ports/speech.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { modelErrorText } from '../model-error.ts';

export const liveTranscriber = 'gpt-live-transcribe';

export function pcm24(chunk: Uint8Array) {
  const source = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  const out = Buffer.alloc(source.length * 1.5);
  for (let i = 0, j = 0; i < source.length; i += 4, j += 6) {
    const a = source.readInt16LE(i);
    const b = source.readInt16LE(i + 2);
    const c = i + 4 < source.length ? source.readInt16LE(i + 4) : b;
    out.writeInt16LE(a, j);
    out.writeInt16LE(Math.round((a + 2 * b) / 3), j + 2);
    out.writeInt16LE(Math.round((2 * b + c) / 3), j + 4);
  }
  return out.toString('base64');
}

export function liveTranscription(
  { url, key }: { url: string; key: string },
  audio: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
  usage: ProviderUsageEvent,
  connect = (address: string, headers: Record<string, string>) =>
    new WebSocket(address, { headers }),
) {
  signal.throwIfAborted();
  const socket = connect(url.replace('https:', 'wss:') + '/realtime?intent=transcription', {
    Authorization: 'Bearer ' + key,
  });
  let resolve!: (text: string) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<string>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  let streaming = false;
  let committed = false;
  let item: string | undefined;
  let bytes = 0;
  const fail = (reason: string) =>
    reject(
      new SpeechProviderError(
        'OpenAI live transcription failed. ' + modelErrorText(reason, [key]).slice(0, 1000),
      ),
    );
  const abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  let timer = setTimeout(() => fail('The session did not open in 10 seconds.'), 10_000);
  const send = (message: object) => socket.send(JSON.stringify(message));
  async function pump() {
    for await (const chunk of audio) {
      signal.throwIfAborted();
      if (socket.readyState !== WebSocket.OPEN) return;
      send({ type: 'input_audio_buffer.append', audio: pcm24(chunk) });
      bytes += chunk.byteLength;
      usage.costUsd = (bytes / 32_000 / 60) * 0.017;
      usage.pricing = 'sdk_estimate';
    }
    signal.throwIfAborted();
    if (socket.readyState !== WebSocket.OPEN) return;
    committed = true;
    send({ type: 'input_audio_buffer.commit' });
    timer = setTimeout(() => fail('No final transcript arrived in 15 seconds.'), 15_000);
  }
  socket.addEventListener('open', () => {
    send({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: 24000 },
            transcription: { model: liveTranscriber },
            turn_detection: null,
          },
        },
      },
    });
  });
  socket.addEventListener('message', ({ data }) => {
    try {
      const event = JSON.parse(String(data));
      if (
        event.type === 'error' ||
        event.type === 'conversation.item.input_audio_transcription.failed'
      ) {
        const error = event.error;
        fail([error?.type, error?.code, error?.message].filter(Boolean).join(' ') || event.type);
      } else if (event.type === 'session.updated' && !streaming) {
        streaming = true;
        clearTimeout(timer);
        void pump().catch((error) => fail(String(error)));
      } else if (committed && event.type === 'input_audio_buffer.committed' && !item) {
        item = event.item_id;
      } else if (
        item &&
        event.type === 'conversation.item.input_audio_transcription.completed' &&
        event.item_id === item &&
        typeof event.transcript === 'string'
      ) {
        resolve(event.transcript);
      }
    } catch {
      fail('The session returned an invalid event.');
    }
  });
  socket.addEventListener('error', (event) =>
    fail(event.message || 'The WebSocket connection failed.'),
  );
  socket.addEventListener('close', (event) =>
    fail('The session closed with code ' + event.code + ' ' + event.reason),
  );
  return promise.finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    socket.close();
  });
}
