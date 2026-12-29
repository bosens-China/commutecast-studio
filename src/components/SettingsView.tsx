import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FolderSync,
  Gauge,
  Github,
  KeyRound,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from 'cn';
import type {
  EngineSettings,
  PublicConfig,
  SettingsTab,
  SpeechPacingPreset,
  ThemePreference,
} from '../types';
import { ApiKeyPoolCard } from './keys/ApiKeyPoolCard';
import { UsageDashboardCard } from './keys/UsageDashboardCard';
import { EngineSettingsView } from './EngineSettingsView';
import { ListenerProfileCard } from './ListenerProfileCard';

const SPEECH_PACING_OPTIONS: Array<{
  value: SpeechPacingPreset;
  label: string;
  recommended?: boolean;
  rateLabel: string;
  desc: string;
}> = [
  {
    value: 'relaxed',
    label: '深度慢听',
    rateLabel: '约 220 字/分',
    desc: '硬核底层 / 陌生领域 / 睡前，留白更从容',
  },
  {
    value: 'balanced',
    label: '舒适通勤',
    recommended: true,
    rateLabel: '约 255 字/分',
    desc: '符合中文听觉理解黄金区，开车与做家务耐听不累',
  },
  {
    value: 'brisk',
    label: '高效明快',
    rateLabel: '约 300 字/分',
    desc: '熟悉领域高效速听，节奏更紧凑',
  },
];

export interface SettingsViewProps {
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  config: PublicConfig | null;
  engineSettings: EngineSettings;
  onConfigUpdated: (next: PublicConfig) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenVoiceLibrary: () => void;
}

export function SettingsView({
  activeTab,
  onChangeTab,
  theme,
  onChangeTheme,
  config,
  engineSettings,
  onConfigUpdated,
  onUpdateSettings,
  onOpenVoiceLibrary,
}: SettingsViewProps) {
  const [savingPacing, setSavingPacing] = useState(false);
  const [pacingError, setPacingError] = useState<string | null>(null);
  const [pacingSaved, setPacingSaved] = useState(false);
  const activePacing: SpeechPacingPreset = config?.speechPacing ?? 'balanced';

  const handleSelectPacing = async (next: SpeechPacingPreset) => {
    if (next === activePacing || savingPacing) return;
    setSavingPacing(true);
    setPacingError(null);
    setPacingSaved(false);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speechPacing: next }),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setPacingError(data.error || '保存播客语速偏好失败，请重试。');
        return;
      }
      if ('host' in data && typeof data.host === 'string') {
        onConfigUpdated(data);
      } else if (config) {
        onConfigUpdated({ ...config, speechPacing: next });
      }
      setPacingSaved(true);
    } catch (err) {
      setPacingError(err instanceof Error ? err.message : '网络异常，保存失败。');
    } finally {
      setSavingPacing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">设置</h1>
        <p className="text-sm text-muted-foreground">
          统一管理界面外观、API 密钥、费用账本、语音引擎与本地输出目录。
        </p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => onChangeTab(v as SettingsTab)}
        className="space-y-5 max-w-5xl"
      >
        <TabsList className="grid grid-cols-3 sm:inline-flex h-9 w-full sm:w-fit">
          <TabsTrigger value="general" className="px-2 sm:px-4 text-xs sm:text-sm">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">外观与常规</span>
          </TabsTrigger>
          <TabsTrigger value="keys" className="px-2 sm:px-4 text-xs sm:text-sm">
            <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">密钥与用量</span>
          </TabsTrigger>
          <TabsTrigger value="engines" className="px-2 sm:px-4 text-xs sm:text-sm">
            <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">引擎与硬件</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="m-0 space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">界面外观</CardTitle>
              <CardDescription>
                默认跟随操作系统浅色与深色切换，也可在此手动锁定固定外观。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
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
              <p className="text-xs text-muted-foreground">
                {theme === 'system'
                  ? '当前正跟随系统外观自动切换，无需手动干预。'
                  : theme === 'light'
                    ? '当前已锁定为浅色外观。'
                    : '当前已锁定为深色外观。'}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Gauge className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
                  <CardTitle className="text-base">播客语速与节奏</CardTitle>
                </div>
                {savingPacing ? (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    保存中…
                  </span>
                ) : pacingSaved ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    已生效
                  </span>
                ) : null}
              </div>
              <CardDescription>
                此设置同时联动章节时长规划、脚本字数预算、语音合成语速与无损停顿间隔。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div
                role="radiogroup"
                aria-label="播客语速与节奏预设"
                className="grid grid-cols-1 md:grid-cols-3 gap-2.5"
              >
                {SPEECH_PACING_OPTIONS.map((opt) => {
                  const selected = activePacing === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={savingPacing}
                      onClick={() => void handleSelectPacing(opt.value)}
                      className={cn(
                        'rounded-lg border p-3.5 text-left transition-colors flex flex-col gap-1.5 min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        selected
                          ? 'border-foreground bg-muted/60 shadow-xs'
                          : 'border-border bg-background hover:border-foreground/40 hover:bg-muted/25'
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-medium text-foreground truncate">
                            {opt.label}
                          </span>
                          {opt.recommended && (
                            <Badge variant="secondary" className="min-w-0 shrink text-xs px-1.5">
                              默认推荐
                            </Badge>
                          )}
                        </div>
                        <span className="text-xs font-medium tabular-nums text-muted-foreground shrink-0">
                          {opt.rateLabel}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed break-words">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
              {pacingError && (
                <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{pacingError}</span>
                </p>
              )}
            </CardContent>
          </Card>

          <ListenerProfileCard config={config} onConfigUpdated={onConfigUpdated} />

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
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground leading-relaxed">
                可在「引擎与硬件 → 输出目录与密钥状态概览」中将成品输出目录（
                <code className="font-mono text-xs text-foreground">outputDir</code>
                ）直接指向本地网盘同步文件夹（如 iCloud 云盘、阿里云盘、百度网盘同步目录）。生成的
                MP3 已内嵌封面图与 ID3 标题/作者标签，手机网盘或任意播放器都能直接美观收听。
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onChangeTab('engines')}
                >
                  前往引擎与硬件配置目录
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
        </TabsContent>

        <TabsContent value="keys" className="m-0 space-y-6">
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
      </Tabs>
    </div>
  );
}
