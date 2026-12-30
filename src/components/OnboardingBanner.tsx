import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Loader2,
  Square,
  Users,
  Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useVoicePreview } from '../hooks/useVoicePreview';
import type {
  EngineSettings,
  LocalTtsCapabilities,
  PresetVoiceOption,
  RecommendedModel,
  WorkflowProfile,
} from '../types';
import { WORKFLOW_PROFILE_META, type ReadinessSummary } from '../utils/readiness';
import { FALLBACK_GEMINI_PRESETS } from './synthesize/voiceBindingUtils';
import { LocalDualModelChecklist } from './LocalDualModelChecklist';

interface OnboardingBannerProps {
  open: boolean;
  activeProfile: WorkflowProfile;
  readiness: ReadinessSummary;
  checking?: boolean;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onSelectProfile: (profile: WorkflowProfile, patch: Partial<EngineSettings>) => Promise<void>;
  onCompleteSetup: () => Promise<void>;
  onDismissForSession: () => void;
  onOpenEngineSettings: () => void;
  onOpenKeysView: () => void;
  onOpenVoiceLibrary: () => void;
}

const PROFILE_ORDER: WorkflowProfile[] = ['hybrid-free', 'cloud-full', 'local-offline'];

export function OnboardingBanner({
  open,
  activeProfile,
  readiness,
  checking = false,
  geminiPresets,
  localCapabilities,
  onSelectProfile,
  onCompleteSetup,
  onDismissForSession,
  onOpenEngineSettings,
  onOpenKeysView,
  onOpenVoiceLibrary,
}: OnboardingBannerProps) {
  const [saving, setSaving] = useState(false);
  const [showAllPresets, setShowAllPresets] = useState(false);
  const [localModels, setLocalModels] = useState<RecommendedModel[]>([]);
  const preview = useVoicePreview();
  const { stop: stopPreview, clearError: clearPreviewError } = preview;

  useEffect(() => {
    if (!open) {
      stopPreview();
      clearPreviewError();
    }
  }, [open, stopPreview, clearPreviewError]);

  useEffect(() => {
    if (!open || activeProfile !== 'local-offline') return;
    let cancelled = false;
    void fetch('/api/models/recommended')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { models?: RecommendedModel[] } | null) => {
        if (!cancelled && Array.isArray(data?.models)) setLocalModels(data.models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, activeProfile]);

  const handleClose = () => {
    preview.stop();
    preview.clearError();
    onDismissForSession();
  };

  const handlePickProfile = async (profile: WorkflowProfile) => {
    preview.stop();
    preview.clearError();
    setShowAllPresets(false);
    const meta = WORKFLOW_PROFILE_META[profile];
    await onSelectProfile(profile, {
      asrMode: meta.asrMode,
      ttsEngine: meta.ttsEngine,
      ttsMode: meta.ttsEngine === 'local' ? 'local' : 'cloud',
    });
  };

  const handleFinish = async () => {
    preview.stop();
    setSaving(true);
    try {
      await onCompleteSetup();
    } finally {
      setSaving(false);
    }
  };

  const hasMissingEngineCheck = readiness.checks.some((c) => !c.ok && c.targetView === 'engines');

  const activeTtsEngine = WORKFLOW_PROFILE_META[activeProfile].ttsEngine;
  const routePresets = useMemo<PresetVoiceOption[]>(() => {
    if (activeTtsEngine === 'local') {
      const detected = localCapabilities?.presetVoices ?? [];
      if (detected.length > 0) return detected;
      return [
        { id: 'default', label: '本地默认音色', engine: 'local', tone: '随本地 TTS 模型决定' },
      ];
    }
    return geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  }, [activeTtsEngine, localCapabilities, geminiPresets]);

  const visiblePresets = useMemo(() => {
    if (showAllPresets || routePresets.length <= 5) return routePresets;
    const primary = routePresets.filter((p) => p.language !== 'en');
    return primary.length > 0 ? primary.slice(0, 5) : routePresets.slice(0, 5);
  }, [routePresets, showAllPresets]);

  const hiddenCount = Math.max(0, routePresets.length - visiblePresets.length);
  const ttsReadyForPreview = !readiness.synthesizeDisabledReason;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3.5 pr-12 border-b border-border shrink-0">
          <DialogTitle className="text-base flex items-center gap-2">
            <Compass className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
            快速配置与路线选择
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            选择偏好的成本与硬件模式，随时可在侧边栏底部重新打开；YouTube 字幕提取与外部 AI
            始终免配置可用。
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {/* 1. Mode / Route Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {PROFILE_ORDER.map((key) => {
              const meta = WORKFLOW_PROFILE_META[key];
              const selected = activeProfile === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => void handlePickProfile(key)}
                  className={`rounded-lg border p-3 text-left transition-colors space-y-1 cursor-pointer ${
                    selected
                      ? 'border-foreground bg-muted/50 shadow-xs'
                      : 'border-border bg-background hover:border-foreground/40'
                  }`}
                >
                  <div className="text-xs font-medium text-foreground">{meta.title}</div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{meta.tagline}</p>
                </button>
              );
            })}
          </div>

          {/* 2. Route Readiness Checklist */}
          <div className="rounded-lg bg-muted/40 p-3.5 space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              当前路线（{WORKFLOW_PROFILE_META[activeProfile].title}）环境检查
            </div>
            {checking ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                正在检测本机依赖与密钥状态...
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {readiness.checks.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0 text-xs"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {item.ok ? (
                        <CheckCircle2
                          className="h-3.5 w-3.5 text-emerald-600 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="h-3.5 w-3.5 text-amber-600 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className={item.ok ? 'text-foreground' : 'text-foreground font-medium'}>
                        {item.label}
                      </span>
                    </span>
                    {!item.ok && <span className="text-xs text-muted-foreground">{item.hint}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {activeProfile === 'local-offline' && (
            <LocalDualModelChecklist
              models={localModels}
              localCapabilities={localCapabilities}
              onGoEngineSettings={() => {
                handleClose();
                onOpenEngineSettings();
              }}
            />
          )}

          {/* 3. Default Preset Voices Audition */}
          <div className="rounded-lg bg-muted/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-medium text-foreground">
                  {activeTtsEngine === 'local' ? '本地默认预置音色试听' : 'Gemini 默认音色试听'}
                </div>
                <p className="text-xs text-muted-foreground">
                  {ttsReadyForPreview
                    ? '先听一耳朵再决定，首次试听自动本地缓存；不合胃口可随时去音色库定制。'
                    : '完成当前路线的语音配置后即可现场试听，不合胃口也可去音色库上传干声或定制声线。'}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  handleClose();
                  onOpenVoiceLibrary();
                }}
                className="text-xs text-muted-foreground hover:text-foreground shrink-0"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                去音色库定制
              </Button>
            </div>

            {preview.error && (
              <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{preview.error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {visiblePresets.map((preset) => {
                const source =
                  activeTtsEngine === 'local'
                    ? preset.id === 'default'
                      ? 'local-default'
                      : 'local-preset'
                    : 'gemini-preset';
                const key = `onboarding:${activeTtsEngine}:${preset.id}`;
                const isLoading = preview.loadingKey === key;
                const isPlaying = preview.playingKey === key;

                return (
                  <div
                    key={preset.id}
                    className="flex items-center justify-between gap-2 rounded-md bg-background px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground truncate">
                        {preset.label}
                      </div>
                      {preset.tone && (
                        <div className="text-xs text-muted-foreground truncate">{preset.tone}</div>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant={isPlaying ? 'default' : 'outline'}
                      size="xs"
                      disabled={!ttsReadyForPreview && !isPlaying}
                      title={
                        !ttsReadyForPreview
                          ? (readiness.synthesizeDisabledReason ?? undefined)
                          : undefined
                      }
                      onClick={() =>
                        void preview.togglePreview({
                          key,
                          source,
                          voiceId: preset.id,
                          engine: activeTtsEngine,
                        })
                      }
                      className="shrink-0 h-7 px-2.5 text-xs"
                    >
                      {isLoading ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : isPlaying ? (
                        <Square className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      {isLoading ? '生成中' : isPlaying ? '停止' : '试听'}
                    </Button>
                  </div>
                );
              })}
            </div>

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllPresets(true)}
                className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
              >
                展开其余 {hiddenCount} 个预置音色
              </button>
            )}
          </div>
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 px-5 py-3.5 border-t border-border bg-muted/40 flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClose}
            className="h-8 w-full sm:w-auto"
          >
            先逛逛，稍后配置
          </Button>
          <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center sm:justify-end gap-2">
            {readiness.hasMissingKey && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  handleClose();
                  onOpenKeysView();
                }}
                className="h-8 w-full sm:w-auto"
              >
                去配置密钥
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            {hasMissingEngineCheck && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  handleClose();
                  onOpenEngineSettings();
                }}
                className="h-8 w-full sm:w-auto"
              >
                引擎与硬件修复
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleFinish()}
              className="h-8 w-full sm:w-auto"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              完成配置
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
