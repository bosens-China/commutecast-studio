import { ArrowRight, CheckCircle2, Info, Layers, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  EngineSettings,
  PublicConfig,
  TextLlmProvider,
  TtsEngine,
  WorkflowProfile,
} from '../../types';
import {
  type ReadinessSummary,
  WORKFLOW_PRESET_ORDER,
  WORKFLOW_PROFILE_META,
} from '../../utils/readiness';
import { formatActiveTextLlmLabel, isTextLlmConfigured } from '../../utils/textLlm';
import { getTtsEngineCapabilities } from '../../utils/ttsCapabilities';

interface PipelineComposerCardProps {
  config: PublicConfig | null;
  settings: EngineSettings;
  readiness: ReadinessSummary;
  onSelectPreset: (profile: WorkflowProfile, patch: Partial<EngineSettings>) => void;
  onPatchConfig: (payload: Record<string, unknown>) => void;
  onSyncEngine: (patch: Partial<EngineSettings>) => void;
  onOpenKeysView: () => void;
  onOpenVoiceLibrary: () => void;
}

const LLM_OPTIONS: Array<{ value: TextLlmProvider; label: string }> = [
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'qwen', label: '千问（阿里云百炼）' },
  { value: 'chatgpt-plan', label: 'ChatGPT 订阅（OpenAI）' },
  { value: 'openai-compat', label: '自定义 OpenAI 兼容' },
];

export function PipelineComposerCard({
  config,
  settings,
  readiness,
  onSelectPreset,
  onPatchConfig,
  onSyncEngine,
  onOpenKeysView,
  onOpenVoiceLibrary,
}: PipelineComposerCardProps) {
  const llmProvider: TextLlmProvider = config?.textLlmProvider ?? 'gemini';
  const llmReady = isTextLlmConfigured(config);
  const asrReady = !readiness.asrDisabledReason;
  const ttsReady = !readiness.synthesizeDisabledReason;
  const ttsCaps = getTtsEngineCapabilities(settings.ttsEngine);

  return (
    <Card>
      <CardHeader className="border-b pb-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5 min-w-0">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
              工作路线与三环节编排
            </CardTitle>
            <CardDescription className="text-xs">
              先选快捷预设，也可以按「听写 → 改写 → 配音」自由混搭本地引擎与不同云端厂商。
            </CardDescription>
          </div>
          {readiness.isCustomMix && (
            <Badge variant="outline" className="min-w-0 shrink">
              自定义混搭
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {WORKFLOW_PRESET_ORDER.map((key) => {
            const meta = WORKFLOW_PROFILE_META[key];
            const selected = readiness.profile === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() =>
                  onSelectPreset(key, {
                    asrMode: meta.asrMode,
                    ttsEngine: meta.ttsEngine,
                    ttsMode: meta.ttsEngine === 'local' ? 'local' : 'cloud',
                  })
                }
                className={`rounded-lg border p-2.5 text-left transition-colors flex flex-col gap-1 cursor-pointer min-w-0 ${
                  selected
                    ? 'border-foreground bg-muted/50 shadow-xs'
                    : 'border-border bg-background hover:border-foreground/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-foreground truncate">{meta.title}</span>
                  {selected && (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-emerald-600 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                  {meta.tagline}
                </p>
              </button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {/* Stage 1: ASR */}
          <div className="rounded-lg bg-muted/40 p-3 flex flex-col gap-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">① 听写原文（ASR）</span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                <span
                  className={`h-2 w-2 rounded-full ${asrReady ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
                {asrReady ? '就绪' : '待启动/配置'}
              </span>
            </div>
            <Select
              value={settings.asrMode}
              onValueChange={(v) => v && onSyncEngine({ asrMode: v as 'local' | 'cloud' })}
            >
              <SelectTrigger aria-label="听写引擎" className="w-full h-9 text-xs bg-background">
                <SelectValue>
                  {settings.asrMode === 'local' ? '本地 Qwen3-ASR（免 Key）' : '云端 Gemini 转写'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">本地 Qwen3-ASR（免 Key）</SelectItem>
                <SelectItem value="cloud">云端 Gemini 转写</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {settings.asrMode === 'local' ? 'YouTube 字幕直抓无需启动' : '需配置 Gemini 凭据'}
              </span>
              {settings.asrMode === 'cloud' && !config?.hasGeminiApiKey && (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs shrink-0"
                  onClick={onOpenKeysView}
                >
                  去配凭证
                </Button>
              )}
            </div>
          </div>

          {/* Stage 2: Text LLM */}
          <div className="rounded-lg bg-muted/40 p-3 flex flex-col gap-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">② 改写剧本（LLM）</span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                <span
                  className={`h-2 w-2 rounded-full ${llmReady ? 'bg-emerald-500' : 'bg-sky-500'}`}
                  aria-hidden="true"
                />
                {llmReady ? '全自动' : '半自动'}
              </span>
            </div>
            <Select
              value={llmProvider}
              onValueChange={(v) => v && onPatchConfig({ textLlmProvider: v })}
            >
              <SelectTrigger aria-label="文本改写模型" className="w-full h-9 text-xs bg-background">
                <SelectValue>
                  {LLM_OPTIONS.find((o) => o.value === llmProvider)?.label ?? llmProvider}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {LLM_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {llmReady ? formatActiveTextLlmLabel(config) : '未配凭据时可走外部网页 AI 粘贴'}
              </span>
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto p-0 text-xs shrink-0"
                onClick={onOpenKeysView}
              >
                {llmReady ? '管理凭证' : '去配置'}
              </Button>
            </div>
          </div>

          {/* Stage 3: TTS */}
          <div className="rounded-lg bg-muted/40 p-3 flex flex-col gap-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">③ 合成配音（TTS）</span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                <span
                  className={`h-2 w-2 rounded-full ${ttsReady ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
                {ttsReady ? '就绪' : '待启动/配置'}
              </span>
            </div>
            <Select
              value={settings.ttsEngine}
              onValueChange={(v) => {
                if (!v) return;
                const nextEngine = v as TtsEngine;
                onSyncEngine({
                  ttsEngine: nextEngine,
                  ttsMode: nextEngine === 'local' ? 'local' : 'cloud',
                });
              }}
            >
              <SelectTrigger aria-label="语音合成引擎" className="w-full h-9 text-xs bg-background">
                <SelectValue>
                  {settings.ttsEngine === 'local'
                    ? '本地 Qwen3-TTS（支持克隆）'
                    : '云端 Gemini TTS（内置音色）'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">本地 Qwen3-TTS（支持克隆）</SelectItem>
                <SelectItem value="gemini">云端 Gemini TTS（内置音色）</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {ttsCaps.supportsCloning ? '支持原主讲人提取 + 自录主持' : '可选默认内置主持人'}
              </span>
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto p-0 text-xs shrink-0"
                onClick={onOpenVoiceLibrary}
              >
                音色与主持
              </Button>
            </div>
          </div>
        </div>

        {readiness.automationLevel === 'semi-auto' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground min-w-0 flex-1">
              <Info className="h-3.5 w-3.5 text-sky-600 shrink-0" aria-hidden="true" />
              <span>
                当前为 <strong className="text-foreground">半自动模式</strong>
                ：听写与配音已就绪，改写时可一键复制去外部网页 AI
                再贴回；补配任意线上文本模型即可升级全自动。
              </span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={onOpenKeysView}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              补配文本模型
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
