import { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Save, Trash2, XCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { GeminiKeyPolicy, PublicConfig } from '../../types';

interface ApiKeyPoolCardProps {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
}

type TestProvider = 'gemini-free' | 'gemini-paid' | 'mimo';

interface TestResultState {
  ok: boolean;
  message: string;
  latencyMs?: number;
  testedDraft?: boolean;
}

const POLICY_OPTIONS: Array<{ value: GeminiKeyPolicy; label: string; desc: string }> = [
  {
    value: 'free-first-fallback-paid',
    label: '免费优先 → 拥堵/超限自动切付费（推荐）',
    desc: '平时优先用免费额度（¥0），免费额度用完或拥堵时自动切换至付费兜底通道。',
  },
  {
    value: 'free-only',
    label: '仅用免费 Key（绝不扣费）',
    desc: '严格锁定免费层 Key，即使免费额度用完或拥堵也绝不调用付费 Key。',
  },
  {
    value: 'paid-first',
    label: '直接走付费 Key',
    desc: '所有 Gemini 调用直达付费兜底通道（付费未配置时回退免费 Key）。',
  },
];

const SOURCE_TEXT: Record<'env' | 'config' | 'none', string> = {
  env: '环境变量',
  config: 'config.json',
  none: '未配置',
};

export function ApiKeyPoolCard({ config, onConfigUpdated }: ApiKeyPoolCardProps) {
  const [freeInput, setFreeInput] = useState('');
  const [paidInput, setPaidInput] = useState('');
  const [mimoInput, setMimoInput] = useState('');
  const [budgetInput, setBudgetInput] = useState<string>(String(config?.monthlyBudgetCny ?? 0));
  const [policy, setPolicy] = useState<GeminiKeyPolicy>(config?.geminiKeyPolicy ?? 'free-first-fallback-paid');
  const [searchGrounding, setSearchGrounding] = useState<boolean>(Boolean(config?.enableSearchGrounding));
  const [prevConfigStamp, setPrevConfigStamp] = useState<string>('');
  const stamp = `${config?.geminiKeyPolicy ?? ''}:${config?.monthlyBudgetCny ?? ''}:${config?.enableSearchGrounding ?? false}`;
  if (config && stamp !== prevConfigStamp) {
    setPrevConfigStamp(stamp);
    setPolicy(config.geminiKeyPolicy ?? 'free-first-fallback-paid');
    setBudgetInput(String(config.monthlyBudgetCny ?? 0));
    setSearchGrounding(Boolean(config.enableSearchGrounding));
  }

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState<Record<TestProvider, boolean>>({
    'gemini-free': false,
    'gemini-paid': false,
    mimo: false,
  });
  const [testResults, setTestResults] = useState<Partial<Record<TestProvider, TestResultState>>>({});

  const submitPatch = async (payload: Record<string, unknown>, okMsg: string): Promise<boolean> => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as PublicConfig & { error?: string };
      if (!res.ok) {
        setError(data.error || '保存密钥配置失败');
        return false;
      }
      onConfigUpdated(data);
      setNotice(okMsg);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络请求失败');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const canEnableSearchGrounding =
    (Boolean(config?.hasGeminiPaidKey) || Boolean(paidInput.trim())) && policy !== 'free-only';

  const handleSaveAll = async () => {
    const payload: Record<string, unknown> = {
      geminiKeyPolicy: policy,
      monthlyBudgetCny: Math.max(0, Number(budgetInput) || 0),
      enableSearchGrounding: searchGrounding && canEnableSearchGrounding,
    };
    if (freeInput.trim()) payload.geminiFreeApiKey = freeInput.trim();
    if (paidInput.trim()) payload.geminiPaidApiKey = paidInput.trim();
    if (mimoInput.trim()) payload.mimoApiKey = mimoInput.trim();
    if (!(await submitPatch(payload, '密钥池与接力策略已安全保存至 ~/.commutecast/config.json。'))) return;
    setFreeInput('');
    setPaidInput('');
    setMimoInput('');
  };

  const handleClearKey = async (field: 'geminiFreeApiKey' | 'geminiPaidApiKey' | 'mimoApiKey') => {
    await submitPatch({ [field]: '' }, '已清除配置文件中的对应密钥（环境变量若存在仍会生效）。');
  };

  const handleTestKey = async (provider: TestProvider, draftValue: string) => {
    setTesting((prev) => ({ ...prev, [provider]: true }));
    setError(null);
    const trimmedDraft = draftValue.trim();
    try {
      const res = await fetch('/api/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          trimmedDraft ? { provider, apiKey: trimmedDraft } : { provider }
        ),
      });
      const data = (await res.json()) as TestResultState & { error?: string };
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          ok: res.ok && Boolean(data.ok),
          message: data.message || data.error || `HTTP ${res.status}`,
          latencyMs: data.latencyMs,
          testedDraft: data.testedDraft ?? Boolean(trimmedDraft),
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          ok: false,
          message: err instanceof Error ? err.message : '连通测试失败',
        },
      }));
    } finally {
      setTesting((prev) => ({ ...prev, [provider]: false }));
    }
  };

  const freeConfigured = Boolean(config?.hasGeminiFreeKey ?? config?.hasGeminiApiKey);
  const freeMasked = config?.geminiFreeKeyMasked ?? config?.geminiApiKeyMasked ?? '';
  const freeSource = config?.geminiFreeKeySource ?? config?.geminiKeySource ?? 'none';
  const paidConfigured = Boolean(config?.hasGeminiPaidKey);
  const paidMasked = config?.geminiPaidKeyMasked ?? '';
  const paidSource = config?.geminiPaidKeySource ?? 'none';

  const renderKeyRow = (opts: {
    id: string;
    title: string;
    badge: string;
    badgeClass: string;
    configured: boolean;
    source: 'env' | 'config' | 'none';
    masked: string;
    value: string;
    placeholder: string;
    provider: TestProvider;
    clearField: 'geminiFreeApiKey' | 'geminiPaidApiKey' | 'mimoApiKey';
    onChange: (val: string) => void;
  }) => {
    const testRes = testResults[opts.provider];
    return (
      <div className="py-4 first:pt-0 last:pb-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Label htmlFor={opts.id} className="text-sm font-medium text-foreground">
              {opts.title}
            </Label>
            <span className={`rounded-md border px-1.5 py-0.5 text-xs font-medium ${opts.badgeClass}`}>
              {opts.badge}
            </span>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {SOURCE_TEXT[opts.source]}
            {opts.masked ? ` · ${opts.masked}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <Input
            id={opts.id}
            type="password"
            value={opts.value}
            onChange={(e) => opts.onChange(e.target.value)}
            placeholder={opts.placeholder}
            className="font-mono text-xs flex-1 min-w-0 h-10 sm:h-9"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-10 sm:h-9 shrink-0"
            disabled={(!opts.configured && !opts.value.trim()) || testing[opts.provider]}
            onClick={() => void handleTestKey(opts.provider, opts.value)}
          >
            {testing[opts.provider] ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
          </Button>
          {opts.source === 'config' && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`清除 ${opts.title}`}
              onClick={() => void handleClearKey(opts.clearField)}
              className="h-10 w-10 sm:h-9 sm:w-9 shrink-0 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {testRes && (
          <div
            className={`text-xs flex items-center gap-1.5 ${
              testRes.ok ? 'text-emerald-600' : 'text-destructive'
            }`}
          >
            {testRes.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {testRes.message}
              {testRes.latencyMs && !/\d+\s*ms/i.test(testRes.message) ? ` · ${testRes.latencyMs}ms` : ''}
              {testRes.ok && testRes.testedDraft ? '（当前尚未保存，记得点击下方保存按钮）' : ''}
            </span>
          </div>
        )}
      </div>
    );
  };

  const activePolicyMeta = POLICY_OPTIONS.find((p) => p.value === policy) ?? POLICY_OPTIONS[0];

  return (
    <Card>
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <KeyRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          API 密钥池与接力策略（仅保存在本机 ~/.commutecast/config.json）
        </CardTitle>
        <CardDescription className="text-xs">
          接口永不回传明文密钥；环境变量优先级高于配置文件。留空保存不会覆盖现有 Key。
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {error && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <AlertDescription className="text-xs">{notice}</AlertDescription>
          </Alert>
        )}

        <div className="divide-y divide-border">
        {renderKeyRow({
          id: 'gemini-free-key',
          title: 'Gemini 免费层 Key',
          badge: '免费优先',
          badgeClass: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
          configured: freeConfigured,
          source: freeSource,
          masked: freeMasked,
          value: freeInput,
          placeholder: '粘贴免费 Key（留空不变）',
          provider: 'gemini-free',
          clearField: 'geminiFreeApiKey',
          onChange: setFreeInput,
        })}

        {renderKeyRow({
          id: 'gemini-paid-key',
          title: 'Gemini 付费层 Key',
          badge: '兜底 + 搜索',
          badgeClass: 'border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400',
          configured: paidConfigured,
          source: paidSource,
          masked: paidMasked,
          value: paidInput,
          placeholder: '粘贴付费 Key（留空不变）',
          provider: 'gemini-paid',
          clearField: 'geminiPaidApiKey',
          onChange: setPaidInput,
        })}

        {renderKeyRow({
          id: 'mimo-key-pool',
          title: '小米 MiMo API Key',
          badge: '限免 ¥0',
          badgeClass: 'border-amber-600/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
          configured: Boolean(config?.hasMimoApiKey),
          source: config?.mimoKeySource ?? 'none',
          masked: config?.mimoApiKeyMasked ?? '',
          value: mimoInput,
          placeholder: '粘贴 MiMo Key（留空不变）',
          provider: 'mimo',
          clearField: 'mimoApiKey',
          onChange: setMimoInput,
        })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-border">
          <div className="md:col-span-8 space-y-1.5">
            <Label htmlFor="gemini-policy-select" className="text-xs">
              Gemini 接力策略
            </Label>
            <Select value={policy} onValueChange={(v) => v && setPolicy(v as GeminiKeyPolicy)}>
              <SelectTrigger id="gemini-policy-select" className="w-full data-[size=default]:h-10 sm:data-[size=default]:h-9 text-xs">
                <SelectValue>{activePolicyMeta.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {POLICY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{activePolicyMeta.desc}</p>
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <Label htmlFor="monthly-budget-cny" className="text-xs">
              月度预算警戒线（¥，0 = 不限）
            </Label>
            <Input
              id="monthly-budget-cny"
              type="number"
              min={0}
              step={1}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="tabular-nums text-xs h-10 sm:h-9"
            />
          </div>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg bg-muted/45 px-3 py-2.5 cursor-pointer">
          <Checkbox
            checked={searchGrounding && canEnableSearchGrounding}
            disabled={!canEnableSearchGrounding}
            onCheckedChange={(checked) => setSearchGrounding(Boolean(checked))}
            className="mt-0.5"
          />
          <div className="space-y-0.5 min-w-0">
            <span className="text-xs font-medium text-foreground block">
              后台一键生成时启用 Google 搜索核实新名词与背景
            </span>
            <span className="text-xs text-muted-foreground block">
              {canEnableSearchGrounding
                ? '开启后，从精选雷达或制作台一键入队改写时自动直走付费 Key 联网查证（付费层每月含 5,000 次免费搜索）。'
                : policy === 'free-only'
                  ? '当前接力策略已锁定「仅用免费 Key（绝不扣费）」，联网搜索已自动关闭。'
                  : '需先在上方配置 Gemini 付费层 Key 方可启用；未配置时仅用模型内置知识补充背景，绝不报错。'}
            </span>
          </div>
        </label>
      </CardContent>

      <CardFooter className="justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          保存后立即对 AI 改写、云端 ASR 与 TTS 生效
        </span>
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSaveAll()}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          保存密钥与策略
        </Button>
      </CardFooter>
    </Card>
  );
}
