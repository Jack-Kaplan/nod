import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { computed } from 'vue';
import type { Schedule, Task } from '../../shared/contracts';
import { routeModel, type WorkUsageResponse } from '../../shared/models';
import type { Bot } from '../../shared/bots';
import { useModels } from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { money } from '../lib/money';
import { ModelPicker } from './models';
import {
  botTarget,
  kindNames,
  modelOf,
  scheduleTarget,
  taskTarget,
  workUsagePath,
} from './model-targets';
export const WorkModel = defineView(function WorkModel(props: { task: Task }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  return () => {
    const data = models.value.data;
    const kind = props.task.work;
    if (!data || !kind) return null;
    const current = routeModel(data, kind, {
      task: props.task.model,
      schedule: props.task.scheduleModel,
    });
    if (!current) return null;
    const chosen = modelOf(data, current.selection);
    const follows =
      current.follows === 'task'
        ? 'its own choice'
        : current.follows === 'schedule'
          ? 'same as its schedule'
          : current.follows === 'light'
            ? `same as ${kindNames[kind]}, the light model`
            : `same as ${kindNames[kind]}`;
    return (
      <div class="work-model">
        <span class="work-model-label">{commonText.model}</span>
        <span class="work-model-value">
          <strong>{chosen?.name ?? settingsText.modelUnavailable}</strong> · {follows}
        </span>
        <ModelPicker
          manageConnections={false}
          target={taskTarget(
            data,
            {
              ...props.task,
              work: kind,
            },
            usage.value.data?.tasks[props.task.id],
          )}
          label={settingsText.change2}
          appearance="quiet"
        />
      </div>
    );
  };
});
export const ScheduleCost = defineView(function ScheduleCost(props: { schedule: Schedule }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  return () => {
    const data = models.value.data;
    const current =
      data &&
      routeModel(data, 'schedule', {
        schedule: props.schedule.model,
      });
    const name = data && current ? modelOf(data, current.selection)?.name : undefined;
    const spent = usage.value.data?.schedules[props.schedule.id];
    const recent = spent ? spent.agentUsd + spent.otherUsd : 0;
    if (props.schedule.kind !== 'recurring' && recent <= 0) return null;
    return (
      <div class="work-model">
        <span class="work-model-label">{settingsText.expectedCost}</span>
        <span class="work-model-value">
          {props.schedule.monthlyUsd !== null ? (
            <>
              <strong>
                ≈{money(props.schedule.monthlyUsd)}
                {settingsText.aMonth}
              </strong>
              {props.schedule.runUsd !== null &&
                settingsText.valueARun(String(money(props.schedule.runUsd)))}
              {name && settingsText.onValue(String(name))}
              {recent > 0 && settingsText.valueInTheLast30Days(String(money(recent)))}
            </>
          ) : props.schedule.kind === 'recurring' ? (
            <>
              <strong>{settingsText.noEstimateYet}</strong>
              {recent > 0 && settingsText.valueInTheLast30Days(String(money(recent)))}
            </>
          ) : (
            <>
              <strong>{money(recent)}</strong>
              {settingsText.inTheLast30Days}
            </>
          )}
        </span>
      </div>
    );
  };
});
export const ScheduleModel = defineView(function ScheduleModel(props: { schedule: Schedule }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  return () => {
    const data = models.value.data;
    if (!data) return null;
    const current = routeModel(data, 'schedule', {
      schedule: props.schedule.model,
    });
    if (!data.connections.some((item) => item.status === 'connected')) return null;
    return (
      <ModelPicker
        manageConnections={false}
        target={scheduleTarget(
          data,
          props.schedule,
          usage.value.data?.schedules[props.schedule.id],
        )}
        label={
          current && !modelOf(data, current.selection) ? settingsText.modelUnavailable : undefined
        }
      />
    );
  };
});
export const BotModel = defineView(function BotModel(props: { bot: Bot }) {
  const modelOptions = useModels();
  const data = computed(() => modelOptions.value.data);
  return () => {
    if (!data.value) return null;
    return <ModelPicker manageConnections={false} target={botTarget(data.value, props.bot)} />;
  };
});
export const NodModelName = defineView(function NodModelName() {
  const models = useModels();
  return () => {
    const data = models.value.data;
    return (
      <>{data ? (modelOf(data, data.selection)?.name ?? settingsText.modelUnavailable) : '…'}</>
    );
  };
});
