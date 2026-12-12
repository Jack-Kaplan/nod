import { mediaText } from '../strings/media';
import { onChanges } from '../lib/view';
import { computed, shallowRef, watchEffect } from 'vue';
import { requestAccountVersion } from '../lib/api';
import { preserveRecordingSource } from '../lib/recording';
type RecordingPhase = 'idle' | 'requesting' | 'recording' | 'finishing' | 'preview';
interface Recording {
  file: File;
  url: string;
  duration: number;
}
interface Capture {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  bytes: number;
  started: number;
  duration: number;
  timer?: number;
  context?: AudioContext;
  notice?: string;
}
const durationLimit = 5 * 60_000;
const byteLimit = 20 * 1024 * 1024;
const microphonePreference = 'nod.microphone';
function savedMicrophone() {
  try {
    return localStorage.getItem(microphonePreference) ?? '';
  } catch {
    return '';
  }
}
function closeInput(capture: Capture) {
  window.clearInterval(capture.timer);
  for (const track of capture.stream.getTracks()) track.stop();
  if (capture.context) void capture.context.close().catch(() => {});
}
function discardCapture(capture: Capture) {
  capture.recorder.ondataavailable = null;
  capture.recorder.onstop = null;
  capture.recorder.onerror = null;
  try {
    if (capture.recorder.state !== 'inactive') capture.recorder.stop();
  } catch {
  } finally {
    closeInput(capture);
  }
}
async function waveRecording(file: File, context: AudioContext) {
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  const frames = Math.min(Math.ceil(decoded.duration * 16_000), durationLimit * 16);
  if (!frames) throw new Error(mediaText.noAudioWasRecorded);
  const offline = new OfflineAudioContext(1, frames, 16_000);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const label = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  label(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return new File([bytes], 'Voice message.wav', {
    type: 'audio/wav',
    lastModified: file.lastModified,
  });
}
function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      return mediaText.allowMicrophoneAccessInYourBrowserOrSystem;
    if (error.name === 'NotFoundError') return mediaText.connectAMicrophoneThenTryAgain;
    if (error.name === 'NotReadableError')
      return mediaText.yourMicrophoneIsUnavailableCheckThatAnotherApp;
  }
  return mediaText.theRecordingCouldNotStartCheckYourMicrophone;
}
export function useVoiceRecorder(
  source: () => { scope?: string; format?: 'wav'; enabled?: boolean } = () => ({}),
) {
  const inputs = computed(source);
  const enabled = computed(() => inputs.value.enabled ?? true);
  const phase = shallowRef<RecordingPhase>('idle');

  const recording = shallowRef<Recording | null>(null);

  const elapsed = shallowRef(0);

  const level = shallowRef(0);

  const error = shallowRef('');

  const notice = shallowRef('');

  const microphones = shallowRef<MediaDeviceInfo[]>([]);

  const microphoneAccess = shallowRef(false);

  const microphoneId = shallowRef(savedMicrophone());

  const discovering = shallowRef(false);

  const microphoneFailure = shallowRef('');

  const selectedInput = shallowRef(microphoneId.value);
  const discoveryGeneration = shallowRef(0);
  const enumerationVersion = shallowRef(0);
  const discoveryPending = shallowRef(false);
  const discoveryStream = shallowRef<MediaStream | null>(null);
  const active = shallowRef<Capture | null>(null);
  const previewUrl = shallowRef<string | null>(null);
  const recordingValue = shallowRef<Recording | null>(null);
  const conversionContext = shallowRef<AudioContext | null>(null);
  const generation = shallowRef(0);
  const completion = shallowRef<{
    generation: number;
    resolve(file: File | null): void;
  } | null>(null);
  const phaseRef = shallowRef<RecordingPhase>('idle');
  const currentScope = shallowRef(inputs.value.scope);
  const currentFormat = shallowRef(inputs.value.format);
  const currentEnabled = shallowRef(enabled.value);
  const enabledVersion = shallowRef(0);
  watchEffect(() => {
    currentScope.value = inputs.value.scope;
  });
  watchEffect(() => {
    currentFormat.value = inputs.value.format;
  });
  watchEffect(() => {
    if (currentEnabled.value !== enabled.value) enabledVersion.value++;
  });
  watchEffect(() => {
    currentEnabled.value = enabled.value;
  });
  const supported = computed(
    () =>
      typeof MediaRecorder !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia),
  );
  function changePhase(value: RecordingPhase) {
    phaseRef.value = value;
    phase.value = value;
  }
  function selectMicrophone(value: string) {
    selectedInput.value = value;
    microphoneId.value = value;
    try {
      if (value) localStorage.setItem(microphonePreference, value);
      else localStorage.removeItem(microphonePreference);
    } catch {}
    window.dispatchEvent(
      new CustomEvent('nod:microphone-change', {
        detail: value,
      }),
    );
  }
  async function refreshMicrophones() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const operation = discoveryGeneration.value;
    const enumeration = ++enumerationVersion.value;
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === 'audioinput',
      );
      if (operation !== discoveryGeneration.value || enumeration !== enumerationVersion.value)
        return;
      microphoneAccess.value = devices.some((device) => Boolean(device.label));
      microphones.value = devices.filter(
        (device) => device.deviceId && device.deviceId !== 'default',
      );
      if (
        selectedInput.value &&
        devices.some((device) => device.deviceId) &&
        !devices.some((device) => device.deviceId === selectedInput.value)
      )
        selectMicrophone('');
      microphoneFailure.value = '';
    } catch {
      if (operation === discoveryGeneration.value && enumeration === enumerationVersion.value)
        microphoneFailure.value = mediaText.microphonesCouldNotBeListedTryAgain;
    }
  }
  function cancelMicrophoneDiscovery() {
    discoveryGeneration.value++;
    discoveryPending.value = false;
    discoveryStream.value?.getTracks().forEach((track) => track.stop());
    discoveryStream.value = null;
    discovering.value = false;
  }
  async function discoverMicrophones() {
    if (discoveryPending.value || !currentEnabled.value) return;
    discoveryPending.value = true;
    const operation = ++discoveryGeneration.value;
    discovering.value = true;
    microphoneFailure.value = '';
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      if (operation !== discoveryGeneration.value || !currentEnabled.value) return;
      discoveryStream.value = stream;
      microphoneAccess.value = true;
      await refreshMicrophones();
    } catch (cause) {
      if (operation === discoveryGeneration.value) microphoneFailure.value = microphoneError(cause);
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      if (operation === discoveryGeneration.value) {
        discoveryPending.value = false;
        discoveryStream.value = null;
        discovering.value = false;
      }
    }
  }
  function release() {
    completion.value?.resolve(null);
    completion.value = null;
    generation.value++;
    if (active.value) discardCapture(active.value);
    active.value = null;
    if (conversionContext.value) void conversionContext.value.close().catch(() => {});
    conversionContext.value = null;
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = null;
    recordingValue.value = null;
  }
  function discard() {
    release();
    changePhase('idle');
    recording.value = null;
    elapsed.value = 0;
    level.value = 0;
    error.value = '';
    notice.value = '';
  }
  function fail(message: string) {
    discard();
    error.value = message;
  }
  async function prepare(format = currentFormat.value) {
    const value = recordingValue.value;
    if (!value) return null;
    if (format !== 'wav' || value.file.type === 'audio/wav') {
      changePhase('preview');
      return value.file;
    }
    const operation = generation.value;
    const account = requestAccountVersion();
    let context: AudioContext | undefined;
    changePhase('finishing');
    error.value = '';
    try {
      context = new AudioContext();
      conversionContext.value = context;
      const file = await waveRecording(value.file, context);
      if (operation !== generation.value || account !== requestAccountVersion()) return null;
      preserveRecordingSource(file, value.file);
      const url = URL.createObjectURL(file);
      URL.revokeObjectURL(value.url);
      previewUrl.value = url;
      recordingValue.value = {
        ...value,
        file,
        url,
      };
      recording.value = recordingValue.value;
      changePhase('preview');
      return file;
    } catch {
      if (operation === generation.value) {
        error.value = mediaText.yourRecordingCouldNotBePreparedSend;
        changePhase('preview');
      }
      return null;
    } finally {
      if (context) void context.close().catch(() => {});
      if (conversionContext.value === context) conversionContext.value = null;
    }
  }
  function stop() {
    const capture = active.value;
    if (!capture || phaseRef.value !== 'recording') return;
    capture.duration = Math.min(performance.now() - capture.started, durationLimit);
    changePhase('finishing');
    elapsed.value = capture.duration;
    level.value = 0;
    try {
      capture.recorder.stop();
      closeInput(capture);
    } catch {
      fail(mediaText.theRecordingCouldNotBeSavedTryRecording);
    }
  }
  async function finish(format = currentFormat.value) {
    const operation = generation.value;
    const account = requestAccountVersion();
    const scope = currentScope.value;
    const activity = enabledVersion.value;
    let file: File | null;
    if (phaseRef.value === 'recording') {
      const finished = new Promise<File | null>((resolve) => {
        completion.value = {
          generation: operation,
          resolve,
        };
      });
      stop();
      file = await finished;
    } else if (phaseRef.value === 'preview') file = await prepare(format);
    else return null;
    return operation === generation.value &&
      account === requestAccountVersion() &&
      scope === currentScope.value &&
      activity === enabledVersion.value &&
      currentEnabled.value
      ? file
      : null;
  }
  async function start() {
    if (!currentEnabled.value) return;
    if (phaseRef.value !== 'idle' && phaseRef.value !== 'preview') return;
    if (!supported.value) {
      error.value = mediaText.thisBrowserCannotRecordAudioTryAnother;
      return;
    }
    const operation = ++generation.value;
    const account = requestAccountVersion();
    const startedScope = currentScope.value;
    error.value = '';
    changePhase('requesting');
    let stream: MediaStream | undefined;
    try {
      const constraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      await refreshMicrophones();
      if (operation !== generation.value || !currentEnabled.value) return;
      const deviceId = selectedInput.value;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...constraints,
            ...(deviceId
              ? {
                  deviceId: {
                    exact: deviceId,
                  },
                }
              : {}),
          },
        });
      } catch (cause) {
        if (
          !deviceId ||
          !(cause instanceof DOMException) ||
          !['NotFoundError', 'OverconstrainedError'].includes(cause.name) ||
          operation !== generation.value ||
          !currentEnabled.value
        )
          throw cause;
        selectMicrophone('');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: constraints,
        });
      }
      if (
        operation !== generation.value ||
        account !== requestAccountVersion() ||
        startedScope !== currentScope.value ||
        !currentEnabled.value
      ) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/webm',
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, {
        ...(mimeType
          ? {
              mimeType,
            }
          : {}),
        audioBitsPerSecond: 128_000,
      });
      const capture: Capture = {
        recorder,
        stream,
        chunks: [],
        bytes: 0,
        started: performance.now(),
        duration: 0,
      };
      active.value = capture;
      recorder.ondataavailable = (event) => {
        if (active.value !== capture || !event.data.size) return;
        capture.bytes += event.data.size;
        if (capture.bytes > byteLimit) {
          fail(mediaText.theRecordingIsTooLargeTryAShorter);
          return;
        }
        capture.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (active.value === capture)
          fail(mediaText.recordingStoppedUnexpectedlyTryRecordingItAgain);
      };
      recorder.onstop = async () => {
        if (active.value !== capture || operation !== generation.value) return;
        if (account !== requestAccountVersion() || startedScope !== currentScope.value) {
          discard();
          return;
        }
        closeInput(capture);
        active.value = null;
        if (!capture.bytes) {
          fail(mediaText.noAudioWasRecordedCheckYourMicrophoneAnd);
          return;
        }
        const type = recorder.mimeType || capture.chunks[0]?.type || mimeType || 'audio/webm';
        const extension = type.includes('mp4')
          ? 'm4a'
          : type.includes('ogg')
            ? 'ogg'
            : type.includes('wav')
              ? 'wav'
              : 'webm';
        const file = new File(capture.chunks, `Voice message.${extension}`, {
          type,
        });
        const url = URL.createObjectURL(file);
        previewUrl.value = url;
        recordingValue.value = {
          file,
          url,
          duration: capture.duration,
        };
        recording.value = recordingValue.value;
        notice.value = capture.notice ?? '';
        let prepared: File | null = file;
        if (currentFormat.value === 'wav') prepared = await prepare();
        else changePhase('preview');
        if (completion.value?.generation === operation) {
          completion.value.resolve(prepared);
          completion.value = null;
        }
      };
      let analyser: AnalyserNode | undefined;
      let samples: Uint8Array<ArrayBuffer> | undefined;
      try {
        capture.context = new AudioContext();
        analyser = capture.context.createAnalyser();
        analyser.fftSize = 256;
        capture.context.createMediaStreamSource(stream).connect(analyser);
        samples = new Uint8Array(analyser.fftSize);
        void capture.context.resume().catch(() => {});
      } catch {}
      recorder.start(250);
      if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
      previewUrl.value = null;
      recordingValue.value = null;
      recording.value = null;
      elapsed.value = 0;
      notice.value = '';
      changePhase('recording');
      void refreshMicrophones();
      for (const track of stream.getAudioTracks()) track.onended = stop;
      capture.timer = window.setInterval(() => {
        if (account !== requestAccountVersion() || startedScope !== currentScope.value) {
          discard();
          return;
        }
        const duration = performance.now() - capture.started;
        elapsed.value = Math.min(duration, durationLimit);
        if (duration >= durationLimit) {
          capture.notice = mediaText.recordingStoppedAt5MinutesListenBeforeSending;
          stop();
          return;
        }
        if (analyser && samples) {
          analyser.getByteTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0);
          level.value = Math.min(1, Math.sqrt(power / samples.length) * 5);
        }
      }, 100);
    } catch (cause) {
      if (stream) for (const track of stream.getTracks()) track.stop();
      if (operation === generation.value) {
        if (active.value) discardCapture(active.value);
        active.value = null;
        changePhase(recordingValue.value ? 'preview' : 'idle');
        error.value = microphoneError(cause);
      }
    }
  }
  onChanges(
    () => [enabled.value],
    () => {
      if (enabled.value) return;
      cancelMicrophoneDiscovery();
      if (phaseRef.value === 'recording') stop();
      else if (phaseRef.value === 'requesting') {
        generation.value++;
        changePhase(recordingValue.value ? 'preview' : 'idle');
      }
    },
  );
  onChanges(
    () => [inputs.value.scope],
    () => {
      discard();
      const leave = () => {
        discard();
        cancelMicrophoneDiscovery();
      };
      const changed = () => void refreshMicrophones();
      const preferenceChanged = (event: Event) => {
        if (
          event.type === 'storage' &&
          (event as StorageEvent).key !== null &&
          (event as StorageEvent).key !== microphonePreference
        )
          return;
        const value =
          event instanceof CustomEvent && typeof event.detail === 'string'
            ? event.detail
            : savedMicrophone();
        selectedInput.value = value;
        microphoneId.value = value;
      };
      navigator.mediaDevices?.addEventListener?.('devicechange', changed);
      window.addEventListener('nod:microphone-change', preferenceChanged);
      window.addEventListener('storage', preferenceChanged);
      window.addEventListener('pagehide', leave);
      return () => {
        cancelMicrophoneDiscovery();
        navigator.mediaDevices?.removeEventListener?.('devicechange', changed);
        window.removeEventListener('nod:microphone-change', preferenceChanged);
        window.removeEventListener('storage', preferenceChanged);
        window.removeEventListener('pagehide', leave);
        release();
      };
    },
  );
  return computed(() => ({
    phase: phase.value,
    recording: recording.value,
    elapsed: elapsed.value,
    level: level.value,
    error: error.value,
    notice: notice.value,
    supported: supported.value,
    microphones: microphones.value,
    microphoneAccess: microphoneAccess.value,
    microphoneId: microphoneId.value,
    discovering: discovering.value,
    microphoneFailure: microphoneFailure.value,
    selectMicrophone,
    refreshMicrophones,
    discoverMicrophones,
    cancelMicrophoneDiscovery,
    start,
    stop,
    finish,
    discard,
    clearError: () => {
      error.value = '';
    },
  }));
}
