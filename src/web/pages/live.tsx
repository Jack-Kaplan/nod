import { useEffect, useRef, useState } from 'react';
import type { AppState, SubmitMessageResponse } from '../../shared/contracts';
import { useVoiceRecorder } from '../hooks/use-voice-recorder';
import { api, errorMessage, post } from '../lib/api';
import type { liveDesktop } from '../lib/desktop';
import { ArrowUp, Mic, Square, X, RotateCcw } from '../components/common-icons';
import { BotAvatar, NodAvatar } from '../components/bot-avatar';
import '../components/bots.css';
import './live.css';

type Panel = NonNullable<NonNullable<ReturnType<typeof liveDesktop>>['livePanel']>;
type Target = { pid: number; name: string; bundle: string; viewOnly: boolean };
type Choice = { id: string; title: string };
type Progress = { status?: string; step?: string; reply?: string; waiting?: string };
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
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [last, setLast] = useState('');
  const [session, setSession] = useState('');
  const [progress, setProgress] = useState<Progress>({});
  const [pending, setPending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [paused, setPaused] = useState(false);
  const [refreshPulse, setRefreshPulse] = useState(0);
  const [shortcut, setShortcut] = useState(false);
  const mic = useRef<HTMLButtonElement>(null);
  useEffect(() => panel.onRecord(() => mic.current?.click()), [panel]);
  async function arm(enabled: boolean) {
    try {
      setShortcut(await panel.voiceShortcut(enabled));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  const [refresh, setRefresh] = useState(0);
  const [speech, setSpeech] = useState<{ transcription: boolean; transcriptionFormat?: 'wav' }>();
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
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
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setTarget(undefined);
    setTargets([]);
    void Promise.all([
      api<AppState>('/api/state'),
      api<Target[]>(route + 'apps'),
      api<NonNullable<typeof speech>>('/api/speech'),
    ])
      .then(([state, apps, audio]) => {
        if (!active) return;
        setState(state);
        setSpeech(audio);
        setTargets(apps.sort((a, b) => a.name.localeCompare(b.name)));
        if (!state.configuration.llmReady) setError('Connect a model in Settings first.');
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
    setPaused(pause);
    recorder.discard();
    setPending(false);
    setSession('');
    setProgress({});
    if (!pause) {
      setLast('');
      setPictures(false);
      setMode('guide');
      setFast(false);
      void arm(false);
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
        setProgress(next);
        timer = window.setTimeout(
          pulse,
          next.status === 'running' || next.status === 'queued' ? 600 : 1400,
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
    let previous = 0;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return;
      if (Date.now() - previous < 600) window.close();
      previous = Date.now();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);

  async function record() {
    if (session && working && !(await stop(true))) return;
    await recorder.start();
  }

  async function send() {
    if (!state || !target || !ready || pending || stopping || waiting || (!holding && !text.trim()))
      return;
    const version = ++generation.current;
    setPending(true);
    setError('');
    try {
      const file = holding ? await recorder.finish() : null;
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
      recorder.discard();
      setLast(result.messageText || message.text);
      setText('');
      setProgress({ status: 'queued' });
      setRefreshPulse((value) => value + 1);
      window.requestAnimationFrame(() => input.current?.focus());
    } catch (cause) {
      if (version === generation.current) setError(errorMessage(cause));
    } finally {
      if (version === generation.current) setPending(false);
    }
  }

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
              ? 'Review in chat'
              : progress.status === 'failed'
                ? 'Step failed'
                : progress.status === 'cancelled'
                  ? 'Stopped'
                  : progress.status === 'queued'
                    ? 'Waiting for the bot'
                    : working
                      ? (steps[progress.step ?? ''] ?? 'Working')
                      : session
                        ? 'Ready for your next step'
                        : 'Nod Live';
  return (
    <main className="live-panel" data-analytics-private>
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
      <div className="live-body">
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
                {pictures ? ' with pictures' : ''}
              </span>
            </div>
            <p>{windows.find((win) => win.id === windowId)?.title || 'Selected window'}</p>
            {(session || paused) && speech?.transcription && recorder.supported && (
              <label className="live-check">
                <input
                  type="checkbox"
                  checked={shortcut}
                  onChange={(e) => void arm(e.target.checked)}
                />
                Use {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} + Shift + Space to record and
                send
              </label>
            )}
            {last && <div className="live-owner">{last}</div>}
            <div className="live-reply" aria-live="polite">
              {progress.reply ||
                (pending
                  ? 'Sending…'
                  : paused
                    ? 'Take over the window. Send another instruction when you are ready.'
                    : working
                      ? 'Working…'
                      : '')}
            </div>
            {working && !pending && (
              <button className="live-pause" onClick={() => void stop(true)}>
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
              {waiting ? 'Review in chat' : 'Open chat'}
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
