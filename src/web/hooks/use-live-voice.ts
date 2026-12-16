import { useEffect, useRef, useState } from 'react';
import captureUrl from '../lib/live-capture.js?worker&url';
import { speechDetector } from '../lib/live-voice';
import { microphoneError, savedMicrophone } from '../lib/recording';

export function useLiveVoice(options: {
  enabled: boolean;
  suspended: boolean;
  ready(): void;
  interrupt(): Promise<boolean>;
  send(file: File): Promise<void>;
  fail(reason: string): void;
}) {
  const latest = useRef(options);
  latest.current = options;
  const [open, setOpen] = useState(false);
  const [talking, setTalking] = useState(false);
  const [level, setLevel] = useState(0);
  const release = useRef<() => void>(() => {});
  const active = options.enabled && !options.suspended;
  useEffect(() => {
    if (!active) return;
    let closed = false;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let node: AudioWorkletNode | undefined;
    let phrase = 0;
    let allowed: Promise<boolean>;
    let frames = 0;
    const close = () => {
      if (closed) return;
      closed = true;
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
        phrase++;
        setTalking(true);
        allowed = latest.current.interrupt();
      },
      finish(file) {
        setTalking(false);
        const token = phrase;
        void allowed
          .then((ok) => {
            if (
              ok &&
              !closed &&
              phrase === token &&
              latest.current.enabled &&
              !latest.current.suspended
            )
              return latest.current.send(file);
          })
          .catch((error) => fail(String(error)));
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
      latest.current.ready();
    }
    void openMic().catch((error) =>
      fail(stream ? 'Voice input failed. ' + String(error) : microphoneError(error)),
    );
    return close;
  }, [active]);
  return { open, talking, level, close: () => release.current() };
}
