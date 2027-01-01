import { useId } from 'react';
import { Info, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { PodcastMode, TtsEngine } from '../../types';
import { PODCAST_MODE_LABELS } from '../../utils/podcastPipeline';
import { getTtsEngineCapabilities } from '../../utils/ttsCapabilities';
import { ActionTooltip } from '../ui/action-tooltip';

const DUAL_TTS_HINT =
  '用同一份改写脚本并行合成「云端 Gemini」与「本地 Qwen3 1.7B」两个分支对比听（> 60 分钟超长视频会先拆章节本）。';

const CLONE_SPEAKER_HINT =
  '自动从当前 YouTube 视频截取约 8 秒干净人声，用本地 Base 克隆模型合成单人播客；本次用完即自动销毁，不占用音色库。';

interface StudioQuickPrefsProps {
  podcastMode: PodcastMode;
  customPromptNote: string;
  dualTtsCompare: boolean;
  ttsEngine?: TtsEngine;
  showCloneSourceSpeaker?: boolean;
  cloneSourceSpeaker?: boolean;
  cloudTtsReady?: boolean;
  localTtsReady?: boolean;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeCustomNote: (note: string) => void;
  onChangeDualTtsCompare: (enabled: boolean) => void;
  onChangeCloneSourceSpeaker?: (enabled: boolean) => void;
}

export function StudioQuickPrefs({
  podcastMode,
  customPromptNote,
  dualTtsCompare,
  ttsEngine = 'gemini',
  showCloneSourceSpeaker = false,
  cloneSourceSpeaker = false,
  cloudTtsReady = true,
  localTtsReady = true,
  onChangePodcastMode,
  onChangeCustomNote,
  onChangeDualTtsCompare,
  onChangeCloneSourceSpeaker,
}: StudioQuickPrefsProps) {
  const modeSelectId = useId();
  const customNoteId = useId();
  const dualTtsId = useId();
  const cloneSpeakerId = useId();

  const supportsSourceExtract =
    getTtsEngineCapabilities(ttsEngine).supportsSourceSpeakerExtraction ||
    (dualTtsCompare && getTtsEngineCapabilities('local').supportsSourceSpeakerExtraction);
  const modeAllowsClone = podcastMode === 'solo' || podcastMode === 'auto';
  const cloneDisabledReason = !supportsSourceExtract
    ? '切换至支持声音克隆的 TTS 引擎（如本地 Qwen3-TTS）或开启「双引擎对比」后可用'
    : !modeAllowsClone
      ? '仅在「单人精讲」或「自动判断」模式下生效'
      : null;

  const readinessWarn = !dualTtsCompare
    ? null
    : !cloudTtsReady && !localTtsReady
      ? '当前尚未检测到 Gemini Key 与本地 TTS 服务，请先在设置页至少配好一端。'
      : !localTtsReady
        ? '提示：当前未检测到本地 TTS（8001）运行，提交后将先完成云端版本并在任务中心提示本地侧未就绪。'
        : !cloudTtsReady
          ? '提示：当前未检测到 Gemini Key，提交后将仅尝试已就绪一侧。'
          : null;

  return (
    <div className="px-4 sm:px-6 py-3.5 border-t border-border bg-muted/30 flex flex-col gap-3 text-xs">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Label
            htmlFor={modeSelectId}
            className="text-xs text-muted-foreground whitespace-nowrap w-8 sm:w-auto shrink-0"
          >
            形式
          </Label>
          <Select
            value={podcastMode}
            onValueChange={(v) => v && onChangePodcastMode(v as PodcastMode)}
          >
            <SelectTrigger
              id={modeSelectId}
              className="h-8 w-full min-w-0 sm:w-44 text-xs bg-background"
            >
              <SelectValue>{PODCAST_MODE_LABELS[podcastMode].label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PODCAST_MODE_LABELS) as PodcastMode[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {PODCAST_MODE_LABELS[k].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
          <Label
            htmlFor={customNoteId}
            className="text-xs text-muted-foreground whitespace-nowrap w-8 sm:w-auto shrink-0"
          >
            补充
          </Label>
          <Input
            id={customNoteId}
            value={customPromptNote}
            onChange={(e) => onChangeCustomNote(e.target.value)}
            placeholder="可选：语气轻松、多讲对比"
            className="h-9 sm:h-8 text-xs bg-background min-w-0 flex-1"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
          {showCloneSourceSpeaker && onChangeCloneSourceSpeaker && (
            <ActionTooltip tip={cloneDisabledReason ?? CLONE_SPEAKER_HINT} align="left">
              <div className="flex items-center gap-2 min-w-0">
                <Checkbox
                  id={cloneSpeakerId}
                  checked={Boolean(cloneSourceSpeaker && !cloneDisabledReason)}
                  disabled={Boolean(cloneDisabledReason)}
                  onCheckedChange={(checked) => onChangeCloneSourceSpeaker(Boolean(checked))}
                />
                <Label
                  htmlFor={cloneSpeakerId}
                  className={`text-xs font-normal select-none leading-snug ${
                    cloneDisabledReason
                      ? 'text-muted-foreground cursor-not-allowed'
                      : 'text-foreground cursor-pointer'
                  }`}
                >
                  提取原视频主讲人音色（用完即丢）
                </Label>
              </div>
            </ActionTooltip>
          )}

          <div className="flex items-center gap-2 min-w-0">
            <Checkbox
              id={dualTtsId}
              checked={dualTtsCompare}
              onCheckedChange={(checked) => onChangeDualTtsCompare(Boolean(checked))}
            />
            <Label
              htmlFor={dualTtsId}
              title={DUAL_TTS_HINT}
              className="text-xs font-normal text-foreground cursor-pointer select-none leading-snug"
            >
              双引擎对比（云端 + 本地）
            </Label>
            <ActionTooltip tip={DUAL_TTS_HINT} align="center">
              <Info
                className="h-3.5 w-3.5 text-muted-foreground shrink-0 cursor-help"
                aria-hidden="true"
              />
            </ActionTooltip>
          </div>
        </div>

        <Badge
          variant="secondary"
          className="min-w-0 shrink font-normal text-muted-foreground gap-1"
        >
          <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">短片按原长 · 超长自动拆 30–45 分钟系列</span>
        </Badge>
      </div>

      {dualTtsCompare && (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground leading-relaxed">{DUAL_TTS_HINT}</p>
          {readinessWarn && (
            <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
              {readinessWarn}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
