import { CheckCircle2, Loader2, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type TestProvider = 'gemini-free' | 'gemini-paid';

export interface TestResultState {
  ok: boolean;
  message: string;
  latencyMs?: number;
  testedDraft?: boolean;
}

const SOURCE_TEXT: Record<'env' | 'config' | 'none', string> = {
  env: '环境变量',
  config: '本机已保存',
  none: '未配置',
};

interface ApiKeyRowProps {
  id: string;
  title: string;
  badge: string;
  badgeClass: string;
  configured: boolean;
  source: 'env' | 'config' | 'none';
  masked: string;
  value: string;
  placeholder: string;
  testing: boolean;
  testResult?: TestResultState;
  onChange: (val: string) => void;
  onCommit?: () => void;
  onTest: () => void;
  onClear: () => void;
}

export function ApiKeyRow({
  id,
  title,
  badge,
  badgeClass,
  configured,
  source,
  masked,
  value,
  placeholder,
  testing,
  testResult,
  onChange,
  onCommit,
  onTest,
  onClear,
}: ApiKeyRowProps) {
  return (
    <div className="py-4 first:pt-0 last:pb-0 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Label htmlFor={id} className="text-sm font-medium text-foreground">
            {title}
          </Label>
          <span className={`rounded-md border px-1.5 py-0.5 text-xs font-medium ${badgeClass}`}>
            {badge}
          </span>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {SOURCE_TEXT[source]}
          {masked ? ` · ${masked}` : ''}
        </span>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <Input
          id={id}
          type="password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onCommit?.()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onCommit?.();
            }
          }}
          placeholder={placeholder}
          className="font-mono text-xs flex-1 min-w-0 h-10 sm:h-9"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 sm:h-9 shrink-0"
          disabled={(!configured && !value.trim()) || testing}
          onClick={onTest}
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测连通'}
        </Button>
        {source === 'config' && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`清除 ${title}`}
            onClick={onClear}
            className="h-10 w-10 sm:h-9 sm:w-9 shrink-0 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {testResult && (
        <div
          className={`text-xs flex items-center gap-1.5 ${
            testResult.ok ? 'text-emerald-600' : 'text-destructive'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {testResult.message}
            {testResult.latencyMs && !/\d+\s*ms/i.test(testResult.message)
              ? ` · ${testResult.latencyMs}ms`
              : ''}
          </span>
        </div>
      )}
    </div>
  );
}
