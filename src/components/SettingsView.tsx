import {
  ArrowRight,
  Cpu,
  ExternalLink,
  FolderSync,
  Github,
  KeyRound,
  MessageSquare,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
  Users,
} from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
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
import { ApiKeyPoolCard } from './keys/ApiKeyPoolCard';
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
  voices: VoiceProfile[];
  defaultHostVoiceId: string;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onConfigUpdated: (next: PublicConfig) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onRefreshVoices: () => Promise<void>;
  onOpenVoiceLibrary: () => void;
}

export function SettingsView({
  activeTab,
  onChangeTab,
  theme,
  onChangeTheme,
  config,
  engineSettings,
  voices,
  defaultHostVoiceId,
  geminiPresets,
  localCapabilities,
  onConfigUpdated,
  onUpdateSettings,
  onRefreshVoices,
  onOpenVoiceLibrary,
}: SettingsViewProps) {
  return (
    <div className="w-full flex flex-col gap-6 min-w-0">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">设置</h1>
        <p className="text-sm text-muted-foreground">
          管理界面外观、听众偏好、API 密钥与用量图表、语音引擎及音色库。
        </p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => onChangeTab(v as SettingsTab)}
        className="flex flex-col gap-6 w-full"
      >
        <TabsList className="grid grid-cols-4 sm:inline-flex h-9 w-full sm:w-fit">
          <TabsTrigger value="general" className="px-1.5 sm:px-3.5 text-xs sm:text-sm">
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0 hidden sm:inline"
              aria-hidden="true"
            />
            <span className="truncate">常规</span>
          </TabsTrigger>
          <TabsTrigger value="keys" className="px-1.5 sm:px-3.5 text-xs sm:text-sm">
            <KeyRound className="h-3.5 w-3.5 shrink-0 hidden sm:inline" aria-hidden="true" />
            <span className="truncate">密钥用量</span>
          </TabsTrigger>
          <TabsTrigger value="engines" className="px-1.5 sm:px-3.5 text-xs sm:text-sm">
            <Cpu className="h-3.5 w-3.5 shrink-0 hidden sm:inline" aria-hidden="true" />
            <span className="truncate">引擎硬件</span>
          </TabsTrigger>
          <TabsTrigger value="voices" className="px-1.5 sm:px-3.5 text-xs sm:text-sm">
            <Users className="h-3.5 w-3.5 shrink-0 hidden sm:inline" aria-hidden="true" />
            <span className="truncate">音色库</span>
          </TabsTrigger>
        </TabsList>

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
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <FolderSync
                      className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <CardTitle className="text-base">网盘同步与多端收听</CardTitle>
                  </div>
                  <CardDescription>
                    将成品输出目录对接本地网盘同步文件夹，实现跨设备自动收听。
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    可在「引擎硬件」中将播客成品输出目录直接指向本地网盘同步文件夹（如 iCloud
                    云盘、阿里云盘、百度网盘同步目录）。生成的 MP3 已内嵌封面图与 ID3
                    标签，手机网盘或任意播放器都能直接收听。
                  </p>
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onChangeTab('engines')}
                    >
                      前往配置输出目录
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Github className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
                    <CardTitle className="text-base">关于与反馈</CardTitle>
                  </div>
                  <CardDescription>
                    本项目开源托管在 GitHub，欢迎查看源码、点亮 Star，或直接提交问题与功能建议。
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    遇到解析失败、语音合成异常，或有想补充的播客工作流想法时，可以直接在 GitHub
                    提交说明，我们会持续跟进改进。
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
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
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="keys" className="m-0 flex flex-col gap-6">
          <ApiKeyPoolCard config={config} onConfigUpdated={onConfigUpdated} />
          <UsageDashboardCard />
        </TabsContent>

        <TabsContent value="engines" className="m-0">
          <EngineSettingsView
            settings={engineSettings}
            onUpdateSettings={onUpdateSettings}
            onOpenVoiceLibrary={onOpenVoiceLibrary}
            onOpenKeysView={() => onChangeTab('keys')}
          />
        </TabsContent>

        <TabsContent value="voices" className="m-0">
          <VoiceLibraryView
            embedded
            voices={voices}
            ttsEngine={engineSettings.ttsEngine}
            defaultHostVoiceId={defaultHostVoiceId}
            geminiPresets={geminiPresets}
            localCapabilities={localCapabilities}
            onRefreshVoices={onRefreshVoices}
            onConfigUpdated={onConfigUpdated}
            onGoEngineSettings={() => onChangeTab('engines')}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
