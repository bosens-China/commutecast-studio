import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, GitBranch, Loader2, Plus, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type {
  LocalTtsCapabilities,
  PodcastEpisode,
  PresetVoiceOption,
  QueueStateResponse,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from '../../types';
import { extractUniqueSpeakers } from '../../utils/podcastPipeline';

interface EditBranchDrawerProps {
  episode: PodcastEpisode | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voiceProfiles: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  defaultTtsEngine: TtsEngine;
  onBranchQueued: (state: QueueStateResponse | null, message: string) => void;
  onBringBackToStudio: (episode: PodcastEpisode) => void;
}

type BindingOption = {
  value: string;
  source: SpeakerBinding['source'];
  voiceId: string;
  label: string;
};

const FALLBACK_MIMO: PresetVoiceOption[] = [
  { id: 'mimo_default', label: 'mimo_default · 默认', engine: 'mimo', tone: '自然平衡' },
  { id: '冰糖', label: '冰糖', engine: 'mimo', tone: '清亮活泼' },
  { id: '茉莉', label: '茉莉', engine: 'mimo', tone: '温柔知性' },
  { id: '苏打', label: '苏打', engine: 'mimo', tone: '轻快少年' },
  { id: '白桦', label: '白桦', engine: 'mimo', tone: '沉稳男声' },
];

const FALLBACK_GEMINI: PresetVoiceOption[] = [
  { id: 'Kore', label: 'Kore · 知性主播', engine: 'gemini', tone: '清晰沉稳' },
  { id: 'Puck', label: 'Puck · 活力搭档', engine: 'gemini', tone: '轻快自然' },
  { id: 'Charon', label: 'Charon · 深度评论', engine: 'gemini', tone: '低沉质感' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', engine: 'gemini', tone: '干练直接' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', engine: 'gemini', tone: '柔和舒缓' },
];

function inferEngine(ep: PodcastEpisode, fallback: TtsEngine): TtsEngine {
  if (ep.ttsEngine) return ep.ttsEngine;
  const first = ep.speakerBindings?.[0]?.source;
  if (first === 'mimo-preset') return 'mimo';
  if (first === 'gemini-preset') return 'gemini';
  if (first === 'local-preset' || first === 'local-default') return 'local';
  const label = ep.engineLabel.toLowerCase();
  if (label.includes('mimo')) return 'mimo';
  if (label.includes('gemini')) return 'gemini';
  if (label.includes('本地') || label.includes('local') || label.includes('mlx')) return 'local';
  return fallback;
}

export function EditBranchDrawer({
  episode, open, onOpenChange, voiceProfiles, mimoPresets, geminiPresets,
  localCapabilities, defaultTtsEngine, onBranchQueued, onBringBackToStudio,
}: EditBranchDrawerProps) {
  const [prevInitKey, setPrevInitKey] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [branchLabel, setBranchLabel] = useState('');
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>(defaultTtsEngine);
  const [segments, setSegments] = useState<ScriptSegment[]>([]);
  const [bindingsBySpeaker, setBindingsBySpeaker] = useState<Record<string, SpeakerBinding>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initKey = open && episode ? episode.id : null;
  if (initKey !== prevInitKey) {
    setPrevInitKey(initKey);
    if (episode && open) {
      setTitle(episode.title);
      setBranchLabel('');
      setTtsEngine(inferEngine(episode, defaultTtsEngine));
      setSegments(
        episode.segments.map((seg, i) => ({
          id: seg.id || `seg-${i + 1}`,
          speaker: seg.speaker,
          style: seg.style || '',
          text: seg.text,
        }))
      );
      const map: Record<string, SpeakerBinding> = {};
      for (const b of episode.speakerBindings ?? []) map[b.speaker] = { ...b };
      setBindingsBySpeaker(map);
      setError(null);
    }
  }

  const effectiveMimo = mimoPresets.length > 0 ? mimoPresets : FALLBACK_MIMO;
  const effectiveGemini = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI;
  const localPresets = useMemo(() => localCapabilities?.presetVoices ?? [], [localCapabilities]);

  const bindingOptions = useMemo<BindingOption[]>(() => {
    const opts: BindingOption[] = ttsEngine === 'gemini' ? [] : voiceProfiles.map((vp) => ({
      value: `voice-library:${vp.id}`, source: 'voice-library', voiceId: vp.id, label: `音色库 · ${vp.name}`,
    }));
    if (ttsEngine === 'mimo') {
      effectiveMimo.forEach((p) => opts.push({ value: `mimo-preset:${p.id}`, source: 'mimo-preset', voiceId: p.id, label: `MiMo · ${p.label}` }));
    } else if (ttsEngine === 'gemini') {
      effectiveGemini.forEach((p) => opts.push({ value: `gemini-preset:${p.id}`, source: 'gemini-preset', voiceId: p.id, label: `Gemini · ${p.label}` }));
    } else {
      localPresets.forEach((p) => opts.push({ value: `local-preset:${p.id}`, source: 'local-preset', voiceId: p.id, label: `本地预置 · ${p.label}` }));
      opts.push({ value: 'local-default:default', source: 'local-default', voiceId: 'default', label: '本地默认单音色' });
    }
    return opts;
  }, [ttsEngine, voiceProfiles, effectiveMimo, effectiveGemini, localPresets]);

  const speakers = useMemo(() => extractUniqueSpeakers(segments), [segments]);

  const resolveOption = (speaker: string, idx: number): BindingOption => {
    const saved = bindingsBySpeaker[speaker];
    if (saved) {
      const exact = bindingOptions.find((o) => o.source === saved.source && o.voiceId === saved.voiceId);
      if (exact) return exact;
    }
    if (ttsEngine === 'mimo') {
      return bindingOptions.find((o) => o.value === `mimo-preset:${effectiveMimo[idx % effectiveMimo.length]?.id}`) ?? bindingOptions[0];
    }
    if (ttsEngine === 'gemini') {
      return bindingOptions.find((o) => o.value === `gemini-preset:${effectiveGemini[idx % effectiveGemini.length]?.id}`) ?? bindingOptions[0];
    }
    if (voiceProfiles.length > 0) {
      const match = bindingOptions.find((o) => o.value === `voice-library:${voiceProfiles[idx % voiceProfiles.length].id}`);
      if (match) return match;
    }
    return bindingOptions[idx % bindingOptions.length] ?? bindingOptions[0];
  };

  const updateBinding = (speaker: string, patch: Partial<SpeakerBinding>) => {
    setBindingsBySpeaker((prev) => {
      const existing = prev[speaker];
      const fallbackOpt = resolveOption(speaker, Math.max(0, speakers.indexOf(speaker)));
      return {
        ...prev,
        [speaker]: {
          speaker,
          source: existing?.source ?? fallbackOpt.source,
          voiceId: existing?.voiceId ?? fallbackOpt.voiceId,
          style: existing?.style ?? '',
          ...patch,
        },
      };
    });
  };

  const updateSegment = (index: number, patch: Partial<ScriptSegment>) => {
    setSegments((prev) => prev.map((seg, i) => (i === index ? { ...seg, ...patch } : seg)));
  };

  const addSegment = () => {
    const spk = speakers[0] || '主播';
    setSegments((prev) => [
      ...prev,
      { id: `seg-${Date.now()}-${prev.length + 1}`, speaker: spk, style: bindingsBySpeaker[spk]?.style || '', text: '' },
    ]);
  };

  const handleSubmitBranch = async () => {
    if (!episode) return;
    const validSegments = segments
      .map((s, idx) => ({ id: s.id || `seg-${idx + 1}`, speaker: s.speaker.trim() || '主播', style: s.style.trim(), text: s.text.trim() }))
      .filter((s) => s.text.length > 0);
    if (validSegments.length === 0) return setError('请至少保留一条非空台词再生成新分支。');

    const resolvedBindings: SpeakerBinding[] = extractUniqueSpeakers(validSegments).map((spk, idx) => {
      const opt = resolveOption(spk, idx);
      return { speaker: spk, source: opt.source, voiceId: opt.voiceId, style: bindingsBySpeaker[spk]?.style?.trim() || undefined };
    });

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/queue/branch-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentEpisodeId: episode.id,
          groupId: episode.groupId || episode.id,
          title: title.trim() || episode.title,
          originalTitle: episode.originalTitle,
          sourceUrl: episode.sourceUrl,
          sourceAuthor: episode.sourceAuthor,
          coverPath: episode.coverPath,
          coverUrl: episode.coverUrl,
          outline: episode.outline,
          segments: validSegments,
          speakerBindings: resolvedBindings,
          ttsEngine,
          branchLabel: branchLabel.trim() || undefined,
          autoStart: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as
        | (QueueStateResponse & { error?: string })
        | { state?: QueueStateResponse; error?: string };
      if (!res.ok) return setError(data.error || '提交新分支任务失败');
      const nextState = 'tasks' in data ? data : data.state ?? null;
      onBranchQueued(nextState, `已开始后台生成「${title.trim() || episode.title}」的新分支，完成后将自动归档到同一卡片。`);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络异常，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-xl data-[side=right]:sm:max-w-xl p-0 gap-0 flex flex-col">
        <SheetHeader className="border-b border-border px-5 py-4 shrink-0">
          <SheetTitle className="flex items-center gap-2 text-base">
            <GitBranch className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            编辑并生成新分支
          </SheetTitle>
          <SheetDescription className="text-xs">
            不离开播客库，原地更换音色、调整语气或修改台词；新生成的 MP3 将作为独立分支归档在同一卡片下。
          </SheetDescription>
        </SheetHeader>

        {episode && (
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="branch-title" className="text-xs">播客标题</Label>
                <Input id="branch-title" value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-label" className="text-xs">分支版本标签（可选）</Label>
                <Input id="branch-label" value={branchLabel} onChange={(e) => setBranchLabel(e.target.value)} placeholder="如：换音色 · 茉莉（留空自动命名）" className="h-8 text-xs" />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3.5 bg-muted/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium">合成引擎与角色音色</span>
                <Tabs value={ttsEngine} onValueChange={(v) => setTtsEngine(v as TtsEngine)}>
                  <TabsList className="h-7">
                    <TabsTrigger value="mimo" className="text-[11px] px-2">MiMo</TabsTrigger>
                    <TabsTrigger value="local" className="text-[11px] px-2">本地 TTS</TabsTrigger>
                    <TabsTrigger value="gemini" className="text-[11px] px-2">Gemini</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <div className="space-y-2.5">
                {speakers.map((spk, idx) => {
                  const currentOpt = resolveOption(spk, idx);
                  return (
                    <div key={spk} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-md border border-border/70 bg-background p-2.5">
                      <div className="sm:col-span-3 text-xs font-medium truncate">〔{spk}〕</div>
                      <div className="sm:col-span-5">
                        <Select
                          value={currentOpt?.value}
                          onValueChange={(val) => {
                            const picked = bindingOptions.find((o) => o.value === val);
                            if (picked) updateBinding(spk, { source: picked.source, voiceId: picked.voiceId });
                          }}
                        >
                          <SelectTrigger className="w-full h-8 text-xs">
                            <SelectValue>{currentOpt?.label || '选择音色'}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {bindingOptions.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-4">
                        <Input
                          value={bindingsBySpeaker[spk]?.style ?? ''}
                          onChange={(e) => updateBinding(spk, { style: e.target.value })}
                          placeholder="语气指导（如：轻松自然）"
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">逐句台词（共 {segments.length} 段）</span>
                <Button type="button" variant="outline" size="xs" onClick={addSegment} className="h-7 text-xs">
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  新增台词
                </Button>
              </div>
              <div className="space-y-2">
                {segments.map((seg, idx) => (
                  <div key={seg.id || idx} className="rounded-lg border border-border bg-background p-2.5 space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-muted-foreground w-5 shrink-0">{idx + 1}.</span>
                      <Input value={seg.speaker} onChange={(e) => updateSegment(idx, { speaker: e.target.value })} placeholder="角色名" aria-label={`第 ${idx + 1} 段角色`} className="h-7 text-xs w-28 shrink-0" />
                      <Input value={seg.style} onChange={(e) => updateSegment(idx, { style: e.target.value })} placeholder="本句语气（可选）" aria-label={`第 ${idx + 1} 段语气`} className="h-7 text-xs flex-1" />
                      <Button type="button" variant="ghost" size="icon-xs" onClick={() => setSegments((p) => p.filter((_, i) => i !== idx))} aria-label={`删除第 ${idx + 1} 段`} className="text-muted-foreground hover:text-destructive shrink-0">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <Textarea value={seg.text} rows={2} onChange={(e) => updateSegment(idx, { text: e.target.value })} placeholder="输入台词内容..." className="text-xs leading-relaxed min-h-[54px]" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <SheetFooter className="border-t border-border px-5 py-3.5 shrink-0 flex-row items-center justify-between gap-2 bg-background">
          <Button
            type="button" variant="outline" size="sm" className="h-8 text-xs"
            disabled={!episode || submitting}
            onClick={() => { if (!episode) return; onOpenChange(false); onBringBackToStudio(episode); }}
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            带回制作台重改写
          </Button>
          <Button type="button" size="sm" className="h-8 text-xs" disabled={!episode || submitting} onClick={() => void handleSubmitBranch()}>
            {submitting ? <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />提交中...</> : <><GitBranch className="h-3.5 w-3.5" aria-hidden="true" />后台生成新分支</>}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
