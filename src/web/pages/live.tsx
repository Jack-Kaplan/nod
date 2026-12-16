import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseClayAvatar } from '../../shared/clay-avatar';
import type { AppState, SubmitMessageResponse } from '../../shared/contracts';
import { useLiveVoice } from '../hooks/use-live-voice';
import { playLiveAudio } from '../lib/live-playback';
import { api, apiStream, errorMessage, post } from '../lib/api';
import { subscribeAppEvents } from '../lib/app-events';
import type { liveDesktop } from '../lib/desktop';
import {
  ArrowUp,
  Check,
  Mic,
  Pause,
  Settings,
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
  streaming?: boolean;
  synthesis?: boolean;
  speechReply?: string;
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

type Foreground = { enabled: boolean; target?: Target; window?: Choice };

export default function LivePanel({ panel, ownerId }: { panel: Panel; ownerId: string }) {
  const consentKey = 'nod.live.voice.' + ownerId;
  const streamKey = 'nod.live.stream.' + ownerId + '.' + (panel.botId ?? 'nod');
  const [realtime, setRealtime] = useState(false);
  const [listening, setListening] = useState(false);
  const [options, setOptions] = useState(false);
  const [manual, setManual] = useState(false);
  const [computer, setComputer] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [state, setState] = useState<AppState>();
  const { botId } = panel;
  const buddy = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'enter' | 'live' | 'exit'>('enter');
  const [targets, setTargets] = useState<Target[]>([]);
  const [target, setTarget] = useState<Target>();
  const [windows, setWindows] = useState<Choice[]>([]);
  const [windowId, setWindowId] = useState('');
  const [mode, setMode] = useState<'guide' | 'act'>('act');
  const [pictures, setPictures] = useState(false);
  const [fast, setFast] = useState(false);
  const [speak, setSpeak] = useState<boolean>();
  const [voiceRequest, setVoiceRequest] = useState(false);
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
  const [speech, setSpeech] = useState<SpeechInfo>();
  const [loading, setLoading] = useState(true);
  const bubble = useRef<HTMLElement>(null);
  const [onLeft, setOnLeft] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [peek, setPeek] = useState(true);
  const toggleMic = useRef(() => {});
  const input = useRef<HTMLInputElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const opening = useRef<Promise<string | undefined> | null>(null);
  const liveTurns = useRef(new Set<string>());
  const speechAbort = useRef<AbortController | null>(null);
  const spokenId = useRef<string | null>(null);

  const bot = state?.bots?.find((item) => item.id === botId);
  const name = bot?.name ?? 'Nod';
  const locked = Boolean(session || pending || stopping || paused);
  const ready = Boolean(
    !loading && state?.configuration.llmReady && (!botId || bot) && (!target || windowId),
  );
  const waiting = progress.status === 'waiting' && progress.waiting === 'approval';
  const working = progress.status === 'running' || progress.status === 'queued';
  const active = locked || listening || preparing;
  const speakByDefault =
    speech?.speechReply === 'always' || (speech?.speechReply !== 'never' && voiceRequest);
  const voice = useLiveVoice({
    enabled: listening && ready && phase !== 'exit',
    suspended: waiting || answering || speaking || options,
    ready() {
      try {
        localStorage.setItem(consentKey, 'yes');
      } catch {}
    },
    realtime,
    prepare: async () => {
      stopSpeech();
      if (stopping || waiting || answering) return;
      if (working || pending) {
        if (!session) return;
        const version = ++generation.current;
        setPaused(true);
        setPending(false);
        setStream(null);
        setProgress((prev) => ({ messages: prev.messages }));
        liveTurns.current.clear();
        try {
          await post(route + 'interrupt', { id: session });
          return version === generation.current ? session : undefined;
        } catch (cause) {
          if (version === generation.current) {
            setError(errorMessage(cause));
            await stop();
          }
          return;
        }
      }
      return ensureSession();
    },
    send,
    fail(reason) {
      setListening(false);
      setError(reason);
    },
  });

  function mute() {
    voice.close();
    setListening(false);
  }

  async function listen() {
    if (listening) {
      mute();
      try {
        localStorage.removeItem(consentKey);
      } catch {}
      return;
    }
    if (!ready || preparing || stopping || waiting) return;
    setOptions(false);
    stopSpeech();
    setError('');
    if (!speech?.transcription) {
      setPreparing(true);
      const version = generation.current;
      try {
        await post('/api/speech/prepare', { inputOnly: true, locale: navigator.language });
        if (version !== generation.current) return;
        setSpeech((prev) => ({ ...prev, transcription: true }));
      } catch (cause) {
        if (version === generation.current) setError(errorMessage(cause));
        return;
      } finally {
        setPreparing(false);
      }
    }
    setListening(true);
  }

  function stopSpeech() {
    speechAbort.current?.abort();
    speechAbort.current = null;
    setSpeaking(false);
  }

  async function arm(enabled: boolean) {
    try {
      setShortcut(await panel.voiceShortcut(enabled));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  toggleMic.current = () => {
    if (!options) void listen();
  };
  useEffect(() => panel.onRecord(() => toggleMic.current()), [panel]);

  useEffect(
    () =>
      panel.onStopped?.(() => {
        generation.current++;
        opening.current = null;
        setPhase('exit');
        stopSpeech();
        mute();
        setPreparing(false);
        setPictures(false);
        setMode('guide');
        setOptions(false);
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

  const avatarReady = Boolean(state) || !loading;
  useLayoutEffect(() => {
    const el = buddy.current;
    if (!el || phase === 'live' || (!avatarReady && phase === 'enter')) return;
    let cancelled = false;
    let animation: Animation | undefined;
    const move = async () => {
      const entering = phase === 'enter';
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        if (entering && (!bot || parseClayAvatar(bot.avatar))) {
          const until = performance.now() + 155;
          const tick = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          while (!cancelled && !el.querySelector('canvas') && performance.now() < until)
            await tick();
          await tick();
          await tick();
          if (cancelled) return;
        }
        const path = await panel.motion(phase);
        if (cancelled) return;
        if (!path) throw new Error('The desktop did not return an avatar position.');
        const { x, y, origin } = path;
        const start = origin ?? { x, y: y + 20 };
        const dx = x - start.x;
        const dy = y - start.y;
        const lift = Math.max(
          0,
          Math.min(72, Math.min(start.y, y) - 40, Math.hypot(dx, dy) * 0.18),
        );
        const frames = Array.from({ length: 41 }, (_, i) => {
          const t = i / 40;
          const progress = t * t * (3 - 2 * t);
          const arc = 4 * progress * (1 - progress);
          const settle = Math.sin(Math.PI * t);
          const px = start.x + dx * progress;
          const py = start.y + dy * progress - lift * arc;
          const size = 1 - (origin ? 0.7 : 0.3) * (1 - progress) ** 2 + 0.09 * settle * progress;
          const tilt = Math.sign(dx) * Math.sin(2 * Math.PI * t) * settle * 9;
          return {
            transform: `translate3d(${px - 48}px,${py - 42}px,0) rotate(${tilt}deg) scale(${size})`,
            opacity: Math.min(1, t * 9),
          };
        });
        animation = el.animate(frames, {
          duration: origin ? (entering ? 510 : 400) : 230,
          easing: entering ? 'cubic-bezier(.22,.36,.54,1)' : 'cubic-bezier(.36,.16,.68,.97)',
          direction: entering ? 'normal' : 'reverse',
          fill: 'both',
        });
        await animation.finished;
      }
      if (cancelled) return;
      if (entering) {
        await panel.motion('land');
        if (!cancelled) setPhase('live');
      } else window.close();
    };
    void move().catch((cause) => {
      if (cancelled) return;
      if (phase === 'exit') window.close();
      else {
        void panel.motion('land').catch(() => {});
        setPhase('live');
        setError(errorMessage(cause));
      }
    });
    return () => {
      cancelled = true;
      animation?.cancel();
    };
  }, [phase, avatarReady, panel, bot]);

  useEffect(() => () => stopSpeech(), []);

  function selectFront(front: Foreground) {
    setComputer(front.enabled);
    if (front.target && front.window) {
      setTarget(front.target);
      setMode(front.target.viewOnly ? 'guide' : 'act');
      setWindows([front.window]);
      setWindowId(front.window.id);
    }
  }

  useEffect(() => {
    let current = true;
    const version = generation.current;
    void Promise.all([
      api<AppState>('/api/state').then((next) => {
        if (current) setState(next);
        return next;
      }),
      api<SpeechInfo>('/api/speech?live=1'),
      api<Foreground>(route + 'foreground').catch((cause) => {
        if (current) setError(errorMessage(cause));
        return { enabled: false };
      }),
    ])
      .then(([next, audio, front]) => {
        if (!current) return;
        setSpeech(audio);
        try {
          setRealtime(Boolean(audio.streaming && localStorage.getItem(streamKey) === 'yes'));
        } catch {}
        selectFront(front);
        if (version === generation.current && audio.transcription && next.configuration.llmReady) {
          try {
            setListening(localStorage.getItem(consentKey) === 'yes');
          } catch {}
        }
      })
      .catch((cause) => {
        if (current) setError(errorMessage(cause));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [consentKey, streamKey]);

  useEffect(() => {
    if (!options || locked || !computer) return;
    let current = true;
    void api<Target[]>(route + 'apps')
      .then((items) => {
        if (current) setTargets(items.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((cause) => {
        if (current) setError(errorMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [options, locked, computer]);

  useEffect(() => {
    if (!options || locked || !target) return;
    let current = true;
    const { pid, bundle } = target;
    void post<Choice[]>(route + 'windows', { pid, bundle })
      .then((items) => {
        if (!current) return;
        setWindows(items);
        setWindowId((selected) =>
          items.some((item) => item.id === selected)
            ? selected
            : items.length === 1
              ? items[0]!.id
              : '',
        );
        if (!items.length) setError('Open a visible window in this app.');
      })
      .catch((cause) => {
        if (current) setError(errorMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [options, locked, target]);

  async function stop(pause = false) {
    const version = ++generation.current;
    stopSpeech();
    setPaused(pause);
    opening.current = null;
    mute();
    setPreparing(false);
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
      setOptions(false);
      setFast(false);
      setSpeak(undefined);
      setVoiceRequest(false);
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
        if (paused) {
          timer = window.setTimeout(pulse, 3500);
          return;
        }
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
  }, [session, refreshPulse, paused]);

  useEffect(() => {
    if (!session || !state) return;
    let refreshTimer: number | undefined;
    const triggerRefresh = () => {
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        setRefreshPulse((value) => value + 1);
      }, 12);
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
    if (
      !speech?.synthesis ||
      !(speak ?? speakByDefault) ||
      !session ||
      paused ||
      voice.talking ||
      pending ||
      working ||
      waiting ||
      progress.status !== 'succeeded' ||
      !progress.replyId
    )
      return;
    if (spokenId.current === progress.replyId) return;
    spokenId.current = progress.replyId;
    stopSpeech();
    const controller = new AbortController();
    speechAbort.current = controller;
    void apiStream(
      route + 'speak',
      {
        method: 'POST',
        body: JSON.stringify({ id: session, messageId: progress.replyId, stream: true }),
        signal: controller.signal,
      },
      (body, signal, type) =>
        playLiveAudio(body, signal ?? controller.signal, type, () => setSpeaking(true)),
    )
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      })
      .finally(() => {
        if (speechAbort.current === controller) {
          speechAbort.current = null;
          setSpeaking(false);
        }
      });
  }, [
    speech?.synthesis,
    speak,
    speakByDefault,
    session,
    paused,
    working,
    waiting,
    progress.status,
    progress.replyId,
    voice.talking,
    pending,
  ]);

  useEffect(() => {
    const element = feed.current;
    if (element && !options) element.scrollTop = element.scrollHeight;
  }, [
    progress.messages?.length,
    progress.approval?.id,
    stream?.text,
    last,
    working,
    expanded,
    options,
  ]);

  useEffect(() => {
    let previous = 0;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return;
      stopSpeech();
      setOptions(false);
      setExpanded(false);
      setPeek(false);
      const now = Date.now();
      if (now - previous < 600) {
        previous = 0;
        void panel.motion('stop').catch(() => window.close());
        return;
      }
      previous = now;
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [shortcut]);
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

  function ensureSession() {
    if (session) return Promise.resolve(session);
    if (opening.current) return opening.current;
    const version = generation.current;
    const threadId = state?.threadId;
    const request = (async () => {
      if (!threadId) return;
      let app = target;
      let chosenWindow = windowId;
      let access = mode;
      if (!app && !manual && computer) {
        const front = await api<Foreground>(route + 'foreground');
        if (version !== generation.current) return;
        if (front.target && front.window) {
          selectFront(front);
          app = front.target;
          chosenWindow = front.window.id;
          access = app.viewOnly ? 'guide' : 'act';
        }
      }
      const liveId = (
        await post<{ id: string }>(route + 'start', {
          panelId: panel.panelId,
          realtime,
          threadId,
          botId,
          ...(app
            ? {
                pid: app.pid,
                bundle: app.bundle,
                window: chosenWindow,
                mode: access,
                pictures,
                pace: fast ? 'fast' : 'follow',
              }
            : { mode: 'talk' }),
        })
      ).id;
      if (version !== generation.current) return;
      setSession(liveId);
      return liveId;
    })();
    opening.current = request;
    const clear = () => {
      if (opening.current === request) opening.current = null;
    };
    void request.then(clear, clear);
    return request;
  }

  async function send(
    file?: File,
    prepared?: string,
    clientMessageId: string = crypto.randomUUID(),
  ) {
    if (
      !state ||
      !ready ||
      pending ||
      stopping ||
      waiting ||
      (!file && (voice.talking || !text.trim()))
    )
      return;
    const version = ++generation.current;
    stopSpeech();
    setPending(true);
    setError('');
    setOptions(false);
    try {
      const { threadId, chatClearedAt } = state;
      const liveId = prepared ?? (await ensureSession());
      if (!liveId || version !== generation.current) return;
      setPaused(false);
      const message = {
        threadId,
        botId,
        liveId,
        chatClearedAt,
        clientMessageId,
        text: file ? '' : text.trim(),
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

      setStream(null);
      setLast(result.messageText || message.text);
      setVoiceRequest(Boolean(file));
      if (!file) setText('');
      setProgress((prev) => ({ ...prev, status: 'queued', waiting: null, approval: null }));
      setRefreshPulse((value) => value + 1);
      if (!file) globalThis.requestAnimationFrame(() => input.current?.focus());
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

  const showSettings = (settings?: 'voice' | 'computer-use' | 'models') => {
    mute();
    void panel.showChat(botId, settings).catch((cause) => setError(errorMessage(cause)));
  };
  const scope = target
    ? [
        target.name,
        windows.find((win) => win.id === windowId)?.title,
        mode === 'guide' ? 'Guide only' : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : !manual && computer && !session
      ? 'Bring an app to the front'
      : 'Voice and text only';

  const first = !loading && !session && !listening && !pending && !paused;
  const reply = stream?.text || (!paused && progress.status !== 'cancelled' && progress.reply);
  const status = loading
    ? 'Opening Live…'
    : preparing
      ? 'Preparing voice…'
      : waiting
        ? 'Review this step'
        : speaking
          ? 'Speaking…'
          : voice.talking
            ? 'Listening…'
            : pending
              ? 'Sending…'
              : stopping
                ? 'Stopping…'
                : working
                  ? steps[progress.step ?? ''] || 'Thinking…'
                  : paused && !listening
                    ? 'Paused'
                    : voice.open
                      ? 'Listening'
                      : listening && !options
                        ? 'Opening mic…'
                        : 'Mic off';
  const warning =
    error ||
    (botId && state && !bot ? 'This bot is unavailable. Open Live from another chat.' : '');
  const details = Boolean(options || expanded || first || waiting || warning);
  const caption =
    !voice.talking && !pending && (stream?.text || (!working && (peek || speaking) && reply));
  const show = phase === 'live' && Boolean(details || caption);
  const expression = waiting
    ? 'asking'
    : warning
      ? 'stuck'
      : pending
        ? 'thinking'
        : working
          ? 'working'
          : reply && peek
            ? 'done'
            : 'idle';
  useEffect(() => {
    if (!reply || loading || working || pending || voice.talking || waiting || speaking) return;
    setPeek(true);
    const timeout = window.setTimeout(
      () => setPeek(false),
      Math.min(18000, 3500 + reply.length * 44),
    );
    return () => window.clearTimeout(timeout);
  }, [loading, working, pending, voice.talking, waiting, speaking, reply]);
  useLayoutEffect(() => {
    if (phase !== 'live') return;
    const el = bubble.current;
    const fit = () => {
      const width = el ? Math.min(424, el.offsetWidth + 136) : 124;
      const height = el ? Math.min(520, el.offsetHeight + (details ? 38 : 59)) : 140;
      void panel
        .shape(width, Math.max(140, height))
        .then(setOnLeft)
        .catch((cause) => setError(errorMessage(cause)));
    };
    fit();
    if (!el) return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [show, details, panel, phase]);
  useEffect(() => {
    if (expanded && !options) input.current?.focus();
  }, [expanded, options]);
  const toggle = () => {
    setOptions(false);
    setExpanded(!expanded);
    setPeek(false);
  };
  return (
    <main
      className="live-panel bot-tone"
      data-left={onLeft || undefined}
      data-phase={phase}
      data-tone={bot ? parseClayAvatar(bot.avatar)?.color : undefined}
      data-analytics-private
    >
      <div className="live-buddy" ref={buddy}>
        <div
          className="live-avatar"
          title={name + ' · Drag to move'}
          style={{ translate: voice.talking ? `0 ${-4 * voice.level}px` : undefined }}
        >
          {bot ? (
            <BotAvatar size="hero" avatar={bot.avatar} name={bot.name} state={expression} />
          ) : (
            <NodAvatar size="hero" state={expression} />
          )}
        </div>
        <div className="live-pill">
          <button
            className="live-meter"
            aria-label={speaking ? 'Stop playback' : 'Show conversation'}
            aria-expanded={expanded}
            title={speaking ? 'Stop playback' : status + ' · Show conversation'}
            onClick={speaking ? stopSpeech : toggle}
          >
            {speaking ? (
              <Pause size={14} />
            ) : voice.open ? (
              <span className="live-wave" aria-hidden="true">
                {[0.35, 0.82, 1, 0.65, 0.32].map((v, i) => (
                  <i key={i} style={{ height: 3 + v * (4 + voice.level * 17) }} />
                ))}
              </span>
            ) : (
              <Mic size={15} />
            )}
          </button>
          <button
            className="live-stop"
            aria-label={active ? 'Stop' : 'Close Nod Live'}
            title={active ? 'Stop' : 'Close Nod Live'}
            onClick={() => {
              mute();
              stopSpeech();
              void panel.motion('stop').catch(() => window.close());
            }}
          >
            {active ? <Square size={11} solid /> : <X size={15} />}
          </button>
        </div>
      </div>
      {show && !details && (
        <aside ref={bubble} className="live-pop live-caption" role="status">
          {caption}
        </aside>
      )}
      {show && details && (
        <aside ref={bubble} className="live-pop">
          <header>
            <div className="live-identity">
              <strong>{name}</strong>
              {(options || waiting) && <span title={scope}>{scope}</span>}
            </div>
            <button
              aria-label="Live options"
              title="Live options"
              aria-pressed={options}
              onClick={() => setOptions(!options)}
            >
              <Settings size={15} />
            </button>
            {expanded && !options && (
              <button aria-label="Hide conversation" onClick={toggle}>
                <X size={15} />
              </button>
            )}
          </header>
          <div className="live-body" ref={feed}>
            {options ? (
              <>
                {!locked && (
                  <>
                    <div className="live-fields">
                      {computer && (
                        <label>
                          App
                          <select
                            value={target?.pid ?? (manual ? '' : 'front')}
                            onChange={(e) => {
                              setManual(e.target.value !== 'front');
                              const app = targets.find((t) => t.pid === Number(e.target.value));
                              setTarget(app);
                              setWindowId('');
                              setWindows([]);
                              setPictures(false);
                              setError('');
                              setMode(app?.viewOnly ? 'guide' : 'act');
                            }}
                          >
                            <option value="front">Front window</option>
                            <option value="">Voice and text only</option>
                            {targets.map((t) => (
                              <option key={t.pid} value={t.pid}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                    {target && (
                      <>
                        <label>
                          Window
                          <select
                            disabled={!windows.length}
                            value={windowId}
                            onChange={(e) => {
                              setWindowId(e.target.value);
                              setPictures(false);
                              setMode(target.viewOnly ? 'guide' : 'act');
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
                      </>
                    )}
                    {!computer && (
                      <button className="live-pause" onClick={() => showSettings('computer-use')}>
                        Set up computer use
                      </button>
                    )}
                  </>
                )}
                {speech?.streaming && (
                  <label className="live-check">
                    <input
                      type="checkbox"
                      checked={realtime}
                      disabled={locked}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setRealtime(enabled);
                        try {
                          if (enabled) localStorage.setItem(streamKey, 'yes');
                          else localStorage.removeItem(streamKey);
                        } catch {}
                      }}
                    />
                    Stream speech to OpenAI as you talk. Extra charges can apply.
                  </label>
                )}
                {speech?.synthesis && (
                  <label className="live-check">
                    <input
                      type="checkbox"
                      checked={speak ?? speech.speechReply !== 'never'}
                      onChange={(e) => {
                        setSpeak(e.target.checked);
                        if (!e.target.checked) stopSpeech();
                      }}
                    />
                    Speak replies
                  </label>
                )}
                {speech?.transcription && (
                  <label className="live-check">
                    <input
                      type="checkbox"
                      checked={shortcut}
                      onChange={(e) => void arm(e.target.checked)}
                    />
                    Mute or unmute with {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} + Shift +
                    Space
                  </label>
                )}
                <p>
                  {locked ? 'Restart Live to change input settings. ' : ''}The mic pauses here. Mute
                  to turn off automatic listening.
                </p>
                <button className="live-pause" onClick={() => showSettings('voice')}>
                  Voice settings
                </button>
              </>
            ) : !loading && !state?.configuration.llmReady ? (
              <button className="live-pause" onClick={() => showSettings('models')}>
                Connect a model
              </button>
            ) : first && !expanded ? (
              <div className="live-welcome">
                <p>
                  Live listens each time you open it. Nearby speech goes to your transcriber. Chat
                  keeps the text. With computer use on, {name} can read the front window and act
                  when you ask.
                  {speech?.synthesis &&
                    (speak ?? speech.speechReply !== 'never') &&
                    ' Live reads replies aloud.'}
                </p>
                <button
                  className="live-start"
                  onClick={() => void listen()}
                  disabled={!ready || preparing || stopping}
                >
                  <Mic size={16} />
                  {preparing ? 'Preparing voice…' : 'Start talking'}
                </button>
                <button className="live-type" onClick={toggle}>
                  Type instead
                </button>
              </div>
            ) : (
              <>
                <div className="live-thread" aria-live="polite">
                  {expanded && (
                    <>
                      {visibleMessages.map((item) => (
                        <div
                          key={item.id}
                          className={item.role === 'user' ? 'live-owner' : 'live-reply'}
                        >
                          {item.text}
                        </div>
                      ))}
                      {showOptimistic && <div className="live-owner">{last}</div>}
                      {stream?.text && (
                        <div className="live-reply live-streaming">{stream.text}</div>
                      )}
                    </>
                  )}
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

                  {expanded &&
                    !waiting &&
                    !stream?.text &&
                    (pending || voice.talking || working || !reply || speaking || paused) && (
                      <div className="live-hint" role="status">
                        {status}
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
            {warning && <p role="alert">{warning}</p>}
          </div>
          {options ? (
            <footer>
              <button
                className="live-start"
                disabled={Boolean(target && !windowId)}
                onClick={() => setOptions(false)}
              >
                Done
              </button>
            </footer>
          ) : (
            expanded &&
            !waiting && (
              <footer>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <input
                    ref={input}
                    type="text"
                    placeholder="Type a message…"
                    disabled={!ready || pending}
                    aria-label="Instruction"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="live-send"
                    aria-label="Send instruction"
                    disabled={!ready || stopping || pending || voice.talking || !text.trim()}
                  >
                    <ArrowUp size={16} />
                  </button>
                </form>
                <div className="live-controls">
                  <button
                    type="button"
                    aria-pressed={listening}
                    disabled={!listening && (!ready || preparing || stopping)}
                    onClick={() => void listen()}
                  >
                    <Mic size={15} />
                    {listening ? 'Mute' : 'Start talking'}
                  </button>
                  <button className="live-chat" onClick={() => showSettings()}>
                    Open chat
                  </button>
                </div>
              </footer>
            )
          )}
        </aside>
      )}
    </main>
  );
}
