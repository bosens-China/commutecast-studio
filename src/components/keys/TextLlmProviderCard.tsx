import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { PublicConfig, TextLlmProvider } from '../../types';
import { DEFAULT_QWEN_BASE_URL, DEFAULT_QWEN_MODEL, QWEN_MODEL_PRESETS } from '../../utils/textLlm';
import { ChatGptPlanFields } from './ChatGptPlanFields';
import { TextLlmKeyField } from './TextLlmKeyField';
import {
  OpenAiProviderFields,
  QwenProviderFields,
  TextLlmStatusRow,
  type TextLlmTestState,
} from './TextLlmProviderFields';

interface TextLlmProviderCardProps {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
  compact?: boolean;
}

const PRESET_MODEL_IDS = new Set<string>(QWEN_MODEL_PRESETS.map((m) => m.id));
const PROVIDER_TABS: Array<{ value: TextLlmProvider; label: string; shortLabel: string }> = [
  { value: 'gemini', label: 'Google Gemini', shortLabel: 'Google' },
  { value: 'qwen', label: '千问（百炼）', shortLabel: '千问' },
  { value: 'chatgpt-plan', label: 'ChatGPT 订阅', shortLabel: 'ChatGPT' },
  { value: 'openai-compat', label: '自定义 OpenAI', shortLabel: '自定义' },
];

