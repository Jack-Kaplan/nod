const sources = new WeakMap<File, File>();

export function recordingSource(file: File) {
  return sources.get(file) ?? file;
}

export function preserveRecordingSource(file: File, source: File) {
  sources.set(file, recordingSource(source));
}

export const microphonePreference = 'nod.microphone';

export function savedMicrophone() {
  try {
    return localStorage.getItem(microphonePreference) ?? '';
  } catch {
    return '';
  }
}

export function voiceFile(samples: Float32Array, lastModified = Date.now()) {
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
    lastModified,
  });
}

export function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      return 'Allow microphone access in your browser or system settings, then try again.';
    if (error.name === 'NotFoundError') return 'Connect a microphone, then try again.';
    if (error.name === 'NotReadableError')
      return 'Your microphone is unavailable. Check that another app is not using it, then try again.';
  }
  return 'The recording could not start. Check your microphone and try again.';
}
