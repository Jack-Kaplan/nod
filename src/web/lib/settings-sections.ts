import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import {
  Bell,
  Brain,
  KeyRound,
  ListChecks,
  Mic,
  Monitor,
  Settings,
  ShieldCheck,
} from '../design/icons';

export const settingsSections = [
  { id: 'general', label: settingsText.general, path: '/settings', icon: Settings },
  {
    id: 'notifications',
    label: settingsText.notifications,
    path: '/settings/notifications',
    icon: Bell,
  },
  { id: 'models', label: commonText.models, path: '/settings/models', icon: KeyRound },
  { id: 'voice', label: settingsText.voiceAudio, path: '/settings/voice', icon: Mic },
  { id: 'memory', label: commonText.memory, path: '/settings/memory', icon: Brain },
  { id: 'skills', label: commonText.skills, path: '/settings/skills', icon: ListChecks },
  {
    id: 'computer',
    label: settingsText.computerUse,
    path: '/settings/computer-use',
    icon: Monitor,
  },
  { id: 'privacy', label: settingsText.privacyData, path: '/settings/privacy', icon: ShieldCheck },
] as const;

export function isSettingsPage(path: string) {
  return settingsSections.some((section) => section.path === path);
}
