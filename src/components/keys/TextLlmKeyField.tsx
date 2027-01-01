import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface TextLlmKeyFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  canTest: boolean;
  testing: boolean;
  onChange: (value: string) => void;
  onCommit: () => void;
  onTest: () => void;
}

export function TextLlmKeyField({
  id,
  label,
  value,
  placeholder,
  canTest,
  testing,
  onChange,
  onCommit,
  onTest,
}: TextLlmKeyFieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <div className="flex items-center gap-2 min-w-0">
        <Input
          id={id}
          type="password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCommit();
          }}
          placeholder={placeholder}
          className="font-mono text-xs h-9 min-w-0 flex-1"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0"
          disabled={!canTest || testing}
          onClick={onTest}
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '测试连接'}
        </Button>
      </div>
    </div>
  );
}
