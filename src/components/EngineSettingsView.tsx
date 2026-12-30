import { useCallback, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Users } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { EngineSettings, ModelMirror } from '../types';
import { BackendConfigCard } from './engines/BackendConfigCard';
import { DoctorCard } from './engines/DoctorCard';
import { EngineSwitcherCards } from './engines/EngineSwitcherCards';
import { LocalRuntimeCard } from './engines/LocalRuntimeCard';
import { ManualDeployGuideCard } from './engines/ManualDeployGuideCard';
import { ModelDownloadCard } from './engines/ModelDownloadCard';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenVoiceLibrary: () => void;
  onOpenKeysView: () => void;
}

export function EngineSettingsView({
  settings,
  onUpdateSettings,
  onOpenVoiceLibrary,
  onOpenKeysView,
}: EngineSettingsViewProps) {
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [showLocalCards, setShowLocalCards] = useState(
    settings.asrMode === 'local' || settings.ttsEngine === 'local'
  );
  const [manualMirror, setManualMirror] = useState<ModelMirror | null>(null);
  const defaultMirror: ModelMirror =
    settings.preferredHardware === 'm1-pro' ? 'hf-mirror' : 'modelscope';
  const mirror = manualMirror ?? defaultMirror;
  const isCloudOnly = settings.asrMode === 'cloud' && settings.ttsEngine !== 'local';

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
      if (patch.preferredHardware !== undefined)
        persistable.preferredHardware = patch.preferredHardware;
      if (Object.keys(persistable).length > 0) {
        void fetch('/api/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(persistable),
        })
          .then((res) => {
            if (res.ok) {
              setAutoSaveNote('引擎切换已自动保存至 ~/.commutecast/config.json');
              window.setTimeout(() => setAutoSaveNote(null), 2200);
            }
          })
          .catch(() => {});
      }
    },
    [onUpdateSettings]
  );

  const localRuntimeContent = (
    <div className="space-y-6">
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
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-tight">引擎切换与本机硬件部署</h2>
          <p className="text-sm text-muted-foreground">
            支持 Gemini 云端与本地语音引擎切换，修改后自动保存。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start sm:self-center shrink-0"
          onClick={onOpenVoiceLibrary}
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          前往音色库管理
        </Button>
      </div>

      <DoctorCard
        asrBaseUrl={settings.asrLocalBaseUrl}
        ttsBaseUrl={settings.ttsLocalBaseUrl}
        mirror={mirror}
        isCloudOnly={isCloudOnly}
      />

      <BackendConfigCard onSyncedFromServer={onUpdateSettings} onOpenKeysView={onOpenKeysView} />

      {autoSaveNote && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{autoSaveNote}</AlertDescription>
        </Alert>
      )}

      <EngineSwitcherCards settings={settings} onSyncPatch={syncEnginePatch} />

      {/* Progressive disclosure: local runtime & model downloads */}
      {isCloudOnly ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setShowLocalCards((v) => !v)}
            className="w-full rounded-lg border border-border bg-muted/30 px-4 py-3 flex items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
          >
            <span>本机模型与离线运行（切换本地模式时使用）</span>
            {showLocalCards ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
          {showLocalCards && localRuntimeContent}
        </div>
      ) : (
        localRuntimeContent
      )}

      {/* Progressive disclosure: manual CLI guide */}
      <ManualDeployGuideCard
        preferredHardware={settings.preferredHardware}
        onChangeHardware={(preferredHardware) => syncEnginePatch({ preferredHardware })}
      />
    </div>
  );
}
