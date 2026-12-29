export const EXTERNAL_AI_TARGETS = {
  gemini: { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com/app' },
  aistudio: {
    id: 'aistudio',
    label: 'AI Studio',
    url: 'https://aistudio.google.com/prompts/new_chat',
  },
} as const;

export type ExternalAiTargetId = keyof typeof EXTERNAL_AI_TARGETS;
export type ExternalAiTarget = (typeof EXTERNAL_AI_TARGETS)[ExternalAiTargetId];

interface CopyAndOpenOptions {
  contentLabel?: string;
  clipboard?: Pick<Clipboard, 'writeText'> | null;
  openWindow?: ((url: string, target?: string, features?: string) => unknown) | null;
}

interface CopyAndOpenResult {
  copied: boolean;
  opened: boolean;
  popupBlocked: boolean;
  openFailed: boolean;
  target: ExternalAiTarget;
  fallbackTarget?: ExternalAiTarget;
  message: string;
}

function formatCopiedContentLabel(rawLabel?: string): { leading: string; trailing: string } {
  const label = rawLabel?.trim() || '内容';
  return {
    leading: /^[A-Za-z0-9]/.test(label) ? ` ${label}` : label,
    trailing: /[A-Za-z0-9]$/.test(label) ? ' ' : '',
  };
}

export async function copyTextAndOpenExternalAi(
  text: string,
  targetId: ExternalAiTargetId,
  options: CopyAndOpenOptions = {}
): Promise<CopyAndOpenResult> {
  const target = EXTERNAL_AI_TARGETS[targetId];
  const { leading, trailing } = formatCopiedContentLabel(options.contentLabel);
  const clipboard =
    options.clipboard === undefined ? globalThis.navigator?.clipboard : options.clipboard;
  const openWindow =
    options.openWindow !== undefined
      ? options.openWindow
      : (globalThis.window?.open?.bind(globalThis.window) ?? null);

  let copied = false;
  try {
    if (clipboard?.writeText) {
      await clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    return {
      copied: false,
      opened: false,
      popupBlocked: false,
      openFailed: false,
      target,
      fallbackTarget: target,
      message: `浏览器未授予剪贴板写入权限，未能自动复制${leading}；请手动复制后再前往 ${target.label}。`,
    };
  }

  let opened = false;
  let openFailed = typeof openWindow !== 'function';
  try {
    if (!openFailed) opened = Boolean(openWindow?.(target.url, '_blank', 'noopener,noreferrer'));
  } catch {
    openFailed = true;
  }
  return {
    copied: true,
    opened,
    popupBlocked: !opened,
    openFailed,
    target,
    fallbackTarget: opened ? undefined : target,
    message: opened
      ? `已复制${leading}${trailing}并打开 ${target.label}，直接粘贴即可生成。`
      : `已复制${leading}${trailing}并尝试打开 ${target.label}，直接粘贴即可生成；若浏览器拦截了弹窗，请手动前往。`,
  };
}
