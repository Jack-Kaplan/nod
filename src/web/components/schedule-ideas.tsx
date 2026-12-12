import { schedulesText } from '../strings/schedules';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import type { Connection } from '../../shared/contracts';
import { integrationServices } from '../../shared/integrations';
import { usePageData } from '../hooks/use-page-data';
import { ServiceLogo } from './service-logo';
type Idea = {
  title: string;
  when: string;
  app?: string;
};
const ideas: Idea[] = [
  {
    title: schedulesText.remindMeToPlanMyWeek,
    when: schedulesText.fridays,
  },
  {
    title: schedulesText.recapWhatWeWorkedOnThisWeek,
    when: schedulesText.fridays,
  },
  {
    title: schedulesText.sendMeAShortNewsBriefOn,
    when: schedulesText.weekdays,
  },
  {
    title: schedulesText.watchAProductsPriceAndTellMe,
    when: schedulesText.everyDay,
  },
  {
    title: schedulesText.remindMeToSendMyInvoices,
    when: schedulesText.everyMonth,
  },
  {
    title: schedulesText.checkMyCompetitorsWebsitesForNews,
    when: schedulesText.everyWeek,
  },
  {
    title: schedulesText.briefMeOnMyDay,
    when: schedulesText.weekdayMornings,
    app: 'googlecalendar',
  },
  {
    title: schedulesText.briefMeOnTomorrowsMeetings,
    when: schedulesText.everyEvening,
    app: 'googlecalendar',
  },
  {
    title: schedulesText.showMeMyWeekAndMyFree,
    when: schedulesText.mondays,
    app: 'googlecalendar',
  },
  {
    title: schedulesText.prepareMeForMyNextMeeting,
    when: schedulesText.everyHour,
    app: 'googlecalendar',
  },
  {
    title: schedulesText.listTheEmailsThatNeedMyReply,
    when: schedulesText.weekdays,
    app: 'gmail',
  },
  {
    title: schedulesText.summarizeTodaysImportantEmail,
    when: schedulesText.everyEvening,
    app: 'gmail',
  },
  {
    title: schedulesText.summarizeTheSlackThreadsThatMentionMe,
    when: schedulesText.everyEvening,
    app: 'slack',
  },
  {
    title: schedulesText.remindMeWhatsStillOpenInNotion,
    when: schedulesText.fridays,
    app: 'notion',
  },
  {
    title: schedulesText.sumUpWhatMovedInMyLinear,
    when: schedulesText.weekdays,
    app: 'linear',
  },
  {
    title: schedulesText.listTheOutlookEmailsThatNeedMy,
    when: schedulesText.weekdays,
    app: 'outlook',
  },
];
const invitations = ['googlecalendar', 'gmail', 'slack', 'notion', 'linear'];
function shuffled<T>(items: T[]) {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [list[index], list[other]] = [list[other]!, list[index]!];
  }
  return list;
}
export const ScheduleIdeas = defineView(function ScheduleIdeas(props: {
  first: boolean;
  onAsk(text: string): void;
}) {
  const pageData = usePageData<Connection[]>('/api/apps');
  const ideaRequest = usePageData<{
    ideas: Idea[];
  }>('/api/schedules/ideas');
  const order = shallowRef(shuffled(ideas));
  return () => {
    const connected = new Set(
      (pageData.value.data ?? [])
        .filter((item) => item.status === 'connected')
        .map((item) => item.slug),
    );
    const missing = pageData.value.data && invitations.find((app) => !connected.has(app));
    const invite = missing ? order.value.find((idea) => idea.app === missing) : undefined;
    const mined = (ideaRequest.value.data?.ideas ?? [])
      .filter(
        (idea) =>
          (!idea.app || connected.has(idea.app)) &&
          idea.title.toLowerCase() !== invite?.title.toLowerCase(),
      )
      .slice(0, 2);
    const titles = new Set(mined.map((idea) => idea.title.toLowerCase()));
    const fixed = order.value.filter((idea) => !titles.has(idea.title.toLowerCase()));
    const shown = [
      ...mined,
      ...fixed
        .filter((idea) => !idea.app || connected.has(idea.app))
        .sort((a, b) => Number(Boolean(b.app)) - Number(Boolean(a.app)))
        .slice(0, (invite ? 2 : 3) - mined.length),
      ...(invite ? [invite] : []),
    ];
    if (ideaRequest.value.loading && !ideaRequest.value.data) return null;
    return (
      <section class="schedule-ideas" aria-labelledby="schedule-ideas-title">
        <h2 id="schedule-ideas-title">
          {props.first ? schedulesText.orStartFromAnIdea : schedulesText.ideasForAnotherSchedule}
        </h2>
        <div class="task-cards">
          {shown.map((idea) => {
            const app = idea.app && !connected.has(idea.app) ? idea.app : undefined;
            const name = app ? (integrationServices[app]?.name ?? app) : '';
            return (
              <button
                key={idea.title}
                type="button"
                class="task-card"
                onClick={() =>
                  props.onAsk(
                    `${app ? `Help me connect ${name} and schedule this` : schedulesText.helpMeScheduleThis}: ${idea.title}, ${idea.when.toLowerCase()}. Ask me one question at a time for anything you need.`,
                  )
                }
              >
                <span class="task-title">{idea.title}</span>
                <span class="task-meta">
                  {idea.app && <ServiceLogo slug={idea.app} size={16} />}
                  <span>
                    {app
                      ? schedulesText.whenConnectValue(String(idea.when), String(name))
                      : idea.when}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    );
  };
});
