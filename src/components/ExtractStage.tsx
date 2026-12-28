import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  AudioWaveform,
  Check,
  Clock,
  FileAudio,
  FlaskConical,
  Link2,
  Loader2,
  PenLine,
  Subtitles,
  Upload,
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
import { Separator } from '@/components/ui/separator';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { EngineSettings, ExperimentResult, ExtractionMethod, VideoMeta } from '../types';
import {
  estimateReadingMinutes,
  formatTimestamp,
  isValidYouTubeUrl,
} from '../utils/podcastPipeline';
import { transcribeWithLocalAsr } from '../utils/localEngine';

interface ExtractStageProps {
  videoUrl: string;
  videoMeta: VideoMeta | null;
  experimentA: ExperimentResult | null;
  experimentB: ExperimentResult | null;
  directText: ExperimentResult | null;
  activeSource: ExtractionMethod | null;
  engineSettings: EngineSettings;
  onChangeUrl: (url: string) => void;
  onUpdateVideoMeta: (meta: VideoMeta | null) => void;
  onUpdateVideoDescription: (description: string) => void;
  onSetExperimentA: (res: ExperimentResult) => void;
  onSetExperimentB: (res: ExperimentResult) => void;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onSelectActiveSource: (method: ExtractionMethod) => void;
  onLoadSample: () => void;
  onProceedToRewrite: () => void;
  onOpenEngineSettings: () => void;
}

type InputTab = 'media' | 'text' | 'youtube';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取本地音视频文件失败'));
    reader.readAsDataURL(file);
  });
}

function inferMediaMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  return 'audio/mp3';
}

