import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { setter, useSnapshot, onChanges, onMount, defineView, Change } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { Progress } from '../design/controls';
import type { JSONContent } from '@tiptap/core';
import {
  ArrowUp,
  Paperclip,
  X,
  RotateCcw,
  CornerUpLeft,
  Square,
  Mic,
  LoaderCircle,
  CircleAlert,
} from '../design/icons';
import type { Artifact, Message } from '../../shared/contracts';
import { fileBytes } from '../../shared/files';
import { messageTextLimit, messageTooLongError } from '../../shared/message-limits';
import { api, errorMessage } from '../lib/api';
import { isEditingTarget, shortcutLabel } from '../lib/navigation';
import { Tooltip } from '../design/tooltip';
import { captureAnalytics } from '../lib/analytics';
import {
  createComposerExtensions,
  subscribeTouchKeyboard,
  touchKeyboard,
} from '../lib/composer-editor';
import {
  composerDisplayMarkdown,
  composerMarkdown,
  parseComposerMarkdown,
} from '../lib/composer-markdown';
import { EditorFormatting } from './editor-formatting';
import { Button, Notice } from '../design/ui';
import { ownedArtifactUrl, type ImagePreview } from './attachment-images';
import { FileGlyph } from './attachment-glyph';
import { attachmentKind, fileSize, localPreviewable } from '../lib/attachment-kind';
import { readChatDraft, writeChatDraft } from '../lib/chat-draft';
import { artifactFromPreview, reuseFile } from './file-actions';
import { ownedArtifactUrl as validArtifact } from '../lib/attachment-url';
import { useArtifactDrawer } from './artifact-context';
import { usePageData } from '../hooks/use-page-data';
import { useVoiceRecorder } from '../hooks/use-voice-recorder';
import { MicrophonePicker, VoiceRecorder, VoiceSetup } from './voice-recorder';
import { MessageQuote } from './message';
interface DraftAttachment {
  id: string;
  file?: File;
  state: 'checking' | 'queued' | 'uploading' | 'failed' | 'ready';
  error?: string;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  artifact?: Artifact;
  controller?: AbortController;
}
export interface ComposerHandle {
  focus(): void;
  hasDraft(): boolean;
  clearText(): void;
  prependText(value: string): void;
  upload(files: File[]): void;
}
export type ComposerSendResult =
  | {
      sent: true;
    }
  | {
      sent: false;
      restoreText: boolean;
      restoreRecording?: boolean;
    };
