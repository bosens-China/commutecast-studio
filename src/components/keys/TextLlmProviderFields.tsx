import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { PublicConfig } from '../../types';
import { QWEN_MODEL_PRESETS, QWEN_REGION_PRESETS } from '../../utils/textLlm';
import { TextLlmKeyField } from './TextLlmKeyField';

export interface TextLlmTestState {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

const CUSTOM_MODEL = '__custom__';

interface QwenFieldsProps {
  idPrefix: string;
  config: PublicConfig | null;
  qwenBaseUrl: string;
  qwenCustomMode: boolean;
  qwenModelDraft: string;
  qwenKeyDraft: string;
  canTest: boolean;
  testing: boolean;
  onSetCustomMode: (custom: boolean) => void;
  onSetModelDraft: (val: string) => void;
  onSetKeyDraft: (val: string) => void;
  onPatch: (payload: Record<string, unknown>, notice?: string) => void;
  onCommitKey: () => void;
  onTest: () => void;
}

export function QwenProviderFields({
  idPrefix,
  config,
  qwenBaseUrl,
  qwenCustomMode,
  qwenModelDraft,
  qwenKeyDraft,
  canTest,
  testing,
  onSetCustomMode,
  onSetModelDraft,
  onSetKeyDraft,
  onPatch,
  onCommitKey,
  onTest,
}: QwenFieldsProps) {
  const qwenRegion =
    QWEN_REGION_PRESETS.find((r) => r.baseUrl === qwenBaseUrl) ?? QWEN_REGION_PRESETS[0];
  const selectVal = qwenCustomMode ? CUSTOM_MODEL : qwenModelDraft;
  const selectLabel = qwenCustomMode
    ? '自定义模型'
    : (QWEN_MODEL_PRESETS.find((m) => m.id === qwenModelDraft)?.label ?? qwenModelDraft);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-qwen-region`} className="text-xs">
            百炼服务区域
          </Label>
          <Select
            value={qwenRegion.baseUrl}
            onValueChange={(v) => v && onPatch({ qwenBaseUrl: v }, '区域已更新')}
          >
            <SelectTrigger id={`${idPrefix}-qwen-region`} className="w-full h-9 text-xs">
              <SelectValue>{qwenRegion.label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {QWEN_REGION_PRESETS.map((r) => (
                <SelectItem key={r.id} value={r.baseUrl}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-qwen-model`} className="text-xs">
            千问模型
          </Label>
          <Select
            value={selectVal}
            onValueChange={(v) => {
              if (!v) return;
              if (v === CUSTOM_MODEL) onSetCustomMode(true);
              else {
                onSetCustomMode(false);
                onSetModelDraft(v);
                onPatch({ qwenModel: v }, '模型已更新');
              }
            }}
          >
            <SelectTrigger id={`${idPrefix}-qwen-model`} className="w-full h-9 text-xs">
              <SelectValue>{selectLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {QWEN_MODEL_PRESETS.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM_MODEL}>自定义模型</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {qwenCustomMode && (
        <Input
          aria-label="自定义千问模型 ID"
          value={qwenModelDraft}
          onChange={(e) => onSetModelDraft(e.target.value)}
          onBlur={() =>
            qwenModelDraft.trim() && onPatch({ qwenModel: qwenModelDraft.trim() }, '模型已自动保存')
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && qwenModelDraft.trim()) {
              onPatch({ qwenModel: qwenModelDraft.trim() }, '模型已自动保存');
            }
          }}
          placeholder="输入百炼模型 ID，例如 qwen3.5-plus"
          className="font-mono text-xs h-9"
        />
      )}

      <TextLlmKeyField
        id={`${idPrefix}-qwen-key`}
        label="百炼 API Key（失焦或回车自动保存）"
        value={qwenKeyDraft}
        placeholder={
          config?.hasQwenApiKey
            ? `已保存（${config.qwenApiKeyMasked || '已配置'}），留空不变`
            : '粘贴百炼 sk-... API Key'
        }
        canTest={canTest}
        testing={testing}
        onChange={onSetKeyDraft}
        onCommit={onCommitKey}
        onTest={onTest}
      />
    </div>
  );
}

