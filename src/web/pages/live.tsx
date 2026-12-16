import { useEffect, useRef, useState } from 'react';
import { parseClayAvatar } from '../../shared/clay-avatar';
import type { AppState, SubmitMessageResponse } from '../../shared/contracts';
import { useVoiceRecorder } from '../hooks/use-voice-recorder';
import { api, apiResponse, errorMessage, post } from '../lib/api';
import { subscribeAppEvents } from '../lib/app-events';
import type { liveDesktop } from '../lib/desktop';
import {
  ArrowUp,
  Check,
  Mic,
  Pause,
  RotateCcw,
  ShieldCheck,
  Square,
  X,
} from '../components/common-icons';
import { BotAvatar, NodAvatar } from '../components/bot-avatar';
import '../components/bots.css';
import './live.css';

type Panel = NonNullable<NonNullable<ReturnType<typeof liveDesktop>>['livePanel']>;
type Target = { pid: number; name: string; bundle: string; viewOnly: boolean };
type Choice = { id: string; title: string };
type LiveApproval = {
  id: string;
  messageId: string;
  question: string;
  action: string | null;
  decline: string | null;
};
type LiveMessage = { id: string; role: 'user' | 'assistant'; text: string };
type Progress = {
  turnId?: string | null;
  status?: string | null;
  step?: string;
  reply?: string | null;
  replyId?: string | null;
  waiting?: string | null;
  approval?: LiveApproval | null;
  messages?: LiveMessage[];
};
type SpeechInfo = {
  transcription: boolean;
  synthesis?: boolean;
  transcriptionFormat?: 'wav';
};
const route = '/api/computer-use/live/';
const steps: Record<string, string> = {
  watch: 'Waiting for a change',
  snapshot: 'Reading the window',
  find: 'Finding a control',
  point: 'Showing a control',
  screenshot: 'Looking at the window',
  press: 'Checking a click',
  set_value: 'Checking an edit',
  type: 'Checking text',
  select: 'Checking a choice',
  key: 'Checking a shortcut',
};

