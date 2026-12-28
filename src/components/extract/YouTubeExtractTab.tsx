import { AlertCircle, Cookie, Link2, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';
import type { CookiesBrowser, VideoMeta } from '../../types';
import { formatTimestamp } from '../../utils/podcastPipeline';

const COOKIE_OPTIONS: Array<{ value: CookiesBrowser; label: string }> = [
  { value: 'none', label: '不使用 Cookie（默认公开视频）' },
  { value: 'chrome', label: 'Chrome 浏览器' },
  { value: 'safari', label: 'Safari 浏览器' },
  { value: 'edge', label: 'Edge 浏览器' },
  { value: 'firefox', label: 'Firefox 浏览器' },
  { value: 'arc', label: 'Arc 浏览器' },
];

interface YouTubeExtractTabProps {
  videoUrl: string;
  videoMeta: VideoMeta | null;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
  hasActiveResult: boolean;
  loading: boolean;
  error: string | null;
  notice: string | null;
  showAdvanced: boolean;
  showCookiePicker: boolean;
  onChangeUrl: (url: string) => void;
  onChangeWindowMinutes: (mins: number) => void;
  onChangeCookiesBrowser: (browser: CookiesBrowser) => void;
  onUpdateVideoDescription: (description: string) => void;
  onSubmit: (e?: React.FormEvent) => void;
}

export function YouTubeExtractTab({
  videoUrl,
  videoMeta,
  windowMinutes,
  cookiesBrowser,
  hasActiveResult,
  loading,
  error,
  notice,
  showAdvanced,
  showCookiePicker,
  onChangeUrl,
  onChangeWindowMinutes,
  onChangeCookiesBrowser,
  onUpdateVideoDescription,
  onSubmit,
}: YouTubeExtractTabProps) {
  return (
    <CardContent className="py-5 space-y-4">
      <form onSubmit={onSubmit} className="space-y-2">
        <Label htmlFor="youtube-url-input">YouTube 视频网页链接</Label>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Link2 className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              id="youtube-url-input"
              type="url"
              value={videoUrl}
              onChange={(e) => onChangeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=... 或 https://youtu.be/..."
              className="pl-8 h-9"
            />
          </div>
          <Button
            type="submit"
            variant={hasActiveResult ? 'outline' : 'default'}
            className="h-9"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                抓取中...
              </>
            ) : (
              '提取字幕与简介'
            )}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          公开视频免登录直接提取；超长大会回放自动保存并按句子边界分段。
        </p>
      </form>

      {(showAdvanced || showCookiePicker) && (
        <div className="rounded-md border border-border bg-muted/40 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Label
                htmlFor="window-minutes-select"
                className="text-muted-foreground whitespace-nowrap"
              >
                原文分段时长
              </Label>
              <Select
                value={String(windowMinutes)}
                onValueChange={(v) => v && onChangeWindowMinutes(Number(v))}
              >
                <SelectTrigger id="window-minutes-select" className="h-8 w-32 text-xs">
                  <SelectValue>{windowMinutes} 分钟</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">30 分钟</SelectItem>
                  <SelectItem value="45">45 分钟（推荐）</SelectItem>
                  <SelectItem value="60">60 分钟</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <Cookie className="h-3.5 w-3.5 text-muted-foreground" />
              <Select
                value={cookiesBrowser}
                onValueChange={(v) => v && onChangeCookiesBrowser(v as CookiesBrowser)}
              >
                <SelectTrigger className="h-8 w-52 text-xs">
                  <SelectValue>
                    {COOKIE_OPTIONS.find((o) => o.value === cookiesBrowser)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {COOKIE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{notice}</AlertDescription>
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
                  <span className="tabular-nums">· {formatTimestamp(videoMeta.durationSec)}</span>
                ) : null}
              </div>
            </div>
            {showAdvanced && videoMeta.description !== undefined && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="video-description-context" className="text-xs">
                    视频描述 / 简介（已自动附带给 AI 校正专有名词）
                  </Label>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {videoMeta.description.length} 字
                  </span>
                </div>
                <Textarea
                  id="video-description-context"
                  value={videoMeta.description}
                  onChange={(e) => onUpdateVideoDescription(e.target.value)}
                  rows={3}
                  className="text-xs leading-relaxed max-h-32 overflow-y-auto field-sizing-fixed"
                />
              </div>
            )}
          </div>
        </>
      )}
    </CardContent>
  );
}
