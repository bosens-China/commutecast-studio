import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, Info, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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
  PublicConfig,
  RecommendedModel,
  WorkflowProfile,
} from '../types';
import { type ReadinessSummary, WORKFLOW_PROFILE_META } from '../utils/readiness';
import { getTtsEngineCapabilities, resolveHostVoiceRef } from '../utils/ttsCapabilities';
import { FALLBACK_GEMINI_PRESETS } from './synthesize/voiceBindingUtils';
import { LocalDualModelChecklist } from './LocalDualModelChecklist';
import { OnboardingHostRecorder } from './OnboardingHostRecorder';
import { OnboardingStep1Body } from './OnboardingStep1Body';
import { OnboardingVoiceAudition } from './OnboardingVoiceAudition';

interface OnboardingBannerProps {
  open: boolean;
  config: PublicConfig | null;
  engineSettings: EngineSettings;
  activeProfile: WorkflowProfile;
  readiness: ReadinessSummary;
  checking?: boolean;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onConfigUpdated: (next: PublicConfig) => void;
  onRefreshVoices?: () => Promise<void>;
  onSelectProfile: (profile: WorkflowProfile, patch: Partial<EngineSettings>) => Promise<void>;
  onCompleteSetup: () => Promise<void>;
  onDismissForSession: () => void;
  onOpenEngineSettings: () => void;
  onOpenKeysView: () => void;
  onOpenVoiceLibrary: () => void;
}

