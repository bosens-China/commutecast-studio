import { useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { EngineSettings, TtsEngine } from '../../types';
import { pingLocalEndpoint, type LocalPingResult } from '../../utils/localEngine';

interface EngineSwitcherCardsProps {
  settings: EngineSettings;
  onSyncPatch: (patch: Partial<EngineSettings>) => void;
}

export function EngineSwitcherCards({ settings, onSyncPatch }: EngineSwitcherCardsProps) {
  const [asrPing, setAsrPing] = useState<LocalPingResult | null>(null);
  const [testingAsr, setTestingAsr] = useState(false);

  const [ttsPing, setTtsPing] = useState<LocalPingResult | null>(null);
  const [testingTts, setTestingTts] = useState(false);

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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
          <CardTitle className="text-sm">语音识别（ASR）</CardTitle>
          <Tabs
            value={settings.asrMode}
            onValueChange={(v) => onSyncPatch({ asrMode: v as 'cloud' | 'local' })}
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
              <strong className="text-foreground">Gemini 3.5 Transcribe</strong>，免费层每日 300 次
              / 100k TPM。
            </p>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="asr-local-url" className="text-xs">
                  服务地址（经 /api/local/asr 代理）
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="asr-local-url"
                    type="url"
                    value={settings.asrLocalBaseUrl}
                    onChange={(e) => onSyncPatch({ asrLocalBaseUrl: e.target.value })}
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleTestAsr()}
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
                  onChange={(e) => onSyncPatch({ asrLocalModel: e.target.value })}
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
            value={settings.ttsEngine}
            onValueChange={(v) => {
              const engine = v as TtsEngine;
              onSyncPatch({
                ttsEngine: engine,
                ttsMode: engine === 'local' ? 'local' : 'cloud',
              });
            }}
          >
            <TabsList className="h-8">
              <TabsTrigger value="mimo" className="text-xs px-2.5">
                MiMo
              </TabsTrigger>
              <TabsTrigger value="local" className="text-xs px-2.5">
                本地
              </TabsTrigger>
              <TabsTrigger value="gemini" className="text-xs px-2.5">
                Gemini
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <CardContent className="pt-4 space-y-3">
          {settings.ttsEngine === 'mimo' && (
            <>
              <p className="text-xs text-muted-foreground leading-relaxed">
                当前首选 <strong className="text-foreground">小米 MiMo-V2.5-TTS</strong>
                （限时免费），支持内置音色、文本捏音色与 ~/.commutecast/voices/ 零样本克隆。
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="mimo-model-input" className="text-xs">
                  MiMo 模型标识
                </Label>
                <Input
                  id="mimo-model-input"
                  value={settings.mimoModel}
                  onChange={(e) => onSyncPatch({ mimoModel: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
            </>
          )}

          {settings.ttsEngine === 'gemini' && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              当前使用 <strong className="text-foreground">Gemini 3.8 Flash (-Lite) TTS</strong>
              ，后端每批约 1,500 到 2,000 字合并请求，拥堵或超限时自动退避重试。
            </p>
          )}

          {settings.ttsEngine === 'local' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="tts-local-url" className="text-xs">
                  服务地址（经 /api/local/tts 代理）
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="tts-local-url"
                    type="url"
                    value={settings.ttsLocalBaseUrl}
                    onChange={(e) => onSyncPatch({ ttsLocalBaseUrl: e.target.value })}
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleTestTts()}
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
                  onChange={(e) => onSyncPatch({ ttsLocalModel: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                参考克隆干声已升级至「音色库」统一管理（支持 3 级兜底与多角色绑定）。
              </p>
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
  );
}
