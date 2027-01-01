import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useChatGptPlanAuth } from '../../hooks/useChatGptPlanAuth';
import type { PublicConfig } from '../../types';
import { CHATGPT_USAGE_SETTINGS_URL } from '../../utils/textLlm';
import type { TextLlmTestState } from './TextLlmProviderFields';

interface ChatGptPlanFieldsProps {
  idPrefix: string;
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
  onPatch: (payload: Record<string, unknown>, notice?: string) => void;
  onTestResult: (result: TextLlmTestState | null) => void;
  onError: (msg: string | null) => void;
}

const CUSTOM_MODEL = '__custom__';

export function ChatGptPlanFields({
  idPrefix,
  config,
  onConfigUpdated,
  onPatch,
  onTestResult,
  onError,
}: ChatGptPlanFieldsProps) {
  const auth = useChatGptPlanAuth({ config, onConfigUpdated, onTestResult, onError });
  const connected = Boolean(auth.status?.connected ?? config?.chatgptPlanConnected);
  const signedInOnly = Boolean(auth.status?.signedInOnly ?? config?.chatgptPlanSignedInOnly);
  const activeLabel =
    auth.status?.activeLabel || config?.chatgptPlanAccountLabel || config?.chatgptPlanEmail;
  const savedAccounts = auth.status?.accounts ?? [];
  const selectVal = auth.customMode ? CUSTOM_MODEL : auth.modelDraft;
  const selectLabel = auth.customMode
    ? '自定义模型 slug'
    : (auth.models.find((m) => m.slug === auth.modelDraft)?.displayName ??
      (auth.modelDraft || '自动选择账号默认模型'));

  return (
    <div className="flex flex-col gap-3">
      {auth.showWelcome && connected && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">你正在使用 ChatGPT 订阅额度</span>
              <span className="text-muted-foreground">
                本应用内的文本改写将使用你的 ChatGPT 套餐额度，不访问聊天记录；可随时在 ChatGPT
                设置中调整限额。
              </span>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            className="h-7 px-2.5 text-xs shrink-0"
            onClick={auth.dismissWelcome}
          >
            知道了
          </Button>
        </div>
      )}

      {!connected ? (
        <div className="flex flex-col gap-2.5 rounded-lg bg-muted/45 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-medium text-foreground">
                {signedInOnly
                  ? `已登录 ${activeLabel || 'ChatGPT'}，但未授权订阅额度`
                  : '直接使用你的 ChatGPT 订阅额度'}
              </span>
              <span className="text-xs text-muted-foreground">
                {signedInOnly
                  ? '请重新授权并勾选允许使用 ChatGPT 订阅额度，方可在本机调用改写模型。'
                  : '支持 ChatGPT Go / Plus / Pro / Business，官方本地 OAuth 授权，无需 API Key。'}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-9 px-3.5 text-xs shrink-0"
              disabled={auth.authorizing}
              onClick={() =>
                void auth.startOAuth(
                  signedInOnly && auth.status?.activeClientId
                    ? { clientId: auth.status.activeClientId, forceConsent: true }
                    : undefined
                )
              }
            >
              {auth.authorizing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {signedInOnly ? '开启 ChatGPT 订阅额度' : 'Continue with ChatGPT'}
            </Button>
          </div>

          {savedAccounts.length > 0 && !signedInOnly && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60 text-xs">
              <span className="text-muted-foreground">继续使用已保存账号：</span>
              {savedAccounts.map((acc) => (
                <Button
                  key={acc.clientId}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={auth.authorizing}
                  onClick={() => void auth.startOAuth({ clientId: acc.clientId })}
                >
                  {acc.label}
                </Button>
              ))}
            </div>
          )}

          {auth.authNotice && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1">{auth.authNotice}</span>
              <div className="flex items-center gap-2 shrink-0">
                {auth.pendingAuthUrl && (
                  <a
                    href={auth.pendingAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 hover:opacity-80"
                  >
                    打开授权页
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={auth.cancelAuth}
                >
                  取消等待
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-medium text-foreground truncate">
                {activeLabel || 'ChatGPT 账号'}
              </span>
              <Badge variant="outline" className="min-w-0 shrink">
                使用 ChatGPT 订阅
              </Badge>
            </div>
            <a
              href={CHATGPT_USAGE_SETTINGS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-2 hover:opacity-80 shrink-0"
            >
              管理用量
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-chatgpt-model`} className="text-xs">
              ChatGPT 订阅模型
            </Label>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  value={selectVal}
                  onValueChange={(v) => {
                    if (!v) return;
                    if (v === CUSTOM_MODEL) {
                      auth.setCustomMode(true);
                    } else {
                      auth.setCustomMode(false);
                      auth.setModelDraft(v);
                      onPatch({ chatgptPlanModel: v }, '模型已更新');
                    }
                  }}
                >
                  <SelectTrigger id={`${idPrefix}-chatgpt-model`} className="w-full h-9 text-xs">
                    <SelectValue>{selectLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {auth.models.map((m) => (
                      <SelectItem key={m.slug} value={m.slug}>
                        {m.displayName}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_MODEL}>手动填写模型 slug</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 px-2.5 text-xs shrink-0"
                disabled={auth.loadingModels}
                onClick={() => void auth.loadModels()}
                title="刷新账号可用模型列表"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${auth.loadingModels ? 'animate-spin' : ''}`} />
                刷新模型
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 px-3 text-xs shrink-0"
                disabled={auth.testing}
                onClick={() => void auth.testConnection()}
              >
                {auth.testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                测试连接
              </Button>
            </div>
          </div>

          {auth.customMode && (
            <Input
              aria-label="自定义 ChatGPT 模型 slug"
              value={auth.modelDraft}
              onChange={(e) => auth.setModelDraft(e.target.value)}
              onBlur={() =>
                auth.modelDraft.trim() &&
                onPatch({ chatgptPlanModel: auth.modelDraft.trim() }, '模型已自动保存')
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && auth.modelDraft.trim()) {
                  onPatch({ chatgptPlanModel: auth.modelDraft.trim() }, '模型已自动保存');
                }
              }}
              placeholder="输入模型 slug，例如 gpt-6.2-sol"
              className="font-mono text-xs h-9"
            />
          )}

          {auth.limitHit && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
              <span className="text-foreground">
                已达到 ChatGPT 订阅或应用用量上限，可在官方设置中查看或调整限额。
              </span>
              <a
                href={CHATGPT_USAGE_SETTINGS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 shrink-0"
              >
                管理用量
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {savedAccounts.length > 1 &&
                savedAccounts.map((acc) => (
                  <Button
                    key={acc.clientId}
                    type="button"
                    variant={acc.active ? 'secondary' : 'ghost'}
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() =>
                      acc.connected
                        ? void auth.selectAccount(acc.clientId)
                        : void auth.startOAuth({ clientId: acc.clientId })
                    }
                  >
                    {acc.label}
                  </Button>
                ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={auth.authorizing}
                onClick={() => void auth.startOAuth()}
              >
                <Plus className="h-3 w-3" />
                添加其他账号
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              onClick={() => void auth.signOut()}
            >
              <LogOut className="h-3 w-3" />
              退出登录
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
