import { useEffect, useRef, useState } from 'react';
import { Loader2, Pencil, Pin, Sparkles, Trash2, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CompactAudioPlayer } from '@/components/ui/CompactAudioPlayer';
import type { VoiceProfile } from '../../types';
import { formatFileSize } from '../../utils/podcastPipeline';
import { formatHostVoiceRef, parseHostVoiceRef } from '../../utils/ttsCapabilities';
import { SavedVoiceEditForm, type SavedVoiceEditDraft } from './SavedVoiceEditForm';

const SOURCE_BADGE: Record<VoiceProfile['source'], string> = {
  upload: '上传干声',
  record: '麦克风录制',
  voicedesign: '声线包生成',
  youtube: 'YouTube 提取',
};

interface SavedVoicesListCardProps {
  voices: VoiceProfile[];
  defaultHostVoiceId?: string;
  cloningSupported?: boolean;
  pinningVoiceId?: string | null;
  onSetDefaultHostVoice?: (voiceId: string) => void;
  onDelete: (id: string, voiceName: string) => void;
  onRefreshVoices: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}

export function SavedVoicesListCard({
  voices,
  defaultHostVoiceId = '',
  cloningSupported = true,
  pinningVoiceId = null,
  onSetDefaultHostVoice,
  onDelete,
  onRefreshVoices,
  onError,
  onNotice,
}: SavedVoicesListCardProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [draft, setDraft] = useState<SavedVoiceEditDraft>({
    name: '',
    persona: '',
    referenceText: '',
  });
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
    <Card className="lg:col-span-7 min-w-0 w-full">
      <CardHeader className="grid-cols-1 border-b pb-4 min-w-0">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <Users className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
          已建档音色（共 {voices.length} 个）
        </CardTitle>
        <CardDescription className="text-xs">
          {cloningSupported
            ? '自录或上传的干声可在制作台按角色绑定，也可设为「固定主持人」优先担任主讲。'
            : '当前云端引擎暂不支持声音克隆，下方保存的干声在切换至支持克隆的引擎（如本地 Qwen3-TTS）后自动生效。'}
        </CardDescription>
      </CardHeader>

      <CardContent className="p-0 divide-y divide-border min-w-0">
        {voices.length === 0 ? (
          <div className="py-12 px-4 text-center flex flex-col gap-2">
            <p className="text-sm font-medium">暂无自录或上传的专属音色</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              <span className="hidden lg:inline">在左侧</span>
              <span className="lg:hidden">在上方</span>
              录制 5 秒自己的声音或上传 3 到 10 秒干净人声，即可设为专属固定主持人。
            </p>
          </div>
        ) : (
          voices.map((v) => {
            const isEditing = editingId === v.id;
            const isSaving = savingId === v.id;
            const isTranscribing = transcribingId === v.id;
            const parsedHost = parseHostVoiceRef(defaultHostVoiceId, 'local');
            const isPinned = parsedHost?.source === 'voice-library' && parsedHost.voiceId === v.id;
            const canonicalRef = formatHostVoiceRef('voice-library', v.id);
            const isPinning = pinningVoiceId === v.id || pinningVoiceId === canonicalRef;
            const isBusy = isSaving || isTranscribing || isPinning;

            return (
              <div key={v.id} className="p-4 flex flex-col gap-2.5 min-w-0">
                <div className="flex flex-col md:flex-row lg:flex-col xl:flex-row md:items-start lg:items-stretch xl:items-start justify-between gap-2.5 min-w-0">
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-foreground truncate">{v.name}</span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground shrink-0">
                        {SOURCE_BADGE[v.source]}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed break-words">
                      {v.persona}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between md:justify-end lg:justify-between xl:justify-end gap-1.5 shrink-0">
                    {onSetDefaultHostVoice && (
                      <Button
                        type="button"
                        variant={isPinned ? 'secondary' : 'outline'}
                        size="xs"
                        disabled={isBusy}
                        onClick={() => onSetDefaultHostVoice(isPinned ? '' : v.id)}
                        title={isPinned ? '点击取消固定主持人' : '设为频道固定主持人声线'}
                        className={
                          isPinned
                            ? 'border border-emerald-600/30 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 shrink-0'
                            : 'text-muted-foreground hover:text-foreground shrink-0'
                        }
                      >
                        {isPinning ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Pin className="h-3 w-3" aria-hidden="true" />
                        )}
                        {isPinned ? '固定主持人' : '设为主持人'}
                      </Button>
                    )}

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isEditing && v.referenceText && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={isBusy}
                          onClick={() => void handleAutoTranscribe(v, true)}
                          className="text-muted-foreground hover:text-foreground px-2"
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
                        className="text-muted-foreground hover:text-foreground px-2"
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
                        className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                {isEditing ? (
                  <SavedVoiceEditForm
                    voiceId={v.id}
                    draft={draft}
                    isSaving={isSaving}
                    isTranscribing={isTranscribing}
                    onChangeDraft={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
                    onAutoTranscribe={() => void handleAutoTranscribe(v, false)}
                    onCancel={cancelEdit}
                    onSave={() => void handleSaveEdit(v)}
                  />
                ) : v.referenceText ? (
                  <p className="text-xs text-foreground/80 bg-muted/40 rounded px-2.5 py-1.5 leading-relaxed break-words min-w-0">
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
