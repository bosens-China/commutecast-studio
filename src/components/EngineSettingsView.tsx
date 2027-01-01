import { useCallback, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { EngineSettings, ModelMirror, PublicConfig, WorkflowProfile } from '../types';
import type { ReadinessSummary } from '../utils/readiness';
import { DoctorCard } from './engines/DoctorCard';
import { EngineSwitcherCards } from './engines/EngineSwitcherCards';
import { LocalRuntimeCard } from './engines/LocalRuntimeCard';
import { ManualDeployGuideCard } from './engines/ManualDeployGuideCard';
import { ModelDownloadCard } from './engines/ModelDownloadCard';
import { PipelineComposerCard } from './engines/PipelineComposerCard';

interface EngineSettingsViewProps {
  config: PublicConfig | null;
  settings: EngineSettings;
  readiness: ReadinessSummary;
  onConfigUpdated: (next: PublicConfig) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenVoiceLibrary: () => void;
  onOpenKeysView: () => void;
}

export function EngineSettingsView({
  config,
  settings,
  readiness,
  onConfigUpdated,
  onUpdateSettings,
  onOpenVoiceLibrary,
  onOpenKeysView,
}: EngineSettingsViewProps) {
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [showLocalCards, setShowLocalCards] = useState(readiness.requiredCredentials.localRuntime);
  const [manualMirror, setManualMirror] = useState<ModelMirror | null>(null);
  const defaultMirror: ModelMirror =
    settings.preferredHardware === 'm1-pro' ? 'hf-mirror' : 'modelscope';
  const mirror = manualMirror ?? defaultMirror;
  const isCloudOnly = !readiness.requiredCredentials.localRuntime;

  const persistConfig = useCallback(
    (payload: Record<string, unknown>, note = '配置已自动保存') => {
      void fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const updated = (await res.json()) as PublicConfig;
          onConfigUpdated(updated);
          setAutoSaveNote(note);
          window.setTimeout(() => setAutoSaveNote(null), 2200);
        })
        .catch(() => {});
    },
    [onConfigUpdated]
  );

  const syncEnginePatch = useCallback(
    (patch: Partial<EngineSettings>) => {
      onUpdateSettings(patch);
      const persistable: Record<string, unknown> = {};
      if (patch.asrMode !== undefined) persistable.asrMode = patch.asrMode;
      if (patch.asrLocalBaseUrl !== undefined) persistable.asrLocalBaseUrl = patch.asrLocalBaseUrl;
      if (patch.asrLocalModel !== undefined) persistable.asrLocalModel = patch.asrLocalModel;
      if (patch.ttsEngine !== undefined) {
        persistable.ttsEngine = patch.ttsEngine;
        persistable.ttsMode = patch.ttsEngine === 'local' ? 'local' : 'cloud';
      } else if (patch.ttsMode !== undefined) {
        persistable.ttsMode = patch.ttsMode;
      }
      if (patch.ttsLocalBaseUrl !== undefined) persistable.ttsLocalBaseUrl = patch.ttsLocalBaseUrl;
      if (patch.ttsLocalModel !== undefined) persistable.ttsLocalModel = patch.ttsLocalModel;
      if (patch.preferredHardware !== undefined) {
        persistable.preferredHardware = patch.preferredHardware;
      }
      if (Object.keys(persistable).length > 0) {
        persistConfig(persistable, '引擎配置已自动保存');
      }
    },
    [onUpdateSettings, persistConfig]
  );

  const handleSelectPreset = useCallback(
    (profile: WorkflowProfile, patch: Partial<EngineSettings>) => {
      onUpdateSettings(patch);
      if (patch.asrMode === 'local' || patch.ttsEngine === 'local') {
        setShowLocalCards(true);
      }
      persistConfig(
        {
          workflowProfile: profile,
          asrMode: patch.asrMode,
          ttsEngine: patch.ttsEngine,
        },
        '工作路线已更新'
      );
    },
    [onUpdateSettings, persistConfig]
  );

  const localRuntimeContent = (
    <div className="flex flex-col gap-6">
      <LocalRuntimeCard mirror={mirror} onChangeMirror={setManualMirror} />
      <ModelDownloadCard
        hardware={settings.preferredHardware}
        mirror={mirror}
        onChangeMirror={setManualMirror}
        activeTtsModel={settings.ttsLocalModel}
        activeAsrModel={settings.asrLocalModel}
        onSelectModel={(role, modelId) =>
          syncEnginePatch(role === 'tts' ? { ttsLocalModel: modelId } : { asrLocalModel: modelId })
        }
      />
      <EngineSwitcherCards settings={settings} onSyncPatch={syncEnginePatch} />
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <PipelineComposerCard
        config={config}
        settings={settings}
        readiness={readiness}
        onSelectPreset={handleSelectPreset}
        onPatchConfig={(payload) => persistConfig(payload, '改写模型已切换')}
        onSyncEngine={syncEnginePatch}
        onOpenKeysView={onOpenKeysView}
        onOpenVoiceLibrary={onOpenVoiceLibrary}
      />

      {autoSaveNote && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{autoSaveNote}</AlertDescription>
        </Alert>
      )}

      <DoctorCard
        asrBaseUrl={settings.asrLocalBaseUrl}
        ttsBaseUrl={settings.ttsLocalBaseUrl}
        mirror={mirror}
        isCloudOnly={isCloudOnly}
      />

      {isCloudOnly ? (
        <div className="flex flex-col gap-4">
          <button
            type="button"
            onClick={() => setShowLocalCards((v) => !v)}
            className="w-full rounded-lg border border-border bg-muted/30 px-4 py-3 flex items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          >
            <span>本机模型、服务地址与离线运行（切换到本地模式时使用）</span>
            {showLocalCards ? (
              <ChevronUp className="h-4 w-4 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0" />
            )}
          </button>
          {showLocalCards && localRuntimeContent}
        </div>
      ) : (
        localRuntimeContent
      )}

      <ManualDeployGuideCard
        preferredHardware={settings.preferredHardware}
        onChangeHardware={(preferredHardware) => syncEnginePatch({ preferredHardware })}
      />
    </div>
  );
}
