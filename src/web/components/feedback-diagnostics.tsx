import { commonText } from '../strings/common';
import { feedbackText } from '../strings/feedback';
import { setter, defineView } from '../lib/view';
import { useId, shallowRef, computed } from 'vue';
import { ChevronDown, Code, Download } from '../design/icons';
import type { FeedbackReport } from '../../shared/feedback';
import { parseFeedbackActivity } from '../../shared/feedback-activity';
import { integrationMetadata } from '../../shared/integrations';
import { Button, Checkbox } from '../design/ui';
import { Tabs } from '../design/tabs';
type ReportRecord = Record<string, unknown>;
function record(value: unknown): ReportRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ReportRecord)
    : null;
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.map(record).filter((row) => row !== null) : [];
}
function label(value: unknown, fallback: string) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const words = value.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return words[0].toUpperCase() + words.slice(1).toLowerCase();
}
export function feedbackReportData(content: string) {
  try {
    const data = record(JSON.parse(content));
    const coverage = record(data?.coverage);
    return data?.format === 'nod-feedback-report-v3' &&
      ((coverage?.contentIncluded === true && coverage.redaction === 'best-effort') ||
        (coverage?.contentIncluded === false && coverage.redaction === 'unavailable'))
      ? data
      : null;
  } catch {
    return null;
  }
}
function Status({ value }: { value: unknown }) {
  const status = typeof value === 'string' || typeof value === 'number' ? String(value) : 'unknown';
  return (
    <span class="feedback-diagnostics-status" data-status={status}>
      {status === 'succeeded' ? feedbackText.completed : label(status, feedbackText.unknown)}
    </span>
  );
}
function ReportValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined) return <span>{feedbackText.notRecorded}</span>;
  if (typeof value === 'boolean') return <span>{value ? feedbackText.yes : feedbackText.no}</span>;
  if (typeof value !== 'object')
    return <span class="feedback-diagnostics-value">{String(value)}</span>;
  if (depth >= 6)
    return (
      <span class="feedback-diagnostics-empty">
        {feedbackText.seeTheFullReportForNestedDetails}
      </span>
    );
  if (Array.isArray(value))
    return value.length ? (
      <ul class="feedback-diagnostics-values">
        {value.map((item, index) => (
          <li key={index}>
            <ReportValue value={item} depth={depth + 1} />
          </li>
        ))}
      </ul>
    ) : (
      <span>{commonText.none}</span>
    );
  const fields = Object.entries(value);
  return fields.length ? (
    <dl class="feedback-diagnostics-fields">
      {fields.map(([name, item]) => (
        <div key={name}>
          <dt>{label(name, feedbackText.detail)}</dt>
          <dd>
            <ReportValue value={item} depth={depth + 1} />
          </dd>
        </div>
      ))}
    </dl>
  ) : (
    <span>{feedbackText.noDetails}</span>
  );
}
function reportDetails(entry: unknown) {
  const data = record(entry);
  return Object.entries(record(data?.data) ?? data ?? {}).filter(
    ([name]) =>
      ![
        'id',
        'turnId',
        'sessionId',
        'runId',
        'parentRunId',
        'callId',
        'messageId',
        'at',
        'createdAt',
        'ageMs',
        'tool',
        'event',
        'type',
        'status',
        'app',
        'provider',
        'source',
        'channel',
      ].includes(name),
  );
}
function reportLogs(data: ReportRecord | null) {
  const entries: ReportRecord[] = [];
  const starts = new Map<string, number>();
  for (const entry of [
    ...rows(data?.logs),
    ...rows(data?.failures),
    ...rows(data?.clientErrors),
  ].sort((a, b) => Number(b.ageMs ?? 0) - Number(a.ageMs ?? 0))) {
    const key = typeof entry.callId === 'string' ? `${entry.turnId ?? ''}:${entry.callId}` : null;
    const index = key ? starts.get(key) : undefined;
    if (entry.event === 'tool_end' && index !== undefined) {
      entries[index] = {
        ...entries[index],
        ...entry,
        data: {
          ...record(entries[index]?.data),
          ...record(entry.data),
        },
      };
      starts.delete(key!);
    } else {
      if (entry.event === 'tool_start' && key) starts.set(key, entries.length);
      entries.push(entry);
    }
  }
  return entries.reverse();
}
function ReportEntry({
  title,
  description,
  status,
  entry,
}: {
  title: string;
  description?: unknown;
  status?: unknown;
  entry: unknown;
}) {
  const details = reportDetails(entry);
  const Container = details.length ? 'details' : 'div';
  const Heading = details.length ? 'summary' : 'div';
  return (
    <Container class="feedback-diagnostics-entry">
      <Heading class="feedback-diagnostics-entry-heading">
        <span>
          <strong>{title}</strong>
          {typeof description === 'string' && description && <span>{description}</span>}
        </span>
        {status !== undefined && <Status value={status} />}
        {!!details.length && <ChevronDown size={14} />}
      </Heading>
      {!!details.length && (
        <div class="feedback-diagnostics-details">
          {details.map(([name, value]) => (
            <section key={name}>
              <h4>
                {name === 'output' || name === 'result'
                  ? feedbackText.result
                  : name === 'prompt'
                    ? feedbackText.request
                    : name === 'durationMs'
                      ? feedbackText.duration
                      : label(name, feedbackText.details)}
              </h4>
              <ReportValue
                value={
                  name === 'durationMs' && typeof value === 'number'
                    ? `${(value / 1000).toFixed(1)} seconds`
                    : value
                }
              />
            </section>
          ))}
        </div>
      )}
    </Container>
  );
}
const reportTabs = [feedbackText.chat, feedbackText.activity, feedbackText.connections] as const;
export const FeedbackDiagnostics = defineView(function FeedbackDiagnostics(props: {
  included: boolean;
  report: FeedbackReport | null;
  preview: boolean;
  loading: boolean;
  error: string;
  frozen: boolean;
  onToggleIncluded(): void;
  onReview(): void;
  onRefresh(): void;
}) {
  const previewId = useId();
  const tab = shallowRef<(typeof reportTabs)[number]>(feedbackText.chat);
  const setTab = setter(tab);
  const data = computed(() => (props.report ? feedbackReportData(props.report.content) : null));
  return () => {
    const messages = rows(data.value?.messages);
    const turns = rows(data.value?.turns).reverse();
    const execution = rows(data.value?.execution).reverse();
    const logs = reportLogs(data.value);
    const connections: ReportRecord[] = [
      ...rows(data.value?.connections),
      ...rows(data.value?.directConnections).map((connection) => ({
        ...connection,
        method: 'direct',
        status: connection.reconnectRequired
          ? 'reconnect'
          : connection.replaced
            ? 'replaced'
            : 'configured',
      })),
      ...rows(data.value?.modelConnections),
    ];
    const activity = parseFeedbackActivity(record(data.value?.appActivity)?.entries).reverse();
    const coverage = record(data.value?.coverage);
    const sections = record(coverage?.sections);
    const unavailable = Object.values(sections ?? {}).some(
      (section) => record(section)?.status === 'unavailable',
    );
    function download() {
      if (!props.report || !data.value) return;
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data.value, null, 2)], {
          type: 'application/json',
        }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'nod-diagnostic-report.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return (
      <section
        class="feedback-diagnostics"
        aria-label={feedbackText.diagnosticReport}
        data-analytics-private
      >
        <div class="feedback-diagnostics-heading">
          <label>
            <Checkbox
              checked={props.included}
              disabled={props.frozen}
              onCheckedChange={props.onToggleIncluded}
            />
            <span>{feedbackText.includeDiagnosticReport}</span>
          </label>
          {props.included && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="feedback-diagnostics-review"
              disabled={!props.report && (props.loading || props.frozen)}
              onClick={props.onReview}
              aria-expanded={!!(props.preview && data.value)}
              aria-controls={props.preview && data.value ? previewId : undefined}
            >
              {props.loading
                ? commonText.preparing
                : props.preview
                  ? commonText.hide
                  : commonText.review}
              <ChevronDown size={14} aria-hidden="true" />
            </Button>
          )}
        </div>
        <p class="feedback-diagnostics-disclosure">{feedbackText.dataIsAnonymizedBeforeSending}</p>
        {props.included && props.error && (
          <div class="feedback-diagnostics-error" role="alert">
            <span>{props.error}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={props.loading || props.frozen}
              onClick={props.onRefresh}
            >
              {commonText.tryAgain}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={props.frozen}
              onClick={props.onToggleIncluded}
            >
              {feedbackText.continueWithoutReport}
            </Button>
          </div>
        )}
        {props.included && props.preview && props.report && (
          <div id={previewId} class="feedback-diagnostics-preview">
            {data.value ? (
              <>
                <Tabs
                  id={previewId}
                  panelId={`${previewId}-content`}
                  className="feedback-diagnostics-tabs"
                  variant="underline"
                  label={feedbackText.reportSections}
                  value={tab.value}
                  items={reportTabs.map((value) => ({
                    value,
                    label: value,
                  }))}
                  onValueChange={setTab}
                />
                {(unavailable || coverage?.redaction === 'unavailable') && (
                  <p class="feedback-diagnostics-snapshot">
                    {coverage?.redaction === 'unavailable'
                      ? feedbackText.messageContentAndLogsWereOmittedBecause
                      : feedbackText.someDiagnosticsAreUnavailable}
                  </p>
                )}
                <div
                  key={tab.value}
                  id={`${previewId}-content`}
                  class="feedback-diagnostics-content"
                  role="tabpanel"
                  aria-labelledby={`${previewId}-${tab.value}`}
                  tabindex={0}
                >
                  {tab.value === 'Chat' && (
                    <div class="feedback-diagnostics-messages">
                      {messages.map((message, index) => (
                        <div
                          class="feedback-diagnostics-message"
                          key={index}
                          data-role={message.role}
                        >
                          <strong>
                            {message.role === 'assistant'
                              ? commonText.nod
                              : message.role === 'user'
                                ? commonText.you
                                : label(message.role, feedbackText.message)}
                          </strong>
                          <p>
                            {typeof message.text === 'string'
                              ? message.text
                              : feedbackText.contentOmitted}
                          </p>
                        </div>
                      ))}
                      {!messages.length && (
                        <p class="feedback-diagnostics-empty">
                          {feedbackText.noMessageContentInThisReport}
                        </p>
                      )}
                    </div>
                  )}
                  {tab.value === 'Activity' && (
                    <div class="feedback-diagnostics-groups">
                      {!!turns.length && (
                        <section>
                          <h3>{feedbackText.requests}</h3>
                          {turns.map((turn, index) => (
                            <ReportEntry
                              key={index}
                              title={label(turn.source ?? turn.channel, feedbackText.request)}
                              description={turn.error}
                              status={turn.status}
                              entry={turn}
                            />
                          ))}
                        </section>
                      )}
                      {!!logs.length && (
                        <section>
                          <h3>{feedbackText.toolsAndLogs}</h3>
                          {logs.map((entry, index) => {
                            const details = record(entry.data) ?? entry;
                            return (
                              <ReportEntry
                                key={index}
                                title={label(
                                  details.tool,
                                  label(details.event, label(entry.event, feedbackText.appError)),
                                )}
                                description={details.message ?? record(details.error)?.message}
                                status={
                                  entry.event === 'tool_start'
                                    ? 'input'
                                    : entry.event === 'failure'
                                      ? 'failed'
                                      : (details.status ??
                                        (entry.event === 'tool_end' ? 'result' : undefined))
                                }
                                entry={entry}
                              />
                            );
                          })}
                        </section>
                      )}
                      {!!execution.length && (
                        <section>
                          <h3>{feedbackText.agentActivity}</h3>
                          {execution.map((entry, index) => (
                            <ReportEntry
                              key={index}
                              title={label(entry.tool, feedbackText.agent)}
                              description={label(entry.type ?? entry.event, feedbackText.activity)}
                              entry={entry}
                            />
                          ))}
                        </section>
                      )}
                      {!!activity.length && (
                        <section>
                          <h3>{feedbackText.appActivity}</h3>
                          {activity.map((entry, index) => {
                            const properties = entry.properties;
                            const context = label(
                              properties.app,
                              label(properties.area, label(properties.provider, 'App')),
                            );
                            const title =
                              entry.event === 'screen'
                                ? `Opened ${label(String(properties.screen ?? '').slice(1), feedbackText.chat)}`
                                : entry.event === 'request_failed'
                                  ? `${context} request failed`
                                  : entry.event === 'ui_error'
                                    ? `${context} error`
                                    : entry.event === 'service_used'
                                      ? `${context} action`
                                      : `${context} connection`;
                            return (
                              <ReportEntry
                                key={index}
                                title={title}
                                status={properties.status ?? properties.outcome}
                                entry={entry}
                              />
                            );
                          })}
                        </section>
                      )}
                      {!turns.length && !logs.length && !execution.length && !activity.length && (
                        <p class="feedback-diagnostics-empty">
                          {feedbackText.noRecentActivityInThisReport}
                        </p>
                      )}
                    </div>
                  )}
                  {tab.value === 'Connections' && (
                    <div class="feedback-diagnostics-connections">
                      {connections.map((connection, index) => (
                        <ReportEntry
                          key={index}
                          title={
                            typeof connection.app === 'string'
                              ? integrationMetadata(connection.app).name
                              : label(
                                  connection.provider,
                                  label(connection.method, feedbackText.connection),
                                )
                          }
                          status={connection.status}
                          entry={connection}
                        />
                      ))}
                      {!connections.length && (
                        <p class="feedback-diagnostics-empty">
                          {feedbackText.noConnectionsInThisReport}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <div class="feedback-diagnostics-footer">
                  <details class="feedback-diagnostics-full">
                    <summary>
                      <Code size={16} />
                      <span>{feedbackText.fullReport}</span>
                      <ChevronDown size={14} />
                    </summary>
                    <pre aria-label={feedbackText.fullDiagnosticReport}>
                      {JSON.stringify(data.value, null, 2)}
                    </pre>
                  </details>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="feedback-diagnostics-download"
                    aria-label={feedbackText.downloadReport}
                    title={feedbackText.downloadReport}
                    onClick={download}
                  >
                    <Download size={16} /> <span>{commonText.download}</span>
                  </Button>
                </div>
              </>
            ) : (
              <p class="feedback-diagnostics-snapshot" role="alert">
                {feedbackText.thisReportCannotBeSharedSafelyRefresh}
              </p>
            )}
          </div>
        )}
      </section>
    );
  };
});
