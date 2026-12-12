import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { setter, onChanges, defineView, ComponentProps } from '../lib/view';
import { computed, shallowRef } from 'vue';
import {
  clayCanWear,
  clayCanWearItem,
  clayFitAccessories,
  formatClayAvatar,
  parseClayAvatar,
  type ClayAvatarConfig,
  type ClayBodyAccessory,
  type ClayCharacter,
  type ClayColor,
  type ClayFaceAccessory,
  type ClayHeadAccessory,
} from '../../shared/clay-avatar';
import { botNameLimit } from '../../shared/bots';
import { clayColors, clayOptions, clayStyleOf, clayStyles } from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { Pencil } from '../design/icons';
import { Button, Dialog, DialogContent, DialogTitle, Notice } from '../design/ui';
const hiddenStyles = new Set(['discarded', 'voxel']);
const accessorySlots = clayOptions.filter((group) => group.items[0]?.id === 'none');
const bareAccessories = {
  head: 'none' as ClayHeadAccessory,
  face: 'none' as ClayFaceAccessory,
  body: 'none' as ClayBodyAccessory,
};
function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}
function toClayDraft(avatar: string, fallback: ClayAvatarConfig): ClayAvatarConfig {
  return parseClayAvatar(avatar) ?? fallback;
}
export const ClayAvatarDialog = defineView(function ClayAvatarDialog(props: {
  open: boolean;
  mode: 'create' | 'edit';
  title?: string;
  initialName: string;
  canEditName?: boolean;
  avatar: string;
  fallbackAvatar: ClayAvatarConfig;
  busy?: boolean;
  error?: string;
  submitLabel?: string;
  onClearError?(): void;
  onSubmit(next: { name: string; avatar: string }): Promise<void> | void;
  onOpenChange(open: boolean): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
}) {
  const canEditName = computed(() => props.canEditName ?? true);
  const busy = computed(() => props.busy ?? false);
  const error = computed(() => props.error ?? '');
  const draft = shallowRef<ClayAvatarConfig>(toClayDraft(props.avatar, props.fallbackAvatar));
  const setDraft = setter(draft);
  const name = shallowRef(props.initialName);

  const lastWorn = shallowRef<Record<string, ClayCharacter>>({});
  const shelved = shallowRef<{
    head: ClayHeadAccessory;
    face: ClayFaceAccessory;
    body: ClayBodyAccessory;
  }>(bareAccessories);
  const wasOpen = shallowRef(false);
  const nameInput = shallowRef<HTMLInputElement | null>(null);
  onChanges(
    () => [props.open, props.avatar, props.fallbackAvatar, props.initialName],
    () => {
      if (props.open && !wasOpen.value) {
        setDraft(toClayDraft(props.avatar, props.fallbackAvatar));
        name.value = props.initialName;
      }
      wasOpen.value = props.open;
    },
  );
  onChanges(
    () => [props.open, props.mode, props.initialName],
    () => {
      if (!props.open || props.mode !== 'create') return;
      const frame = requestAnimationFrame(() => nameInput.value?.select());
      return () => cancelAnimationFrame(frame);
    },
  );
  const activeStyle = computed(() => clayStyleOf(draft.value.character));
  const offeredStyles = computed(() =>
    Object.entries(clayStyles).filter(([id]) => !hiddenStyles.has(id) || id === activeStyle.value),
  );
  const characters = computed(() =>
    (clayOptions[0]?.items ?? []).filter((item) => clayStyleOf(item.id) === activeStyle.value),
  );
  const accessories = computed(() =>
    accessorySlots.flatMap((group) =>
      group.items
        .slice(1)
        .filter((item) => clayCanWearItem(draft.value.character, item.id))
        .map((item) => ({
          key: group.key as 'head' | 'face' | 'body',
          id: item.id,
          label: item.label,
        })),
    ),
  );
  return () => {
    const selectStyle = (nextStyle: string) => {
      if (nextStyle === activeStyle.value) return;
      lastWorn.value[activeStyle.value] = draft.value.character;
      const styleItems = (clayOptions[0]?.items ?? []).filter(
        (item) => clayStyleOf(item.id) === nextStyle,
      );
      const nextCharacter = (lastWorn.value[nextStyle] ??
        styleItems[0]?.id ??
        'blob') as ClayCharacter;
      const next: ClayAvatarConfig = {
        ...draft.value,
        character: nextCharacter,
      };
      if (clayCanWear(draft.value.character) && !clayCanWear(nextCharacter)) {
        shelved.value = {
          head: draft.value.head,
          face: draft.value.face,
          body: draft.value.body,
        };
        Object.assign(next, bareAccessories);
      } else if (!clayCanWear(draft.value.character) && clayCanWear(nextCharacter)) {
        Object.assign(next, shelved.value);
      }
      setDraft(clayFitAccessories(next));
    };
    const shuffle = () => {
      const color = pickRandom(clayColors).id as ClayColor;
      const character = pickRandom(characters.value).id as ClayCharacter;
      const next: ClayAvatarConfig = {
        color,
        character,
        ...bareAccessories,
      };
      if (accessories.value.length > 0 && Math.random() < 0.6) {
        const picked = pickRandom(accessories.value);
        if (picked.key === 'head') next.head = picked.id as ClayHeadAccessory;
        else if (picked.key === 'face') next.face = picked.id as ClayFaceAccessory;
        else next.body = picked.id as ClayBodyAccessory;
      }
      setDraft(next);
    };
    const hasAccessory =
      draft.value.head !== 'none' || draft.value.face !== 'none' || draft.value.body !== 'none';
    const trimmedName = name.value.trim();
    const canSubmit = !busy.value && (!canEditName.value || trimmedName.length > 0);
    const heading =
      props.title ??
      (props.mode === 'create' ? workspaceText.styleYourNod : `Edit ${props.initialName}`);
    const primaryLabel =
      props.submitLabel ??
      (busy.value
        ? props.mode === 'create'
          ? commonText.creating
          : commonText.saving
        : props.mode === 'create'
          ? workspaceText.create
          : commonText.save);
    return (
      <Dialog open={props.open} onOpenChange={(next) => !busy.value && props.onOpenChange(next)}>
        <DialogContent
          className="clay-dialog"
          aria-describedby={undefined}
          finalFocus={props.finalFocus}
          initialFocus={
            props.mode === 'create'
              ? undefined
              : () => document.querySelector<HTMLElement>('.dialog-content.clay-dialog')
          }
        >
          <form
            class="clay-dialog-form"
            autocomplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSubmit) return;
              void props.onSubmit({
                name: canEditName.value ? trimmedName : props.initialName,
                avatar: formatClayAvatar(draft.value),
              });
            }}
          >
            <div class="clay-dialog-head">
              <DialogTitle>{heading}</DialogTitle>
            </div>

            <div class="clay-dialog-body">
              <div class="clay-dialog-preview">
                <ClayAvatar
                  config={draft.value}
                  state="idle"
                  size={212}
                  ground
                  pokeable
                  title={workspaceText.clickToPoke}
                />
                {canEditName.value ? (
                  <div class="clay-dialog-name-field">
                    <label class="clay-dialog-name-box">
                      <input
                        ref={nameInput}
                        class="clay-dialog-name-input"
                        type="text"
                        value={name.value}
                        placeholder={workspaceText.giveItAName}
                        spellcheck={false}
                        maxlength={botNameLimit}
                        disabled={busy.value}
                        autofocus={props.mode === 'create'}
                        aria-label={commonText.name}
                        aria-describedby={
                          props.mode === 'create' ? 'clay-dialog-name-hint' : undefined
                        }
                        onInput={(event) => {
                          name.value = (event.currentTarget as HTMLInputElement).value;
                          props.onClearError?.();
                        }}
                      />
                      <Pencil className="clay-dialog-name-icon" size={16} aria-hidden="true" />
                    </label>
                    {props.mode === 'create' && (
                      <span id="clay-dialog-name-hint" class="clay-dialog-name-hint">
                        {workspaceText.typeToRenameYouCanChangeIt}
                      </span>
                    )}
                  </div>
                ) : (
                  <span class="clay-dialog-name">{props.initialName}</span>
                )}
                {error.value && <Notice kind="error">{error.value}</Notice>}
              </div>

              <div class="clay-dialog-options">
                <fieldset class="clay-group">
                  <legend class="sr-only">{workspaceText.color}</legend>
                  <div class="clay-swatches">
                    {clayColors.map((entry) => (
                      <label key={entry.id} class="clay-swatch" title={entry.label}>
                        <input
                          type="radio"
                          name="clay-color"
                          value={entry.id}
                          checked={draft.value.color === entry.id}
                          onInput={() =>
                            setDraft((current) => ({
                              ...current,
                              color: entry.id,
                            }))
                          }
                        />
                        <i
                          style={{
                            background: entry.base,
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset class="clay-group">
                  <legend class="sr-only">{workspaceText.character}</legend>
                  <div class="clay-group-head">
                    <div class="clay-segmented" role="radiogroup" aria-label={workspaceText.style}>
                      {offeredStyles.value.map(([id, label]) => (
                        <label key={id} class="clay-segment">
                          <input
                            type="radio"
                            name="clay-style"
                            value={id}
                            checked={activeStyle.value === id}
                            onInput={() => selectStyle(id)}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div class="clay-tiles">
                    {characters.value.map((item) => (
                      <label key={item.id} class="clay-tile" title={item.label}>
                        <input
                          type="radio"
                          name="clay-character"
                          value={item.id}
                          checked={draft.value.character === item.id}
                          onInput={() =>
                            setDraft((current) => ({
                              ...current,
                              character: item.id as ClayCharacter,
                            }))
                          }
                        />
                        <span class="clay-tile-canvas">
                          <ClayAvatar
                            config={{
                              ...draft.value,
                              ...bareAccessories,
                              character: item.id as ClayCharacter,
                            }}
                            animated={false}
                            size={50}
                          />
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {clayCanWear(draft.value.character) && (
                  <fieldset class="clay-group">
                    <legend class="clay-group-label">{workspaceText.accessories}</legend>
                    <div class="clay-tiles">
                      <label class="clay-tile" title={commonText.none}>
                        <input
                          type="radio"
                          name="clay-accessory"
                          value="none"
                          checked={!hasAccessory}
                          onInput={() =>
                            setDraft((current) => ({
                              ...current,
                              ...bareAccessories,
                            }))
                          }
                        />
                        <span class="clay-tile-canvas">
                          <ClayAvatar
                            config={{
                              ...draft.value,
                              ...bareAccessories,
                            }}
                            animated={false}
                            ghost
                            size={50}
                          />
                        </span>
                      </label>
                      {accessories.value.map((acc) => (
                        <label key={`${acc.key}-${acc.id}`} class="clay-tile" title={acc.label}>
                          <input
                            type="radio"
                            name="clay-accessory"
                            value={acc.id}
                            checked={draft.value[acc.key] === acc.id}
                            onInput={() =>
                              setDraft((current) => ({
                                ...current,
                                ...bareAccessories,
                                [acc.key]: acc.id,
                              }))
                            }
                          />
                          <span class="clay-tile-canvas">
                            <ClayAvatar
                              config={{
                                ...draft.value,
                                ...bareAccessories,
                                [acc.key]: acc.id,
                              }}
                              animated={false}
                              ghost
                              size={50}
                            />
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            </div>

            <div class="clay-dialog-foot">
              <Button type="button" variant="ghost" disabled={busy.value} onClick={shuffle}>
                {workspaceText.shuffle}
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                {primaryLabel}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
