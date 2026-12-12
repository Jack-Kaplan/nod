import { feedbackText } from '../strings/feedback';
import { onChanges, defineView } from '../lib/view';
import { shallowRef, computed } from 'vue';
import { Extension } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { Plugin } from '@tiptap/pm/state';
import { feedbackLimits } from '../../shared/feedback';
import { createComposerExtensions } from '../lib/composer-editor';
import { composerMarkdown, parseComposerMarkdown } from '../lib/composer-markdown';
import { EditorFormatting } from './editor-formatting';
export interface FeedbackEditorHandle {
  focus(): void;
}
interface FeedbackEditorProps {
  value: string;
  onChange(value: string): void;
  placeholder: string;
  disabled: boolean;
  onSubmit(): void;
  onUpload(files: File[]): void;
}
export const FeedbackEditor = defineView(function FeedbackEditor(
  props: FeedbackEditorProps,
  _content,
  expose,
) {
  const limitReached = shallowRef(false);

  const lastValue = shallowRef(props.value);
  const actions = shallowRef({
    onChange: props.onChange,
    onSubmit: props.onSubmit,
    onUpload: props.onUpload,
    placeholder: props.placeholder,
    disabled: props.disabled,
  });
  const extensions = computed(() => [
    ...createComposerExtensions({
      mode: 'feedback',
      placeholder: () => actions.value.placeholder,
      submit: () => {
        if (!actions.value.disabled) actions.value.onSubmit();
      },
      upload: (files) => {
        if (!actions.value.disabled) actions.value.onUpload(files);
      },
    }),
    Extension.create({
      name: 'feedbackLength',
      addProseMirrorPlugins() {
        const editor = this.editor;
        return [
          new Plugin({
            filterTransaction(transaction) {
              if (!transaction.docChanged || transaction.getMeta('preventUpdate')) return true;
              const length = composerMarkdown(transaction.doc).length;
              const tooLong = length > feedbackLimits.text;
              limitReached.value = tooLong;
              return !tooLong || length < composerMarkdown(editor.state.doc).length;
            },
          }),
        ];
      },
    }),
  ]);
  const editor = useEditor({
    extensions: extensions.value,
    content: parseComposerMarkdown(props.value),
    editable: !props.disabled,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': feedbackText.yourFeedback,
        'aria-multiline': 'true',
        'aria-required': 'true',
        class: 'composer-editor feedback-editor message-text',
      },
      handleDOMEvents: {
        drop(_view, event) {
          if (!event.dataTransfer?.types.includes('Files')) return false;
          event.preventDefault();
          return true;
        },
      },
    },
    onUpdate: ({ editor: current }) => {
      const text = current.isEmpty ? '' : composerMarkdown(current.state.doc);
      lastValue.value = text;
      actions.value.onChange(text);
    },
  });
  expose<FeedbackEditorHandle>({
    focus() {
      if (editor.value && !editor.value.isDestroyed)
        editor.value.commands.focus('end', { scrollIntoView: false });
    },
  });
  onChanges(
    () => [editor.value, props.value],
    () => {
      if (!editor.value) return;
      if (props.value !== lastValue.value) {
        lastValue.value = props.value;
        editor.value.commands.setContent(parseComposerMarkdown(props.value), {
          emitUpdate: false,
        });
      }
      if (editor.value.isEmpty && props.value) {
        lastValue.value = '';
        actions.value.onChange('');
      }
      limitReached.value = composerMarkdown(editor.value.state.doc).length > feedbackLimits.text;
    },
  );
  onChanges(
    () => [editor.value, props.disabled, props.placeholder],
    () => {
      if (!editor.value) return;
      editor.value.setEditable(!props.disabled, false);
      editor.value.view.dom.setAttribute('aria-disabled', String(props.disabled));
      editor.value.view.dispatch(editor.value.state.tr);
    },
  );
  return () => {
    actions.value = {
      onChange: props.onChange,
      onSubmit: props.onSubmit,
      onUpload: props.onUpload,
      placeholder: props.placeholder,
      disabled: props.disabled,
    };
    return (
      <>
        <EditorContent editor={editor.value} />
        <EditorFormatting editor={editor.value ?? null} active={!props.disabled} />
        {limitReached.value && (
          <p class="feedback-length-error" role="alert">
            {feedbackText.feedbackCanContainUpTo12000}
          </p>
        )}
      </>
    );
  };
});
