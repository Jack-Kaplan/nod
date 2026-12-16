import { apiStream } from './api';

export type VoiceEvent = {
  message: string;
  heard?: string;
  caption?: string;
  audio?: string;
  done?: boolean;
};

export function liveChannel(
  session: Promise<string | undefined>,
  onEvent: (event: VoiceEvent) => void,
  onError: (cause: unknown) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let connected = false;
  const ready = new Promise<string | undefined>((resolve, reject) => {
    const start = async () => {
      const id = await session;
      signal.throwIfAborted();
      if (!id) throw new Error('Open a chat to start Live.');
      await apiStream(
        '/api/computer-use/live/connect',
        { method: 'POST', body: JSON.stringify({ id }), signal },
        async (body) => {
          const reader = body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          try {
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              signal.throwIfAborted();
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop()!;
              if (buffer.length > 1_000_000) throw new Error('The live voice packet is too large.');
              for (const line of lines) {
                const event = JSON.parse(line);
                if (event.error) throw new Error(event.error);
                if (event.ready) {
                  connected = true;
                  resolve(id);
                } else if (connected) onEvent(event);
              }
            }
          } finally {
            await reader.cancel().catch(() => {});
          }
        },
      );
      throw new Error('The live connection closed. Start the mic again.');
    };
    void start().catch((error) => {
      if (signal.aborted) return resolve(undefined);
      reject(error);
      onError(error);
    });
  });
  void ready.catch(() => {});
  return { ready, close: () => controller.abort() };
}
