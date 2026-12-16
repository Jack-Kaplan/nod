import { useEffect, useRef, useState } from 'react';
import captureUrl from '../lib/live-capture.js?worker&url';
import { post, errorMessage } from '../lib/api';
import { speechDetector } from '../lib/live-voice';
import { microphoneError, savedMicrophone } from '../lib/recording';

export function useLiveVoice(options: {
  enabled: boolean;
  suspended: boolean;
  ready(): void | (() => void);
  realtime: boolean;
  prepare(clientMessageId: string): Promise<string | undefined>;
  send(file: File, session: string, clientMessageId: string): Promise<void>;
  fail(reason: string): void;
}) {
  const latest = useRef(options);
  latest.current = options;
  const [open, setOpen] = useState(false);
  const [talking, setTalking] = useState(false);
  const [level, setLevel] = useState(0);
  const release = useRef<() => void>(() => {});
  const realtime = options.realtime;
  const active = options.enabled && !options.suspended;
  useEffect(() => {
    if (!active) return;
    let closed = false;
    let disconnect: (() => void) | void;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let node: AudioWorkletNode | undefined;
    const url = '/api/computer-use/live/audio';
    let phrase:
      | { clientMessageId: string; ready: Promise<string | undefined>; queue: Promise<unknown> }
      | undefined;
    const discard = () => {
      const old = phrase;
      phrase = undefined;
      if (!old || !realtime) return;
      void old.queue
        .catch(() => {})
        .then(() => old.ready)
        .then(
          (id) =>
            id && post(url, { id, clientMessageId: old.clientMessageId, offset: 0, pcm: null }),
        )
        .catch(() => {});
    };
    let frames = 0;
    const close = () => {
      if (closed) return;
      closed = true;
      disconnect?.();
      discard();
      node?.port.close();
      node?.disconnect();
      for (const track of stream?.getTracks() ?? []) track.stop();
      void context?.close().catch(() => {});
      setTalking(false);
      setOpen(false);
      setLevel(0);
    };
    release.current = close;
    const fail = (message: string) => {
      if (closed) return;
      close();
      latest.current.fail(message);
    };
    const detect = speechDetector({
      start() {
        discard();
        setTalking(true);
        const clientMessageId = crypto.randomUUID();
        const ready = latest.current.prepare(clientMessageId);
        const current = { clientMessageId, ready, queue: ready };
        phrase = current;
        void ready.catch((reason) => {
          if (phrase === current) fail(errorMessage(reason));
        });
      },
      chunk: realtime
        ? (offset, bytes) => {
            const current = phrase;
            if (!current) return;
            current.queue = current.queue.then(async () => {
              const id = await current.ready;
              if (!id || phrase !== current || closed) return;
              await post(url, {
                id,
                clientMessageId: current.clientMessageId,
                offset,
                pcm: btoa(String.fromCharCode(...bytes)),
              });
            });
            void current.queue.catch((reason) => {
              if (phrase === current) fail(errorMessage(reason));
            });
          }
        : undefined,
      finish(file) {
        setTalking(false);
        const current = phrase;
        if (!current) return;
        void current.queue
          .then(async () => {
            const id = await current.ready;
            if (
              closed ||
              phrase !== current ||
              !id ||
              !latest.current.enabled ||
              latest.current.suspended
            )
              return;
            phrase = undefined;
            await latest.current.send(file, id, current.clientMessageId);
          })
          .catch((reason) => {
            if (phrase === current) fail(errorMessage(reason));
          });
      },
      fail,
    });
    async function openMic() {
      const deviceId = savedMicrophone();
      const audio: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      };
      const input = await navigator.mediaDevices.getUserMedia({ audio });
      if (closed) {
        input.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = input;
      for (const track of input.getAudioTracks())
        track.onended = () => fail('The microphone disconnected. Select a microphone in Settings.');
      context = new AudioContext({ sampleRate: 16_000 });
      await Promise.all([context.audioWorklet.addModule(captureUrl), context.resume()]);
      if (closed) return;
      node = new AudioWorkletNode(context, 'live-capture', {
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      node.onprocessorerror = () => fail('Voice input stopped. Start the microphone again.');
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (closed || !latest.current.enabled || latest.current.suspended) return;
        const volume = detect(data);
        if (++frames % 3 === 0) setLevel(volume);
      };
      context.createMediaStreamSource(input).connect(node).connect(context.destination);
      setOpen(true);
      disconnect = latest.current.ready();
    }
    void openMic().catch((error) =>
      fail(stream ? 'Voice input failed. ' + String(error) : microphoneError(error)),
    );
    return close;
  }, [active, realtime]);
  return { open, talking, level, close: () => release.current() };
}
