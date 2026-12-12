import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { type VNodeChild } from 'vue';
import {
  ArrowUpRight,
  ChartColumn,
  Globe2,
  LockKeyhole,
  MessageSquareText,
  type IconComponent,
} from '../design/icons';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../design/ui';
const detailsUrl = 'https://nod.n8n.io/docs/trust/privacy/';
const Item = defineView(function Item(
  props: {
    icon: IconComponent;
    title: string;
    state?: string;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => {
    return (
      <li>
        <props.icon size={20} aria-hidden="true" />
        <div>
          <p class="data-sharing-title">
            <strong>{props.title}</strong>
            {props.state && <span>{props.state}</span>}
          </p>
          <p>{renderSlotContent()}</p>
        </div>
      </li>
    );
  };
});
const state = (on: boolean) => (on ? settingsText.on : settingsText.off);
export function DataSharing({
  usage,
  traces,
  className,
}: {
  usage?: boolean;
  traces?: boolean;
  className?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger render={<button type="button" class={className} />}>
        {settingsText.howNodUsesYourData}
      </DialogTrigger>
      <DialogContent className="data-sharing">
        <DialogTitle>{settingsText.howNodUsesYourData}</DialogTitle>
        <DialogDescription>
          {settingsText.theseSwitchesControlUsageDataAndConversation}
        </DialogDescription>
        <ul>
          {usage !== undefined && (
            <Item icon={ChartColumn} title={settingsText.usageData} state={state(usage)}>
              {settingsText.onByDefaultForNewOwnersYour}
            </Item>
          )}
          {traces !== undefined && (
            <Item
              icon={MessageSquareText}
              title={settingsText.conversationTraces}
              state={state(traces)}
            >
              {settingsText.offByDefaultForNewOwnersWith}
            </Item>
          )}
          <Item icon={Globe2} title={settingsText.yourModelsAndConnectedApps}>
            {settingsText.yourModelServicesReceiveYourConversationAnd}
          </Item>
          <Item icon={LockKeyhole} title={settingsText.savedPasswordsAndCards}>
            {settingsText.encryptedInVaultOnYourNodComputer}
          </Item>
        </ul>
        <p>{settingsText.whenComposioZeroDataRetentionIsOn}</p>
        <p>{settingsText.n8nsDefaultServicesStoreUsageDataAnd}</p>
        <p>{settingsText.withUsageSharingOnAndYourConsent}</p>
        <p>{settingsText.turningASwitchOffStopsNewSends}</p>
        <div class="data-sharing-actions">
          <a href={detailsUrl} target="_blank" rel="noreferrer">
            {settingsText.fullDetails}
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
          <DialogClose render={<Button />}>{settingsText.gotIt}</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
