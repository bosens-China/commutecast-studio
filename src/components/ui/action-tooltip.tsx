import type { ReactNode } from 'react';
import { cn } from 'cn';

interface ActionTooltipProps {
  tip?: string | null;
  children: ReactNode;
  className?: string;
  align?: 'center' | 'right' | 'left';
}

/**
 * Accessible hover/focus tooltip wrapper that still triggers cleanly when the child button is disabled.
 * Also sets native `title` fallback so tooltip guidance is always inspectable.
 */
export function ActionTooltip({ tip, children, className, align = 'center' }: ActionTooltipProps) {
  if (!tip) {
    return <>{children}</>;
  }

  const alignClass =
    align === 'right'
      ? 'right-0 text-left'
      : align === 'left'
        ? 'left-0 text-left'
        : 'left-1/2 -translate-x-1/2 text-center';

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
        className={cn(
          'pointer-events-none invisible group-hover/tip:visible group-focus-within/tip:visible absolute bottom-full mb-2 z-50 w-max max-w-[min(260px,calc(100vw-2.5rem))] rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs leading-relaxed text-zinc-50 shadow-lg ring-1 ring-zinc-700/80 opacity-0 scale-95 transition-[opacity,transform] duration-150 group-hover/tip:opacity-100 group-hover/tip:scale-100 group-focus-within/tip:opacity-100 group-focus-within/tip:scale-100 whitespace-normal',
          alignClass
        )}
      >
        {tip}
      </span>
    </span>
  );
}
