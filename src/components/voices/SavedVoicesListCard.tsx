import { Play, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
}

export function SavedVoicesListCard({ voices, onDelete }: SavedVoicesListCardProps) {
  return (
    <Card className="lg:col-span-7">
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          已建档音色（共 {voices.length} 个）
        </CardTitle>
        <CardDescription className="text-xs">
          新建或生成的声线可直接在第 3 步按角色名下拉绑定。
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
          voices.map((v) => (
            <div key={v.id} className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{v.name}</span>
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {SOURCE_BADGE[v.source]}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{v.persona}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`删除音色「${v.name}」`}
                  onClick={() => onDelete(v.id, v.name)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>

              {v.referenceText && (
                <p className="text-xs text-foreground/80 bg-muted/40 rounded px-2.5 py-1.5">
                  参考文本：{v.referenceText}
                </p>
              )}

              <div className="flex items-center gap-2">
                <Play className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                <audio
                  src={v.audioUrl || `/api/voices/${encodeURIComponent(v.id)}/audio`}
                  controls
                  preload="metadata"
                  className="w-full h-8"
                />
                <span className="tabular-nums text-xs text-muted-foreground shrink-0">
                  {formatFileSize(v.byteSize)}
                </span>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
