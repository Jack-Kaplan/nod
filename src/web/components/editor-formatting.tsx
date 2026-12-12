import { chatText } from '../strings/chat';
import { setElement, setter, onChanges, defineView } from '../lib/view';
import { useId, computed, shallowRef } from 'vue';
import { Menu, Toolbar } from '../design/controls';

import type { Editor } from '@tiptap/vue-3';
import { BubbleMenu } from '@tiptap/vue-3/menus';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
  Bold,
  Check,
  ChevronDown,
  Italic,
  Link2,
  List,
  ListOrdered,
  Underline,
  Unlink,
  X,
} from '../design/icons';
import { formatSelectedText } from '../lib/editor-formatting';
import { safeMessageLink } from '../lib/message-links';
import { Tooltip } from '../design/tooltip';
import { isPrimaryModifier, shortcutLabel } from '../lib/navigation';
const styles = [
  ['paragraph', chatText.text, 'T'],
  ['heading1', chatText.heading1, 'H₁'],
  ['heading2', chatText.heading2, 'H₂'],
  ['heading3', chatText.heading3, 'H₃'],
  ['orderedList', chatText.numberedList, ListOrdered],
  ['bulletList', chatText.bulletedList, List],
] as const;
function activeBlock(editor: Editor) {
  if (editor.isActive('bulletList')) return 'bulletList';
  if (editor.isActive('orderedList')) return 'orderedList';
  for (const level of [1, 2, 3])
    if (
      editor.isActive('heading', {
        level,
      })
    )
      return `heading${level}`;
  return editor.isActive('paragraph') && !editor.isActive('taskList') ? 'paragraph' : 'other';
}
function linkHref(value: string) {
  const text = value.trim();
  if (!text) return null;
  return (
    safeMessageLink(
      text.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`,
      window.location.origin,
    )?.href ?? null
  );
}
export function EditorFormatting({
  editor,
  active = true,
  attachmentKey,
  underlineShortcut = true,
}: {
  editor: Editor | null;
  active?: boolean;
  underlineShortcut?: boolean;
  attachmentKey?(event: KeyboardEvent): void;
}) {
  return editor ? (
    <FormattingMenu
      editor={editor}
      active={active}
      underlineShortcut={underlineShortcut}
      attachmentKey={attachmentKey}
    />
  ) : null;
}
const FormattingMenu = defineView(function FormattingMenu(props: {
  editor: Editor;
  active: boolean;
  underlineShortcut: boolean;
  attachmentKey?(event: KeyboardEvent): void;
}) {
  const id = useId();
  const pluginKey = computed(() => `formatting-${id}`);
  const panel = shallowRef<'styles' | 'link' | null>(null);

  const keyboardFocus = shallowRef(false);

  const url = shallowRef('');

  const linkError = shallowRef(false);
  const setLinkError = setter(linkError);
  const dismissed = shallowRef(false);
  const toolbar = shallowRef<HTMLDivElement | null>(null);
  const bar = shallowRef<HTMLDivElement | null>(null);
  const urlInput = shallowRef<HTMLInputElement | null>(null);
  const actions = shallowRef({
    keyDown: (_event: KeyboardEvent): boolean => false,
    escape: () => {},
  });
  const state = computed(() => ({
    block: activeBlock(props.editor),
    bold: props.editor.isActive('bold'),
    italic: props.editor.isActive('italic'),
    underline: props.editor.isActive('underline'),
    link: props.editor.isActive('link'),
  }));
  const options = computed(() => ({
    placement: 'top' as const,
    strategy: 'fixed' as const,
    offset: 9,
    flip: {
      padding: 12,
    },
    shift: {
      padding: 12,
    },
    scrollTarget: props.editor.view.dom,
    onHide: () => {
      panel.value = null;
    },
  }));
  const appendTo = () =>
    props.editor.view.dom.closest<HTMLElement>('[role="dialog"],[role="alertdialog"]') ??
    document.body;
  const shouldShow = ({ element }: { element: HTMLElement }) => {
    const { doc, selection } = props.editor.state;
    return (
      props.active &&
      props.editor.isEditable &&
      !dismissed.value &&
      !selection.empty &&
      !!doc.textBetween(selection.from, selection.to).trim() &&
      (props.editor.isFocused || element.contains(document.activeElement))
    );
  };
  function reveal() {
    props.editor.view.dispatch(props.editor.state.tr.setMeta(pluginKey.value, 'show'));
    props.editor.view.dispatch(props.editor.state.tr.setMeta(pluginKey.value, 'updatePosition'));
  }
  function menuVisible() {
    return toolbar.value?.isConnected && toolbar.value.style.visibility === 'visible';
  }
  function closePanel() {
    panel.value = null;
    props.editor.commands.focus(undefined, {
      scrollIntoView: false,
    });
  }
  function dismiss() {
    dismissed.value = true;
    panel.value = null;
    props.editor.view.focus();
    props.editor.view.dispatch(props.editor.state.tr.setMeta(pluginKey.value, 'hide'));
  }
  function openLink() {
    url.value = props.editor.getAttributes('link').href ?? '';
    setLinkError(false);
    dismissed.value = false;
    reveal();
    panel.value = 'link';
  }
  function applyLink() {
    const href = linkHref(url.value);
    if (!href) return setLinkError(true);
    props.editor
      .chain()
      .focus()
      .extendMarkRange('link')
      .unsetMark('rawPaste')
      .setLink({
        href,
      })
      .run();
    closePanel();
  }
  function applyStyle(value: (typeof styles)[number][0]) {
    if (state.value.block !== value) {
      let chain = props.editor.chain().focus();
      if (value === 'bulletList') chain.toggleBulletList().run();
      else if (value === 'orderedList') chain.toggleOrderedList().run();
      else {
        if (props.editor.isActive('bulletList')) chain = chain.toggleBulletList();
        else if (props.editor.isActive('orderedList')) chain = chain.toggleOrderedList();
        else if (props.editor.isActive('taskList')) chain = chain.toggleTaskList();
        chain
          .command(
            value === 'paragraph'
              ? formatSelectedText('paragraph')
              : formatSelectedText('heading', {
                  level: Number(value.at(-1)),
                }),
          )
          .run();
      }
    }
    closePanel();
  }
  onChanges(
    () => [props.editor, pluginKey.value],
    () => {
      const key = new PluginKey(`${pluginKey.value}-keys`);
      props.editor.registerPlugin(
        new Plugin({
          key,
          props: {
            handleKeyDown: (_view, event) => actions.value.keyDown(event),
          },
        }),
        (plugin, plugins) => [plugin, ...plugins],
      );
      const select = () => {
        dismissed.value = false;
      };
      const reposition = (event: Event) => {
        if (event.target !== props.editor.view.dom && menuVisible())
          props.editor.view.dispatch(
            props.editor.state.tr.setMeta(pluginKey.value, 'updatePosition'),
          );
      };
      const outside = (event: Event) => {
        if (
          menuVisible() &&
          event.target instanceof Node &&
          !props.editor.view.dom.contains(event.target) &&
          !toolbar.value?.contains(event.target)
        )
          props.editor.view.dispatch(props.editor.state.tr.setMeta(pluginKey.value, 'hide'));
      };
      const escape = (event: KeyboardEvent) => {
        if (
          event.key === 'Escape' &&
          menuVisible() &&
          event.target instanceof Node &&
          (props.editor.view.dom.contains(event.target) || toolbar.value?.contains(event.target))
        ) {
          event.preventDefault();
          event.stopPropagation();
          actions.value.escape();
        }
      };
      props.editor.on('selectionUpdate', select);
      window.addEventListener('keydown', escape, true);
      document.addEventListener('scroll', reposition, true);
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('focusin', outside, true);
      return () => {
        props.editor.off('selectionUpdate', select);
        window.removeEventListener('keydown', escape, true);
        document.removeEventListener('scroll', reposition, true);
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('focusin', outside, true);
        if (!props.editor.isDestroyed) props.editor.unregisterPlugin(key);
      };
    },
  );
  onChanges(
    () => [props.active, props.editor, pluginKey.value],
    () => {
      if (!props.active)
        props.editor.view.dispatch(props.editor.state.tr.setMeta(pluginKey.value, 'hide'));
    },
  );
  onChanges(
    () => [panel.value, props.editor, pluginKey.value],
    () => {
      if (panel.value === 'link') urlInput.value?.focus();
      const frame = requestAnimationFrame(() => {
        if (!props.editor.isDestroyed)
          props.editor.view.dispatch(
            props.editor.state.tr.setMeta(pluginKey.value, 'updatePosition'),
          );
      });
      return () => cancelAnimationFrame(frame);
    },
  );
  return () => {
    actions.value.keyDown = (event) => {
      if (
        !props.active ||
        !props.editor.isEditable ||
        event.defaultPrevented ||
        event.isComposing ||
        props.editor.view.composing ||
        event.keyCode === 229
      )
        return false;
      const { doc, selection } = props.editor.state;
      if (selection.empty || !doc.textBetween(selection.from, selection.to).trim()) return false;
      if (
        isPrimaryModifier(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        openLink();
        return true;
      }
      if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !dismissed.value
      ) {
        event.preventDefault();
        reveal();
        toolbar.value?.querySelector('button')?.focus();
        return true;
      }
      if (event.key === 'Escape' && menuVisible()) {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        return true;
      }
      return false;
    };
    actions.value.escape = () => {
      panel.value ? closePanel() : dismiss();
    };
    function menuKeyDown(event: KeyboardEvent) {
      props.attachmentKey?.(event);
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (
        !(event.target instanceof HTMLInputElement) &&
        isPrimaryModifier(event) &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const command = {
          b: 'toggleBold',
          i: 'toggleItalic',
          u: 'toggleUnderline',
        }[event.key.toLowerCase()] as 'toggleBold' | 'toggleItalic' | 'toggleUnderline' | undefined;
        if (command) {
          event.preventDefault();
          event.stopPropagation();
          props.editor.chain().focus()[command]().run();
          return;
        }
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        panel.value ? closePanel() : dismiss();
      } else if (
        panel.value === 'link' &&
        event.key === 'Enter' &&
        event.target === urlInput.value
      ) {
        event.preventDefault();
        event.stopPropagation();
        applyLink();
      } else if (event.key === 'Tab') {
        const controls = [
          ...(toolbar.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input') ?? []),
        ];
        if (
          panel.value !== 'link' ||
          document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))
        ) {
          event.preventDefault();
          closePanel();
        }
      } else if (
        panel.value === 'styles' &&
        ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
      )
        keyboardFocus.value = true;
    }
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    return (
      <BubbleMenu
        editor={props.editor}
        pluginKey={pluginKey.value}
        ref={(node) => setElement(toolbar, node)}
        appendTo={appendTo}
        shouldShow={shouldShow}
        updateDelay={300}
        options={options.value}
        class="editor-formatting"
        onKeydown={(event: KeyboardEvent) => menuKeyDown(event)}
      >
        {panel.value === 'link' ? (
          <div class="editor-link-panel">
            <Link2 size={16} />
            <input
              ref={urlInput}
              type="text"
              aria-label={chatText.linkUrl}
              placeholder={chatText.typeOrPasteALink}
              value={url.value}
              onInput={(event) => {
                url.value = (event.currentTarget as HTMLInputElement).value;
                setLinkError(false);
              }}
              aria-invalid={linkError.value}
              aria-describedby={linkError.value ? `${id}-link-error` : undefined}
            />
            {state.value.link && (
              <button
                type="button"
                class="editor-format-tool"
                aria-label={chatText.removeLink}
                onClick={() => {
                  props.editor.chain().focus().extendMarkRange('link').unsetLink().run();
                  closePanel();
                }}
              >
                <Unlink size={16} />
              </button>
            )}
            <button
              type="button"
              class="editor-apply-link"
              aria-label={chatText.applyLink}
              disabled={!url.value.trim()}
              onClick={applyLink}
            >
              <Check size={16} />
            </button>
            <button
              type="button"
              class="editor-format-tool"
              aria-label={chatText.cancelLink}
              onClick={closePanel}
            >
              <X size={15} />
            </button>
            {linkError.value && (
              <div id={`${id}-link-error`} class="editor-link-error" role="alert">
                {chatText.enterAValidWebsiteLink}
              </div>
            )}
          </div>
        ) : (
          <Toolbar.Root
            elementRef={bar}
            class="editor-format-bar"
            aria-label={chatText.textFormatting}
          >
            <Tooltip content={chatText.link} shortcut={shortcutLabel('k', mac)}>
              <Toolbar.Button
                class="editor-format-tool"
                aria-label={chatText.link}
                aria-pressed={state.value.link}
                onMousedown={(event) => event.preventDefault()}
                onClick={openLink}
              >
                <Link2 size={17} />
              </Toolbar.Button>
            </Tooltip>
            {(
              [
                ['bold', chatText.bold, 'B', Bold, 'toggleBold'],
                ['italic', chatText.italic, 'I', Italic, 'toggleItalic'],
                ['underline', chatText.underline, 'U', Underline, 'toggleUnderline'],
              ] as const
            ).map(([mark, label, key, Icon, command]) => (
              <Tooltip
                key={mark}
                content={label}
                shortcut={
                  mark === 'underline' && !props.underlineShortcut
                    ? undefined
                    : shortcutLabel(key, mac)
                }
              >
                <Toolbar.Button
                  class="editor-format-tool"
                  aria-label={label}
                  aria-pressed={state.value[mark]}
                  onMousedown={(event) => event.preventDefault()}
                  onClick={() => props.editor.chain().focus()[command]().run()}
                >
                  <Icon size={17} />
                </Toolbar.Button>
              </Tooltip>
            ))}
            <Toolbar.Separator class="editor-format-separator" />
            <Menu.Root
              open={panel.value === 'styles'}
              modal={false}
              onOpenChange={(next, details) => {
                if (next) {
                  keyboardFocus.value =
                    details.event instanceof KeyboardEvent ||
                    (details.event instanceof MouseEvent && details.event.detail === 0);
                  panel.value = 'styles';
                } else if (details.reason === 'outside-press' || details.reason === 'focus-out')
                  panel.value = null;
                else closePanel();
              }}
              onOpenChangeComplete={(next) => {
                if (next)
                  toolbar.value
                    ?.querySelector<HTMLElement>('.editor-style-menu [aria-checked="true"]')
                    ?.focus();
              }}
            >
              <Toolbar.Button
                render={<Menu.Trigger />}
                class="editor-style-trigger"
                aria-label={chatText.textStyle}
                onMousedown={(event) => event.preventDefault()}
              >
                {styles.find(([value]) => value === state.value.block)?.[1] ?? chatText.text}
                <ChevronDown size={13} />
              </Toolbar.Button>
              <Menu.Portal container={toolbar}>
                <Menu.Positioner anchor={bar} side="top" align="end" sideOffset={6}>
                  <Menu.Popup
                    aria-label={chatText.textStyle}
                    class="editor-style-menu"
                    data-keyboard-focus={keyboardFocus.value}
                    finalFocus={false}
                    onPointermove={() => {
                      keyboardFocus.value = false;
                    }}
                  >
                    <Menu.RadioGroup value={state.value.block}>
                      {styles.map(([value, label, Icon]) => (
                        <Menu.RadioItem key={value} value={value} onClick={() => applyStyle(value)}>
                          <span class="editor-style-icon">
                            {typeof Icon === 'string' ? Icon : <Icon size={17} />}
                          </span>
                          <span>{label}</span>
                          {state.value.block === value && <Check size={14} />}
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioGroup>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </Toolbar.Root>
        )}
      </BubbleMenu>
    );
  };
});
