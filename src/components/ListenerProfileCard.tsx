import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Pencil,
  RotateCcw,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import type { PublicConfig } from '../types';

const MAX_LISTENER_PROFILE_CHARS = 1200;

const LISTENER_PROFILE_TEMPLATES: Array<{
  id: string;
  label: string;
  text: string;
}> = [
  {
    id: 'app-dev',
    label: '应用层开发者',
    text: '听众是应用层工程师，熟悉常规前后端与 AI 应用开发；好奇心强，希望听完有真实收获与设计权衡洞察。常规应用开发概念无需入门科普，但遇到工程方案不能讲完比喻就滑过去，须把「旧方案痛点 → 设计原因 → 实际收益或代价」讲透；涉及编译器/系统底层或财经、医学等跨领域内容时，先用 15–20 秒拆清 2–3 个最核心名词及其变动关系，再展开逻辑。严禁无铺垫术语轰炸，每段只讲透 1 个小点。',
  },
  {
    id: 'curious-general',
    label: '跨界好奇听众',
    text: '听众喜欢跨领域听课（科技、财经、历史、科学等），希望在不看屏幕时轻松建立完整直觉。遇到任何行业黑话、专业指标或底层机制，先用 15 秒大白话拆清核心名词并用生活类比建立直觉，再讲结论与案例；控制信息密度，避免长串数字和专业缩写轰炸，多讲「为什么会这样」和可带走的启发。',
  },
  {
    id: 'domain-expert',
    label: '资深专家原味',
    text: '听众为该领域资深从业者，追求高信噪比与原汁原味的论证细节。跳过所有入门科普与基础概念解释，保留核心技术/业务推导、边界条件、数据对比与反共识观点，仅做去视觉化、口水话清理与自然听觉断句。',
  },
];

interface ListenerProfileCardProps {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
}

export function ListenerProfileCard({ config, onConfigUpdated }: ListenerProfileCardProps) {
  const savedProfile = config?.listenerProfile ?? '';
  const [draft, setDraft] = useState(savedProfile);
  const [prevSavedProfile, setPrevSavedProfile] = useState(savedProfile);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  if (savedProfile !== prevSavedProfile) {
    setPrevSavedProfile(savedProfile);
    setDraft(savedProfile);
  }

  const trimmedDraft = draft.trim();
  const savedTrimmed = savedProfile.trim();
  const isDirty = trimmedDraft !== savedTrimmed;

  const persistProfile = async (nextValue: string) => {
    if (saving) return;
    setSaving(true);
    setErrorText(null);
    setSavedNotice(false);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listenerProfile: nextValue.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setErrorText(data.error || '保存听众画像失败，请重试。');
        return;
      }
      if ('host' in data && typeof data.host === 'string') {
        onConfigUpdated(data);
      } else if (config) {
        onConfigUpdated({ ...config, listenerProfile: nextValue.trim() });
      }
      setDraft(nextValue.trim());
      setSavedNotice(true);
      setEditing(false);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '网络异常，保存失败。');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setDraft(savedProfile);
    setErrorText(null);
    setEditing(false);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <UserRound className="h-4 w-4 text-foreground shrink-0" aria-hidden="true" />
            <CardTitle className="text-base">听众背景与讲解偏好</CardTitle>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {saving ? (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                保存中…
              </span>
            ) : savedNotice && !isDirty ? (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                已生效
              </span>
            ) : null}
            {!editing && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => {
                  setDraft(savedProfile);
                  setErrorText(null);
                  setEditing(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                编辑画像
              </Button>
            )}
          </div>
        </div>
        <CardDescription>
          写下你的知识背景与讲解尺度，保存后自动注入内置改写与外部 AI 提示词。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!editing ? (
          savedTrimmed ? (
            <div className="rounded-lg bg-muted/45 px-3.5 py-2.5 flex flex-col gap-1.5">
              <p className="text-sm text-foreground/90 leading-relaxed line-clamp-3">
                {savedTrimmed}
              </p>
              <span className="text-xs tabular-nums text-muted-foreground">
                已全局启用 · {savedTrimmed.length} 字
              </span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              当前未自定义听众画像，默认使用通用讲解尺度。点击右上角「编辑画像」可一键套用模板或自定义。
            </p>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground mr-1">
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                一键填入示例：
              </span>
              {LISTENER_PROFILE_TEMPLATES.map((tpl) => (
                <Button
                  key={tpl.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setDraft(tpl.text);
                    setSavedNotice(false);
                    setErrorText(null);
                  }}
                >
                  {tpl.label}
                </Button>
              ))}
            </div>

            <Textarea
              aria-label="听众背景与讲解偏好"
              value={draft}
              maxLength={MAX_LISTENER_PROFILE_CHARS}
              onChange={(e) => {
                setDraft(e.target.value);
                setSavedNotice(false);
                setErrorText(null);
              }}
              rows={4}
              placeholder="例如：我是前端开发者，懂应用层后端与 AI。常规开发概念不用科普，但涉及底层原理或财经/医学等跨领域话题时，请先用 15 秒拆清关键名词并用生活类比铺垫，拒绝无铺垫术语轰炸。"
              className="min-h-24 text-sm leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">
                {trimmedDraft.length} / {MAX_LISTENER_PROFILE_CHARS} 字
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {(trimmedDraft || savedTrimmed) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      if (!savedTrimmed) {
                        setDraft('');
                        setSavedNotice(false);
                        setErrorText(null);
                        return;
                      }
                      void persistProfile('');
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    清空恢复默认
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={handleCancelEdit}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || !isDirty}
                  onClick={() => void persistProfile(draft)}
                >
                  保存画像
                </Button>
              </div>
            </div>
          </>
        )}

        {errorText && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{errorText}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
