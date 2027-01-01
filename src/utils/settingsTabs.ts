import type { SettingsTab } from '../types';

export interface SettingsTabMeta {
  value: SettingsTab;
  label: string;
  shortLabel: string;
}

export const SETTINGS_TABS: SettingsTabMeta[] = [
  { value: 'engines', label: '引擎与路线', shortLabel: '引擎' },
  { value: 'keys', label: '凭证与用量', shortLabel: '凭证' },
  { value: 'voices', label: '音色与主持', shortLabel: '音色' },
  { value: 'general', label: '常规', shortLabel: '常规' },
];

export const SETTINGS_TAB_LABEL: Record<SettingsTab, string> = {
  engines: '引擎与路线',
  keys: '凭证与用量',
  voices: '音色与主持',
  general: '常规',
};