export function OnboardingBanner({
  open,
  config,
  engineSettings,
  activeProfile,
  readiness,
  checking = false,
  geminiPresets,
  localCapabilities,
  onConfigUpdated,
  onRefreshVoices,
  onSelectProfile,
  onCompleteSetup,
  onDismissForSession,
  onOpenEngineSettings,
  onOpenKeysView,
  onOpenVoiceLibrary,
}: OnboardingBannerProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const [pinningRef, setPinningRef] = useState<string | null>(null);
  const [showAllPresets, setShowAllPresets] = useState(false);
  const [localModels, setLocalModels] = useState<RecommendedModel[]>([]);
  const preview = useVoicePreview();
  const { stop: stopPreview, clearError: clearPreviewError } = preview;

  const actualTtsEngine = engineSettings.ttsEngine;
  const ttsCaps = getTtsEngineCapabilities(actualTtsEngine);

  useEffect(() => {
    if (!open) {
      stopPreview();
      clearPreviewError();
    }
  }, [open, stopPreview, clearPreviewError]);

  useEffect(() => {
    if (!open || actualTtsEngine !== 'local') return;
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
  }, [open, actualTtsEngine]);

  const handleClose = () => {
    preview.stop();
    preview.clearError();
    setStep(1);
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

  const handlePinHostPreset = async (canonicalRef: string) => {
    setPinningRef(canonicalRef || 'clearing');
    try {
      const payload: Record<string, unknown> = {
        defaultHostVoiceByEngine: { [actualTtsEngine]: canonicalRef },
      };
      if (actualTtsEngine === 'local' && !canonicalRef) {
        payload.defaultHostVoiceId = '';
      }
      const res = await fetch('/api/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) onConfigUpdated((await res.json()) as PublicConfig);
    } finally {
      setPinningRef(null);
    }
  };

  const handleFinish = async () => {
    preview.stop();
    setSaving(true);
    try {
      await onCompleteSetup();
      setStep(1);
    } finally {
      setSaving(false);
    }
  };

  const routePresets = useMemo<PresetVoiceOption[]>(() => {
    if (actualTtsEngine === 'local') {
      const detected = localCapabilities?.presetVoices ?? [];
      if (detected.length > 0) return detected;
      return [
        { id: 'default', label: '本地默认音色', engine: 'local', tone: '随本地 TTS 模型决定' },
      ];
    }
    return geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  }, [actualTtsEngine, localCapabilities, geminiPresets]);

  const visiblePresets = useMemo(() => {
    if (showAllPresets || routePresets.length <= 5) return routePresets;
    const primary = routePresets.filter((p) => p.language !== 'en');
    return primary.length > 0 ? primary.slice(0, 5) : routePresets.slice(0, 5);
  }, [routePresets, showAllPresets]);

  const hiddenCount = Math.max(0, routePresets.length - visiblePresets.length);
  const ttsReadyForPreview = !readiness.synthesizeDisabledReason;
  const activeHostVoiceRef = resolveHostVoiceRef(config, actualTtsEngine);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3.5 pr-12 border-b border-border shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-base flex items-center gap-2">
              <Compass className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
              {step === 1
                ? '快速配置 · 第 1 步：选路线与文本模型'
                : '快速配置 · 第 2 步：声音与固定主持人'}
            </DialogTitle>
            <Badge variant="secondary" className="min-w-0 shrink text-xs">
              {step} / 2
            </Badge>
          </div>
          <DialogDescription className="text-xs leading-relaxed">
            {step === 1
              ? '推荐「混合模式」：本地做听写与配音克隆、线上做文本改写；也可不配 Key 先走半自动，随时可在设置里自由混搭。'
              : ttsCaps.supportsCloning
                ? '当前语音引擎支持克隆：单人播客可提取原视频主讲人音色，也可录 5 秒自己的声音当固定主持人。'
                : '当前语音引擎使用内置音色：可试听并直接点选一个喜欢的声音作为固定主持人。'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
          {step === 1 ? (
            <OnboardingStep1Body
              config={config}
              activeProfile={activeProfile}
              readiness={readiness}
              checking={checking}
              onPickProfile={(p) => void handlePickProfile(p)}
              onConfigUpdated={onConfigUpdated}
              onNavigateFix={(target) => {
                handleClose();
                if (target === 'keys') onOpenKeysView();
                else onOpenEngineSettings();
              }}
            />
          ) : (
            <>
              {ttsCaps.supportsCloning ? (
                <OnboardingHostRecorder
                  ttsEngine={actualTtsEngine}
                  onConfigUpdated={onConfigUpdated}
                  onRefreshVoices={onRefreshVoices}
                />
              ) : (
                <div className="rounded-lg bg-muted/45 p-3.5 flex items-start gap-2 text-xs text-muted-foreground">
                  <Info className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    当前使用 <strong className="text-foreground">{ttsCaps.label}</strong>
                    （内置精品音色，暂不支持声音克隆）。直接在下方试听并点选「设主持」即可；如需提取原视频主讲人或录自己的声音，可随时切换至本地
                    TTS。
                  </span>
                </div>
              )}

              <OnboardingVoiceAudition
                activeTtsEngine={actualTtsEngine}
                preferredHardware={engineSettings.preferredHardware}
                visiblePresets={visiblePresets}
                hiddenCount={hiddenCount}
                ttsReadyForPreview={ttsReadyForPreview}
                disabledReason={readiness.synthesizeDisabledReason}
                activeHostVoiceRef={activeHostVoiceRef}
                pinningRef={pinningRef}
                preview={preview}
                onPinHostVoice={(ref) => void handlePinHostPreset(ref)}
                onOpenKeysView={() => {
                  handleClose();
                  onOpenKeysView();
                }}
                onShowAll={() => setShowAllPresets(true)}
                onOpenVoiceLibrary={() => {
                  handleClose();
                  onOpenVoiceLibrary();
                }}
              />

              {actualTtsEngine === 'local' && (
                <LocalDualModelChecklist
                  models={localModels}
                  localCapabilities={localCapabilities}
                  onGoEngineSettings={() => {
                    handleClose();
                    onOpenEngineSettings();
                  }}
                />
              )}
            </>
          )}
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
          <div className="w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
            {step === 1 ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  preview.stop();
                  setStep(2);
                }}
                className="h-8 w-full sm:w-auto"
              >
                下一步：声音与主持
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    preview.stop();
                    setStep(1);
                  }}
                  className="h-8 w-full sm:w-auto"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  上一步
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  onClick={() => void handleFinish()}
                  className="h-8 w-full sm:w-auto"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  完成配置
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
