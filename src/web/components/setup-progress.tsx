import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { onChanges, onMount, defineView } from '../lib/view';
import { computed, shallowRef, type VNodeChild } from 'vue';
import { Progress } from '../design/controls';
import { NodGlyph } from './motion';
import { desktopRuntimeAvailable } from '../lib/desktop';
function useUnchanged(source: () => { progress: number | undefined; delay: number }) {
  const inputs = computed(source);
  const unchanged = shallowRef<number>();

  onChanges(
    () => [inputs.value.progress, inputs.value.delay],
    () => {
      unchanged.value = undefined;
      if (inputs.value.progress === undefined) return;
      const timer = setTimeout(() => {
        unchanged.value = inputs.value.progress;
      }, inputs.value.delay);
      return () => clearTimeout(timer);
    },
  );
  return computed(
    () => inputs.value.progress !== undefined && unchanged.value === inputs.value.progress,
  );
}
function downloadLine(fraction: number, secondsLeft: number | undefined, waiting: boolean) {
  const percent = `${Math.floor(fraction * 100)}%`;
  if (waiting) return `${percent} · Waiting for the network…`;
  if (fraction >= 1 || secondsLeft === undefined || !Number.isFinite(secondsLeft)) return percent;
  if (secondsLeft < 45) return `${percent} · Less than a minute left`;
  const minutes = Math.round(secondsLeft / 60);
  const hours = Math.floor(minutes / 60);
  const left =
    hours > 0 ? `${hours} hr${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
  return `${percent} · About ${left} left`;
}
export const SetupProgress = defineView(function SetupProgress(
  props: {
    title: string;
    description?: string;
    error?: string;
    details?: string;
    progress?: number;
    secondsLeft?: number;
    children?: VNodeChild;
    footer?: VNodeChild;
    local?: boolean;
  },
  renderSlotContent,
) {
  const local = computed(() => props.local ?? desktopRuntimeAvailable());
  const panel = shallowRef<HTMLElement | null>(null);
  const fraction = computed(() =>
    typeof props.progress === 'number' && Number.isFinite(props.progress) && !props.error
      ? Math.max(0, Math.min(1, props.progress))
      : undefined,
  );
  const unchanged = useUnchanged(() => ({ progress: fraction.value, delay: 5000 }));
  const waiting = computed(() => unchanged.value && fraction.value! < 1);
  const line = computed(() =>
    fraction.value === undefined
      ? undefined
      : downloadLine(fraction.value, props.secondsLeft, waiting.value),
  );
  onMount(() => {
    panel.value?.focus();
  });
  return () => (
    <main class="setup-progress" ref={panel} tabindex={-1} aria-label={props.title}>
      <div class="setup-progress-content">
        <NodGlyph
          size={112}
          mode={props.error ? 'still' : 'bounce'}
          progress={fraction.value}
          waiting={waiting.value}
          className="setup-progress-mark"
        />
        <div class="setup-progress-message">
          <div
            class="setup-progress-status"
            data-analytics-private
            role={props.error ? 'alert' : 'status'}
          >
            <h1>{props.title}</h1>
            {props.description && <p>{props.description}</p>}
            {props.error && <p data-analytics-private>{props.error}</p>}
          </div>
          {line.value && <p class="setup-progress-meta">{line.value}</p>}
        </div>
        {props.error && props.details && (
          <details class="setup-progress-details" data-analytics-private>
            <summary>{commonText.details}</summary>
            <pre>{props.details}</pre>
          </details>
        )}
        {fraction.value !== undefined && (
          <Progress.Root
            class="setup-progress-download"
            aria-label={workspaceText.downloadProgress}
            getAriaValueText={line.value ? () => line.value : undefined}
            max={1}
            value={fraction.value}
          />
        )}
        {renderSlotContent() && <div class="setup-progress-actions">{renderSlotContent()}</div>}
      </div>
      <footer class="setup-progress-footer">
        <p class="setup-progress-note">
          {workspaceText.yourWorkspaceBrowserAndDataStayOn}
          {local.value ? workspaceText.thisComputer : workspaceText.yourServer}
          {workspaceText.yourChosenAiProvidersProcessRequestsBrowsing}
        </p>
        {props.footer}
      </footer>
    </main>
  );
});
