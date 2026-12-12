import { injectValue, onChanges, setter, injection } from '../lib/view';
import { computed, shallowRef, watchEffect } from 'vue';
export interface SettingsChange {
  label: string;
  before: string;
  after: string;
}
export interface SettingsDraft {
  changes: SettingsChange[];
  busy: boolean;
  save: () => Promise<boolean>;
  discard: () => void;
}
export interface RegisteredSettingsDraft extends SettingsDraft {
  id: string;
  revision: symbol;
}
type RegisterDraft = (draft: RegisteredSettingsDraft) => () => void;
export const SettingsDraftContext = injection<RegisterDraft | null>(null);
export function useSettingsDraft(source: () => { id: string; draft: SettingsDraft }) {
  const inputs = computed(source);
  const register = injectValue(SettingsDraftContext);
  const latest = shallowRef(inputs.value.draft);
  watchEffect(() => {
    latest.value = inputs.value.draft;
  });
  const signature = computed(() =>
    JSON.stringify({
      changes: inputs.value.draft.changes,
      busy: inputs.value.draft.busy,
    }),
  );
  onChanges(
    () => [register.value, inputs.value.id, signature.value],
    () => {
      if (!register.value || (!latest.value.changes.length && !latest.value.busy)) return;
      return register.value({
        id: inputs.value.id,
        revision: Symbol(inputs.value.id),
        changes: latest.value.changes,
        busy: latest.value.busy,
        save: () => latest.value.save(),
        discard: () => latest.value.discard(),
      });
    },
  );
}
export function useSettingsDrafts() {
  const drafts = shallowRef<RegisteredSettingsDraft[]>([]);
  const setDrafts = setter(drafts);
  const register = shallowRef<RegisterDraft>((draft: RegisteredSettingsDraft) => {
    setDrafts((current) => [...current.filter((entry) => entry.id !== draft.id), draft]);
    return () => {
      setDrafts((current) => current.filter((entry) => entry.revision !== draft.revision));
    };
  });
  return computed(() => ({
    drafts: drafts.value,
    register: register.value,
  }));
}
