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

function validateLocalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '请输入 http:// 或 https:// 开头的本地服务地址';
    }
    return null;
  } catch {
    return '请输入完整的服务地址（如 http://127.0.0.1:8001）';
  }
}

interface DraftConfigInputProps {
  id: string;
  type?: 'text' | 'url';
  committedValue: string;
  validate?: (value: string) => string | null;
  onCommit: (nextValue: string) => void;
  onDraftChange?: (draft: string) => void;
  className?: string;
}

function DraftConfigInput({
  id,
  type = 'text',
  committedValue,
  validate,
  onCommit,
  onDraftChange,
  className,
}: DraftConfigInputProps) {
  const [draft, setDraft] = useState(committedValue);
  const [hint, setHint] = useState<string | null>(null);

  const commitIfValid = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(committedValue);
      setHint(null);
      onDraftChange?.(committedValue);
      return;
    }
    if (validate) {
      const err = validate(trimmed);
      if (err) {
        setHint(err);
        return;
      }
    }
    setHint(null);
    if (trimmed !== committedValue) {
      onCommit(trimmed);
    }
  };

  return (
    <div className="min-w-0 flex-1 space-y-1">
      <Input
        id={id}
        type={type}
        value={draft}
        onChange={(e) => {
          const val = e.target.value;
          setDraft(val);
          if (hint) setHint(null);
          onDraftChange?.(val);
        }}
        onBlur={commitIfValid}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitIfValid();
          }
        }}
        className={className ?? 'font-mono text-xs'}
      />
      {hint && <p className="text-xs text-destructive">{hint}</p>}
    </div>
  );
}

export function EngineSwitcherCards({ settings, onSyncPatch }: EngineSwitcherCardsProps) {
  const [asrPing, setAsrPing] = useState<LocalPingResult | null>(null);
  const [testingAsr, setTestingAsr] = useState(false);
  const [asrUrlDraft, setAsrUrlDraft] = useState<{ key: string; value: string } | null>(null);

  const [ttsPing, setTtsPing] = useState<LocalPingResult | null>(null);
  const [testingTts, setTestingTts] = useState(false);
  const [ttsUrlDraft, setTtsUrlDraft] = useState<{ key: string; value: string } | null>(null);

  const asrKey = `${settings.asrMode}|${settings.asrLocalBaseUrl}`;
  const ttsKey = `${settings.ttsEngine}|${settings.ttsLocalBaseUrl}`;
  const activeAsrDraft = asrUrlDraft?.key === asrKey ? asrUrlDraft.value : null;
  const activeTtsDraft = ttsUrlDraft?.key === ttsKey ? ttsUrlDraft.value : null;

  const handleTestAsr = async () => {
    const targetUrl =
      (activeAsrDraft ?? settings.asrLocalBaseUrl).trim() || settings.asrLocalBaseUrl;
    setTestingAsr(true);
    const res = await pingLocalEndpoint(targetUrl, 'asr');
    setAsrPing(res);
    setTestingAsr(false);
  };

  const handleTestTts = async () => {
    const targetUrl =
      (activeTtsDraft ?? settings.ttsLocalBaseUrl).trim() || settings.ttsLocalBaseUrl;
    setTestingTts(true);
    const res = await pingLocalEndpoint(targetUrl, 'tts');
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
                <div className="flex items-start gap-2">
                  <DraftConfigInput
                    key={settings.asrLocalBaseUrl}
                    id="asr-local-url"
                    type="url"
                    committedValue={settings.asrLocalBaseUrl}
                    validate={validateLocalUrl}
                    onDraftChange={(value) => setAsrUrlDraft({ key: asrKey, value })}
                    onCommit={(asrLocalBaseUrl) => {
                      setAsrUrlDraft(null);
                      onSyncPatch({ asrLocalBaseUrl });
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleTestAsr()}
                    disabled={testingAsr}
                  >
                    {testingAsr ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asr-local-model" className="text-xs">
                  模型标识（失焦或回车保存）
                </Label>
                <DraftConfigInput
                  key={settings.asrLocalModel}
                  id="asr-local-model"
                  type="text"
                  committedValue={settings.asrLocalModel}
                  onCommit={(asrLocalModel) => onSyncPatch({ asrLocalModel })}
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
                  MiMo 模型标识（失焦或回车保存）
                </Label>
                <DraftConfigInput
                  key={settings.mimoModel}
                  id="mimo-model-input"
                  type="text"
                  committedValue={settings.mimoModel}
                  onCommit={(mimoModel) => onSyncPatch({ mimoModel })}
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
                <div className="flex items-start gap-2">
                  <DraftConfigInput
                    key={settings.ttsLocalBaseUrl}
                    id="tts-local-url"
                    type="url"
                    committedValue={settings.ttsLocalBaseUrl}
                    validate={validateLocalUrl}
                    onDraftChange={(value) => setTtsUrlDraft({ key: ttsKey, value })}
                    onCommit={(ttsLocalBaseUrl) => {
                      setTtsUrlDraft(null);
                      onSyncPatch({ ttsLocalBaseUrl });
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleTestTts()}
                    disabled={testingTts}
                  >
                    {testingTts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tts-local-model" className="text-xs">
                  模型标识（失焦或回车保存）
                </Label>
                <DraftConfigInput
                  key={settings.ttsLocalModel}
                  id="tts-local-model"
                  type="text"
                  committedValue={settings.ttsLocalModel}
                  onCommit={(ttsLocalModel) => onSyncPatch({ ttsLocalModel })}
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
