import { randomUUID } from 'node:crypto';
import { WebSocket } from 'undici';
import type { LiveConnection, LiveEngine, LiveProvider, LiveResult } from '../ports/live.ts';
import type { ProviderUsageEvent } from '../ports/provider-usage.ts';
import { SpeechProviderError } from '../ports/speech.ts';
import type { OpenAIRegion } from '../shared/models.ts';
import { modelErrorText } from './model-error.ts';
import { openAIBaseUrl } from './openai/api.ts';
import { pcm24 } from './openai/live-transcription.ts';

const work = {
  name: 'ask_nod',
  description:
    'Hand the spoken request to Nod to point at a control or do work. Do not supply instructions or arguments.',
  parameters: { type: 'object', properties: {} },
};
type RealtimeEvent = {
  type: string;
  item_id: string;
  response_id: string;
  delta: string;
  transcript: string;
  usage?: Record<string, unknown>;
  error?: { message: string; event_id?: string };
  item?: { id?: string; type?: string };
  response: {
    id: string;
    status: string;
    status_details?: { error?: { message?: string }; reason?: string };
    usage?: Record<string, unknown>;
    output?: {
      type: string;
      name?: string;
      call_id?: string;
      content?: { transcript?: string }[];
    }[];
  };
  usageMetadata?: Record<string, unknown>;
  serverContent?: {
    interimInputTranscription?: { text?: string };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    interrupted?: boolean;
    turnComplete?: boolean;
    modelTurn?: { parts?: { inlineData?: { mimeType?: string; data: string } }[] };
  };
  toolCall?: { functionCalls?: { name: string; id: string }[] };
};
const rates = { google: [0.75, 3, 1, 4.5, 12], openai: [4, 32, 5, 24, 64] };

function metering(
  engine: LiveEngine,
  raw: Record<string, unknown>,
  usage: ProviderUsageEvent,
  recognition?: Record<string, unknown>,
) {
  const count = (n: unknown) =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const google = engine === 'google';
  const detail = (value: unknown, key: string) => {
    if (Array.isArray(value))
      return count(value.find((item) => item?.modality === key)?.tokenCount);
    return count((value as Record<string, unknown> | undefined)?.[key.toLowerCase() + '_tokens']);
  };
  const input = google ? raw.promptTokensDetails : raw.input_token_details;
  const output = google ? raw.responseTokensDetails : raw.output_token_details;
  const incoming = count(google ? raw.promptTokenCount : raw.input_tokens);
  const outgoing = count(google ? raw.responseTokenCount : raw.output_tokens);
  if (!incoming && !outgoing) return;
  usage.inputTokens = incoming;
  usage.outputTokens = outgoing;
  const sound = detail(input, 'AUDIO');
  const images = detail(input, 'IMAGE') + detail(input, 'VIDEO');
  const voice = detail(output, 'AUDIO');
  const cache = google
    ? undefined
    : (input as { cached_tokens_details?: unknown } | undefined)?.cached_tokens_details;
  const cachedSound = Math.min(sound, detail(cache, 'AUDIO'));
  const cachedImages = Math.min(images, detail(cache, 'IMAGE'));
  const text = Math.max(0, incoming - sound - images);
  const cachedText = Math.min(text, detail(cache, 'TEXT'));
  const counts = [
    text - cachedText,
    sound - cachedSound,
    images - cachedImages,
    Math.max(0, outgoing - voice) + count(raw.thoughtsTokenCount),
    voice,
  ];
  const cached = (cachedSound + cachedText) * 0.4 + cachedImages * 0.5;
  const heard = recognition?.seconds;
  const stt = typeof heard === 'number' && Number.isFinite(heard) && heard > 0 ? heard * 75 : 0;
  usage.costUsd =
    (counts.reduce((sum, n, i) => sum + n * rates[engine][i]!, 0) + cached + stt) / 1e6;
  usage.pricing = 'sdk_estimate';
}

