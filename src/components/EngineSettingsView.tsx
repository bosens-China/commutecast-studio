import { useCallback, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Laptop,
  Loader2,
  Terminal,
  Users,
  XCircle,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { EngineSettings, HardwareProfile, TtsEngine } from '../types';
import { HARDWARE_GUIDES, pingLocalEndpoint, type LocalPingResult } from '../utils/localEngine';
import { DoctorCard } from './engines/DoctorCard';
import { BackendConfigCard } from './engines/BackendConfigCard';
import { ModelDownloadCard } from './engines/ModelDownloadCard';
import { LocalRuntimeCard } from './engines/LocalRuntimeCard';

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
  const [asrPing, setAsrPing] = useState<LocalPingResult | null>(null);
  const [testingAsr, setTestingAsr] = useState(false);

  const [ttsPing, setTtsPing] = useState<LocalPingResult | null>(null);
  const [testingTts, setTestingTts] = useState(false);

  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [showLocalCards, setShowLocalCards] = useState(
    settings.asrMode === 'local' || settings.ttsEngine === 'local'
  );
  const [showManualGuide, setShowManualGuide] = useState(false);
  const isCloudOnly = settings.asrMode === 'cloud' && settings.ttsEngine !== 'local';

  const activeGuide = HARDWARE_GUIDES[settings.preferredHardware];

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
      if (patch.mimoModel !== undefined) persistable.mimoModel = patch.mimoModel;
      if (patch.preferredHardware !== undefined) persistable.preferredHardware = patch.preferredHardware;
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

  const handleTestAsr = async () => {
    setTestingAsr(true);
    const res = await pingLocalEndpoint(settings.asrLocalBaseUrl, 'asr');
    setAsrPing(res);
    setTestingAsr(false);
  };

  const handleTestTts = async () => {
    setTestingTts(true);
    const res = await pingLocalEndpoint(settings.ttsLocalBaseUrl, 'tts');
    setTtsPing(res);
    setTestingTts(false);
  };

  const handleCopyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      window.setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">引擎切换与本机硬件部署</h1>
          <p className="text-sm text-muted-foreground">
            支持小米 MiMo-V2.5（限免默认）、本地代理 TTS 与 Gemini TTS 三引擎自由切换，配置落盘于 ~/.commutecast/config.json。
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onOpenVoiceLibrary}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          前往音色库管理
        </Button>
      </div>

      <DoctorCard
        asrBaseUrl={settings.asrLocalBaseUrl}
        ttsBaseUrl={settings.ttsLocalBaseUrl}
        isCloudOnly={isCloudOnly}
      />

      <BackendConfigCard
        onSyncedFromServer={onUpdateSettings}
        onOpenKeysView={onOpenKeysView}
      />

      {autoSaveNote && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{autoSaveNote}</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <CardTitle className="text-sm">语音识别（ASR）</CardTitle>
            <Tabs
              value={settings.asrMode}
              onValueChange={(v) => syncEnginePatch({ asrMode: v as 'cloud' | 'local' })}
            >
              <TabsList className="h-8">
                <TabsTrigger value="cloud" className="text-xs px-2.5">云端</TabsTrigger>
                <TabsTrigger value="local" className="text-xs px-2.5">本地 API</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent className="pt-4">
            {settings.asrMode === 'cloud' ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                当前使用服务端代理的 <strong className="text-foreground">Gemini 3.5 Transcribe</strong>，免费层每日 300 次 / 100k TPM。
              </p>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="asr-local-url" className="text-xs">服务地址（经 /api/local/asr 代理）</Label>
                  <div className="flex gap-2">
                    <Input
                      id="asr-local-url"
                      type="url"
                      value={settings.asrLocalBaseUrl}
                      onChange={(e) => syncEnginePatch({ asrLocalBaseUrl: e.target.value })}
                      className="font-mono text-xs"
                    />
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleTestAsr()} disabled={testingAsr}>
                      {testingAsr ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asr-local-model" className="text-xs">模型标识</Label>
                  <Input
                    id="asr-local-model"
                    type="text"
                    value={settings.asrLocalModel}
                    onChange={(e) => syncEnginePatch({ asrLocalModel: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
                {asrPing && (
                  <Alert variant={asrPing.ok ? 'default' : 'destructive'}>
                    {asrPing.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4" />}
                    <AlertDescription className="text-xs">{asrPing.message}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <CardTitle className="text-sm">语音合成与克隆（TTS）</CardTitle>
            <Tabs
              value={settings.ttsEngine}
              onValueChange={(v) => {
                const engine = v as TtsEngine;
                syncEnginePatch({ ttsEngine: engine, ttsMode: engine === 'local' ? 'local' : 'cloud' });
              }}
            >
              <TabsList className="h-8">
                <TabsTrigger value="mimo" className="text-xs px-2.5">MiMo</TabsTrigger>
                <TabsTrigger value="local" className="text-xs px-2.5">本地</TabsTrigger>
                <TabsTrigger value="gemini" className="text-xs px-2.5">Gemini</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent className="pt-4 space-y-3">
            {settings.ttsEngine === 'mimo' && (
              <>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  当前首选 <strong className="text-foreground">小米 MiMo-V2.5-TTS</strong>（限时免费），支持内置音色、文本捏音色与 ~/.commutecast/voices/ 零样本克隆。
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="mimo-model-input" className="text-xs">MiMo 模型标识</Label>
                  <Input
                    id="mimo-model-input"
                    value={settings.mimoModel}
                    onChange={(e) => syncEnginePatch({ mimoModel: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
              </>
            )}

            {settings.ttsEngine === 'gemini' && (
              <p className="text-xs text-muted-foreground leading-relaxed">
                当前使用 <strong className="text-foreground">Gemini 3.8 Flash (-Lite) TTS</strong>，后端每批约 1,500–2,000 字合并请求，拥堵或超限时自动退避重试。
              </p>
            )}

            {settings.ttsEngine === 'local' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="tts-local-url" className="text-xs">服务地址（经 /api/local/tts 代理）</Label>
                  <div className="flex gap-2">
                    <Input
                      id="tts-local-url"
                      type="url"
                      value={settings.ttsLocalBaseUrl}
                      onChange={(e) => syncEnginePatch({ ttsLocalBaseUrl: e.target.value })}
                      className="font-mono text-xs"
                    />
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleTestTts()} disabled={testingTts}>
                      {testingTts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tts-local-model" className="text-xs">模型标识</Label>
                  <Input
                    id="tts-local-model"
                    type="text"
                    value={settings.ttsLocalModel}
                    onChange={(e) => syncEnginePatch({ ttsLocalModel: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  参考克隆干声已升级至「音色库」统一管理（支持 3 级兜底与多角色绑定）。
                </p>
                {ttsPing && (
                  <Alert variant={ttsPing.ok ? 'default' : 'destructive'}>
                    {ttsPing.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4" />}
                    <AlertDescription className="text-xs">{ttsPing.message}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Progressive disclosure: local runtime & model downloads */}
      {isCloudOnly ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setShowLocalCards((v) => !v)}
            className="w-full rounded-lg border border-border bg-muted/30 px-4 py-3 flex items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
          >
            <span>本机模型与离线运行（切换本地模式时使用）</span>
            {showLocalCards ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showLocalCards && (
            <div className="space-y-6">
              <LocalRuntimeCard />
              <ModelDownloadCard
                hardware={settings.preferredHardware}
                activeTtsModel={settings.ttsLocalModel}
                activeAsrModel={settings.asrLocalModel}
                onSelectModel={(role, modelId) =>
                  syncEnginePatch(role === 'tts' ? { ttsLocalModel: modelId } : { asrLocalModel: modelId })
                }
              />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <LocalRuntimeCard />
          <ModelDownloadCard
            hardware={settings.preferredHardware}
            activeTtsModel={settings.ttsLocalModel}
            activeAsrModel={settings.asrLocalModel}
            onSelectModel={(role, modelId) =>
              syncEnginePatch(role === 'tts' ? { ttsLocalModel: modelId } : { asrLocalModel: modelId })
            }
          />
        </div>
      )}

      {/* Progressive disclosure: manual CLI guide */}
      <Card>
        <CardHeader className={`flex flex-row flex-wrap items-center justify-between gap-4 ${showManualGuide ? 'border-b pb-4' : 'pb-4'}`}>
          <div className="space-y-0.5">
            <CardTitle className="text-sm">高级与手动部署命令</CardTitle>
            <CardDescription className="text-xs">{activeGuide.subtitle} · {activeGuide.vramSummary}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {showManualGuide && (
              <Tabs value={settings.preferredHardware} onValueChange={(v) => syncEnginePatch({ preferredHardware: v as HardwareProfile })}>
                <TabsList className="h-8">
                  <TabsTrigger value="m1-pro" className="text-xs px-2.5"><Laptop className="h-3.5 w-3.5" />M1 Pro (MLX)</TabsTrigger>
                  <TabsTrigger value="rx-7700xt" className="text-xs px-2.5"><Cpu className="h-3.5 w-3.5" />RX 7700 XT (12GB)</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowManualGuide((v) => !v)}>
              {showManualGuide ? <><ChevronUp className="h-3.5 w-3.5" />收起</> : <><ChevronDown className="h-3.5 w-3.5" />展开</>}
            </Button>
          </div>
        </CardHeader>

        {showManualGuide && (
        <CardContent className="pt-4 space-y-5">
          <div className="rounded-lg border border-border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">环节</TableHead>
                  <TableHead>推荐模型 / 工具</TableHead>
                  <TableHead>显存 / 内存</TableHead>
                  <TableHead className="pr-4">说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeGuide.recommendedStack.map((row) => (
                  <TableRow key={row.stage}>
                    <TableCell className="pl-4 font-medium">{row.stage}</TableCell>
                    <TableCell className="font-mono text-xs">{row.model}</TableCell>
                    <TableCell className="font-mono tabular-nums text-xs">{row.memoryUsage}</TableCell>
                    <TableCell className="pr-4 text-xs text-muted-foreground whitespace-normal">{row.note}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[
              { key: 'ytdlp', title: '1. 仅抽纯音轨', cmd: activeGuide.ytDlpCommand },
              { key: 'asr', title: '2. 本地 ASR（8000）', cmd: activeGuide.asrCommand },
              { key: 'tts', title: '3. 本地 TTS（8001）', cmd: activeGuide.ttsCommand },
            ].map(({ key, title, cmd }) => (
              <div key={key} className="rounded-lg border border-border bg-muted/40 p-3.5 flex flex-col justify-between space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5 text-muted-foreground" />{title}
                  </span>
                  <Button type="button" variant="ghost" size="xs" onClick={() => void handleCopyCommand(key, cmd)}>
                    {copiedCmd === key ? <><Check className="h-3 w-3 text-emerald-600" />已复制</> : <><Copy className="h-3 w-3" />复制</>}
                  </Button>
                </div>
                <pre className="text-[11px] leading-relaxed font-mono text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words">{cmd}</pre>
              </div>
            ))}
          </div>

          <ul className="space-y-1 text-xs text-muted-foreground list-disc list-inside">
            {activeGuide.tips.map((tip, idx) => (
              <li key={idx} className="leading-relaxed">{tip}</li>
            ))}
          </ul>
        </CardContent>
        )}
      </Card>
    </div>
  );
}