export function ExtractStage({
  videoUrl,
  videoMeta,
  experimentA,
  experimentB,
  directText,
  activeSource,
  engineSettings,
  onChangeUrl,
  onUpdateVideoMeta,
  onUpdateVideoDescription,
  onSetExperimentA,
  onSetExperimentB,
  onSetDirectText,
  onDirectTextToSynthesize,
  onSelectActiveSource,
  onLoadSample,
  onProceedToRewrite,
  onOpenEngineSettings,
}: ExtractStageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inputTab, setInputTab] = useState<InputTab>('media');

  const [loadingA, setLoadingA] = useState(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [noticeA, setNoticeA] = useState<string | null>(null);

  const [loadingB, setLoadingB] = useState(false);
  const [errorB, setErrorB] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [manualTitle, setManualTitle] = useState('');
  const [manualText, setManualText] = useState(directText?.rawText ?? '');
  const [errorText, setErrorText] = useState<string | null>(null);

  const [showTimestamps, setShowTimestamps] = useState(false);

  const activeResult =
    activeSource === 'captions'
      ? experimentA
      : activeSource === 'asr'
        ? experimentB
        : activeSource === 'text'
          ? directText
          : (experimentA ?? experimentB ?? directText);

  const availableSources = [
    { label: '本地音视频转写', res: experimentB, key: 'asr' as const },
    { label: '直接输入文本', res: directText, key: 'text' as const },
    { label: 'YouTube 字幕抓取', res: experimentA, key: 'captions' as const },
  ].filter((row): row is { label: string; res: ExperimentResult; key: ExtractionMethod } =>
    Boolean(row.res)
  );

  const handleRunYouTubeShortcut = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorA(null);
    setNoticeA(null);

    if (!videoUrl.trim()) {
      setErrorA('请先粘贴一个 YouTube 视频链接。');
      return;
    }
    if (!isValidYouTubeUrl(videoUrl)) {
      setErrorA('链接格式无效：仅支持官方 youtube.com 或 youtu.be 视频链接。');
      return;
    }

    setLoadingA(true);
    try {
      const res = await fetch('/api/youtube/captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: videoUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorA(data.error || '字幕与简介抓取失败，请检查链接。');
        return;
      }

      if (data.meta) {
        onUpdateVideoMeta(data.meta);
      }

      if (!data.hasCaptions) {
        const descNote = data.meta?.description
          ? '（已抓取视频简介，可继续作为 AI 整理素材的背景）'
          : '';
        setNoticeA(
          `${
            data.reason ||
            '该视频未能直接获取到公开字幕，可切换到「上传音视频」转写或直接粘贴文本。'
          }${descNote}`
        );
        return;
      }

      onSetExperimentA({
        method: 'captions',
        engineLabel: data.isAutoGenerated
          ? `YouTube 自动字幕 (${data.language || 'auto'})`
          : `YouTube 人工字幕 (${data.language || 'manual'})`,
        elapsedMs: data.elapsedMs,
        rawText: data.rawText,
        timestampedText: data.timestampedText,
        charCount: data.charCount,
        detectedSpeakers: data.detectedSpeakers || 1,
        language: data.language,
        tracks: data.tracks,
        sourceNote: `YouTube 快捷抓取 · 轨道：${data.selectedTrackName || data.language}${
          data.meta?.description ? ' · 已附带视频描述' : ''
        }`,
      });
    } catch (err) {
      setErrorA(err instanceof Error ? err.message : '网络请求异常，请重试。');
    } finally {
      setLoadingA(false);
    }
  };

  const handleRunMediaAsr = async () => {
    setErrorB(null);
    if (!selectedFile) {
      setErrorB('请先选择一个本地视频或音频文件（支持 MP4、MOV、WebM、MP3、M4A、WAV）。');
      return;
    }

    setLoadingB(true);
    try {
      if (engineSettings.asrMode === 'local') {
        const localRes = await transcribeWithLocalAsr(selectedFile, engineSettings);
        onSetExperimentB({
          method: 'asr',
          engineLabel: `本地 ${engineSettings.asrLocalModel}`,
          elapsedMs: localRes.elapsedMs,
          rawText: localRes.text,
          charCount: localRes.text.length,
          detectedSpeakers: Math.max(
            1,
            (localRes.text.match(/(?:说话人\d+[:：]|〔[^〕]+〕)/g) || []).length > 0 ? 2 : 1
          ),
          sourceNote: `本机直连转写 · 文件：${selectedFile.name}`,
        });
      } else {
        if (selectedFile.size > 18 * 1024 * 1024) {
          setErrorB(
            '文件超过云端单次 18MB 上限。建议先抽纯音轨 MP3，或在「引擎与硬件」切至本地 Qwen3-ASR。'
          );
          return;
        }
        const audioBase64 = await fileToBase64(selectedFile);
        const res = await fetch('/api/asr/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: inferMediaMimeType(selectedFile),
            fileName: selectedFile.name,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorB(data.error || '云端音视频语音识别失败');
          return;
        }
        onSetExperimentB({
          method: 'asr',
          engineLabel: data.engineLabel || '云端 Gemini 3.5 Transcribe',
          elapsedMs: data.elapsedMs,
          rawText: data.rawText,
          charCount: data.charCount,
          detectedSpeakers: data.detectedSpeakers || 1,
          sourceNote: data.sourceNote || `音视频文件：${selectedFile.name}`,
        });
      }
    } catch (err) {
      setErrorB(err instanceof Error ? err.message : '音视频转写异常');
    } finally {
      setLoadingB(false);
    }
  };

  const buildDirectTextResult = (trimmed: string): ExperimentResult => {
    const taggedSpeakers = new Set<string>();
    const tagRegex = /^〔\s*([^〕\n]{1,20}?)\s*〕/gm;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(trimmed)) !== null) {
      taggedSpeakers.add(match[1].trim());
    }
    return {
      method: 'text',
      engineLabel: taggedSpeakers.size > 0 ? '直接输入（含〔角色〕标记）' : '直接输入纯文本',
      elapsedMs: 1,
      rawText: trimmed,
      charCount: trimmed.length,
      detectedSpeakers: Math.max(1, taggedSpeakers.size),
      sourceNote:
        taggedSpeakers.size > 0
          ? `直接文本 · 已识别角色：${Array.from(taggedSpeakers).join('、')}`
          : '直接文本 · 无角色标记时将使用默认音色',
    };
  };

  const handleApplyDirectText = (proceedToRewrite: boolean) => {
    setErrorText(null);
    const trimmed = manualText.trim();
    if (trimmed.length < 10) {
      setErrorText('请输入至少 10 个字的文本内容（支持纯文章或「〔小明〕 台词」对话格式）。');
      return;
    }
    onSetDirectText(buildDirectTextResult(trimmed), manualTitle.trim() || undefined);
    if (proceedToRewrite) {
      onProceedToRewrite();
    }
  };

  const handleDirectSynthesize = () => {
    setErrorText(null);
    const trimmed = manualText.trim();
    if (trimmed.length < 4) {
      setErrorText('请先输入待合成的文本或「〔角色名〕 台词」内容。');
      return;
    }
    onSetDirectText(buildDirectTextResult(trimmed), manualTitle.trim() || undefined);
    onDirectTextToSynthesize(trimmed, manualTitle.trim() || undefined);
  };

  const handleSampleClick = () => {
    setErrorA(null);
    setNoticeA(null);
    setErrorB(null);
    setErrorText(null);
    onLoadSample();
    setInputTab('youtube');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">01. 素材输入与提取</h1>
          <p className="text-sm text-muted-foreground">
            选择一种输入方式准备素材：上传本地音视频、直接粘贴文本，或快捷抓取 YouTube 字幕与简介。
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={handleSampleClick}>
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          加载三人圆桌示例体验
        </Button>
      </div>

      {/* Focused Single-Card Tabbed Input */}
      <Card>
        <Tabs value={inputTab} onValueChange={(v) => setInputTab(v as InputTab)}>
          <CardHeader className="border-b pb-4">
            <TabsList className="w-full sm:w-auto h-9">
              <TabsTrigger value="media" className="px-3">
                <FileAudio className="h-3.5 w-3.5" aria-hidden="true" />
                上传视频 / 音频
              </TabsTrigger>
              <TabsTrigger value="text" className="px-3">
                <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                直接输入文本
              </TabsTrigger>
              <TabsTrigger value="youtube" className="px-3">
                <Subtitles className="h-3.5 w-3.5" aria-hidden="true" />
                YouTube 快捷抓取
              </TabsTrigger>
            </TabsList>
          </CardHeader>

          {/* Tab 1: Upload Video / Audio */}
          <TabsContent value="media" className="m-0">
            <CardContent className="py-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>支持 MP4 / MOV / MKV / WebM 视频及 MP3 / M4A / WAV / FLAC 音频</span>
                <button
                  type="button"
                  onClick={onOpenEngineSettings}
                  className="underline underline-offset-4 hover:text-foreground transition-colors"
                >
                  当前引擎：
                  {engineSettings.asrMode === 'local'
                    ? `本地 ${engineSettings.asrLocalModel}`
                    : '云端 Gemini 3.5 Transcribe'}
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.mp4,.mov,.mkv"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedFile(file);
                  setErrorB(null);
                }}
                className="sr-only"
                id="asr-audio-upload"
              />

              <label
                htmlFor="asr-audio-upload"
                className="flex flex-col items-center justify-center gap-2 min-h-[144px] px-4 py-6 rounded-lg border border-dashed border-border bg-muted/40 text-center hover:border-foreground/40 hover:bg-muted/60 cursor-pointer transition-colors"
              >
                <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground max-w-full truncate">
                  {selectedFile
                    ? `${selectedFile.name} (${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)`
                    : '点击选择本地视频或音频文件'}
                </div>
                <div className="text-xs text-muted-foreground">
                  {engineSettings.asrMode === 'cloud'
                    ? '云端单次上限 18MB，自动识别多说话人；大视频建议先抽音轨或切本地 ASR'
                    : '已连接本机 ASR 服务，无单次文件大小限制'}
                </div>
              </label>

              {errorB && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{errorB}</AlertDescription>
                </Alert>
              )}
            </CardContent>

            <CardFooter className="justify-between gap-3">
              <span className="text-xs text-muted-foreground truncate">
                抽音轨命令：
                <code className="text-foreground">ffmpeg -i video.mp4 -vn -b:a 64k out.mp3</code>
              </span>
              <Button
                type="button"
                disabled={loadingB || !selectedFile}
                onClick={handleRunMediaAsr}
              >
                {loadingB ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    转写中...
                  </>
                ) : (
                  '开始音视频转写'
                )}
              </Button>
            </CardFooter>
          </TabsContent>

          {/* Tab 2: Direct Text Input */}
          <TabsContent value="text" className="m-0">
            <CardContent className="py-5 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="direct-text-title">素材标题（可选）</Label>
                <Input
                  id="direct-text-title"
                  type="text"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  aria-label="直接输入文本的素材标题（可选）"
                  placeholder="例如：早间科技周报"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="direct-text-body">播客原文或角色台词</Label>
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">
                    {manualText.trim().length.toLocaleString()} 字
                  </span>
                </div>
                <Textarea
                  id="direct-text-body"
                  value={manualText}
                  onChange={(e) => {
                    setManualText(e.target.value);
                    if (errorText) setErrorText(null);
                  }}
                  rows={6}
                  aria-label="直接输入或粘贴播客原始文本"
                  placeholder={
                    '粘贴任意文章、会议纪要进入 AI 改写，或直接输入固定角色前缀直出多角色音频：\n〔小明〕 早上好，今天路上我们聊一下端侧模型的最新进展。\n〔小李〕没问题，如果只是纯文本不标角色，系统会自动用默认音色朗读。'
                  }
                  className="max-h-56 overflow-y-auto field-sizing-fixed"
                />
              </div>

              {errorText && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{errorText}</AlertDescription>
                </Alert>
              )}
            </CardContent>

            <CardFooter className="flex-wrap justify-between gap-3">
              <span className="text-xs text-muted-foreground">
                纯文本不标角色默认使用「默认音色」单人朗读
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!manualText.trim()}
                  onClick={handleDirectSynthesize}
                >
                  <AudioWaveform className="h-4 w-4" aria-hidden="true" />
                  跳过改写直接合成
                </Button>
                <Button
                  type="button"
                  disabled={!manualText.trim()}
                  onClick={() => handleApplyDirectText(true)}
                >
                  载入并去 AI 改写
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </CardFooter>
          </TabsContent>

          {/* Tab 3: YouTube Quick Action */}
          <TabsContent value="youtube" className="m-0">
            <CardContent className="py-5 space-y-4">
              <form onSubmit={handleRunYouTubeShortcut} className="space-y-1.5">
                <Label htmlFor="youtube-url-input">YouTube 视频网页链接</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Link2
                      className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <Input
                      id="youtube-url-input"
                      type="url"
                      aria-label="YouTube 视频网页链接"
                      value={videoUrl}
                      onChange={(e) => {
                        onChangeUrl(e.target.value);
                        if (errorA) setErrorA(null);
                        if (noticeA) setNoticeA(null);
                      }}
                      placeholder="https://www.youtube.com/watch?v=... 或 https://youtu.be/..."
                      className="pl-8"
                    />
                  </div>
                  <Button type="submit" disabled={loadingA}>
                    {loadingA ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        抓取中...
                      </>
                    ) : (
                      '快捷抓取字幕与简介'
                    )}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  同步提取字幕正文与视频描述（含章节、人物与背景信息），自动带入下一步 AI 提示词。
                </p>
              </form>

              {errorA && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{errorA}</AlertDescription>
                </Alert>
              )}

              {noticeA && (
                <Alert>
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{noticeA}</AlertDescription>
                </Alert>
              )}

              {videoMeta && (
                <>
                  <Separator />
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{videoMeta.title}</span>
                      <div className="text-xs text-muted-foreground flex items-center gap-2">
                        <span>{videoMeta.author}</span>
                        {videoMeta.durationSec ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatTimestamp(videoMeta.durationSec)}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>

                    {videoMeta.description !== undefined && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="video-description-context" className="text-xs">
                            视频描述 / 简介（已自动附带给 AI 整理素材，可按需删改）
                          </Label>
                          <span className="text-xs font-mono tabular-nums text-muted-foreground">
                            {videoMeta.description.length} 字
                          </span>
                        </div>
                        <Textarea
                          id="video-description-context"
                          value={videoMeta.description}
                          onChange={(e) => onUpdateVideoDescription(e.target.value)}
                          rows={4}
                          className="text-xs leading-relaxed max-h-36 overflow-y-auto field-sizing-fixed"
                        />
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </TabsContent>
        </Tabs>
      </Card>

      {/* Multi-Source Comparison Table (shown only when 2+ sources exist) */}
      {availableSources.length >= 2 && (
        <Card aria-label="已获取素材源对比与切换">
          <CardHeader className="border-b pb-3">
            <CardTitle className="text-sm">已获取素材源对比</CardTitle>
            <CardDescription className="text-xs">
              当前有 {availableSources.length} 份素材，可随时切换采用哪一份进入改写。
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">输入方式</TableHead>
                  <TableHead>来源 / 引擎</TableHead>
                  <TableHead className="text-right">耗时</TableHead>
                  <TableHead className="text-right">字数</TableHead>
                  <TableHead className="text-right">角色</TableHead>
                  <TableHead className="text-right pr-4">选用</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {availableSources.map(({ label, res, key }) => {
                  const selected = activeSource === key;
                  return (
                    <TableRow key={key} data-state={selected ? 'selected' : undefined}>
                      <TableCell className="pl-4 font-medium">{label}</TableCell>
                      <TableCell className="text-muted-foreground">{res.engineLabel}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {(res.elapsedMs / 1000).toFixed(2)}s
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {res.charCount.toLocaleString()} 字
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {res.detectedSpeakers} 位
                      </TableCell>
                      <TableCell className="text-right pr-4">
                        {selected ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                            <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            当前采用
                          </span>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => onSelectActiveSource(key)}
                          >
                            切换使用
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Active Transcript Preview */}
      {activeResult && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <div className="space-y-1">
              <CardTitle className="text-sm">当前选定原文预览</CardTitle>
              <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
                <span>{activeResult.sourceNote}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeResult.charCount.toLocaleString()} 字
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  约 {estimateReadingMinutes(activeResult.charCount)} 分钟
                </span>
              </CardDescription>
            </div>

            <div className="flex items-center gap-2">
              {activeResult.timestampedText && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowTimestamps((v) => !v)}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {showTimestamps ? '隐藏时间戳' : '显示时间戳'}
                </Button>
              )}
              <Button type="button" size="sm" onClick={onProceedToRewrite}>
                进入 AI 车载改写
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="max-h-64 overflow-y-auto rounded-md bg-muted/40 p-3.5 text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {showTimestamps && activeResult.timestampedText
                ? activeResult.timestampedText
                : activeResult.rawText}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