interface OpenAiFieldsProps {
  idPrefix: string;
  config: PublicConfig | null;
  serverOpenaiUrl: string;
  serverOpenaiModel: string;
  openaiUrlDraft: string;
  openaiModelDraft: string;
  openaiKeyDraft: string;
  canTest: boolean;
  testing: boolean;
  onSetUrlDraft: (val: string) => void;
  onSetModelDraft: (val: string) => void;
  onSetKeyDraft: (val: string) => void;
  onPatch: (payload: Record<string, unknown>, notice?: string) => void;
  onCommitKey: () => void;
  onTest: () => void;
}

export function OpenAiProviderFields({
  idPrefix,
  config,
  serverOpenaiUrl,
  serverOpenaiModel,
  openaiUrlDraft,
  openaiModelDraft,
  openaiKeyDraft,
  canTest,
  testing,
  onSetUrlDraft,
  onSetModelDraft,
  onSetKeyDraft,
  onPatch,
  onCommitKey,
  onTest,
}: OpenAiFieldsProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-oai-url`} className="text-xs">
            Base URL
          </Label>
          <Input
            id={`${idPrefix}-oai-url`}
            value={openaiUrlDraft}
            onChange={(e) => onSetUrlDraft(e.target.value)}
            onBlur={() =>
              openaiUrlDraft.trim() !== serverOpenaiUrl &&
              onPatch({ openaiBaseUrl: openaiUrlDraft.trim() }, 'Base URL 已保存')
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onPatch({ openaiBaseUrl: openaiUrlDraft.trim() }, 'Base URL 已保存');
              }
            }}
            placeholder="https://api.example.com/v1"
            className="font-mono text-xs h-9"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-oai-model`} className="text-xs">
            Model ID
          </Label>
          <Input
            id={`${idPrefix}-oai-model`}
            value={openaiModelDraft}
            onChange={(e) => onSetModelDraft(e.target.value)}
            onBlur={() =>
              openaiModelDraft.trim() !== serverOpenaiModel &&
              onPatch({ openaiModel: openaiModelDraft.trim() }, '模型已保存')
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onPatch({ openaiModel: openaiModelDraft.trim() }, '模型已保存');
              }
            }}
            placeholder="gpt-4.1-mini / deepseek-chat"
            className="font-mono text-xs h-9"
          />
        </div>
      </div>

      <TextLlmKeyField
        id={`${idPrefix}-oai-key`}
        label="API Key（失焦或回车自动保存）"
        value={openaiKeyDraft}
        placeholder={
          config?.hasOpenaiApiKey
            ? `已保存（${config.openaiApiKeyMasked || '已配置'}），留空不变`
            : '粘贴兼容接口 API Key'
        }
        canTest={canTest}
        testing={testing}
        onChange={onSetKeyDraft}
        onCommit={onCommitKey}
        onTest={onTest}
      />
    </div>
  );
}

export function TextLlmStatusRow({
  saving,
  saveError,
  saveNotice,
  testResult,
}: {
  saving: boolean;
  saveError: string | null;
  saveNotice: string | null;
  testResult: TextLlmTestState | null;
}) {
  if (!saving && !saveError && !saveNotice && !testResult) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {saving && (
        <span className="flex items-center gap-1 text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          保存中...
        </span>
      )}
      {saveError && (
        <span className="flex items-center gap-1 text-destructive">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          {saveError}
        </span>
      )}
      {!saveError && saveNotice && (
        <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          {saveNotice}
        </span>
      )}
      {testResult && (
        <span
          className={`flex items-center gap-1 ${
            testResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {testResult.message}
            {testResult.latencyMs ? ` · ${testResult.latencyMs}ms` : ''}
          </span>
        </span>
      )}
    </div>
  );
}