export function TextLlmProviderCard({
  config,
  onConfigUpdated,
  compact = false,
}: TextLlmProviderCardProps) {
  const provider: TextLlmProvider = config?.textLlmProvider ?? 'gemini';
  const serverQwenUrl = config?.qwenBaseUrl || DEFAULT_QWEN_BASE_URL;
  const serverQwenModel = config?.qwenModel || DEFAULT_QWEN_MODEL;
  const serverOpenaiUrl = config?.openaiBaseUrl || '';
  const serverOpenaiModel = config?.openaiModel || '';

  const [qwenCustomMode, setQwenCustomMode] = useState(!PRESET_MODEL_IDS.has(serverQwenModel));
  const [qwenModelDraft, setQwenModelDraft] = useState(serverQwenModel);
  const [openaiUrlDraft, setOpenaiUrlDraft] = useState(serverOpenaiUrl);
  const [openaiModelDraft, setOpenaiModelDraft] = useState(serverOpenaiModel);
  const [geminiKeyDraft, setGeminiKeyDraft] = useState('');
  const [qwenKeyDraft, setQwenKeyDraft] = useState('');
  const [openaiKeyDraft, setOpenaiKeyDraft] = useState('');
  const [syncedStamp, setSyncedStamp] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TextLlmTestState | null>(null);

  const stamp = `${serverQwenModel}|${serverOpenaiUrl}|${serverOpenaiModel}`;
  if (config && stamp !== syncedStamp) {
    setSyncedStamp(stamp);
    setQwenModelDraft(serverQwenModel);
    setQwenCustomMode(!PRESET_MODEL_IDS.has(serverQwenModel));
    setOpenaiUrlDraft(serverOpenaiUrl);
    setOpenaiModelDraft(serverOpenaiModel);
  }

  const patchConfig = async (payload: Record<string, unknown>, notice?: string) => {
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setSaveError(data.error || '保存配置失败');
        return false;
      }
      onConfigUpdated(data);
      if (notice) setSaveNotice(notice);
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '网络请求失败');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const commitKey = async (
    field: 'geminiFreeApiKey' | 'qwenApiKey' | 'openaiApiKey',
    raw: string,
    clearFn: () => void
  ) => {
    const trimmed = raw.trim();
    if (trimmed && (await patchConfig({ [field]: trimmed }, 'API Key 已自动保存'))) clearFn();
  };

  const handleTest = async () => {
    setTesting(true);
    setSaveError(null);
    setTestResult(null);
    const tier = provider === 'gemini' ? 'free' : provider;
    const draftKey =
      provider === 'gemini' ? geminiKeyDraft : provider === 'qwen' ? qwenKeyDraft : openaiKeyDraft;
    const body: Record<string, unknown> = { tier };
    if (draftKey.trim()) body.apiKey = draftKey.trim();
    if (provider === 'qwen') {
      body.baseUrl = serverQwenUrl;
      body.model = qwenModelDraft.trim() || serverQwenModel;
    } else if (provider === 'openai-compat') {
      body.baseUrl = openaiUrlDraft.trim();
      body.model = openaiModelDraft.trim();
    }
    try {
      const res = await fetch('/api/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<TextLlmTestState> & {
        error?: string;
      };
      setTestResult({
        ok: res.ok && Boolean(data.ok),
        message: data.message || data.error || `HTTP ${res.status}`,
        latencyMs: data.latencyMs,
      });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : '测试连接失败' });
    } finally {
      setTesting(false);
    }
  };

  const geminiReady = Boolean(config?.hasGeminiApiKey);
  const geminiFreeReady = Boolean(config?.hasGeminiFreeKey);
  const idPrefix = compact ? 'onboard-llm' : 'settings-llm';
  const canTest =
    provider === 'gemini'
      ? geminiReady || Boolean(geminiKeyDraft.trim())
      : provider === 'qwen'
        ? Boolean(config?.hasQwenApiKey) || Boolean(qwenKeyDraft.trim())
        : Boolean(openaiUrlDraft.trim() && openaiModelDraft.trim()) &&
          (Boolean(config?.hasOpenaiApiKey) || Boolean(openaiKeyDraft.trim()));

  const body = (
    <div className="flex flex-col gap-3">
      <Tabs
        value={provider}
        onValueChange={(v) => {
          setTestResult(null);
          setSaveError(null);
          setSaveNotice(null);
          void patchConfig({ textLlmProvider: v as TextLlmProvider });
        }}
      >
        <TabsList className="grid grid-cols-2 sm:grid-cols-4 group-data-horizontal/tabs:h-auto sm:group-data-horizontal/tabs:h-9 gap-1 p-1 w-full">
          {PROVIDER_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="text-xs px-2 py-1.5 sm:py-1">
              <span className="sm:hidden">{t.shortLabel}</span>
              <span className="hidden sm:inline">{t.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {provider === 'gemini' && !compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 py-2.5 text-xs text-muted-foreground">
          <span>当前使用 Google Gemini（免费优先 → 付费兜底），请在下方密钥池管理 Key。</span>
          <Badge variant={geminiReady ? 'outline' : 'secondary'} className="shrink-0">
            {geminiReady ? '已就绪' : '未配置'}
          </Badge>
        </div>
      )}

      {provider === 'gemini' && compact && (
        <TextLlmKeyField
          id={`${idPrefix}-gemini-key`}
          label="Gemini 免费层 API Key（失焦或回车自动保存）"
          value={geminiKeyDraft}
          placeholder={
            geminiFreeReady
              ? `已保存（${config?.geminiFreeKeyMasked ?? '已配置'}），留空不变`
              : geminiReady
                ? '已配置付费 Key，可补充免费层 Key 优先省费'
                : '粘贴 Gemini API Key'
          }
          canTest={canTest}
          testing={testing}
          onChange={setGeminiKeyDraft}
          onCommit={() =>
            void commitKey('geminiFreeApiKey', geminiKeyDraft, () => setGeminiKeyDraft(''))
          }
          onTest={() => void handleTest()}
        />
      )}

      {provider === 'qwen' && (
        <QwenProviderFields
          idPrefix={idPrefix}
          config={config}
          qwenBaseUrl={serverQwenUrl}
          qwenCustomMode={qwenCustomMode}
          qwenModelDraft={qwenModelDraft}
          qwenKeyDraft={qwenKeyDraft}
          canTest={canTest}
          testing={testing}
          onSetCustomMode={setQwenCustomMode}
          onSetModelDraft={setQwenModelDraft}
          onSetKeyDraft={setQwenKeyDraft}
          onPatch={(payload, notice) => void patchConfig(payload, notice)}
          onCommitKey={() => void commitKey('qwenApiKey', qwenKeyDraft, () => setQwenKeyDraft(''))}
          onTest={() => void handleTest()}
        />
      )}

      {provider === 'chatgpt-plan' && (
        <ChatGptPlanFields
          idPrefix={idPrefix}
          config={config}
          onConfigUpdated={onConfigUpdated}
          onPatch={(payload, notice) => void patchConfig(payload, notice)}
          onTestResult={setTestResult}
          onError={setSaveError}
        />
      )}

      {provider === 'openai-compat' && (
        <OpenAiProviderFields
          idPrefix={idPrefix}
          config={config}
          serverOpenaiUrl={serverOpenaiUrl}
          serverOpenaiModel={serverOpenaiModel}
          openaiUrlDraft={openaiUrlDraft}
          openaiModelDraft={openaiModelDraft}
          openaiKeyDraft={openaiKeyDraft}
          canTest={canTest}
          testing={testing}
          onSetUrlDraft={setOpenaiUrlDraft}
          onSetModelDraft={setOpenaiModelDraft}
          onSetKeyDraft={setOpenaiKeyDraft}
          onPatch={(payload, notice) => void patchConfig(payload, notice)}
          onCommitKey={() =>
            void commitKey('openaiApiKey', openaiKeyDraft, () => setOpenaiKeyDraft(''))
          }
          onTest={() => void handleTest()}
        />
      )}

      <TextLlmStatusRow
        saving={saving}
        saveError={saveError}
        saveNotice={saveNotice}
        testResult={testResult}
      />
    </div>
  );

  if (compact) {
    return (
      <div className="rounded-lg border border-border bg-background/80 p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
            文本改写模型快捷配置
          </div>
          <span className="text-xs text-muted-foreground">可随时在「设置 → 凭证与用量」修改</span>
        </div>
        {body}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          文本改写模型提供方
        </CardTitle>
        <CardDescription className="text-xs">
          切换后立即生效，用于播客改写、长视频目录规划与标题翻译；改动自动保存至本机。
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-4">{body}</CardContent>
    </Card>
  );
}
