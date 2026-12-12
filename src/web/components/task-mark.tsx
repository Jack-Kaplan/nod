import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
export function TaskMark({
  status,
  size = 19,
}: {
  status: 'working' | 'needs_you' | 'done';
  size?: number;
}) {
  return (
    <svg
      class="task-mark"
      data-status={status}
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role="img"
      aria-label={
        status === 'needs_you'
          ? commonText.needsYou
          : status === 'done'
            ? commonText.done
            : schedulesText.working
      }
    >
      {status === 'needs_you' ? (
        <>
          <circle class="task-mark-fill" cx="16" cy="16" r="14" />
          <text
            class="task-mark-ask"
            x="16"
            y="16"
            text-anchor="middle"
            dominant-baseline="central"
          >
            ?
          </text>
        </>
      ) : (
        <circle class="task-mark-ring" cx="16" cy="16" r="10" />
      )}
      {status === 'working' && (
        <g class="task-mark-orbit">
          <circle class="task-mark-dot" cx="25" cy="6" r="4" />
        </g>
      )}
      {status === 'done' && <path class="task-mark-check" d="M11 16.5l3.5 3.5 6.5-7.5" />}
    </svg>
  );
}
