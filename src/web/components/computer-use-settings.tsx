import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { KeepOutList } from './keep-out-list';
import { Button, Notice, Switch } from '../design/ui';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
type Permission = 'granted' | 'denied' | 'not_required' | 'unknown';
type Status = {
  available: boolean;
  platform: string;
  enabled: boolean;
  keptOut: string[];
  permissions: {
    accessibility: Permission;
    screen: Permission;
    ready: boolean;
    sandboxed: boolean;
  };
};
const path = '/api/computer-use';
const permissionText = {
  accessibility: {
    label: settingsText.accessibility,
    hint: settingsText.letsNodReadAppWindowsAndPress,
  },
  screen: {
    label: settingsText.screenRecording,
    hint: settingsText.letsNodTakeAPictureOfOne,
  },
} as const;
export const ComputerUseSettings = defineView(function ComputerUseSettings() {
  const pageData = usePageData<Status>(path);
  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    const activePageData = pageData.value;
    const statusData = activePageData.data;
    if (!statusData)
      return activePageData.error ? (
        <section class="account-region">
          <Notice>{activePageData.error}</Notice>
          <Button variant="secondary" size="sm" onClick={() => void activePageData.refresh()}>
            {commonText.tryAgain}
          </Button>
        </section>
      ) : null;
    if (!statusData.available)
      return (
        <section class="account-region">
          <p class="field-hint">{settingsText.computerUseWorksInTheNodDesktop}</p>
        </section>
      );
    async function save(request: () => Promise<Status>) {
      busy.value = true;
      error.value = '';
      try {
        const saved = await request();
        activePageData.update(() => saved);
      } catch (failure) {
        error.value = errorMessage(failure);
      } finally {
        busy.value = false;
      }
    }
    const mac = statusData.platform === 'darwin';
    const label = mac
      ? settingsText.letNodUseAppsOnThisMac
      : settingsText.letNodUseAppsOnThisComputer;
    const fileManager = mac
      ? settingsText.finder
      : statusData.platform === 'win32'
        ? settingsText.fileExplorer
        : 'file managers';
    const permissions = (['accessibility', 'screen'] as const).filter(
      (which) =>
        statusData.permissions[which] !== 'not_required' && (mac || which === 'accessibility'),
    );
    return (
      <>
        <section class="account-region">
          <div class="account-preference-row">
            <span>{label}</span>
            <Switch
              checked={statusData.enabled}
              disabled={busy.value}
              aria-label={label}
              onCheckedChange={(enabled) =>
                void save(() =>
                  api<Status>(path, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      enabled,
                    }),
                  }),
                )
              }
            />
          </div>
          <p class="field-hint">
            {settingsText.experimentalNodOpensAnAppOnlyWhen}
            {fileManager}
            {settingsText.andPasswordManagersAreNeverUsedTo}
          </p>
        </section>
        {statusData.enabled && statusData.platform === 'linux' && !statusData.permissions.ready && (
          <section class="account-region">
            <p class="field-hint">
              {statusData.permissions.sandboxed
                ? settingsText.computerUseDoesntWorkInTheFlatpak
                : settingsText.nodCantReachTheAccessibilityServiceOn}
            </p>
          </section>
        )}
        {statusData.enabled &&
          permissions.map((which) => (
            <section key={which} class="account-region">
              <div class="account-preference-row">
                <span>{permissionText[which].label}</span>
                {statusData.permissions[which] === 'granted' ? (
                  <span class="field-hint">{settingsText.allowed}</span>
                ) : !mac ? (
                  <span class="field-hint">{settingsText.notAvailable}</span>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy.value}
                    onClick={() =>
                      void save(() =>
                        post<Status>(`${path}/permission`, {
                          which,
                        }),
                      )
                    }
                  >
                    {settingsText.allow}
                  </Button>
                )}
              </div>
              <p class="field-hint">
                {permissionText[which].hint}
                {mac && statusData.permissions[which] !== 'granted' && (
                  <>
                    {settingsText.macosOpensSystemSettingsPrivacySecurityTurn}
                    {which === 'screen' && settingsText.ifYouAlreadyTurnedItOnQuit}
                  </>
                )}
              </p>
            </section>
          ))}
        {statusData.keptOut.length > 0 && (
          <section class="account-region">
            <KeepOutList
              title={settingsText.keptOutOfComputerUse}
              hint={settingsText.nodNeverUsesTheseAppsTellNod}
              items={statusData.keptOut}
              removeLabel={(bundle) => `Let Nod use ${bundle} again`}
              disabled={busy.value}
              onRemove={(bundle) =>
                void save(() =>
                  api<Status>(`${path}/keep-out`, {
                    method: 'DELETE',
                    body: JSON.stringify({
                      bundle,
                    }),
                  }),
                )
              }
            />
          </section>
        )}
        {error.value && (
          <Notice
            onDismiss={() => {
              error.value = '';
            }}
          >
            {error.value}
          </Notice>
        )}
      </>
    );
  };
});