export default function LivePanel({ panel }: { panel: Panel }) {
  const [state, setState] = useState<AppState>();
  const [botId, setBotId] = useState(panel.botId);
  const [targets, setTargets] = useState<Target[]>([]);
  const [target, setTarget] = useState<Target>();
  const [windows, setWindows] = useState<Choice[]>([]);
  const [windowId, setWindowId] = useState('');
  const [mode, setMode] = useState<'guide' | 'act'>('guide');
  const [pictures, setPictures] = useState(false);
  const [fast, setFast] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [last, setLast] = useState('');
  const [session, setSession] = useState('');
  const [progress, setProgress] = useState<Progress>({});
  const [stream, setStream] = useState<{ id: string; turnId: string; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [paused, setPaused] = useState(false);
  const [refreshPulse, setRefreshPulse] = useState(0);
  const [shortcut, setShortcut] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [speech, setSpeech] = useState<SpeechInfo>();
  const [loading, setLoading] = useState(true);
  const mic = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const liveTurns = useRef(new Set<string>());
  const preparedFormat = useRef<Promise<'wav' | undefined> | null>(null);
  const speechAbort = useRef<AbortController | null>(null);
  const audioPlayer = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const spokenId = useRef<string | null>(null);
  const lockedRef = useRef(false);
  const sessionRef = useRef('');
  const pendingRef = useRef(false);
  const pausedRef = useRef(false);
  const recorder = useVoiceRecorder(panel.panelId, speech?.transcriptionFormat);
  const bot = state?.bots?.find((item) => item.id === botId);
  const name = bot?.name ?? 'Nod';
  const holding = recorder.phase !== 'idle';
  const recording = recorder.phase === 'recording';
  const locked = Boolean(session || pending || stopping || paused || holding);
  const ready = Boolean(
    !loading && target && windowId && state?.configuration.llmReady && (!botId || bot),
  );
  const waiting = progress.status === 'waiting' && progress.waiting === 'approval';
  const working = progress.status === 'running' || progress.status === 'queued';
  lockedRef.current = locked;
  sessionRef.current = session;
  pendingRef.current = pending;
  pausedRef.current = paused;

  function stopSpeech() {
    speechAbort.current?.abort();
    speechAbort.current = null;
    if (audioPlayer.current) {
      audioPlayer.current.audio.pause();
      audioPlayer.current.audio.src = '';
      URL.revokeObjectURL(audioPlayer.current.url);
      audioPlayer.current = null;
    }
    setSpeaking(false);
  }

  async function arm(enabled: boolean) {
    try {
      setShortcut(await panel.voiceShortcut(enabled));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  function prepareAudio(): Promise<'wav' | undefined> {
    if (preparedFormat.current) return preparedFormat.current;
    const work = api<{ transcription?: boolean; transcriptionFormat?: 'wav' }>(
      '/api/speech/prepare',
      {
        method: 'POST',
        body: JSON.stringify({ inputOnly: true, locale: navigator.language }),
      },
    )
      .then((result) => {
        setSpeech((prev) =>
          prev
            ? {
                ...prev,
                transcription: result.transcription ?? prev.transcription,
                transcriptionFormat: result.transcriptionFormat,
              }
            : prev,
        );
        return result.transcriptionFormat;
      })
      .catch(() => {
        preparedFormat.current = null;
        return speech?.transcriptionFormat;
      });
    preparedFormat.current = work;
    return work;
  }

  useEffect(() => panel.onRecord(() => mic.current?.click()), [panel]);

  useEffect(
    () =>
      panel.onStopped?.(() => {
        generation.current++;
        stopSpeech();
        recorder.discard();
        setPending(false);
        setAnswering(false);
        setStopping(false);
        setPaused(false);
        setSession('');
        setStream(null);
        setShortcut(false);
        liveTurns.current.clear();
        setProgress((prev) => ({ ...prev, status: 'cancelled', approval: null, step: undefined }));
      }),
    [panel],
  );

  useEffect(
    () =>
      panel.onBot?.((nextBot) => {
        if (!lockedRef.current) setBotId(nextBot);
      }),
    [panel],
  );

  useEffect(() => () => stopSpeech(), []);

  useEffect(() => {
    let active = true;
    preparedFormat.current = null;
    setLoading(true);
    setError('');
    setTarget(undefined);
    setTargets([]);
    void Promise.all([
      api<AppState>('/api/state'),
      api<Target[]>(route + 'apps'),
      api<SpeechInfo>('/api/speech'),
    ])
      .then(([nextState, apps, audio]) => {
        if (!active) return;
        setState(nextState);
        setSpeech(audio);
        setTargets(apps.sort((a, b) => a.name.localeCompare(b.name)));
        if (!nextState.configuration.llmReady) setError('Connect a model in Settings first.');
        else if (!apps.length) setError('Open an app and refresh the list.');
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    let active = true;
    setWindows([]);
    setWindowId('');
    if (!target) return;
    const { pid, bundle } = target;
    setError('');
    setMode('guide');
    setPictures(false);
    void post<Choice[]>(route + 'windows', { pid, bundle })
      .then((items) => {
        if (!active) return;
        setWindows(items);
        if (items.length === 1) setWindowId(items[0]!.id);
        if (!items.length) setError('Open a visible window in this app. Then refresh the list.');
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [target]);

  async function stop(pause = false) {
    const version = ++generation.current;
    stopSpeech();
    setPaused(pause);
    recorder.discard();
    setPending(false);
    setAnswering(false);
    setSession('');
    setStream(null);
    setProgress({});
    liveTurns.current.clear();
    if (!pause) {
      setLast('');
      setPictures(false);
      setMode('guide');
      setFast(false);
      setSpeak(false);
      spokenId.current = null;
      if (shortcut) void arm(false);
    }
    setStopping(true);
    try {
      await post(route + 'stop', { panelId: panel.panelId });
      return version === generation.current;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      if (version === generation.current) setStopping(false);
    }
  }

  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: number;
    const pulse = async () => {
      try {
        const next = await api<Progress>(route + 'pulse', {
          method: 'POST',
          body: JSON.stringify({ id: session }),
          signal: AbortSignal.timeout(5000),
        });
        if (!active) return;
        if (next.turnId) liveTurns.current.add(next.turnId);
        setProgress(next);
        if (next.status !== 'running') setStream(null);
        timer = window.setTimeout(
          pulse,
          next.status === 'running' || next.status === 'queued' ? 650 : 3500,
        );
      } catch (cause) {
        if (!active) return;
        setError(errorMessage(cause));
        void stop();
      }
    };
    void pulse();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [session, refreshPulse]);

  useEffect(() => {
    if (!session || !state) return;
    let refreshTimer: number | undefined;
    const triggerRefresh = () => {
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        setRefreshPulse((value) => value + 1);
      }, 60);
    };
    const unsubscribe = subscribeAppEvents(undefined, {
      open: () => triggerRefresh(),
      error: () => {},
      message: (event) => {
        let data: {
          type?: string;
          threadId?: string;
          turnId?: string;
          botId?: string;
          text?: string;
          streamId?: string;
          done?: boolean;
        };
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data.type === 'refresh') {
          triggerRefresh();
          return;
        }
        if (
          data.type === 'delta' &&
          data.threadId === state.threadId &&
          (data.botId ?? undefined) === botId &&
          data.turnId &&
          liveTurns.current.has(data.turnId)
        ) {
          const id = data.streamId || `turn:${data.turnId}`;
          if (data.done) {
            setStream((prev) => (prev?.id === id ? null : prev));
            triggerRefresh();
            return;
          }
          if (!data.text) return;
          setStream((prev) =>
            prev && prev.id === id
              ? { ...prev, text: prev.text + data.text }
              : { id, turnId: data.turnId!, text: data.text! },
          );
        }
      },
    });
    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      unsubscribe();
    };
  }, [session, state?.threadId, botId]);

  useEffect(() => {
    if (!speak || !session || working || waiting || !progress.replyId) return;
    if (spokenId.current === progress.replyId) return;
    spokenId.current = progress.replyId;
    stopSpeech();
    const controller = new AbortController();
    speechAbort.current = controller;
    setSpeaking(true);
    void apiResponse(route + 'speak', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: session, messageId: progress.replyId }),
      signal: controller.signal,
    })
      .then((response) => response.blob())
      .then((blob) => {
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioPlayer.current = { audio, url };
        const clear = () => {
          if (audioPlayer.current?.url === url) {
            URL.revokeObjectURL(url);
            audioPlayer.current = null;
          }
          setSpeaking(false);
        };
        audio.onended = clear;
        audio.onerror = clear;
        return audio.play().catch(clear);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSpeaking(false);
      });
  }, [speak, session, working, waiting, progress.replyId]);

  useEffect(() => {
    const element = feed.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [progress.messages?.length, progress.approval?.id, stream?.text, last, working]);

  useEffect(() => {
    let previous = 0;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return;
      stopSpeech();
      if (recorder.phase !== 'idle') {
        recorder.discard();
        return;
      }
      const now = Date.now();
      if (now - previous < 600) {
        previous = 0;
        if (sessionRef.current || pendingRef.current || pausedRef.current) void stop();
        else window.close();
        return;
      }
      previous = now;
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [recorder.phase]);

  async function record() {
    stopSpeech();
    if (session && working && !(await stop(true))) return;
    void prepareAudio();
    await recorder.start();
  }

  async function answerApproval(approved: boolean) {
    const approval = progress.approval;
    if (!state || !approval || answering || stopping) return;
    setAnswering(true);
    setError('');
    stopSpeech();
    try {
      const result = await post<SubmitMessageResponse>('/api/messages', {
        threadId: state.threadId,
        botId,
        chatClearedAt: state.chatClearedAt,
        clientMessageId: crypto.randomUUID(),
        text: approved ? 'Yes' : 'No',
        replyToMessageId: approval.messageId,
        approvalAnswer: { approvalId: approval.id, approved },
      });
      if (result.turnId) liveTurns.current.add(result.turnId);
      setProgress((prev) => ({ ...prev, status: 'queued', waiting: null, approval: null }));
      setRefreshPulse((value) => value + 1);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setAnswering(false);
    }
  }

  async function send() {
    if (!state || !target || !ready || pending || stopping || waiting || (!holding && !text.trim()))
      return;
    const version = ++generation.current;
    stopSpeech();
    setPending(true);
    setError('');
    try {
      const format = holding ? await prepareAudio() : undefined;
      const file = holding ? await recorder.finish(format) : null;
      if (version !== generation.current || (holding && !file)) return;
      const { threadId, chatClearedAt } = state;
      const { pid, bundle } = target;
      const liveId =
        session ||
        (
          await post<{ id: string }>(route + 'start', {
            panelId: panel.panelId,
            threadId,
            botId,
            pid,
            bundle,
            window: windowId,
            mode,
            pictures,
            pace: fast ? 'fast' : 'follow',
          })
        ).id;
      if (version !== generation.current) return;
      setPaused(false);
      setSession(liveId);
      const message = {
        threadId,
        botId,
        liveId,
        chatClearedAt,
        clientMessageId: crypto.randomUUID(),
        text: text.trim(),
      };
      let result: SubmitMessageResponse;
      if (file) {
        const form = new FormData();
        form.set('message', JSON.stringify(message));
        form.set('file', file);
        result = await api<SubmitMessageResponse>('/api/messages/audio', {
          method: 'POST',
          body: form,
        });
      } else result = await post<SubmitMessageResponse>('/api/messages', message);
      if (version !== generation.current) return;
      if (result.turnId) liveTurns.current.add(result.turnId);
      recorder.discard();
      setStream(null);
      setLast(result.messageText || message.text);
      setText('');
      setProgress((prev) => ({ ...prev, status: 'queued', waiting: null, approval: null }));
      setRefreshPulse((value) => value + 1);
      window.requestAnimationFrame(() => input.current?.focus());
    } catch (cause) {
      if (version === generation.current) setError(errorMessage(cause));
    } finally {
      if (version === generation.current) setPending(false);
    }
  }

  const visibleMessages = (progress.messages ?? []).filter(
    (item) => item.id !== progress.approval?.messageId,
  );
  const showOptimistic =
    Boolean(last) && !visibleMessages.some((item) => item.role === 'user' && item.text === last);
  const status = recording
    ? 'Listening…'
    : recorder.phase === 'requesting'
      ? 'Opening microphone…'
      : pending
        ? 'Sending…'
        : stopping
          ? 'Stopping…'
          : paused
            ? 'Paused'
            : waiting
              ? 'Waiting for your OK'
              : progress.status === 'failed'
                ? 'Step failed'
                : progress.status === 'cancelled'
                  ? 'Stopped'
                  : progress.status === 'queued'
                    ? 'Waiting for the bot'
                    : working
                      ? (steps[progress.step ?? ''] ?? (stream?.text ? 'Responding…' : 'Thinking…'))
                      : speaking
                        ? 'Speaking…'
                        : session
                          ? 'Ready for your next step'
                          : 'Nod Live';

  return (
    <main
      className="live-panel bot-tone"
      data-tone={bot ? parseClayAvatar(bot.avatar)?.color : undefined}
      data-analytics-private
    >
      <header>
        {bot ? (
          <BotAvatar
            size="md"
            avatar={bot.avatar}
            name={bot.name}
            status={working ? 'working' : 'idle'}
          />
        ) : (
          <NodAvatar />
        )}
        <strong role="status">{status}</strong>
        {(locked || holding) && (
          <button className="live-stop" disabled={stopping} onClick={() => void stop()}>
            <Square size={12} solid />
            Stop
          </button>
        )}
        <button aria-label="Close Nod Live" onClick={() => window.close()}>
          <X size={18} />
        </button>
      </header>
      <div className="live-body" ref={feed}>
        {!locked && !loading && (!state?.configuration.llmReady || !targets.length) ? (
          <>
            <b>Set up Nod Live</b>
            <p>Connect a model and turn on Computer use. Open the window you want to work in.</p>
            <button
              className="live-pause"
              onClick={() =>
                void panel
                  .showChat(
                    undefined,
                    state && !state.configuration.llmReady ? 'models' : 'computer-use',
                  )
                  .catch((cause) => setError(errorMessage(cause)))
              }
            >
              Open settings
            </button>
            <button className="live-pause" onClick={() => setRefresh((v) => v + 1)}>
              Refresh apps
            </button>
          </>
        ) : !locked ? (
          <>
            <div className="live-fields">
              <label>
                Bot
                <select value={botId ?? ''} onChange={(e) => setBotId(e.target.value || undefined)}>
                  <option value="">Nod</option>
                  {state?.bots?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                App
                <select
                  disabled={loading}
                  value={target?.pid ?? ''}
                  onChange={(e) =>
                    setTarget(targets.find((item) => item.pid === Number(e.target.value)))
                  }
                >
                  <option value="">{loading ? 'Loading apps…' : 'Choose an app'}</option>
                  {targets.map((item) => (
                    <option key={item.pid} value={item.pid}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                title="Refresh apps"
                aria-label="Refresh apps"
                onClick={() => setRefresh((v) => v + 1)}
              >
                <RotateCcw size={16} />
              </button>
            </div>
            <label>
              Window
              <select
                disabled={!windows.length}
                value={windowId}
                onChange={(e) => {
                  setWindowId(e.target.value);
                  setPictures(false);
                  setMode('guide');
                }}
              >
                <option value="">Choose a window</option>
                {windows.map((item, i) => (
                  <option value={item.id} key={item.id}>
                    {item.title || `Window ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <div className="live-mode">
              <button aria-pressed={mode === 'guide'} onClick={() => setMode('guide')}>
                Guide me
              </button>
              <button
                aria-pressed={mode === 'act'}
                disabled={target?.viewOnly}
                onClick={() => setMode('act')}
              >
                Act for me
              </button>
            </div>
            <p>
              {target?.viewOnly ? 'This app is view-only. ' : ''}
              {mode === 'guide'
                ? `${name} can read and point. You make each change.`
                : `${name} can click, type, and use shortcuts. Trust checks each change.`}
            </p>
            <label className="live-check">
              <input
                type="checkbox"
                checked={pictures}
                onChange={(e) => setPictures(e.target.checked)}
              />
              Allow window pictures
            </label>
            {mode === 'act' && (
              <label className="live-check">
                <input
                  type="checkbox"
                  checked={!fast}
                  onChange={(e) => setFast(!e.target.checked)}
                />
                Highlight controls before input
              </label>
            )}
            {speech?.synthesis && (
              <label className="live-check">
                <input
                  type="checkbox"
                  checked={speak}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSpeak(next);
                    if (!next) stopSpeech();
                  }}
                />
                Speak replies
              </label>
            )}
            <p>
              When you send, your model receives window text
              {pictures ? ' and can request pictures' : ''}. Instructions and replies stay in this
              chat.
            </p>
          </>
        ) : (
          <>
            <div className="live-scope">
              <b>
                {name} in {target?.name}
              </b>
              <span>
                {mode === 'act' ? 'Act' : 'Guide'}
                {pictures ? ' · pictures' : ''}
              </span>
            </div>
            <p className="live-window-title">
              {windows.find((win) => win.id === windowId)?.title || 'Selected window'}
            </p>
            {(session || paused) && (
              <div className="live-toggles">
                {speech?.transcription && recorder.supported && (
                  <label className="live-check">
                    <input
                      type="checkbox"
                      checked={shortcut}
                      onChange={(e) => void arm(e.target.checked)}
                    />
                    {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}⇧Space voice
                  </label>
                )}
                {speech?.synthesis && (
                  <label className="live-check">
                    <input
                      type="checkbox"
                      checked={speak}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setSpeak(next);
                        if (!next) stopSpeech();
                      }}
                    />
                    Speak replies
                  </label>
                )}
              </div>
            )}
            <div className="live-thread" aria-live="polite">
              {visibleMessages.map((item) => (
                <div key={item.id} className={item.role === 'user' ? 'live-owner' : 'live-reply'}>
                  {item.text}
                </div>
              ))}
              {showOptimistic && <div className="live-owner">{last}</div>}
              {stream?.text && <div className="live-reply live-streaming">{stream.text}</div>}
              {progress.approval && (
                <section className="live-approval" aria-label="Approval required">
                  <div className="live-approval-head">
                    <ShieldCheck size={15} />
                    <strong>Approve step</strong>
                  </div>
                  <p>{progress.approval.question}</p>
                  <div className="live-approval-actions">
                    <button
                      type="button"
                      className="live-approve"
                      disabled={answering || stopping}
                      onClick={() => void answerApproval(true)}
                    >
                      <Check size={14} />
                      Approve
                    </button>
                    <button
                      type="button"
                      className="live-decline"
                      disabled={answering || stopping}
                      onClick={() => void answerApproval(false)}
                    >
                      Decline
                    </button>
                  </div>
                </section>
              )}
              {!stream?.text && !progress.approval && (pending || paused || working) && (
                <div className="live-hint">
                  {pending
                    ? 'Sending…'
                    : paused
                      ? 'Take over the window. Send another instruction when you are ready.'
                      : steps[progress.step ?? ''] || 'Working…'}
                </div>
              )}
            </div>
            {working && !pending && (
              <button className="live-pause" onClick={() => void stop(true)}>
                <Pause size={13} />
                Pause and take over
              </button>
            )}
          </>
        )}
        {recorder.notice && <p role="status">{recorder.notice}</p>}
        {(error || recorder.error || (botId && state && !bot)) && (
          <p role="alert">{error || recorder.error || 'Select an available bot.'}</p>
        )}
      </div>
      <footer>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={input}
            rows={2}
            placeholder={
              recording
                ? 'Listening…'
                : waiting
                  ? 'Approve or decline above'
                  : session
                    ? 'Change direction or ask a question'
                    : 'What should I do here?'
            }
            disabled={pending || waiting}
            aria-label="Instruction"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="live-controls">
            <button
              type="button"
              className="live-chat"
              onClick={() =>
                void panel.showChat(botId).catch((cause) => setError(errorMessage(cause)))
              }
            >
              Open chat
            </button>
            {holding && (
              <button type="button" onClick={() => recorder.discard()} disabled={pending}>
                Discard
              </button>
            )}
            {!speech?.transcription && !loading && ready ? (
              <button
                type="button"
                onClick={() =>
                  void panel
                    .showChat(undefined, 'voice')
                    .catch((cause) => setError(errorMessage(cause)))
                }
              >
                Set up voice
              </button>
            ) : (
              <button
                ref={mic}
                type="button"
                aria-label={recording ? 'Send voice instruction' : 'Record instruction'}
                title={
                  speech?.transcription ? 'Record instruction' : 'Set up audio in Settings first'
                }
                disabled={
                  !ready ||
                  stopping ||
                  !speech?.transcription ||
                  !recorder.supported ||
                  pending ||
                  waiting ||
                  (holding && !recording)
                }
                className={recording ? 'live-mic' : ''}
                onClick={() => (recording ? void send() : void record())}
              >
                <Mic size={17} />
                {recording && (
                  <>
                    <meter aria-label="Voice level" value={recorder.level} />
                    {Math.floor(recorder.elapsed / 1000)}s · Send
                  </>
                )}
              </button>
            )}
            <button
              type="submit"
              className="live-send"
              aria-label="Send instruction"
              disabled={!ready || stopping || waiting || pending || (!text.trim() && !holding)}
            >
              <ArrowUp size={17} />
            </button>
          </div>
        </form>
      </footer>
    </main>
  );
}
