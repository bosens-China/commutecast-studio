import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, KeyRound, Loader2, XCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { GeminiKeyPolicy, PublicConfig } from '../../types';
import { ApiKeyRow, type TestProvider, type TestResultState } from './ApiKeyRow';

interface ApiKeyPoolCardProps {
  config: PublicConfig | null;
  requiredByPipeline?: boolean;
  onConfigUpdated: (next: PublicConfig) => void;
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

export function ApiKeyPoolCard({
  config,
  requiredByPipeline = true,
  onConfigUpdated,
}: ApiKeyPoolCardProps) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [freeInput, setFreeInput] = useState('');
  const [paidInput, setPaidInput] = useState('');
  const [budgetInput, setBudgetInput] = useState<string>(String(config?.monthlyBudgetCny ?? 0));
  const [policy, setPolicy] = useState<GeminiKeyPolicy>(
    config?.geminiKeyPolicy ?? 'free-first-fallback-paid'
  );
  const [searchGrounding, setSearchGrounding] = useState<boolean>(
    Boolean(config?.enableSearchGrounding)
  );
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
  });
  const [testResults, setTestResults] = useState<Partial<Record<TestProvider, TestResultState>>>(
    {}
  );

  const expanded = manualOpen ?? requiredByPipeline;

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

  const commitKey = async (field: 'geminiFreeApiKey' | 'geminiPaidApiKey', raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (await submitPatch({ [field]: trimmed }, 'Gemini 密钥已自动保存')) {
      if (field === 'geminiFreeApiKey') setFreeInput('');
      else setPaidInput('');
    }
  };

  const handleClearKey = async (field: 'geminiFreeApiKey' | 'geminiPaidApiKey') => {
    await submitPatch({ [field]: '' }, '已清除本机保存的对应密钥（系统环境变量若存在仍会生效）。');
  };

  const handleTestKey = async (provider: TestProvider, draftValue: string) => {
    setTesting((prev) => ({ ...prev, [provider]: true }));
    setError(null);
    const trimmedDraft = draftValue.trim();
    try {
      const res = await fetch('/api/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trimmedDraft ? { provider, apiKey: trimmedDraft } : { provider }),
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

  const textLlmIsGemini = (config?.textLlmProvider ?? 'gemini') === 'gemini';
  const freeConfigured = Boolean(config?.hasGeminiFreeKey ?? config?.hasGeminiApiKey);
  const freeMasked = config?.geminiFreeKeyMasked ?? config?.geminiApiKeyMasked ?? '';
  const freeSource = config?.geminiFreeKeySource ?? config?.geminiKeySource ?? 'none';
  const paidConfigured = Boolean(config?.hasGeminiPaidKey);
  const paidMasked = config?.geminiPaidKeyMasked ?? '';
  const paidSource = config?.geminiPaidKeySource ?? 'none';
  const canEnableSearchGrounding =
    textLlmIsGemini && (paidConfigured || Boolean(paidInput.trim())) && policy !== 'free-only';
  const activePolicyMeta = POLICY_OPTIONS.find((p) => p.value === policy) ?? POLICY_OPTIONS[0];

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setManualOpen(true)}
        className="w-full rounded-xl border border-border bg-card px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-muted/35 transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <KeyRound className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
          <span className="text-sm font-medium text-foreground">Gemini 密钥池与接力策略</span>
          <Badge variant="secondary" className="min-w-0 shrink text-xs">
            当前路线未启用
          </Badge>
          {(freeConfigured || paidConfigured) && (
            <span className="text-xs text-muted-foreground">已保存备用 Key</span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground shrink-0">
          展开备用
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </span>
      </button>
    );
  }

  return (
    <Card>
      <CardHeader className="border-b pb-4 flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            Gemini 密钥池与接力策略
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          </CardTitle>
          <CardDescription className="text-xs">
            用于 Gemini 文本改写与云端语音合成 / 转写；所有改动失焦或切换后自动保存。
          </CardDescription>
        </div>
        {!requiredByPipeline && (
          <button
            type="button"
            onClick={() => setManualOpen(false)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
          >
            收起
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-4">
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
          <ApiKeyRow
            id="gemini-free-key"
            title="Gemini 免费层 Key"
            badge="免费优先"
            badgeClass="border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
            configured={freeConfigured}
            source={freeSource}
            masked={freeMasked}
            value={freeInput}
            placeholder="粘贴免费 Key（失焦或回车自动保存）"
            testing={testing['gemini-free']}
            testResult={testResults['gemini-free']}
            onChange={setFreeInput}
            onCommit={() => void commitKey('geminiFreeApiKey', freeInput)}
            onTest={() => void handleTestKey('gemini-free', freeInput)}
            onClear={() => void handleClearKey('geminiFreeApiKey')}
          />

          <ApiKeyRow
            id="gemini-paid-key"
            title="Gemini 付费层 Key"
            badge="兜底 + 搜索"
            badgeClass="border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400"
            configured={paidConfigured}
            source={paidSource}
            masked={paidMasked}
            value={paidInput}
            placeholder="粘贴付费 Key（失焦或回车自动保存）"
            testing={testing['gemini-paid']}
            testResult={testResults['gemini-paid']}
            onChange={setPaidInput}
            onCommit={() => void commitKey('geminiPaidApiKey', paidInput)}
            onTest={() => void handleTestKey('gemini-paid', paidInput)}
            onClear={() => void handleClearKey('geminiPaidApiKey')}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-border">
          <div className="md:col-span-8 flex flex-col gap-1.5">
            <Label htmlFor="gemini-policy-select" className="text-xs">
              Gemini 接力策略
            </Label>
            <Select
              value={policy}
              onValueChange={(v) => {
                if (!v) return;
                const nextPolicy = v as GeminiKeyPolicy;
                setPolicy(nextPolicy);
                void submitPatch(
                  {
                    geminiKeyPolicy: nextPolicy,
                    ...(nextPolicy === 'free-only' ? { enableSearchGrounding: false } : {}),
                  },
                  'Gemini 接力策略已自动保存'
                );
              }}
            >
              <SelectTrigger
                id="gemini-policy-select"
                className="w-full data-[size=default]:h-10 sm:data-[size=default]:h-9 text-xs"
              >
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

          <div className="md:col-span-4 flex flex-col gap-1.5">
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
              onBlur={() => {
                const nextBudget = Math.max(0, Number(budgetInput) || 0);
                if (nextBudget !== (config?.monthlyBudgetCny ?? 0)) {
                  void submitPatch({ monthlyBudgetCny: nextBudget }, '月度预算警戒线已自动保存');
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const nextBudget = Math.max(0, Number(budgetInput) || 0);
                  void submitPatch({ monthlyBudgetCny: nextBudget }, '月度预算警戒线已自动保存');
                }
              }}
              className="tabular-nums text-xs h-10 sm:h-9"
            />
          </div>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg bg-muted/45 px-3 py-2.5 cursor-pointer">
          <Checkbox
            checked={searchGrounding && canEnableSearchGrounding}
            disabled={!canEnableSearchGrounding}
            onCheckedChange={(checked) => {
              const nextVal = Boolean(checked);
              setSearchGrounding(nextVal);
              void submitPatch(
                { enableSearchGrounding: nextVal && canEnableSearchGrounding },
                nextVal ? '已开启联网核实新名词' : '已关闭联网核实'
              );
            }}
            className="mt-0.5"
          />
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-xs font-medium text-foreground block">
              后台一键生成时启用 Google 搜索核实新名词与背景
            </span>
            <span className="text-xs text-muted-foreground block">
              {!textLlmIsGemini
                ? '当前文本改写模型非 Google Gemini，联网搜索仅在选用 Google Gemini 时生效。'
                : canEnableSearchGrounding
                  ? '开启后，一键入队改写时自动直走付费 Key 联网查证（付费层每月含 5,000 次免费搜索）。'
                  : policy === 'free-only'
                    ? '当前接力策略已锁定「仅用免费 Key（绝不扣费）」，联网搜索已自动关闭。'
                    : '需先配置 Gemini 付费层 Key 方可启用；未配置时仅用模型内置知识，绝不报错。'}
            </span>
          </div>
        </label>
      </CardContent>
    </Card>
  );
}
