import type { ReactNode } from 'react';
import { cn } from 'cn';

interface ActionTooltipProps {
  tip?: string | null;
  children: ReactNode;
  className?: string;
}

/**
 * Accessible hover/focus tooltip wrapper that still triggers cleanly when the child button is disabled.
 * Also sets native `title` fallback so tooltip guidance is always inspectable.
 */
export function ActionTooltip({ tip, children, className }: ActionTooltipProps) {
  if (!tip) {
    return <>{children}</>;
  }

  return (
    <span
      className={cn('relative inline-flex group/tip focus-within:z-50 hover:z-50', className)}
      tabIndex={0}
      title={tip}
      aria-label={tip}
    >
      <span className="inline-flex w-full [&>*:disabled]:pointer-events-none">{children}</span>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-max max-w-[280px] rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs leading-relaxed text-zinc-50 shadow-lg ring-1 ring-zinc-700/80 opacity-0 scale-95 transition-[opacity,transform] duration-150 group-hover/tip:opacity-100 group-hover/tip:scale-100 group-focus-within/tip:opacity-100 group-focus-within/tip:scale-100 text-center whitespace-normal"
      >
        {tip}
      </span>
    </span>
  );
}
