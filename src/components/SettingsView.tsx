import {
  Cpu,
  ExternalLink,
  Github,
  KeyRound,
  MessageSquare,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  EngineSettings,
  LocalTtsCapabilities,
  PresetVoiceOption,
  PublicConfig,
  SettingsTab,
  ThemePreference,
  VoiceProfile,
} from '../types';
import type { ReadinessSummary } from '../utils/readiness';
import { SETTINGS_TABS } from '../utils/settingsTabs';
import { formatActiveTextLlmLabel, isTextLlmConfigured } from '../utils/textLlm';
import { getTtsEngineCapabilities } from '../utils/ttsCapabilities';
import { BackendConfigCard } from './engines/BackendConfigCard';
import { ApiKeyPoolCard } from './keys/ApiKeyPoolCard';
import { TextLlmProviderCard } from './keys/TextLlmProviderCard';
import { UsageDashboardCard } from './keys/UsageDashboardCard';
import { EngineSettingsView } from './EngineSettingsView';
import { ListenerProfileCard } from './ListenerProfileCard';
import { VoiceLibraryView } from './VoiceLibraryView';

export interface SettingsViewProps {
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  config: PublicConfig | null;
  engineSettings: EngineSettings;
  readiness: ReadinessSummary;
  voices: VoiceProfile[];
  defaultHostVoiceId: string;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onConfigUpdated: (next: PublicConfig) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onRefreshVoices: () => Promise<void>;
  onOpenVoiceLibrary: () => void;
}

const TAB_ICONS: Record<SettingsTab, typeof Cpu> = {
  engines: Cpu,
  keys: KeyRound,
  voices: Users,
  general: SlidersHorizontal,
};

export function SettingsView({
  activeTab,
  onChangeTab,
  theme,
  onChangeTheme,
  config,
  engineSettings,
  readiness,
  voices,
  defaultHostVoiceId,
  geminiPresets,
  localCapabilities,
  onConfigUpdated,
  onUpdateSettings,
  onRefreshVoices,
  onOpenVoiceLibrary,
}: SettingsViewProps) {
  const ttsCaps = getTtsEngineCapabilities(engineSettings.ttsEngine);
  const llmReady = isTextLlmConfigured(config);

  return (
    <div className="w-full flex flex-col gap-6 min-w-0">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">设置</h1>
        <p className="text-sm text-muted-foreground">
          编排听写、改写与配音路线，按需管理云端凭证、音色主持人及输出目录。
        </p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => onChangeTab(v as SettingsTab)}
        className="flex flex-col gap-6 w-full"
      >
        <TabsList className="grid grid-cols-4 sm:inline-flex h-9 w-full sm:w-fit">
          {SETTINGS_TABS.map((tab) => {
            const Icon = TAB_ICONS[tab.value];
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="px-1.5 sm:px-3.5 text-xs sm:text-sm"
              >
                <Icon className="h-3.5 w-3.5 shrink-0 hidden sm:inline" aria-hidden="true" />
                <span className="sm:hidden truncate">{tab.shortLabel}</span>
                <span className="hidden sm:inline truncate">{tab.label}</span>
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="engines" className="m-0">
          <EngineSettingsView
            config={config}
            settings={engineSettings}
            readiness={readiness}
            onConfigUpdated={onConfigUpdated}
            onUpdateSettings={onUpdateSettings}
            onOpenVoiceLibrary={onOpenVoiceLibrary}
            onOpenKeysView={() => onChangeTab('keys')}
          />
        </TabsContent>

        <TabsContent value="keys" className="m-0 flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="text-muted-foreground shrink-0">当前三环节：</span>
              <Badge variant="outline" className="min-w-0 shrink">
                听写 · {engineSettings.asrMode === 'local' ? '本地' : 'Gemini'}
              </Badge>
              <Badge variant="outline" className="min-w-0 shrink">
                改写 · {llmReady ? formatActiveTextLlmLabel(config) : '外部 AI 半自动'}
              </Badge>
              <Badge variant="outline" className="min-w-0 shrink">
                配音 · {ttsCaps.label}
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => onChangeTab('engines')}
              className="text-xs text-foreground underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0"
            >
              调整路线与混搭
            </button>
          </div>

          <TextLlmProviderCard config={config} onConfigUpdated={onConfigUpdated} />
          <ApiKeyPoolCard
            config={config}
            requiredByPipeline={readiness.requiredCredentials.gemini}
            onConfigUpdated={onConfigUpdated}
          />
          <UsageDashboardCard textLlmProvider={config?.textLlmProvider} />
        </TabsContent>

        <TabsContent value="voices" className="m-0">
          <VoiceLibraryView
            embedded
            voices={voices}
            ttsEngine={engineSettings.ttsEngine}
            config={config}
            defaultHostVoiceId={defaultHostVoiceId}
            geminiPresets={geminiPresets}
            localCapabilities={localCapabilities}
            onRefreshVoices={onRefreshVoices}
            onConfigUpdated={onConfigUpdated}
            onGoEngineSettings={() => onChangeTab('engines')}
          />
        </TabsContent>

        <TabsContent value="general" className="m-0">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 flex flex-col gap-6 min-w-0">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">界面外观</CardTitle>
                  <CardDescription>
                    默认跟随操作系统浅色与深色切换，也可在此手动锁定固定外观。
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Tabs value={theme} onValueChange={(v) => onChangeTheme(v as ThemePreference)}>
                    <TabsList className="grid grid-cols-3 sm:inline-flex h-9 w-full sm:w-fit">
                      <TabsTrigger value="system" className="px-2 sm:px-3.5 text-xs sm:text-sm">
                        <Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          跟随系统<span className="hidden sm:inline">（默认）</span>
                        </span>
                      </TabsTrigger>
                      <TabsTrigger value="light" className="px-2 sm:px-3.5 text-xs sm:text-sm">
                        <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>浅色</span>
                      </TabsTrigger>
                      <TabsTrigger value="dark" className="px-2 sm:px-3.5 text-xs sm:text-sm">
                        <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>深色</span>
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </CardContent>
              </Card>

              <ListenerProfileCard config={config} onConfigUpdated={onConfigUpdated} />
            </div>

            <div className="lg:col-span-5 flex flex-col gap-6 min-w-0">
              <BackendConfigCard config={config} onConfigUpdated={onConfigUpdated} />

              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Github className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
                    <CardTitle className="text-base">关于与反馈</CardTitle>
                  </div>
                  <CardDescription>
                    本项目开源托管在 GitHub，欢迎查看源码或提交问题与建议。
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-2.5">
                  <a
                    href="https://github.com/bosens-China/commutecast-studio"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    <Github className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>GitHub 仓库</span>
                    <ExternalLink className="h-3 w-3 opacity-65" aria-hidden="true" />
                  </a>
                  <a
                    href="https://github.com/bosens-China/commutecast-studio/issues/new"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>问题反馈与建议</span>
                    <ExternalLink className="h-3 w-3 opacity-65" aria-hidden="true" />
                  </a>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