export function createLiveProvider(
  id: LiveEngine,
  configured: () => boolean,
  credential: () => Promise<{ key: string; region?: OpenAIRegion } | undefined>,
  open = (url: string, headers: Record<string, string>) => new WebSocket(url, { headers }),
): LiveProvider {
  const google = id === 'google';
  const model = google ? 'gemini-4-live' : 'gpt-realtime-2.1';
  const label = google ? 'Gemini Live' : 'OpenAI Realtime';
  return {
    id,
    configured,
    async connect({ instructions, window, signal, failed }) {
      const auth = await credential();
      signal.throwIfAborted();
      if (!auth?.key) throw new SpeechProviderError(label + ' needs an API key.');
      const socket = google
        ? open(
            'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
            { 'x-goog-api-key': auth.key },
          )
        : open(openAIBaseUrl(auth.region).replace('https:', 'wss:') + '/realtime?model=' + model, {
            Authorization: 'Bearer ' + auth.key,
          });
      socket.binaryType = 'arraybuffer';
      let ready = false;
      let closed = false;
      let leaving = false;
      let rejectTurn: ((error: Error) => void) | undefined;
      let receive: ((event: RealtimeEvent) => void) | undefined;
      const images: string[] = [];
      const send = (event: unknown) => {
        if (closed || socket.readyState !== WebSocket.OPEN)
          throw new SpeechProviderError(label + ' is disconnected.');
        if (socket.bufferedAmount > 4_000_000)
          throw new SpeechProviderError(label + ' cannot send audio fast enough.');
        socket.send(JSON.stringify(event));
      };
      return new Promise<LiveConnection>((resolve, reject) => {
        const timer = setTimeout(() => fail('No session acknowledgement in 12 seconds.'), 12000);
        const close = () => {
          if (closed) return;
          closed = true;
          signal.removeEventListener('abort', close);
          clearTimeout(timer);
          const error = signal.reason ?? new SpeechProviderError(label + ' stopped.');
          reject(error);
          rejectTurn?.(error);
          socket.close();
        };
        const fail = (reason: string) => {
          if (closed) return;
          const error = new SpeechProviderError(
            label + ' failed. ' + modelErrorText(reason, [auth.key]).slice(0, 600),
          );
          reject(error);
          rejectTurn?.(error);
          close();
          if (ready) failed(error);
        };
        signal.addEventListener('abort', close, { once: true });
        const connection: LiveConnection = {
          close,
          frame(jpeg) {
            if (!window) throw new SpeechProviderError('Screen sharing is off.');
            if (google) send({ realtimeInput: { video: { mimeType: 'image/jpeg', data: jpeg } } });
            else {
              const itemId = 'frame_' + randomUUID().replaceAll('-', '').slice(0, 20);
              if (images.length >= 2)
                send({ type: 'conversation.item.delete', item_id: images.shift() });
              send({
                type: 'conversation.item.create',
                item: {
                  id: itemId,
                  type: 'message',
                  role: 'user',
                  content: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,' + jpeg }],
                },
              });
              images.push(itemId);
            }
          },
          async respond(pcm, stop, output, report) {
            stop.throwIfAborted();
            if (receive || closed)
              throw new SpeechProviderError(label + ' cannot start a new response.');
            const start = Date.now();
            const usage: ProviderUsageEvent = {
              id: randomUUID(),
              provider: id,
              category: 'agent',
              operation: 'live_voice',
              model,
              status: 'failed',
              durationMs: 0,
              costUsd: null,
              pricing: 'unavailable',
            };
            let recognition: Record<string, unknown> | undefined;
            let tokens: Record<string, unknown> | undefined;
            let transcript = '',
              preview = '',
              answer = '',
              committed = false,
              complete = false,
              delegate = false,
              spoken = google,
              unheard = false,
              parts = 0;
            const waiting: [string | undefined, string | undefined][] = [];
            const made: string[] = [];
            let itemId: string | undefined, responseId: string | undefined;
            let timeout: ReturnType<typeof setTimeout> | undefined;
            const result = new Promise<LiveResult>((done, refuse) => {
              rejectTurn = refuse;
              const finish = () => {
                if (!complete || !committed || !transcript.trim()) return;
                if (!delegate && !answer.trim()) return fail('The reply had no transcript.');
                done({
                  transcript: transcript.trim(),
                  ...(delegate ? { handoff: true as const } : { answer: answer.trim() }),
                });
              };
              const tidy = (event: object) =>
                send({ event_id: 'tidy_' + randomUUID().replaceAll('-', ''), ...event });
              const settle = () => {
                for (const id of itemId ? [itemId, ...made] : made)
                  tidy({ type: 'conversation.item.delete', item_id: id });
                done({ transcript: '', answer: '' });
              };
              const emit = (audio?: string, delta?: string) => {
                if (stop.aborted || !committed || delegate || unheard) return;
                if (!spoken) return void waiting.push([audio, delta]);
                if (audio) output({ audio });
                if (delta) {
                  answer += delta;
                  if (answer.length > 16000) throw new Error('The reply is too long.');
                  output({ caption: answer });
                }
              };
              const showInput = (text: string) => {
                if (!stop.aborted && text !== preview) {
                  preview = text;
                  output({ heard: text.slice(-512) });
                }
                if (spoken || !text.trim()) return;
                spoken = true;
                for (const [audio, delta] of waiting.splice(0)) emit(audio, delta);
              };
              receive = (event) => {
                if (google) {
                  const content = event.serverContent;
                  if (event.usageMetadata) tokens = event.usageMetadata;
                  if (content?.inputTranscription?.text) {
                    transcript += content.inputTranscription.text;
                    showInput(transcript);
                    if (complete) finish();
                  } else if (content?.interimInputTranscription?.text && !committed) {
                    showInput(content.interimInputTranscription.text);
                  }
                  if (!committed) return;
                  if (content?.interrupted) return fail('The service interrupted this response.');
                  if (event.toolCall) {
                    const calls = event.toolCall.functionCalls;
                    if (!window || calls?.length !== 1 || calls[0].name !== work.name)
                      return fail('Unexpected tool request.');
                    delegate = true;
                    send({
                      toolResponse: {
                        functionResponses: [
                          { name: work.name, id: calls[0].id, response: { status: 'pending' } },
                        ],
                      },
                    });
                  }
                  for (const part of content?.modelTurn?.parts ?? [])
                    if (part.inlineData?.mimeType?.startsWith('audio/pcm'))
                      emit(part.inlineData.data);
                  emit(undefined, content?.outputTranscription?.text);
                  if (content?.turnComplete) {
                    complete = true;
                    finish();
                  }
                  return;
                }
                if (!committed) return;
                switch (event.type) {
                  case 'input_audio_buffer.committed':
                    itemId ??= event.item_id;
                    break;
                  case 'conversation.item.input_audio_transcription.delta':
                    if (itemId && itemId === event.item_id && !transcript && event.delta)
                      showInput(preview + event.delta);
                    break;
                  case 'conversation.item.input_audio_transcription.failed':
                    if (itemId && itemId === event.item_id)
                      return fail(event.error?.message ?? 'Speech recognition failed.');
                    break;
                  case 'conversation.item.input_audio_transcription.completed':
                    if (itemId && itemId === event.item_id) {
                      recognition = event.usage;
                      transcript = event.transcript;
                      if (!transcript?.trim()) {
                        unheard = true;
                        if (complete) return settle();
                        tidy({ type: 'response.cancel' });
                        break;
                      }
                      showInput(transcript);
                      finish();
                    }
                    break;
                  case 'response.created':
                    responseId = event.response.id;
                    break;
                  case 'response.output_item.added':
                    if (responseId && event.response_id === responseId && event.item?.id) {
                      if (event.item.type === 'message' && parts++) emit(undefined, ' ');
                      made.push(event.item.id);
                    }
                    break;
                  case 'response.output_audio.delta':
                    if (responseId && event.response_id === responseId) emit(event.delta);
                    break;
                  case 'response.output_audio_transcript.delta':
                    if (responseId && event.response_id === responseId)
                      emit(undefined, event.delta);
                    break;
                  case 'response.done': {
                    const result = event.response;
                    if (!responseId || result.id !== responseId) return;
                    if (result.usage) tokens = result.usage;
                    if (unheard) return settle();
                    if (result.status !== 'completed')
                      return fail(
                        result.status_details?.error?.message ??
                          result.status_details?.reason ??
                          result.status,
                      );
                    for (const part of result.output ?? []) {
                      if (part.type === 'function_call') {
                        if (!window || part.name !== work.name || delegate)
                          return fail('Unexpected tool request.');
                        delegate = true;
                        made.push('result_' + randomUUID().replaceAll('-', '').slice(0, 20));
                        send({
                          type: 'conversation.item.create',
                          item: {
                            id: made.at(-1),
                            type: 'function_call_output',
                            call_id: part.call_id,
                            output: 'Awaiting the result in Nod.',
                          },
                        });
                      } else if (part.type === 'message' && !answer)
                        answer =
                          part.content?.find((c: { transcript?: string }) => c.transcript)
                            ?.transcript ?? '';
                    }
                    complete = true;
                    finish();
                  }
                }
              };
              void (async () => {
                if (google) send({ realtimeInput: { activityStart: {} } });
                for await (const chunk of pcm) {
                  stop.throwIfAborted();
                  send(
                    google
                      ? {
                          realtimeInput: {
                            audio: {
                              mimeType: 'audio/pcm;rate=16000',
                              data: Buffer.from(chunk).toString('base64'),
                            },
                          },
                        }
                      : { type: 'input_audio_buffer.append', audio: pcm24(chunk) },
                  );
                }
                stop.throwIfAborted();
                committed = true;
                timeout = setTimeout(() => fail('No completed response in 30 seconds.'), 30000);
                if (google) send({ realtimeInput: { activityEnd: {} } });
                else {
                  send({ type: 'input_audio_buffer.commit' });
                  send({ type: 'response.create' });
                }
              })().catch(refuse);
            });
            const abort = () => {
              rejectTurn?.(stop.reason);
              close();
            };
            stop.addEventListener('abort', abort, { once: true });
            try {
              const reply = await result;
              usage.status = 'succeeded';
              return reply;
            } finally {
              stop.removeEventListener('abort', abort);
              clearTimeout(timeout);
              receive = undefined;
              rejectTurn = undefined;
              if (stop.aborted) usage.status = 'cancelled';
              usage.durationMs = Date.now() - start;
              if (tokens) metering(id, tokens, usage, recognition);
              report(usage);
              if (leaving) fail('The provider ended this session.');
            }
          },
        };
        socket.addEventListener('open', () => {
          if (closed) return;
          const tools = window ? [work] : [];
          try {
            send(
              google
                ? {
                    setup: {
                      model: 'models/' + model,
                      systemInstruction: { parts: [{ text: instructions }] },
                      generationConfig: { responseModalities: ['AUDIO'] },
                      realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
                      inputAudioTranscription: {},
                      outputAudioTranscription: {},
                      ...(window ? { tools: [{ functionDeclarations: tools }] } : {}),
                    },
                  }
                : {
                    type: 'session.update',
                    session: {
                      type: 'realtime',
                      instructions,
                      output_modalities: ['audio'],
                      audio: {
                        input: {
                          format: { type: 'audio/pcm', rate: 24000 },
                          turn_detection: null,
                          transcription: { model: 'gpt-transcribe' },
                        },
                        output: { format: { type: 'audio/pcm', rate: 24000 }, voice: 'marin' },
                      },
                      tools: tools.map((tool) => ({ type: 'function', ...tool })),
                    },
                  },
            );
          } catch (error) {
            fail(error instanceof Error ? error.message : 'The session could not start.');
          }
        });
        socket.addEventListener('message', ({ data }) => {
          if (closed) return;
          try {
            const event = JSON.parse(
              typeof data === 'string' ? data : Buffer.from(data).toString(),
            );
            if (event.error?.event_id?.startsWith('tidy_')) return;
            if (event.error && event.type !== 'conversation.item.input_audio_transcription.failed')
              return fail(
                [event.error.code, event.error.status, event.error.type, event.error.message]
                  .filter(Boolean)
                  .join(' '),
              );
            if (event.goAway) {
              if (!receive) return fail('The provider ended this session.');
              leaving = true;
              return;
            }
            if (!ready && (google ? event.setupComplete : event.type === 'session.updated')) {
              clearTimeout(timer);
              ready = true;
              resolve(connection);
            } else receive?.(event);
          } catch (error) {
            fail(
              error instanceof SpeechProviderError
                ? error.message
                : 'The service returned an invalid event.',
            );
          }
        });
        socket.addEventListener('error', (e) =>
          fail(e.message || 'The WebSocket could not connect.'),
        );
        socket.addEventListener('close', (e) =>
          fail('Connection closed with code ' + e.code + ' ' + e.reason),
        );
      });
    },
  };
}
