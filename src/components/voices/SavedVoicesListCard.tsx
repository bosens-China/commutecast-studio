import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Pencil, Sparkles, Trash2, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CompactAudioPlayer } from '@/components/ui/CompactAudioPlayer';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { VoiceProfile } from '../../types';
import { formatFileSize } from '../../utils/podcastPipeline';

const SOURCE_BADGE: Record<VoiceProfile['source'], string> = {
  upload: '上传干声',
  record: '麦克风录制',
  voicedesign: '声线包生成',
};

interface SavedVoicesListCardProps {
  voices: VoiceProfile[];
  onDelete: (id: string, voiceName: string) => void;
  onRefreshVoices: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}

interface EditDraft {
  name: string;
  persona: string;
  referenceText: string;
}

export function SavedVoicesListCard({
  voices,
  onDelete,
  onRefreshVoices,
  onError,
  onNotice,
}: SavedVoicesListCardProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [draft, setDraft] = useState<EditDraft>({ name: '', persona: '', referenceText: '' });
  const [savingId, setSavingId] = useState<string | null>(null);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const transcribeSavesRef = useRef<boolean>(false);

  useEffect(() => {
    editingIdRef.current = editingId;
  }, [editingId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const abortDraftTranscribe = () => {
    if (!transcribeSavesRef.current) {
      abortRef.current?.abort();
      abortRef.current = null;
      setTranscribingId(null);
    }
  };

  const startEdit = (voice: VoiceProfile) => {
    abortDraftTranscribe();
    onError(null);
    editingIdRef.current = voice.id;
    setEditingId(voice.id);
    setDraft({ name: voice.name, persona: voice.persona, referenceText: voice.referenceText });
  };

  const cancelEdit = () => {
    abortDraftTranscribe();
    editingIdRef.current = null;
    setEditingId(null);
  };

  const handleSaveEdit = async (voice: VoiceProfile) => {
    const cleanName = draft.name.trim();
    if (!cleanName) {
      onError('音色名称不能为空。');
      return;
    }

    onError(null);
    onNotice(null);
    setSavingId(voice.id);
    try {
      const res = await fetch(`/api/voices/${encodeURIComponent(voice.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          persona: draft.persona.trim(),
          referenceText: draft.referenceText.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onError(data.error || `保存音色「${voice.name}」失败（HTTP ${res.status}）`);
        return;
      }
      setEditingId((cur) => (cur === voice.id ? ((editingIdRef.current = null), null) : cur));
      await onRefreshVoices();
      onNotice(`已更新音色「${cleanName}」的资料与参考文本。`);
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存失败，请检查网络连接。');
    } finally {
      setSavingId(null);
    }
  };

  const handleAutoTranscribe = async (voice: VoiceProfile, saveImmediately: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    transcribeSavesRef.current = saveImmediately;

    onError(null);
    onNotice(null);
    setTranscribingId(voice.id);
    try {
      const res = await fetch(`/api/voices/${encodeURIComponent(voice.id)}/transcribe-ref`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ save: saveImmediately }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        engine?: string;
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok || !data.text?.trim()) {
        onError(data.error || `自动识别失败（HTTP ${res.status}），可点击「编辑」手动填写。`);
        return;
      }

      const recognized = data.text.trim();
      const engineLabel = data.engine?.startsWith('local:')
        ? `本地 ASR（${data.engine.slice('local:'.length)}）`
        : 'Gemini 云端识别';

      if (saveImmediately) {
        if (editingIdRef.current === voice.id) {
          setDraft((prev) => ({ ...prev, referenceText: recognized }));
        }
        await onRefreshVoices();
        onNotice(`已通过 ${engineLabel} 自动补全并保存「${voice.name}」的参考文本。`);
      } else if (editingIdRef.current === voice.id) {
        setDraft((prev) => ({ ...prev, referenceText: recognized }));
        onNotice(`已通过 ${engineLabel} 识别参考文本，核对后点击「保存」生效。`);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      onError(err instanceof Error ? err.message : '自动识别请求失败，请稍后重试。');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setTranscribingId(null);
      }
    }
  };

  return (
    <Card className="lg:col-span-7">
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          已建档音色（共 {voices.length} 个）
        </CardTitle>
        <CardDescription className="text-xs">
          新建或生成的声线可直接在第 3 步按角色名下拉绑定；支持随时编辑人设或一键 AI 补全参考文本。
        </CardDescription>
      </CardHeader>

      <CardContent className="p-0 divide-y divide-border">
        {voices.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-sm font-medium">暂无自定义音色</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              <span className="hidden lg:inline">在左侧</span>
              <span className="lg:hidden">在上方</span>
              上传或录制 3 到 10 秒干声，或点击「一键生成默认播客声线包」（需已配置 MiMo Key 或本地
              VoiceDesign）。
            </p>
          </div>
        ) : (
          voices.map((v) => {
            const isEditing = editingId === v.id;
            const isSaving = savingId === v.id;
            const isTranscribing = transcribingId === v.id;
            const isBusy = isSaving || isTranscribing;

            return (
              <div key={v.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-foreground truncate">{v.name}</span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground shrink-0">
                        {SOURCE_BADGE[v.source]}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{v.persona}</p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {!isEditing && v.referenceText && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={isBusy}
                        onClick={() => void handleAutoTranscribe(v, true)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {isTranscribing ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                        )}
                        {isTranscribing ? '识别中...' : '重新识别'}
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant={isEditing ? 'secondary' : 'ghost'}
                      size="xs"
                      disabled={isSaving}
                      onClick={() => (isEditing ? cancelEdit() : startEdit(v))}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {isEditing ? (
                        <>
                          <X className="h-3 w-3" aria-hidden="true" />
                          取消
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          编辑
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isBusy}
                      aria-label={`删除音色「${v.name}」`}
                      onClick={() => onDelete(v.id, v.name)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="rounded-lg bg-muted/40 p-3 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label htmlFor={`edit-voice-name-${v.id}`} className="text-xs">
                          音色名称
                        </Label>
                        <Input
                          id={`edit-voice-name-${v.id}`}
                          value={draft.name}
                          maxLength={40}
                          onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                          className="h-8 text-xs bg-background"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`edit-voice-persona-${v.id}`} className="text-xs">
                          人设与风格描述
                        </Label>
                        <Input
                          id={`edit-voice-persona-${v.id}`}
                          value={draft.persona}
                          maxLength={200}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, persona: e.target.value }))
                          }
                          placeholder="例如：自然清晰、适合通勤播客"
                          className="h-8 text-xs bg-background"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`edit-voice-reftext-${v.id}`} className="text-xs">
                          干声对应参考文本
                        </Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={isBusy}
                          onClick={() => void handleAutoTranscribe(v, false)}
                        >
                          {isTranscribing ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                          )}
                          {isTranscribing ? '识别中...' : 'AI 自动识别'}
                        </Button>
                      </div>
                      <Textarea
                        id={`edit-voice-reftext-${v.id}`}
                        value={draft.referenceText}
                        maxLength={400}
                        rows={2}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, referenceText: e.target.value }))
                        }
                        placeholder="输入这段干声对应的逐字稿，提升克隆自然度..."
                        className="text-xs bg-background"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isSaving}
                        onClick={cancelEdit}
                      >
                        取消
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={isSaving || !draft.name.trim()}
                        onClick={() => void handleSaveEdit(v)}
                      >
                        {isSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isSaving ? '保存中...' : '保存'}
                      </Button>
                    </div>
                  </div>
                ) : v.referenceText ? (
                  <p className="text-xs text-foreground/80 bg-muted/40 rounded px-2.5 py-1.5 leading-relaxed">
                    参考文本：{v.referenceText}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/30 px-2.5 py-1.5">
                    <span className="text-xs text-muted-foreground min-w-0">
                      未填写参考文本（补全后可显著提升本地/云端克隆对齐度）
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => void handleAutoTranscribe(v, true)}
                      className="shrink-0"
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                      )}
                      {isTranscribing ? '识别中...' : 'AI 补全参考文本'}
                    </Button>
                  </div>
                )}

                <CompactAudioPlayer
                  src={v.audioUrl || `/api/voices/${encodeURIComponent(v.id)}/audio`}
                  preload="metadata"
                  fallbackDurationSec={v.durationSec}
                  ariaLabel={`试听音色「${v.name}」`}
                  meta={formatFileSize(v.byteSize)}
                />
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
