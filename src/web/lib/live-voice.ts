import { voiceFile, writePcm } from './recording';

export type Engine = 'google' | 'openai';
export function initialVoice(
  audio: {
    engines?: Engine[];
    speechVoice?: string | null;
    speechReply?: string;
    transcription: boolean;
  },
  choice: string | null,
  microphone: string | null,
) {
  const standard = audio.speechVoice?.startsWith('local:') || audio.speechReply === 'never';
  const engine = choice
    ? audio.engines?.find((id) => id === choice)
    : standard
      ? undefined
      : audio.engines?.[0];
  const listening = engine
    ? microphone !== 'no'
    : microphone === 'yes' && audio.transcription && (!choice || choice === 'standard');
  return { engine, listening };
}

const frameMs = 20;
const maxFrames = 90_000 / frameMs;

function voiced(samples: Float32Array, energy: number) {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i]! < 0 !== samples[i - 1]! < 0) crossings++;
  }
  if (crossings < 3 || crossings > 125) return false;
  let predicted = 0;
  let actual = 0;
  let productSum = 0;
  for (let i = 1; i < samples.length - 1; i++) {
    const adjacent = samples[i - 1]! + samples[i + 1]!;
    predicted += adjacent * adjacent;
    actual += samples[i]! ** 2;
    productSum += samples[i]! * adjacent;
  }
  if (productSum ** 2 > 0.99995 * actual * predicted) return false;
  for (let lag = 32; lag <= 204; lag += 2) {
    let product = 0;
    for (let i = lag; i < samples.length; i += 2) product += samples[i]! * samples[i - lag]!;
    if (2 * product > 0.38 * energy * (1 - lag / samples.length)) return true;
  }
  return false;
}

export function speechDetector(events: {
  start(): void;
  chunk?(offset: number, pcm: Uint8Array): void;
  finish(file: File): void;
  fail(message: string): void;
}) {
  let frames: Float32Array[] = [];
  let streak = 0;
  let talking = false;
  let silence = 0;
  let unvoiced = 0;
  let sent = 0;
  let floor = 0.001;
  return (samples: Float32Array) => {
    let energy = 0;
    for (const v of samples) energy += v * v;
    const rms = Math.sqrt(energy / samples.length);
    const voice = rms > Math.max(0.004, floor * (talking ? 1.7 : 2.6)) && voiced(samples, energy);
    frames.push(samples);
    if (!talking) {
      if (frames.length > 16) frames.shift();
      if (!voice) floor += (Math.min(0.025, rms) - floor) * (rms < floor ? 0.12 : 0.025);
      streak = voice ? streak + 1 : Math.max(0, streak - 1);
      if (streak >= 3) {
        talking = true;
        events.start();
      }
    } else {
      unvoiced = voice ? 0 : unvoiced + 1;
      const ending = unvoiced * frameMs <= 200 && rms > Math.max(0.0005, floor * 1.45);
      silence = voice || ending ? 0 : silence + 1;
      if (frames.length >= maxFrames) {
        events.fail('Speech continued for 90 seconds. Pause between instructions and try again.');
      } else if (silence * frameMs >= (floor > 0.003 ? 400 : 340)) {
        const count = frames.length - silence + 12;
        const phrase = new Float32Array(count * samples.length);
        for (let i = 0; i < count; i++) phrase.set(frames[i]!, i * samples.length);
        sent = 0;
        frames = [];
        unvoiced = silence = streak = 0;
        talking = false;
        events.finish(voiceFile(phrase));
      }
    }
    if (
      events.chunk &&
      talking &&
      silence <= 12 &&
      (sent === 0 || frames.length - sent >= 5 || silence === 12)
    ) {
      const size = samples.length * 2;
      const pcm = new Uint8Array((frames.length - sent) * size);
      const view = new DataView(pcm.buffer);
      for (let i = sent; i < frames.length; i++) writePcm(frames[i]!, view, (i - sent) * size);
      events.chunk(sent * size, pcm);
      sent = frames.length;
    }
    return Math.min(1, 6 * rms);
  };
}
