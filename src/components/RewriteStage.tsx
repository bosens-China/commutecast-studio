import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ClipboardPaste,
  Copy,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { ScriptSegment } from '../types';
import {
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_VOICE_SPEAKER,
  buildOptimizationPrompt,
  estimateReadingMinutes,
  extractUniqueSpeakers,
  formatScriptAsTaggedText,
  parsePodcastScript,
} from '../utils/podcastPipeline';

interface RewriteStageProps {
  sourceTranscript: string;
  videoTitle: string;
  videoDescription: string;
  selectedPresetId: string;
  customPromptNote: string;
  podcastTitle: string;
  outline: string[];
  segments: ScriptSegment[];
  onSelectPreset: (id: string) => void;
  onChangeCustomNote: (note: string) => void;
  onChangePodcastTitle: (title: string) => void;
  onChangeOutline: (outline: string[]) => void;
  onChangeSegments: (segments: ScriptSegment[]) => void;
  onProceedToSynthesize: () => void;
  onBackToExtract: () => void;
}

export function RewriteStage({
  sourceTranscript,
  videoTitle,
  videoDescription,
  selectedPresetId,
  customPromptNote,
  podcastTitle,
  outline,
  segments,
  onSelectPreset,
  onChangeCustomNote,
  onChangePodcastTitle,
  onChangeOutline,
  onChangeSegments,
  onProceedToSynthesize,
  onBackToExtract,
}: RewriteStageProps) {
  const [modeTab, setModeTab] = useState<'in-app' | 'external'>('in-app');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedScriptText, setCopiedScriptText] = useState(false);
  const [pasteBuffer, setPasteBuffer] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const activePreset = useMemo(() => {
    return (
      BUILTIN_PROMPT_PRESETS.find((p) => p.id === selectedPresetId) ?? BUILTIN_PROMPT_PRESETS[0]
    );
  }, [selectedPresetId]);

  const assembledPrompt = useMemo(() => {
    if (!sourceTranscript.trim()) return activePreset.instruction;
    return buildOptimizationPrompt(
      activePreset,
      sourceTranscript,
      customPromptNote,
      videoTitle,
      videoDescription
    );
  }, [activePreset, sourceTranscript, customPromptNote, videoTitle, videoDescription]);

  const totalScriptChars = useMemo(
    () => segments.reduce((sum, s) => sum + s.text.length, 0),
    [segments]
  );

  const uniqueSpeakers = useMemo(() => extractUniqueSpeakers(segments), [segments]);

  const handleCopyAssembled = async () => {
    try {
      await navigator.clipboard.writeText(assembledPrompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      setPasteNotice('浏览器未授予剪贴板写入权限，请手动全选文本框复制。');
    }
  };

  const applyPastedText = (raw: string) => {
    const parsed = parsePodcastScript(raw);
    if (parsed.length === 0) {
      setPasteNotice('未识别到有效台词段落，请确保粘贴内容非空。');
      return;
    }
    onChangeSegments(parsed);
    if (!podcastTitle.trim() && videoTitle.trim()) {
      onChangePodcastTitle(videoTitle.trim());
    }
    const speakers = extractUniqueSpeakers(parsed);
    const isPlainDefaultOnly = speakers.length === 1 && speakers[0] === DEFAULT_VOICE_SPEAKER;
    setPasteNotice(
      isPlainDefaultOnly
        ? `未检测到「〔角色名〕」标记，已按纯文本导入 ${parsed.length} 段并分配「${DEFAULT_VOICE_SPEAKER}」。`
        : `已导入 ${parsed.length} 段台词，识别出 ${speakers.length} 位角色（${speakers.join('、')}）。`
    );
    setPasteBuffer('');
  };

  const handleCopyTaggedScript = async () => {
    const tagged = formatScriptAsTaggedText(segments);
    if (!tagged) return;
    try {
      await navigator.clipboard.writeText(tagged);
      setCopiedScriptText(true);
      window.setTimeout(() => setCopiedScriptText(false), 2000);
    } catch {
      setPasteNotice('浏览器未授予剪贴板写入权限。');
    }
  };

  const handlePasteFromClipboard = async () => {
    setPasteNotice(null);
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setPasteNotice('剪贴板为空，也可以直接在下方粘贴框内粘贴导入。');
        return;
      }
      applyPastedText(clipText);
    } catch {
      setPasteNotice('请直接在下方输入框内按 Ctrl+V / Cmd+V 粘贴后点击「解析并导入」。');
    }
  };

  const handleInAppOptimize = async () => {
    setGenerateError(null);
    setPasteNotice(null);

    if (!sourceTranscript.trim()) {
      setGenerateError('请先在第一步提取或加载素材原文，再运行站内改写。');
      return;
    }

    setGenerating(true);
    try {
      const res = await fetch('/api/script/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: sourceTranscript,
          presetId: selectedPresetId,
          customNote: customPromptNote,
          videoTitle,
          videoDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGenerateError(data.error || '站内 AI 改写失败，请重试。');
        return;
      }
      onChangePodcastTitle(data.title || videoTitle || '晨途精选播客');
      onChangeOutline(Array.isArray(data.outline) ? data.outline : []);
      onChangeSegments(Array.isArray(data.segments) ? data.segments : []);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : '网络请求失败');
    } finally {
      setGenerating(false);
    }
  };

  const updateSegment = (id: string, patch: Partial<ScriptSegment>) => {
    onChangeSegments(segments.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeSegment = (id: string) => {
    onChangeSegments(segments.filter((s) => s.id !== id));
  };

  const addBlankSegment = () => {
    const nextSpeaker =
      uniqueSpeakers.length >= 2 ? uniqueSpeakers[segments.length % uniqueSpeakers.length] : '主播';
    onChangeSegments([
      ...segments,
      {
        id: `seg-${Date.now()}`,
        speaker: nextSpeaker,
        style: '自然口语过渡',
        text: '',
      },
    ]);
  };

  if (!sourceTranscript.trim()) {
    return (
      <Card className="py-10 text-center">
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">需要先准备原始素材</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              请先在第 1 步上传音视频、输入文本或抓取 YouTube 字幕，再进行车载播客改写。
            </p>
          </div>
          <Button type="button" onClick={onBackToExtract}>
            返回第一步准备素材
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">02. AI 车载播客改写</h1>
        <p className="text-sm text-muted-foreground">
          支持站内一键生成，或复制「提示词 + 原文」到外部 AI 处理后再按「〔角色名〕
          台词」粘贴回右侧编辑。
        </p>
      </div>

      {generateError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{generateError}</AlertDescription>
        </Alert>
      )}

      {/* Balanced 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Focused Single Card with 2 Tabs (In-App vs External Copy/Paste) */}
        <Card className="lg:col-span-5">
          <Tabs value={modeTab} onValueChange={(v) => setModeTab(v as 'in-app' | 'external')}>
            <CardHeader className="border-b pb-4">
              <TabsList className="w-full h-9">
                <TabsTrigger value="in-app" className="flex-1">
                  站内 AI 改写
                </TabsTrigger>
                <TabsTrigger value="external" className="flex-1">
                  外部 AI 复制 / 粘贴
                </TabsTrigger>
              </TabsList>
            </CardHeader>

            {/* Tab 1: In-app Generation */}
            <TabsContent value="in-app" className="m-0">
              <CardContent className="py-5 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="rewrite-preset-select">改写风格预设</Label>
                  <Select value={selectedPresetId} onValueChange={(v) => v && onSelectPreset(v)}>
                    <SelectTrigger id="rewrite-preset-select" className="w-full h-9">
                      <SelectValue>
                        {activePreset.name}（{activePreset.targetDurationLabel}）
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {BUILTIN_PROMPT_PRESETS.map((preset) => (
                        <SelectItem key={preset.id} value={preset.id}>
                          {preset.name}（{preset.targetDurationLabel}）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {activePreset.tagline}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="custom-prompt-note">补充要求（可选）</Label>
                  <Input
                    id="custom-prompt-note"
                    type="text"
                    value={customPromptNote}
                    onChange={(e) => onChangeCustomNote(e.target.value)}
                    placeholder="例如：多保留数据对比、语速偏轻松"
                  />
                </div>

                <div className="rounded-md bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground space-y-1">
                  <div className="flex items-center justify-between">
                    <span>待改写原文</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {sourceTranscript.length.toLocaleString()} 字
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>视频简介背景</span>
                    <span className="text-foreground">
                      {videoDescription.trim() ? `已附带 (${videoDescription.length} 字)` : '无'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>输出角色标记</span>
                    <span className="font-mono text-foreground">〔角色名〕 台词</span>
                  </div>
                </div>
              </CardContent>

              <CardFooter>
                <Button
                  type="button"
                  onClick={handleInAppOptimize}
                  disabled={generating}
                  className="w-full"
                >
                  {generating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      正在重构车载播客稿...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      站内 AI 一键优化
                    </>
                  )}
                </Button>
              </CardFooter>
            </TabsContent>

            {/* Tab 2: External Copy / Paste */}
            <TabsContent value="external" className="m-0">
              <CardContent className="py-5 space-y-5">
                {/* Step A: Copy Prompt + Transcript */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium">1. 复制提示词与原文</div>
                      <p className="text-xs text-muted-foreground">
                        已含{videoDescription.trim() ? '视频描述 + ' : ''}
                        {sourceTranscript.length.toLocaleString()} 字原文 · 固定前缀〔角色名〕
                      </p>
                    </div>
                    <Button type="button" size="sm" onClick={handleCopyAssembled}>
                      {copiedPrompt ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          一键复制
                        </>
                      )}
                    </Button>
                  </div>

                  <Textarea
                    readOnly
                    aria-label="拼装好的提示词与原文预览"
                    value={assembledPrompt}
                    rows={5}
                    className="h-36 max-h-40 overflow-y-auto field-sizing-fixed text-xs font-mono bg-muted/40"
                  />
                </div>

                <Separator />

                {/* Step B: Paste Back */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium">2. 粘贴外部 AI 返回稿件</div>
                      <p className="text-xs text-muted-foreground">
                        支持〔小明〕 xxxx / 〔小李〕xxxx，无角色纯文本默认用「默认音色」
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handlePasteFromClipboard}
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                      剪贴板粘贴
                    </Button>
                  </div>

                  <Textarea
                    value={pasteBuffer}
                    onChange={(e) => setPasteBuffer(e.target.value)}
                    rows={4}
                    aria-label="手动粘贴播客稿文本"
                    placeholder={
                      '〔小明〕 早上好，今天开车路上我们聊聊端侧语音模型。\n〔小李〕没错，其实串行运行 8 到 12G 显存就够了。'
                    }
                    className="h-28 max-h-36 overflow-y-auto field-sizing-fixed text-xs"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground truncate">
                      {pasteNotice || '粘贴后点击右侧按钮解析导入'}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!pasteBuffer.trim()}
                      onClick={() => applyPastedText(pasteBuffer)}
                    >
                      解析并导入稿件
                    </Button>
                  </div>
                </div>
              </CardContent>
            </TabsContent>
          </Tabs>
        </Card>

        {/* Right: Structured Multi-Speaker Podcast Script Editor */}
        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <div className="space-y-1">
              <CardTitle className="text-sm">结构化播客脚本</CardTitle>
              <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
                <span className="font-mono tabular-nums">{segments.length} 段</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {totalScriptChars.toLocaleString()} 字
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  约 {estimateReadingMinutes(totalScriptChars)} 分钟
                </span>
                {uniqueSpeakers.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>角色：{uniqueSpeakers.join('、')}</span>
                  </>
                )}
              </CardDescription>
            </div>

            <div className="flex items-center gap-2">
              {segments.length > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={handleCopyTaggedScript}>
                  {copiedScriptText ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      复制〔角色〕文本
                    </>
                  )}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={segments.length === 0}
                onClick={onProceedToSynthesize}
              >
                前往音频合成
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="pt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="podcast-episode-title">本期播客标题</Label>
              <Input
                id="podcast-episode-title"
                type="text"
                value={podcastTitle}
                onChange={(e) => onChangePodcastTitle(e.target.value)}
                placeholder="输入本期车载播客标题"
              />
            </div>

            {outline.length > 0 && (
              <div className="rounded-md bg-muted/40 px-3.5 py-2.5 space-y-1">
                <div className="text-xs font-medium text-muted-foreground">听觉大纲</div>
                <ul className="space-y-0.5 text-xs text-foreground/85 list-disc list-inside">
                  {outline.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {segments.length === 0 ? (
              <div className="py-12 text-center space-y-2 border border-dashed border-border rounded-lg">
                <p className="text-sm font-medium">脚本区暂无台词</p>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  在左侧点击「站内 AI 一键优化」，或切换到「外部 AI 复制 / 粘贴」导入外部生成稿件。
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border border-t border-b max-h-[480px] overflow-y-auto">
                {segments.map((seg, index) => (
                  <div key={seg.id} className="py-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span className="text-xs font-mono tabular-nums text-muted-foreground w-5 shrink-0">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-input bg-background px-1.5 h-7 text-xs font-medium">
                          <span className="text-muted-foreground select-none">〔</span>
                          <input
                            type="text"
                            aria-label={`第 ${index + 1} 段说话人`}
                            value={seg.speaker}
                            onChange={(e) => updateSegment(seg.id, { speaker: e.target.value })}
                            className="w-20 bg-transparent text-center focus:outline-none text-foreground"
                          />
                          <span className="text-muted-foreground select-none">〕</span>
                        </span>
                        <Input
                          type="text"
                          aria-label={`第 ${index + 1} 段语气风格`}
                          value={seg.style}
                          onChange={(e) => updateSegment(seg.id, { style: e.target.value })}
                          placeholder="语气风格（如 沉稳讲解）"
                          className="h-7 text-xs flex-1 min-w-[120px]"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => removeSegment(seg.id)}
                        aria-label={`删除第 ${index + 1} 段台词`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    <Textarea
                      value={seg.text}
                      aria-label={`第 ${index + 1} 段台词内容`}
                      onChange={(e) => updateSegment(seg.id, { text: e.target.value })}
                      rows={Math.max(2, Math.ceil(seg.text.length / 46))}
                      className="text-sm leading-relaxed"
                    />
                  </div>
                ))}
              </div>
            )}
          </CardContent>

          <CardFooter className="justify-between gap-2">
            <Button type="button" variant="outline" size="sm" onClick={addBlankSegment}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增一段台词
            </Button>
            <span className="text-xs text-muted-foreground">修改后自动同步至合成角色表</span>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
