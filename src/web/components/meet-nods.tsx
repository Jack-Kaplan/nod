import { chatText } from '../strings/chat';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { analyticsForCurrentSession } from '../lib/analytics';
import { CalendarClock, MessageCircle, Users } from '../design/icons';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../design/ui';
const avatars = ['robot', 'bear', 'owl', 'ghost', 'duck', 'blob'];
const features = [
  {
    icon: MessageCircle,
    title: chatText.itsOwnChatAndJob,
    text: chatText.giveEachNodOneJobAndTalkTo,
  },
  {
    icon: CalendarClock,
    title: chatText.worksOnItsOwn,
    text: chatText.itRunsItsOwnTasksAndSchedulesYou,
  },
  {
    icon: Users,
    title: chatText.oneSharedMemory,
    text: chatText.everyNodKnowsWhatYouveToldTheOthers,
  },
];
function Parade() {
  const row = avatars.map((name, index) => (
    <span key={name} class="meet-nods-walker">
      <img
        src={`/meet-nods/${name}.png`}
        alt=""
        style={{
          animationDelay: `${index * 0.18}s`,
        }}
      />
      <i />
    </span>
  ));
  return (
    <div class="meet-nods-parade" aria-hidden="true">
      <div>
        {row}
        {row}
      </div>
    </div>
  );
}
const MeetNods = defineView(function MeetNods(props: { onDone(): void; onCreate(): void }) {
  const answered = shallowRef(false);
  return () => {
    const answer = (choice: 'create' | 'later' | 'close') => {
      if (answered.value) return;
      answered.value = true;
      analyticsForCurrentSession()('bots_intro_answered', {
        choice,
      });
      props.onDone();
      if (choice === 'create') props.onCreate();
    };
    return (
      <Dialog open onOpenChange={(open) => !open && answer('close')}>
        <DialogContent className="meet-nods">
          <Parade />
          <div class="meet-nods-body">
            <div class="meet-nods-head">
              <span class="meet-nods-new">{chatText.new}</span>
              <DialogTitle>{chatText.meetYourNods}</DialogTitle>
              <DialogDescription>{chatText.nowEveryJobCanHaveItsOwn}</DialogDescription>
            </div>
            <ul class="meet-nods-features">
              {features.map(({ icon: Icon, title, text }) => (
                <li key={title}>
                  <span>
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <b>{title}</b>
                    <p>{text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div class="meet-nods-actions">
              <Button onClick={() => answer('create')}>{chatText.createANewNod}</Button>
              <Button variant="ghost" onClick={() => answer('later')}>
                {chatText.maybeLater}
              </Button>
            </div>
            <p class="meet-nods-note">{chatText.theAvatarsAreAnEarlyLookAnd}</p>
          </div>
        </DialogContent>
      </Dialog>
    );
  };
});
export default MeetNods;
