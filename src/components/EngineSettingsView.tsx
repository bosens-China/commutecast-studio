import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Laptop,
  Loader2,
  Terminal,
  Upload,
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
import type { EngineSettings, HardwareProfile } from '../types';
import { HARDWARE_GUIDES, pingLocalEndpoint, type LocalPingResult } from '../utils/localEngine';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('读取参考音色文件失败'));
    reader.readAsDataURL(file);
  });
}

export function EngineSettingsView({ settings, onUpdateSettings }: EngineSettingsViewProps) {
  const [asrPing, setAsrPing] = useState<LocalPingResult | null>(null);
  const [testingAsr, setTestingAsr] = useState(false);

  const [ttsPing, setTtsPing] = useState<LocalPingResult | null>(null);
  const [testingTts, setTestingTts] = useState(false);

  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const activeGuide = HARDWARE_GUIDES[settings.preferredHardware];

  const handleTestAsr = async () => {
    setTestingAsr(true);
    const res = await pingLocalEndpoint(settings.asrLocalBaseUrl);
    setAsrPing(res);
    setTestingAsr(false);
  };

  const handleTestTts = async () => {
    setTestingTts(true);
    const res = await pingLocalEndpoint(settings.ttsLocalBaseUrl);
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

  const handleRefVoiceUpload = async (file: File | null) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) return;
    const base64 = await fileToBase64(file);
    onUpdateSettings({
      ttsReferenceClipName: file.name,
      ttsReferenceClipBase64: base64,
    });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">引擎切换与本机硬件部署</h1>
        <p className="text-sm text-muted-foreground">
          默认云端开箱即用；切到「本地 API」后浏览器直连本机 127.0.0.1 服务。
        </p>
      </div>

      {/* ASR & TTS Engine Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <CardTitle className="text-sm">语音识别（ASR）</CardTitle>
            <Tabs
              value={settings.asrMode}
              onValueChange={(v) => onUpdateSettings({ asrMode: v as 'cloud' | 'local' })}
            >
              <TabsList className="h-8">
                <TabsTrigger value="cloud" className="text-xs px-2.5">
                  云端
                </TabsTrigger>
                <TabsTrigger value="local" className="text-xs px-2.5">
                  本地 API
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent className="pt-4">
            {settings.asrMode === 'cloud' ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                当前使用服务端代理的{' '}
                <strong className="text-foreground">Gemini 3.5 Transcribe</strong>
                ，支持自动区分多说话人，免本地显卡配置。
              </p>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="asr-local-url" className="text-xs">
                    服务地址（/v1/audio/transcriptions）
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="asr-local-url"
                      type="url"
                      value={settings.asrLocalBaseUrl}
                      onChange={(e) => onUpdateSettings({ asrLocalBaseUrl: e.target.value })}
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleTestAsr}
                      disabled={testingAsr}
                    >
                      {testingAsr ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="asr-local-model" className="text-xs">
                    模型标识
                  </Label>
                  <Input
                    id="asr-local-model"
                    type="text"
                    value={settings.asrLocalModel}
                    onChange={(e) => onUpdateSettings({ asrLocalModel: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>

                {asrPing && (
                  <Alert variant={asrPing.ok ? 'default' : 'destructive'}>
                    {asrPing.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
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
              value={settings.ttsMode}
              onValueChange={(v) => onUpdateSettings({ ttsMode: v as 'cloud' | 'local' })}
            >
              <TabsList className="h-8">
                <TabsTrigger value="cloud" className="text-xs px-2.5">
                  云端
                </TabsTrigger>
                <TabsTrigger value="local" className="text-xs px-2.5">
                  本地 API
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent className="pt-4">
            {settings.ttsMode === 'cloud' ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                当前自动调度{' '}
                <strong className="text-foreground">Gemini 3.8 Flash TTS（多人）</strong> 与{' '}
                <strong className="text-foreground">Flash Lite TTS（默认单人）</strong>。
              </p>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="tts-local-url" className="text-xs">
                    服务地址（/v1/audio/speech）
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="tts-local-url"
                      type="url"
                      value={settings.ttsLocalBaseUrl}
                      onChange={(e) => onUpdateSettings({ ttsLocalBaseUrl: e.target.value })}
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleTestTts}
                      disabled={testingTts}
                    >
                      {testingTts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="tts-local-model" className="text-xs">
                    模型标识
                  </Label>
                  <Input
                    id="tts-local-model"
                    type="text"
                    value={settings.ttsLocalModel}
                    onChange={(e) => onUpdateSettings({ ttsLocalModel: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium">零样本克隆参考干声（可选，≤ 4MB）</span>
                  <label className="flex items-center gap-2 h-8 px-3 rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground cursor-pointer hover:border-foreground/40">
                    <Upload className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {settings.ttsReferenceClipName || '上传 3–10 秒参考人声 WAV / MP3'}
                    </span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="sr-only"
                      onChange={(e) => handleRefVoiceUpload(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>

                {ttsPing && (
                  <Alert variant={ttsPing.ok ? 'default' : 'destructive'}>
                    {ttsPing.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                    <AlertDescription className="text-xs">{ttsPing.message}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Hardware Deployment Guide */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 border-b pb-4">
          <div className="space-y-0.5">
            <CardTitle className="text-sm">双机本地部署方案（串行显存复用）</CardTitle>
            <CardDescription className="text-xs">
              {activeGuide.subtitle} · {activeGuide.vramSummary}
            </CardDescription>
          </div>

          <Tabs
            value={settings.preferredHardware}
            onValueChange={(v) => onUpdateSettings({ preferredHardware: v as HardwareProfile })}
          >
            <TabsList className="h-8">
              <TabsTrigger value="m1-pro" className="text-xs px-2.5">
                <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                M1 Pro (MLX)
              </TabsTrigger>
              <TabsTrigger value="rx-7700xt" className="text-xs px-2.5">
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                RX 7700 XT (12GB)
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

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
                    <TableCell className="font-mono tabular-nums text-xs">
                      {row.memoryUsage}
                    </TableCell>
                    <TableCell className="pr-4 text-xs text-muted-foreground whitespace-normal">
                      {row.note}
                    </TableCell>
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
              <div
                key={key}
                className="rounded-lg border border-border bg-muted/40 p-3.5 flex flex-col justify-between space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    {title}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => handleCopyCommand(key, cmd)}
                    aria-label={`复制「${title}」命令`}
                  >
                    {copiedCmd === key ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        复制
                      </>
                    )}
                  </Button>
                </div>
                <pre className="text-[11px] leading-relaxed font-mono text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words">
                  {cmd}
                </pre>
              </div>
            ))}
          </div>

          <ul className="space-y-1 text-xs text-muted-foreground list-disc list-inside">
            {activeGuide.tips.map((tip, idx) => (
              <li key={idx} className="leading-relaxed">
                {tip}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
