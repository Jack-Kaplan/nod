import { chatText } from '../strings/chat';
import { shallowRef, defineAsyncComponent } from 'vue';
import { ToolbarRoot, ToolbarButton } from '../design/controls';
import { Tooltip } from '../design/tooltip';
import { Plus } from '../design/icons';
import { reactionEmoji } from '../../shared/emoji';
import { reactionName } from '../lib/reactions';
import { defineView, onChanges } from '../lib/view';
import { currentTheme } from '../lib/theme';
import { Loading } from '../design/ui';
const commonReactions = ['👍', '❤️', '😂', '🎉', '😮', '🙏'];
export const EmojiCatalog = defineAsyncComponent({
  loadingComponent: () => <Loading label={chatText.loadingEmoji} />,
  async loader() {
    const [{ Picker }, { default: data }] = await Promise.all([
      import('emoji-mart'),
      import('@emoji-mart/data'),
    ]);
    return defineView(function Catalog(props: {
      onSelect(emoji: string, name: string): void;
      autoFocus?: boolean;
      skinTones?: boolean;
    }) {
      const host = shallowRef<HTMLDivElement | null>(null);
      onChanges(
        () => [props.autoFocus, props.skinTones],
        () => {
          const picker = new Picker({
            data,
            autoFocus: props.autoFocus ?? true,
            theme: currentTheme(),
            previewPosition: 'none',
            skinTonePosition: props.skinTones === false ? 'none' : 'search',
            dynamicWidth: true,
            onEmojiSelect: ({ native, name }: { native: string; name: string }) =>
              props.onSelect(native, name),
          });
          if (!(picker instanceof HTMLElement)) return;
          host.value?.replaceChildren(picker);
          return () => picker.remove();
        },
      );
      return () => <div ref={host} class="emoji-catalog" />;
    });
  },
});
const ReactionPicker = defineView(function ReactionPicker(props: {
  expanded: boolean;
  keyboard: boolean;
  selected: string | null;
  onExpand(): void;
  onSelect(emoji: string, name: string): void;
}) {
  const strip = shallowRef<HTMLDivElement | null>(null);
  onChanges(
    () => [props.expanded, props.keyboard],
    () => {
      if (props.expanded) return;
      const frame = requestAnimationFrame(() =>
        (
          strip.value?.querySelector<HTMLButtonElement>('[data-pressed]') ??
          strip.value?.querySelector('button')
        )?.focus({ preventScroll: true, focusVisible: props.keyboard }),
      );
      return () => cancelAnimationFrame(frame);
    },
  );
  return () =>
    props.expanded ? (
      <EmojiCatalog onSelect={props.onSelect} />
    ) : (
      <ToolbarRoot asChild>
        <div class="chat-reaction-strip" aria-label={chatText.quickReactions} ref={strip}>
          {commonReactions.map((emoji) => (
            <Tooltip key={emoji} content={reactionName(emoji)}>
              <ToolbarButton
                data-pressed={reactionEmoji(props.selected ?? '') === emoji ? '' : undefined}
                aria-pressed={reactionEmoji(props.selected ?? '') === emoji}
                aria-label={reactionName(emoji)}
                onClick={() => props.onSelect(emoji, reactionName(emoji))}
              >
                <span aria-hidden="true">{emoji}</span>
              </ToolbarButton>
            </Tooltip>
          ))}
          <Tooltip content={chatText.moreEmoji}>
            <ToolbarButton
              class="chat-reaction-more"
              aria-label={chatText.moreEmoji}
              onClick={props.onExpand}
            >
              <Plus size={19} aria-hidden="true" />
            </ToolbarButton>
          </Tooltip>
        </div>
      </ToolbarRoot>
    );
});
export default ReactionPicker;
