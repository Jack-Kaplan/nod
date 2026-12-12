import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { computed } from 'vue';
import { settingsSections } from '../lib/settings-sections';
import type { AccountControls } from './account-menu';
import { Gauge, Vault } from '../design/icons';
import { usePageData } from '../hooks/use-page-data';
import { modelsNeedAttention, type ModelsResponse } from '../../shared/models';
const plain = (event: MouseEvent) =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
const settingsPages = [
  {
    path: '/usage',
    label: commonText.usage,
    icon: Gauge,
  },
  {
    path: '/vault',
    label: commonText.vault,
    icon: Vault,
  },
] as const;
export const SettingsNav = defineView(function SettingsNav(props: {
  path: string;
  account?: AccountControls;
  onNavigate(path: string): void;
}) {
  const options = usePageData<ModelsResponse>('/api/models');
  const models = computed(() => options.value.data);
  return () => {
    const modelsAttention = !!models.value && modelsNeedAttention(models.value.connections);
    return (
      <nav class="settings-nav" aria-label={settingsText.settingsSections}>
        <div class="settings-nav-links">
          {props.account && (
            <ul>
              {settingsSections.map((item) => (
                <li key={item.id}>
                  <a
                    href={item.path}
                    class="settings-nav-item"
                    aria-current={props.path === item.path ? 'page' : undefined}
                    onClick={(event) => {
                      if (!plain(event)) return;
                      event.preventDefault();
                      props.account?.onSettings(item.id, event.currentTarget as HTMLAnchorElement);
                    }}
                  >
                    <item.icon size={16} aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.id === 'models' && modelsAttention && (
                      <span class="settings-nav-attention">
                        <span class="sr-only">{settingsText.needsAttention}</span>
                      </span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <ul class="settings-nav-ruled">
            {settingsPages.map((item) => (
              <li key={item.path}>
                <a
                  href={item.path}
                  class="settings-nav-item"
                  aria-current={props.path === item.path ? 'page' : undefined}
                  onClick={(event) => {
                    if (!plain(event)) return;
                    event.preventDefault();
                    props.onNavigate(item.path);
                  }}
                >
                  <item.icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>
    );
  };
});