interface ComposerProps {
  active?: boolean;
  name?: string;
  placeholder?: string;
  draftKey?: string;
  privateReply?: boolean;
  restoreReply?(reply: Message['replyTo']): void;
  ready: boolean;
  allowClearWithoutModel?: boolean;
  busy?: boolean;
  text?: string;
  setText?(value: Change<string>): void;
  onEdit?(): void;
  replyTo:
    | (NonNullable<Message['replyTo']> & {
        from?: string;
      })
    | null
    | undefined;
  replyPreviewPending?: boolean;
  retryReplyPreview?(): void;
  clearReply(): void;
  onSend(
    text: string,
    attachments: Artifact[],
    recording?: File,
    displayText?: string,
  ): Promise<ComposerSendResult>;
  onStop?(): void;
  stopping?: boolean;
  requestedAttachment?: {
    id: string;
    artifact: Artifact;
  };
  onAttachmentHandled?(id: string): void;
}
export const Composer = defineView(function Composer(props: ComposerProps, _content, expose) {
  const active = computed(() => props.active ?? true);
  const name = computed(() => props.name ?? 'Nod');
  const allowClearWithoutModel = computed(() => props.allowClearWithoutModel ?? false);
  const busy = computed(() => props.busy ?? false);
  const stopping = computed(() => props.stopping ?? false);
  const replyPreviewPending = computed(() => props.replyPreviewPending ?? false);
  const privateReply = computed(() => props.privateReply ?? false);
  const internalText = shallowRef(props.text ?? '');

  const text = computed(() => (props.text !== undefined ? props.text : internalText.value));
  const setText = (value: Change<string>) => {
    props.onEdit?.();
    if (props.setText) props.setText(value);
    else internalText.value = typeof value === 'function' ? value(internalText.value) : value;
  };
  const ready = computed(
    () =>
      props.ready || (allowClearWithoutModel.value && text.value.trim().toLowerCase() === '/clear'),
  );
  const restored = shallowRef(props.draftKey ? readChatDraft(props.draftKey) : null);
  const restoredOnce = shallowRef(false);
  const attachments = shallowRef<DraftAttachment[]>(
    restored.value?.attachments.map((artifact) => ({
      ...artifact,
      artifact,
      state: 'checking',
    })) ?? [],
  );

  const drawer = useArtifactDrawer();
  const pageData = usePageData<{
    transcription: boolean;
    transcriptionFormat?: 'wav';
    local?: {
      state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
      progress?: number;
    };
    localInput?: {
      state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
      progress?: number;
    };
  }>('/api/speech');
  const recorder = useVoiceRecorder(() => ({
    scope: props.draftKey,
    format: pageData.value.data?.transcriptionFormat,
    enabled: active.value,
  }));
  const showAudioSetup = shallowRef(false);
  const setShowAudioSetup = setter(showAudioSetup);
  const preparingAudio = shallowRef(false);

  const audioSetupError = shallowRef('');

  const heldMicrophoneClick = shallowRef(false);
  const audioSetup = shallowRef<AbortController | null>(null);
  const audioPreparation = shallowRef<Promise<{
    transcriptionFormat?: 'wav';
  }> | null>(null);
  const audioActive = shallowRef(active.value);
  const sendingAudio = shallowRef(false);

  const recordingPress = shallowRef<{
    phase: 'pending' | 'recording';
    source: 'pointer' | 'keyboard';
  } | null>(null);
  const audioSend = shallowRef(false);
  const error = shallowRef('');

  const fileInput = shallowRef<HTMLInputElement | null>(null);
  const sendButton = shallowRef<HTMLButtonElement | null>(null);
  const form = shallowRef<HTMLFormElement | null>(null);
  const mounted = shallowRef(true);
  const attachmentValues = shallowRef<DraftAttachment[]>([]);
  const uploads = shallowRef(new Set<AbortController>());
  const renewal = shallowRef<AbortController | null>(null);
  const uploadQueue = shallowRef(Promise.resolve());
  const previewUrls = shallowRef(new Set<string>());
  const lastText = shallowRef(text.value);
  const lastDocMarkdown = shallowRef<{
    doc: unknown;
    markdown: string;
  } | null>(null);
  const restoringText = shallowRef(false);
  const pendingPrepend = shallowRef<string[]>([]);
  const pendingDraft = shallowRef<(() => void) | null>(null);
  function flushDraft() {
    pendingDraft.value?.();
    pendingDraft.value = null;
  }
  const sends = shallowRef(0);
  const pendingSends = shallowRef(0);
  const unsent = shallowRef<
    Array<{
      sequence: number;
      content: JSONContent;
      attachments: DraftAttachment[];
    }>
  >([]);
  const actions = shallowRef({
    submit: () => {},
    upload: (_files: File[], _method: 'paste') => {},
  });
  const placeholder = computed(() =>
    busy.value
      ? `Send another message to ${name.value}…`
      : (props.placeholder ?? `Message ${name.value}…`),
  );
  const currentPlaceholder = shallowRef(placeholder.value);
  const extensions = computed(() =>
    createComposerExtensions({
      submit: () => actions.value.submit(),
      upload: (files) => actions.value.upload(files, 'paste'),
      placeholder: () => currentPlaceholder.value,
    }),
  );
  const touch = useSnapshot(subscribeTouchKeyboard, touchKeyboard, () => false);
  const editor = useEditor({
    extensions: extensions.value,
    content: parseComposerMarkdown(text.value),
    textDirection: 'auto',
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': `Message ${name.value}`,
        'aria-multiline': 'true',
        'aria-describedby': 'composer-keyboard-hint',
        class: 'composer-editor message-text',
      },
    },
    onUpdate: ({ editor: current }) => {
      const value = composerMarkdown(current.state.doc);
      lastDocMarkdown.value = {
        doc: current.state.doc,
        markdown: value,
      };
      lastText.value = value;
      setText(value);
    },
    onBlur: flushDraft,
  });
  onChanges(
    () => [editor.value, placeholder.value],
    () => {
      if (editor.value && !editor.value.isDestroyed)
        editor.value.view.dispatch(editor.value.state.tr);
    },
  );
  function focus() {
    if (editor.value && !editor.value.isDestroyed)
      editor.value.commands.focus(editor.value.isEmpty ? 'end' : undefined, {
        scrollIntoView: false,
      });
  }
  function restoreFocus() {
    if (document.activeElement === document.body || form.value?.contains(document.activeElement))
      focus();
  }
  expose<ComposerHandle>({
    focus,
    hasDraft: () =>
      Boolean(
        !editor.value ||
        composerMarkdown(editor.value.state.doc).trim() ||
        attachmentValues.value.length ||
        recorder.value.phase !== 'idle' ||
        recorder.value.recording ||
        pendingSends.value ||
        unsent.value.length,
      ),
    clearText: () => {
      lastText.value = '';
      if (editor.value && !editor.value.isDestroyed) editor.value.commands.clearContent(false);
      setText('');
    },
    prependText: (value) => {
      if (!editor.value) {
        pendingPrepend.value.push(value);
        return;
      }
      if (!editor.value.isDestroyed) {
        const currentMarkdown =
          lastDocMarkdown.value?.doc === editor.value.state.doc
            ? lastDocMarkdown.value.markdown
            : composerMarkdown(editor.value.state.doc);
        const content = [
          ...(parseComposerMarkdown(value).content ?? []),
          ...(currentMarkdown ? (editor.value.state.doc.toJSON().content ?? []) : []),
        ];
        if (
          editor.value.commands.setContent({
            type: 'doc',
            content,
          })
        )
          return;
      }
      setText((current) => {
        const next = [value, current].filter(Boolean).join('\n\n');
        lastText.value = next;
        return next;
      });
    },
    upload: (files) => upload(files, 'drop'),
  });
  onChanges(
    () => [editor.value],
    () => {
      if (restoredOnce.value || !editor.value) return;
      restoredOnce.value = true;
      const saved = restored.value;
      attachmentValues.value = attachments.value;
      if (saved) {
        if (!text.value) {
          if (saved.content) {
            try {
              const document = editor.value.schema.nodeFromJSON(saved.content);
              if (composerMarkdown(document) === saved.text) {
                editor.value.commands.setContent(saved.content, {
                  emitUpdate: false,
                });
                lastText.value = saved.text;
                restoringText.value = true;
              }
            } catch {}
          }
          setText(saved.text);
        }
        if (!props.replyTo) props.restoreReply?.(saved.reply);
        if (saved.missing.length)
          error.value = chatText.attachTheseFilesAgainValue(String(saved.missing.join(', ')));
        void renewAttachments(saved.attachments.map((item) => item.id));
      }
      if (pendingPrepend.value.length) {
        const prepended = pendingPrepend.value;
        pendingPrepend.value = [];
        const currentText = saved && !text.value ? saved.text : text.value;
        const next = [...prepended, currentText].filter(Boolean).join('\n\n');
        const existingContent =
          currentText && !editor.value.isEmpty
            ? (editor.value.state.doc.toJSON().content ?? [])
            : currentText
              ? (parseComposerMarkdown(currentText).content ?? [])
              : [];
        const content = [
          ...prepended.flatMap((value) => parseComposerMarkdown(value).content ?? []),
          ...existingContent,
        ];
        editor.value.commands.setContent(
          {
            type: 'doc',
            content,
          },
          {
            emitUpdate: false,
          },
        );
        lastText.value = next;
        restoringText.value = true;
        setText(next);
        editor.value.commands.focus('end');
      }
    },
  );
  onChanges(
    () => [
      props.draftKey,
      text.value,
      props.replyTo,
      attachments.value,
      privateReply.value,
      editor.value,
    ],
    () => {
      if (restoringText.value && !text.value) return;
      const key = props.draftKey;
      if (key && restoredOnce.value) {
        const doc = editor.value?.state.doc;
        const draftText = text.value,
          reply = props.replyTo,
          files = attachments.value,
          isPrivate = privateReply.value;
        pendingDraft.value = () => {
          const currentMarkdown = doc
            ? lastDocMarkdown.value?.doc === doc
              ? lastDocMarkdown.value.markdown
              : composerMarkdown(doc)
            : undefined;
          const content =
            doc && currentMarkdown === draftText && composerDisplayMarkdown(doc) !== draftText
              ? doc.toJSON()
              : undefined;
          writeChatDraft(
            key,
            {
              text: draftText,
              reply: reply,
              attachments: files.flatMap((item) => (item.artifact ? [item.artifact] : [])),
              missing: files.filter((item) => !item.artifact).map((item) => item.name),
              content,
            },
            isPrivate,
          );
        };
        if (!draftText) return flushDraft();
        const timer = window.setTimeout(flushDraft, 400);
        return () => window.clearTimeout(timer);
      }
    },
  );
  onChanges(
    () => [props.draftKey, props.replyTo, attachments.value, privateReply.value, editor.value],
    flushDraft,
  );
  const handledAttachment = shallowRef<string | null>(null);
  onChanges(
    () => [props.requestedAttachment, active.value, editor.value],
    () => {
      if (!props.requestedAttachment || !active.value || !editor.value || !restoredOnce.value)
        return;
      if (handledAttachment.value === props.requestedAttachment.id) return;
      handledAttachment.value = props.requestedAttachment.id;
      props.onAttachmentHandled?.(props.requestedAttachment.id);
      const { artifact } = props.requestedAttachment;
      if (!validArtifact(artifact.url)) return;
      if (
        !attachmentValues.value.some(
          (value) => value.id === artifact.id || value.artifact?.id === artifact.id,
        )
      ) {
        updateAttachments([
          ...attachmentValues.value,
          {
            ...artifact,
            artifact,
            state: 'checking',
          },
        ]);
        void renewAttachments([artifact.id]);
      }
      focus();
    },
  );
  onChanges(
    () => [editor.value, active.value],
    () => {
      const receive = (event: Event) => {
        if (!active.value && window.location.pathname !== '/artifacts') return;
        const item = (event as CustomEvent<ImagePreview>).detail;
        if (!item || !validArtifact(item.url)) return;
        const artifact = artifactFromPreview(item);
        if (
          attachmentValues.value.some(
            (value) => value.id === artifact.id || value.artifact?.id === artifact.id,
          )
        )
          return;
        updateAttachments([
          ...attachmentValues.value,
          {
            ...artifact,
            artifact,
            state: 'checking',
          },
        ]);
        void renewAttachments([artifact.id]);
        focus();
      };
      window.addEventListener('nod:attach-artifact', receive);
      return () => window.removeEventListener('nod:attach-artifact', receive);
    },
  );
  onMount(() => {
    mounted.value = true;
    const refresh = () => void renewAttachments();
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
      else flushDraft();
    };
    const interval = window.setInterval(refresh, 5 * 60 * 1000);
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', visible);
    refresh();
    return () => {
      mounted.value = false;
      renewal.value?.abort();
      renewal.value = null;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', visible);
      flushDraft();
      for (const controller of uploads.value) controller.abort();
      uploads.value.clear();
      audioSetup.value?.abort();
      for (const url of previewUrls.value) URL.revokeObjectURL(url);
      previewUrls.value.clear();
    };
  });
  onChanges(
    () => [active.value],
    () => {
      if (active.value) return;
      audioSetup.value?.abort();
      audioSetup.value = null;
      preparingAudio.value = false;
      setShowAudioSetup(false);
    },
  );
  onChanges(
    () => [active.value, recorder.value.phase],
    () => {
      if (active.value && recorder.value.phase === 'recording') sendButton.value?.focus();
    },
  );
  onChanges(
    () => [
      active.value,
      preparingAudio.value,
      pageData.value.data?.localInput?.state,
      pageData.value.refresh,
      pageData.value.refreshing,
    ],
    () => {
      if (
        !active.value ||
        pageData.value.refreshing ||
        (!preparingAudio.value && pageData.value.data?.localInput?.state !== 'downloading')
      )
        return;
      const timer = window.setTimeout(() => void pageData.value.refresh(), 1000);
      return () => window.clearTimeout(timer);
    },
  );
  onChanges(
    () => [pageData.value.data?.transcription, preparingAudio.value],
    () => {
      if (pageData.value.data?.transcription) {
        audioSetupError.value = '';
        if (!preparingAudio.value) setShowAudioSetup(false);
      }
    },
  );
  onChanges(
    () => [editor.value, text.value],
    () => {
      if (restoringText.value && !text.value) return;
      restoringText.value = false;
      if (editor.value && text.value !== lastText.value) {
        lastText.value = text.value;
        editor.value.commands.setContent(parseComposerMarkdown(text.value), {
          emitUpdate: false,
        });
      }
    },
  );
  function updateAttachments(values: DraftAttachment[]) {
    attachmentValues.value = values;
    attachments.value = values;
  }
  async function renewAttachments(checkIds: string[] = []) {
    if (!mounted.value || (renewal.value && !checkIds.length)) return;
    const checking = new Set(checkIds);
    const requested = new Map(
      attachmentValues.value.flatMap((item) =>
        item.artifact &&
        (item.state === 'ready' || item.state === 'checking' || checking.has(item.id))
          ? [[item.id, item.artifact.id] as const]
          : [],
      ),
    );
    if (!requested.size) return;
    renewal.value?.abort();
    const controller = new AbortController();
    renewal.value = controller;
    updateAttachments(
      attachmentValues.value.map((value) =>
        checking.has(value.id)
          ? {
              ...value,
              state: 'checking',
              error: undefined,
            }
          : value,
      ),
    );
    const current = () =>
      mounted.value && !controller.signal.aborted && renewal.value === controller;
    const included = (item: DraftAttachment) =>
      requested.get(item.id) === item.artifact?.id &&
      (item.state === 'ready' || item.state === 'checking');
    try {
      const ids = [...new Set(requested.values())];
      const available = new Map<string, Artifact>();
      for (let start = 0; start < ids.length && current(); start += 100) {
        const artifacts = await api<Artifact[]>('/api/uploads/renew', {
          method: 'POST',
          body: JSON.stringify({
            ids: ids.slice(start, start + 100),
          }),
          signal: controller.signal,
        });
        for (const artifact of artifacts) available.set(artifact.id, artifact);
      }
      if (current())
        updateAttachments(
          attachmentValues.value.map((value) => {
            if (!included(value)) return value;
            const artifact = available.get(value.artifact!.id);
            return artifact
              ? {
                  ...value,
                  artifact,
                  state: 'ready',
                  error: undefined,
                }
              : {
                  ...value,
                  state: 'failed',
                  error: chatText.anAttachmentIsUnavailable,
                };
          }),
        );
    } catch (cause) {
      if (current())
        updateAttachments(
          attachmentValues.value.map((value) =>
            included(value) && value.state === 'checking'
              ? {
                  ...value,
                  state: 'failed',
                  error: errorMessage(cause),
                }
              : value,
          ),
        );
    } finally {
      if (renewal.value === controller) renewal.value = null;
    }
  }
  function releasePreview(item: DraftAttachment) {
    if (item.previewUrl && previewUrls.value.delete(item.previewUrl))
      URL.revokeObjectURL(item.previewUrl);
  }
  function removeAttachment(item: DraftAttachment) {
    item.controller?.abort();
    if (item.controller) uploads.value.delete(item.controller);
    releasePreview(item);
    updateAttachments(attachmentValues.value.filter((value) => value.id !== item.id));
  }
  async function queueUploads(items: DraftAttachment[]) {
    const send = async () => {
      for (const item of items) {
        const controller = item.controller!;
        if (!mounted.value || controller.signal.aborted) continue;
        updateAttachments(
          attachmentValues.value.map((value) =>
            value.id === item.id
              ? {
                  ...value,
                  state: 'uploading',
                }
              : value,
          ),
        );
        try {
          const body = new FormData();
          if (!item.file) throw new Error(chatText.chooseThisFileAgain);
          body.append('file', item.file);
          const artifact = await api<Artifact>('/api/uploads', {
            method: 'POST',
            body,
            signal: controller.signal,
          });
          if (mounted.value && !controller.signal.aborted)
            updateAttachments(
              attachmentValues.value.map((value) =>
                value.id === item.id
                  ? {
                      ...value,
                      artifact,
                      state: 'ready',
                      controller: undefined,
                    }
                  : value,
              ),
            );
        } catch (cause) {
          if (mounted.value && !controller.signal.aborted)
            updateAttachments(
              attachmentValues.value.map((value) =>
                value.id === item.id
                  ? {
                      ...value,
                      state: 'failed',
                      error: errorMessage(cause),
                      controller: undefined,
                    }
                  : value,
              ),
            );
        } finally {
          uploads.value.delete(controller);
        }
      }
    };
    const queued = uploadQueue.value.then(send);
    uploadQueue.value = queued;
    await queued;
    if (mounted.value) restoreFocus();
  }
  function retryAttachment(item: DraftAttachment) {
    if (attachmentValues.value.find((value) => value.id === item.id)?.state !== 'failed') return;
    if (item.artifact && !item.file) {
      void renewAttachments([item.id]);
      return;
    }
    const controller = new AbortController();
    uploads.value.add(controller);
    const queued: DraftAttachment = {
      ...item,
      state: 'queued',
      error: undefined,
      controller,
    };
    updateAttachments(
      attachmentValues.value.map((value) => (value.id === item.id ? queued : value)),
    );
    void queueUploads([queued]);
  }
  function upload(files: File[], method: 'picker' | 'drop' | 'paste') {
    if (!files.length) return;
    if (fileInput.value) fileInput.value.value = '';
    const rejected = files.filter((file) => file.size > fileBytes);
    error.value = '';
    if (rejected.length) {
      error.value = chatText.valueMustBeValue2MbOrSmaller(
        String(rejected.map((file) => file.name).join(', ')),
        String(fileBytes / 1024 / 1024),
      );
      files = files.filter((file) => file.size <= fileBytes);
      if (!files.length) {
        restoreFocus();
        return;
      }
    }
    const first = files[0];
    captureAnalytics('attachment_added', {
      method,
      kind: first.type.startsWith('image/')
        ? 'image'
        : first.type === 'application/pdf' || /\.pdf$/i.test(first.name)
          ? 'pdf'
          : 'other',
      count: files.length === 1 ? '1' : files.length <= 5 ? '2-5' : '6+',
    });
    const items: DraftAttachment[] = files.map((file) => {
      const controller = new AbortController();
      uploads.value.add(controller);
      let previewUrl: string | undefined;
      if (localPreviewable(file.type, file.name)) {
        try {
          previewUrl = URL.createObjectURL(file);
          previewUrls.value.add(previewUrl);
        } catch {}
      }
      return {
        id: crypto.randomUUID(),
        file,
        state: 'queued',
        name: file.name,
        mimeType: file.type,
        size: file.size,
        controller,
        previewUrl,
      };
    });
    updateAttachments([...attachmentValues.value, ...items]);
    void queueUploads(items);
  }
  function restoreUnsent() {
    const items = unsent.value.splice(0).sort((a, b) => a.sequence - b.sequence);
    if (!items.length || !editor.value || editor.value.isDestroyed || !mounted.value) return;
    editor.value.commands.setContent({
      type: 'doc',
      content: [
        ...items.flatMap((item) => item.content.content ?? []),
        ...(composerMarkdown(editor.value.state.doc)
          ? (editor.value.state.doc.toJSON().content ?? [])
          : []),
      ],
    });
    updateAttachments([...items.flatMap((item) => item.attachments), ...attachmentValues.value]);
    void renewAttachments(
      items.flatMap((item) => item.attachments.map((attachment) => attachment.id)),
    );
    restoreFocus();
  }
  function cancelAudioSetup() {
    audioSetup.value?.abort();
    audioSetup.value = null;
    preparingAudio.value = false;
    setShowAudioSetup(false);
    audioSetupError.value = '';
    void pageData.value.refresh();
  }
  function prepareAudio(): Promise<{
    transcriptionFormat?: 'wav';
  }> {
    if (pageData.value.data?.transcription) return Promise.resolve(pageData.value.data);
    if (audioSetup.value && audioPreparation.value) return audioPreparation.value;
    const controller = new AbortController();
    audioSetup.value = controller;
    preparingAudio.value = true;
    audioSetupError.value = '';
    const pending = (async () => {
      try {
        const result = await api<{
          transcriptionFormat?: 'wav';
        }>('/api/speech/prepare', {
          method: 'POST',
          body: JSON.stringify({
            inputOnly: true,
          }),
          signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        if (!mounted.value || !audioActive.value)
          throw new DOMException(chatText.cancelled, 'AbortError');
        void pageData.value.refresh();
        return result;
      } catch (cause) {
        if (mounted.value && !controller.signal.aborted) {
          audioSetupError.value = errorMessage(cause);
          void pageData.value.refresh();
        }
        throw cause;
      } finally {
        if (audioSetup.value === controller) {
          audioSetup.value = null;
          audioPreparation.value = null;
          if (mounted.value) preparingAudio.value = false;
        }
      }
    })();
    audioPreparation.value = pending;
    return pending;
  }
  onChanges(
    () => [active.value, recorder.value.phase, pageData.value.data?.transcription],
    () => {
      if (active.value && recorder.value.phase === 'recording') void prepareAudio().catch(() => {});
      else if (recorder.value.phase === 'idle') {
        audioSetup.value?.abort();
        audioSetup.value = null;
        preparingAudio.value = false;
      }
    },
  );
  async function submit() {
    if (
      !editor.value ||
      !ready.value ||
      audioSend.value ||
      recorder.value.phase === 'requesting' ||
      recorder.value.phase === 'finishing' ||
      attachmentValues.value.some((item) => item.state !== 'ready')
    )
      return;
    const sentContent = editor.value.state.doc.toJSON();
    const serializedText = composerMarkdown(editor.value.state.doc);
    const sentText = serializedText.trim() ? serializedText : '';
    const renderedText = sentText ? composerDisplayMarkdown(editor.value.state.doc) : '';
    const displayText = renderedText === sentText ? undefined : renderedText;
    const sentAttachments = attachmentValues.value;
    const includesAudio = recorder.value.phase === 'recording' || Boolean(recorder.value.recording);
    if (!sentText && !sentAttachments.length && !includesAudio) return;
    if (sentText.length > messageTextLimit) return;
    if (includesAudio) audioSend.value = true;
    const sequence = ++sends.value;
    pendingSends.value++;
    error.value = '';
    pendingDraft.value = null;
    if (props.draftKey) writeChatDraft(props.draftKey, null);
    editor.value.commands.clearContent();
    updateAttachments([]);
    focus();
    let result: ComposerSendResult = {
      sent: false,
      restoreText: true,
    };
    try {
      let sentRecording: File | undefined;
      if (includesAudio) {
        const captured = await recorder.value.finish();
        if (!captured || !mounted.value || editor.value.isDestroyed) return;
        sendingAudio.value = true;
        const prepared = await prepareAudio();
        if (!mounted.value || !audioActive.value || editor.value.isDestroyed) return;
        const file = await recorder.value.finish(prepared.transcriptionFormat);
        if (!file || !mounted.value || editor.value.isDestroyed) return;
        sentRecording = file;
      }
      result = await props.onSend(
        sentText,
        sentAttachments.map((item) => item.artifact!),
        sentRecording,
        displayText,
      );
    } catch (cause) {
      if (mounted.value && !(cause instanceof DOMException && cause.name === 'AbortError'))
        error.value = errorMessage(cause);
    } finally {
      pendingSends.value--;
      if (includesAudio) {
        audioSend.value = false;
        if (mounted.value) {
          sendingAudio.value = false;
          if (result.sent || result.restoreRecording === false) recorder.value.discard();
        }
      }
      if (result.sent || !result.restoreText)
        for (const item of sentAttachments) releasePreview(item);
      else {
        unsent.value.push({
          sequence,
          content: sentContent,
          attachments: sentAttachments,
        });
        queueMicrotask(restoreUnsent);
      }
      if (mounted.value && !editor.value.isDestroyed) restoreFocus();
    }
  }
  onChanges(
    () => [editor.value, active.value],
    () => {
      if (!active.value) return;
      const drop = (event: DragEvent) => {
        if (
          event.defaultPrevented ||
          !(event.target instanceof Element) ||
          !event.target.closest('.chat-page') ||
          event.target.closest('.artifact-drawer,.private-entry-panel,.browser-handoff')
        )
          return;
        if (event.dataTransfer?.files.length) {
          event.preventDefault();
          upload(Array.from(event.dataTransfer.files), 'drop');
        }
      };
      const over = (event: DragEvent) => {
        if (
          event.target instanceof Element &&
          event.target.closest('.chat-page') &&
          event.dataTransfer?.types.includes('Files')
        )
          event.preventDefault();
      };
      window.addEventListener('drop', drop);
      window.addEventListener('dragover', over);
      return () => {
        window.removeEventListener('drop', drop);
        window.removeEventListener('dragover', over);
      };
    },
  );
  const pendingUploads = computed(
    () => attachments.value.filter((item) => item.state !== 'ready').length,
  );
  const images = computed(() =>
    attachments.value.flatMap((item): ImagePreview[] => {
      const url =
        item.previewUrl ||
        (item.artifact && ownedArtifactUrl(item.artifact.url) ? item.artifact.url : undefined);
      return attachmentKind(item.mimeType, item.name) && url
        ? [
            {
              id: item.id,
              name: item.name,
              size: item.size,
              mimeType: item.mimeType,
              url,
              downloadUrl: item.artifact?.url,
            },
          ]
        : [];
    }),
  );
  const group = computed(() => drawer.value);
  const hasRecording = computed(() => recorder.value.phase !== 'idle');
  const lengthError = computed(() =>
    text.value.length > messageTextLimit ? messageTooLongError : '',
  );
  const showStop = computed(() =>
    Boolean(props.onStop && !text.value.trim() && !attachments.value.length && !hasRecording.value),
  );
  function releaseRecording() {
    const press = recordingPress.value;
    recordingPress.value = null;
    if (press?.phase === 'pending') recorder.value.discard();
    else if (press?.phase === 'recording') recorder.value.stop();
  }
  const preparingSpeech = computed(
    () =>
      !pageData.value.data?.transcription &&
      (preparingAudio.value || pageData.value.data?.localInput?.state === 'downloading'),
  );
  const audioFailure = computed(() => recorder.value.error);
  const canRecord = computed(() => !recorder.value.error);
  async function startRecording(source?: 'pointer' | 'keyboard') {
    error.value = '';
    if (!canRecord.value) {
      setShowAudioSetup(true);
      return;
    }
    const press = source
      ? {
          phase: 'pending' as const,
          source,
        }
      : null;
    recordingPress.value = press;
    await recorder.value.start();
    if (press && recordingPress.value === press)
      recordingPress.value = {
        ...press,
        phase: 'recording',
      };
  }
  function activateMicrophone(source?: 'pointer' | 'keyboard') {
    if (recorder.value.phase === 'recording') recorder.value.stop();
    else void startRecording(source);
  }
  onMount(() => {
    const release = () => releaseRecording();
    const pointer = () => {
      if (recordingPress.value?.source === 'pointer') release();
    };
    const key = (event: KeyboardEvent) => {
      if (
        recordingPress.value?.source === 'keyboard' &&
        (event.key === ' ' || event.key === 'Enter')
      )
        release();
    };
    window.addEventListener('pointerup', pointer);
    window.addEventListener('pointercancel', pointer);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerup', pointer);
      window.removeEventListener('pointercancel', pointer);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', release);
    };
  });
  const mac = computed(() => /Mac|iPhone|iPad/.test(navigator.platform));
  onChanges(
    () => [
      active.value,
      ready.value,
      recorder.value.supported,
      recorder.value.phase,
      sendingAudio.value,
      canRecord.value,
      editor.value,
      mac.value,
    ],
    () => {
      const key = (event: KeyboardEvent) => {
        if (
          !active.value ||
          !ready.value ||
          !recorder.value.supported ||
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.altKey ||
          event.shiftKey ||
          !(/Mac|iPhone|iPad/.test(navigator.platform)
            ? event.metaKey && !event.ctrlKey
            : event.ctrlKey && !event.metaKey) ||
          event.key.toLowerCase() !== 'd' ||
          document.querySelector(
            '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog[open]',
          )
        )
          return;
        const chat = form.value?.closest('.chat-page');
        const targets = [
          event.target,
          document.activeElement,
          ...event.composedPath().filter(isEditingTarget),
        ];
        if (
          !chat ||
          targets.some(
            (target) =>
              target instanceof Element &&
              target !== document.body &&
              target !== document.documentElement &&
              (!chat.contains(target) ||
                target.closest('.artifact-drawer,.private-entry-panel,.browser-handoff') ||
                (isEditingTarget(target) && !editor.value?.view.dom.contains(target))),
          )
        )
          return;
        event.preventDefault();
        if (event.repeat || audioSend.value || sendingAudio.value) return;
        if (recorder.value.phase === 'recording') recorder.value.stop();
        else if (recorder.value.phase === 'idle') void startRecording();
      };
      window.addEventListener('keydown', key);
      return () => window.removeEventListener('keydown', key);
    },
  );
  const recordingPending = computed(
    () => recorder.value.phase === 'requesting' || recorder.value.phase === 'finishing',
  );
  const microphoneDisabled = computed(
    () =>
      !active.value ||
      !ready.value ||
      !recorder.value.supported ||
      recordingPending.value ||
      sendingAudio.value,
  );
  const audioProgress = computed(() =>
    pageData.value.data?.localInput?.progress === undefined
      ? undefined
      : Math.max(0, Math.min(100, Math.round(pageData.value.data.localInput.progress))),
  );
  const microphoneLabel = computed(() =>
    !recorder.value.supported
      ? chatText.thisBrowserCannotRecordAudio
      : audioFailure.value
        ? chatText.audioNeedsAttention
        : recorder.value.phase === 'recording'
          ? chatText.stopAndPreviewRecording
          : recorder.value.phase === 'preview'
            ? chatText.recordAgain
            : recorder.value.phase === 'requesting'
              ? chatText.waitingForMicrophone
              : recorder.value.phase === 'finishing'
                ? chatText.preparingRecording
                : chatText.recordAnAudioMessage,
  );
  const microphoneTitle = computed(
    () =>
      audioFailure.value ||
      (hasRecording.value
        ? microphoneLabel.value
        : canRecord.value && !hasRecording.value
          ? chatText.pressAndHoldToRecordRightClickFor
          : `${microphoneLabel.value}\nRight-click for microphone settings`),
  );
  const sendLabel = computed(() =>
    sendingAudio.value
      ? chatText.sendingAudio
      : hasRecording.value
        ? chatText.sendAudioMessage
        : chatText.sendMessage,
  );
  const sendDisabled = computed(
    () =>
      !ready.value ||
      Boolean(lengthError.value) ||
      pendingUploads.value > 0 ||
      recordingPending.value ||
      sendingAudio.value ||
      (!text.value.trim() && !attachments.value.length && !hasRecording.value),
  );
  function retryAudio() {
    recorder.value.clearError();
    setShowAudioSetup(false);
    void recorder.value.start();
  }
  onChanges(
    () => [images.value, group.value.setDrafts],
    () => {
      group.value.setDrafts(images.value);
      return () => group.value.setDrafts([]);
    },
  );
  return () => {
    audioActive.value = active.value;
    currentPlaceholder.value = placeholder.value;
    actions.value = {
      submit: () => void submit(),
      upload: (files, method) => void upload(files, method),
    };
    function attachmentKey(event: KeyboardEvent) {
      if (
        !active.value ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.shiftKey ||
        !(/Mac|iPhone|iPad/.test(navigator.platform)
          ? event.metaKey && !event.ctrlKey
          : event.ctrlKey && !event.metaKey) ||
        event.key.toLowerCase() !== 'u'
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!hasRecording.value && !event.repeat) fileInput.value?.click();
    }
    return (
      <div class="composer-wrap">
        {(lengthError.value || error.value || audioSetupError.value) && (
          <Notice>{lengthError.value || error.value || audioSetupError.value}</Notice>
        )}
        {props.replyTo && (
          <div class="reply-context composer-reply">
            <CornerUpLeft size={16} />
            {replyPreviewPending.value ? (
              <span role="status">{chatText.checkingReplyAvailability}</span>
            ) : props.retryReplyPreview ? (
              <>
                <span role="status">{chatText.couldntCheckThisReply}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={props.retryReplyPreview}
                  aria-label={chatText.retryReplyAvailability}
                >
                  {commonText.tryAgain}
                </Button>
              </>
            ) : (
              <MessageQuote message={props.replyTo} composing />
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={props.clearReply}
              aria-label={chatText.cancelReply}
              title={chatText.cancelReply}
            >
              <X size={16} />
            </Button>
          </div>
        )}
        <form
          ref={form}
          class={`composer${hasRecording.value ? ' has-recording' : ''}`}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          onKeydownCapture={attachmentKey}
          onKeydown={(event) => {
            if (
              event.key === 'Escape' &&
              !event.defaultPrevented &&
              hasRecording.value &&
              !sendingAudio.value
            ) {
              event.preventDefault();
              recorder.value.discard();
              focus();
            }
          }}
          onDragover={(event) => {
            if (event.dataTransfer!.types.includes('Files')) event.preventDefault();
          }}
          onDropCapture={(event) => {
            if (!event.dataTransfer) return;
            const internal = event.dataTransfer.getData('application/x-nod-artifact');
            if (internal) {
              event.preventDefault();
              event.stopPropagation();
              try {
                const item = JSON.parse(internal);
                if (item && validArtifact(item.url)) reuseFile(item, 'composer');
              } catch {}
              return;
            }
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            event.stopPropagation();
            void upload(Array.from(event.dataTransfer.files), 'drop');
          }}
        >
          {attachments.value.length > 0 && (
            <div
              class="pending-attachments composer-attachments"
              aria-label={chatText.messageAttachments}
            >
              {attachments.value.map((item) => {
                const preview = images.value.some((image) => image.id === item.id);
                const uploading = item.state === 'uploading' || item.state === 'queued';
                const status =
                  item.state === 'checking'
                    ? commonText.checking
                    : item.state === 'uploading'
                      ? chatText.uploading
                      : item.state === 'queued'
                        ? chatText.waiting
                        : item.state === 'failed'
                          ? item.artifact
                            ? chatText.checkFailed
                            : chatText.uploadFailed
                          : item.size < 1024
                            ? `${item.size} B`
                            : fileSize(item.size);
                return (
                  <div
                    class={`composer-file${item.state === 'failed' ? ' is-failed' : ''}`}
                    key={item.id}
                  >
                    <Tooltip
                      content={chatText.attachmentSize(item.name, item.size.toLocaleString())}
                    >
                      <button
                        type="button"
                        class="composer-file-open"
                        disabled={!preview}
                        aria-label={preview ? chatText.openValue(String(item.name)) : item.name}
                        aria-current={drawer.value.selectedId === item.id || undefined}
                        aria-describedby={`attachment-status-${item.id}`}
                        onClick={(event) =>
                          drawer.value.open(
                            item.id,
                            {
                              element: event.currentTarget as HTMLButtonElement,
                              keyboard: event.detail === 0,
                            },
                            'drafts',
                          )
                        }
                      >
                        <FileGlyph name={item.name} mimeType={item.mimeType} />
                        <span class="composer-file-name">{item.name}</span>
                        <Tooltip content={item.error}>
                          <span
                            class="composer-file-status"
                            id={`attachment-status-${item.id}`}
                            role="status"
                          >
                            {status}
                            {item.error && <span class="sr-only">: {item.error}</span>}
                          </span>
                        </Tooltip>
                      </button>
                    </Tooltip>
                    {item.state === 'failed' && (
                      <Tooltip content={item.error}>
                        <button
                          type="button"
                          class="composer-file-retry"
                          onClick={() => retryAttachment(item)}
                          aria-label={chatText.retryValueValue2(
                            String(item.artifact ? 'checking' : 'uploading'),
                            String(item.name),
                          )}
                        >
                          <RotateCcw size={12} />
                          {commonText.retry}
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip content={commonText.removeValue(item.name)}>
                      <button
                        type="button"
                        class="composer-file-remove"
                        onClick={() => removeAttachment(item)}
                        aria-label={commonText.removeValue(String(item.name))}
                      >
                        <X size={14} />
                      </button>
                    </Tooltip>
                    {uploading && (
                      <Progress.Root
                        render={<span />}
                        class={`composer-file-progress${item.state === 'queued' ? ' is-queued' : ''}`}
                        aria-label={`${item.state === 'queued' ? chatText.waitingToUpload : chatText.uploading2} ${item.name}`}
                        value={null}
                      >
                        <span class="composer-file-progress-bar" />
                      </Progress.Root>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <EditorContent editor={editor.value} />
          <EditorFormatting
            editor={editor.value ?? null}
            underlineShortcut={false}
            attachmentKey={attachmentKey}
          />
          <span class="sr-only" id="composer-keyboard-hint">
            {touch.value
              ? chatText.returnForANewLineOrList(
                  String(mac.value ? ', or Command plus Return,' : ''),
                )
              : chatText.enterToSendShiftOrAltPlus}
          </span>
          <div class="composer-tools">
            <div class="composer-left">
              {active.value && hasRecording.value && (
                <VoiceRecorder
                  recorder={recorder.value}
                  sending={sendingAudio.value}
                  preparing={sendingAudio.value && preparingAudio.value}
                  progress={audioProgress.value}
                  onCancel={cancelAudioSetup}
                  onDiscard={() => {
                    cancelAudioSetup();
                    recorder.value.discard();
                    focus();
                  }}
                />
              )}
              <input
                ref={fileInput}
                type="file"
                tabindex={-1}
                multiple
                class="sr-only"
                aria-label={chatText.chooseFiles}
                onChange={(event) =>
                  void upload(
                    Array.from((event.currentTarget as HTMLInputElement).files ?? []),
                    'picker',
                  )
                }
              />
            </div>
            <div class="composer-right">
              {!hasRecording.value && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={commonText.attachFiles}
                  title={chatText.attachFilesOrPasteAnImage}
                  shortcut={shortcutLabel('u', mac.value)}
                  aria-keyshortcuts={mac.value ? chatText.metaU : chatText.controlU}
                  onClick={() => fileInput.value?.click()}
                >
                  <Paperclip size={16} />
                </Button>
              )}
              <MicrophonePicker
                recorder={recorder.value}
                disabled={
                  !active.value || !ready.value || !recorder.value.supported || hasRecording.value
                }
                triggerDisabled={microphoneDisabled.value}
                hint={microphoneTitle.value}
                shortcut={shortcutLabel('d', mac.value)}
                setupOpen={showAudioSetup.value}
                onSetupOpenChange={setShowAudioSetup}
                setup={<VoiceSetup error={recorder.value.error} onRetry={retryAudio} />}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={`record-button${recorder.value.phase === 'recording' ? ' is-recording' : ''}${audioFailure.value ? ' has-error' : ''}`}
                  aria-label={microphoneLabel.value}
                  aria-description={microphoneTitle.value}
                  aria-haspopup={canRecord.value ? 'menu' : 'dialog'}
                  aria-expanded={showAudioSetup.value || undefined}
                  aria-keyshortcuts={`${mac.value ? chatText.metaD : chatText.controlD} Shift+F10 Alt+ArrowDown`}
                  disabled={microphoneDisabled.value}
                  onPointerdown={(event) => {
                    heldMicrophoneClick.value = false;
                    if (
                      event.button !== 0 ||
                      event.ctrlKey ||
                      !canRecord.value ||
                      recorder.value.phase === 'recording'
                    )
                      return;
                    heldMicrophoneClick.value = true;
                    void startRecording('pointer');
                  }}
                  onKeydown={(event) => {
                    if (
                      !event.repeat &&
                      !event.altKey &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      (event.key === ' ' || event.key === 'Enter')
                    ) {
                      event.preventDefault();
                      activateMicrophone('keyboard');
                    }
                  }}
                  onKeyup={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') event.preventDefault();
                  }}
                  onClick={(event) => {
                    if (event.detail && heldMicrophoneClick.value) {
                      heldMicrophoneClick.value = false;
                      return;
                    }
                    activateMicrophone();
                  }}
                >
                  {audioFailure.value ? (
                    <CircleAlert size={18} />
                  ) : recorder.value.phase === 'recording' ? (
                    <Square size={14} solid />
                  ) : recordingPending.value ||
                    (preparingSpeech.value && audioProgress.value === undefined) ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <Mic size={18} />
                  )}
                  {preparingSpeech.value && audioProgress.value !== undefined && (
                    <svg class="record-button-progress" viewBox="0 0 32 32" aria-hidden="true">
                      <circle class="record-button-progress-track" cx="16" cy="16" r="14" />
                      <circle
                        cx="16"
                        cy="16"
                        r="14"
                        pathLength="100"
                        stroke-dasharray={`${audioProgress.value} 100`}
                      />
                    </svg>
                  )}
                </Button>
                <span class="sr-only" role="status">
                  {preparingSpeech.value
                    ? commonText.preparingAudioMessagesValue(
                        String(
                          audioProgress.value === undefined ? '' : ` · ${audioProgress.value}%`,
                        ),
                      )
                    : microphoneLabel.value}
                </span>
              </MicrophonePicker>
              {showStop.value && (
                <span class="stop-slot">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="stop-button"
                    aria-label={chatText.stopAllWork}
                    title={chatText.stopAllWork}
                    disabled={stopping.value}
                    onClick={props.onStop}
                  >
                    <Square size={16} solid />
                  </Button>
                </span>
              )}
              <Button
                elementRef={sendButton}
                type="submit"
                size="icon"
                className={`send-button${hasRecording.value ? ' send-audio-button' : ''}`}
                title={sendDisabled.value ? undefined : sendLabel.value}
                aria-label={sendLabel.value}
                disabled={sendDisabled.value}
              >
                {sendingAudio.value ? (
                  <LoaderCircle size={18} className="spin" />
                ) : (
                  <ArrowUp size={18} />
                )}
              </Button>
            </div>
          </div>
        </form>
      </div>
    );
  };
});
