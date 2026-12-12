import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
import { setter, onMount, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { Trash2 } from '../design/icons';
import {
  AlertDialog,
  AlertDialogTrigger,
  Button,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
} from '../design/ui';
import type { Schedule } from '../../shared/contracts';
import { api, ApiError, errorMessage, requestAccountVersion } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import {
  reconcileSchedule,
  schedulesPath,
  uncertainScheduleMutation,
} from '../lib/schedule-reconciliation';
export const DeletePlan = defineView(function DeletePlan(props: { id: string; title: string }) {
  const open = shallowRef(false);

  const busy = shallowRef(false);

  const uncertain = shallowRef(false);

  const retryable = shallowRef(false);

  const error = shallowRef('');
  const setError = setter(error);
  const request = shallowRef<AbortController | null>(null);
  onMount(() => () => request.value?.abort());
  return () => {
    function removed(schedules?: Schedule[]) {
      open.value = false;
      setError('');
      uncertain.value = false;
      retryable.value = false;
      pageDataCache.update<Schedule[]>(
        schedulesPath,
        (items) => schedules ?? (items ? items.filter((item) => item.id !== props.id) : null),
      );
      void pageDataCache.refresh(schedulesPath, true);
      queueMicrotask(() =>
        document.querySelector<HTMLButtonElement>('.secondary-heading button')?.focus(),
      );
    }
    async function verify(controller: AbortController, accountVersion: number, checked = false) {
      const result = await reconcileSchedule(
        props.id,
        (schedule) => schedule === undefined,
        accountVersion,
        controller.signal,
      );
      if (result.status === 'aborted') return;
      if (result.status === 'confirmed') {
        removed(result.schedules);
        return;
      }
      if (result.schedules)
        pageDataCache.update<Schedule[]>(schedulesPath, () => result.schedules!);
      const canRetry =
        checked && result.schedules?.some((schedule) => schedule.id === props.id) === true;
      uncertain.value = true;
      retryable.value = canRetry;
      setError(
        canRetry
          ? schedulesText.theDeletionMayStillFinishTheSchedule
          : schedulesText.theDeletionMayStillFinishCheckSchedule,
      );
    }
    async function remove(retrying = false) {
      if (request.value || (uncertain.value && !retrying)) return;
      const controller = new AbortController();
      request.value = controller;
      busy.value = true;
      uncertain.value = false;
      retryable.value = false;
      setError('');
      const accountVersion = requestAccountVersion();
      try {
        await api(`${schedulesPath}/${encodeURIComponent(props.id)}`, {
          method: 'DELETE',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        });
        if (controller.signal.aborted || accountVersion !== requestAccountVersion()) return;
        removed();
      } catch (cause) {
        if (controller.signal.aborted || accountVersion !== requestAccountVersion()) return;
        if (uncertainScheduleMutation(cause) || (cause instanceof ApiError && cause.status === 404))
          await verify(controller, accountVersion);
        else {
          setError(errorMessage(cause));
          void pageDataCache.refresh(schedulesPath, true);
        }
      } finally {
        if (request.value === controller) request.value = null;
        if (!controller.signal.aborted) {
          busy.value = false;
        }
      }
    }
    async function check() {
      if (request.value || !uncertain.value) return;
      const controller = new AbortController();
      request.value = controller;
      busy.value = true;
      try {
        await verify(controller, requestAccountVersion(), true);
      } finally {
        if (request.value === controller) request.value = null;
        if (!controller.signal.aborted) busy.value = false;
      }
    }
    function retry() {
      if (retryable.value) void remove(true);
    }
    function close() {
      open.value = false;
      retryable.value = false;
    }
    return (
      <AlertDialog
        open={open.value}
        onOpenChange={(value) => {
          if (busy.value) return;
          if (value) open.value = true;
          else close();
        }}
      >
        <AlertDialogTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={schedulesText.deleteScheduleTitle(String(props.title))}
              title={commonText.delete}
              onClick={() => !uncertain.value && setError('')}
            />
          }
        >
          <Trash2 size={16} aria-hidden="true" />
        </AlertDialogTrigger>
        <DialogContent
          className="delete-plan-dialog"
          initialFocus={() => document.querySelector<HTMLButtonElement>('[data-keep-plan]')}
        >
          <DialogTitle>{schedulesText.deleteSchedule}</DialogTitle>
          <DialogDescription>
            {props.title}
            <span>{schedulesText.futureRunsWillStopPastActivityStays}</span>
          </DialogDescription>
          {error.value && <Notice kind={uncertain.value ? 'info' : 'error'}>{error.value}</Notice>}
          <div class="delete-plan-actions">
            <Button variant="ghost" data-keep-plan disabled={busy.value} onClick={close}>
              {uncertain.value ? commonText.close : schedulesText.keepSchedule}
            </Button>
            {uncertain.value && (
              <>
                <Button variant="outline" disabled={busy.value} onClick={() => void check()}>
                  {commonText.checkStatus}
                </Button>
                {retryable.value && (
                  <Button variant="destructive" disabled={busy.value} onClick={retry}>
                    {schedulesText.tryDeletingAgain}
                  </Button>
                )}
              </>
            )}
            <Button
              variant="destructive"
              disabled={busy.value || uncertain.value}
              onClick={() => void remove()}
            >
              {busy.value ? commonText.deleting : schedulesText.deleteSchedule2}
            </Button>
          </div>
        </DialogContent>
      </AlertDialog>
    );
  };
});
