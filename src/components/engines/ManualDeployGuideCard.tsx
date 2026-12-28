import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Cpu, Laptop, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { HardwareProfile } from '../../types';
import { HARDWARE_GUIDES } from '../../utils/localEngine';

interface ManualDeployGuideCardProps {
  preferredHardware: HardwareProfile;
  onChangeHardware: (hardware: HardwareProfile) => void;
}

export function ManualDeployGuideCard({
  preferredHardware,
  onChangeHardware,
}: ManualDeployGuideCardProps) {
  const [showManualGuide, setShowManualGuide] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const activeGuide = HARDWARE_GUIDES[preferredHardware];

  const handleCopyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      window.setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <Card>
      <CardHeader
        className={`flex flex-row flex-wrap items-center justify-between gap-4 ${showManualGuide ? 'border-b pb-4' : 'pb-4'}`}
      >
        <div className="space-y-0.5">
          <CardTitle className="text-sm">高级与手动部署命令</CardTitle>
          <CardDescription className="text-xs">
            {activeGuide.subtitle} · {activeGuide.vramSummary}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {showManualGuide && (
            <Tabs
              value={preferredHardware}
              onValueChange={(v) => onChangeHardware(v as HardwareProfile)}
            >
              <TabsList className="h-8">
                <TabsTrigger value="m1-pro" className="text-xs px-2.5">
                  <Laptop className="h-3.5 w-3.5" />
                  M1 Pro (MLX)
                </TabsTrigger>
                <TabsTrigger value="rx-7700xt" className="text-xs px-2.5">
                  <Cpu className="h-3.5 w-3.5" />
                  RX 7700 XT (12GB)
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowManualGuide((v) => !v)}
          >
            {showManualGuide ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                收起
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                展开
              </>
            )}
          </Button>
        </div>
      </CardHeader>

      {showManualGuide && (
        <CardContent className="pt-4 space-y-5">
          <div className="rounded-lg border border-border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">环节</TableHead>
                  <TableHead>推荐模型 / 工具</TableHead>
                  <TableHead>显存 / 内存</TableHead>
                  <TableHead className="pr-4">说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeGuide.recommendedStack.map((row) => (
                  <TableRow key={row.stage}>
                    <TableCell className="pl-4 font-medium">{row.stage}</TableCell>
                    <TableCell className="font-mono text-xs">{row.model}</TableCell>
                    <TableCell className="font-mono tabular-nums text-xs">
                      {row.memoryUsage}
                    </TableCell>
                    <TableCell className="pr-4 text-xs text-muted-foreground whitespace-normal">
                      {row.note}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[
              { key: 'ytdlp', title: '1. 仅抽纯音轨', cmd: activeGuide.ytDlpCommand },
              { key: 'asr', title: '2. 本地 ASR（8000）', cmd: activeGuide.asrCommand },
              { key: 'tts', title: '3. 本地 TTS（8001）', cmd: activeGuide.ttsCommand },
            ].map(({ key, title, cmd }) => (
              <div
                key={key}
                className="rounded-lg border border-border bg-muted/40 p-3.5 flex flex-col justify-between space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
                    {title}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => void handleCopyCommand(key, cmd)}
                  >
                    {copiedCmd === key ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        复制
                      </>
                    )}
                  </Button>
                </div>
                <pre className="text-xs leading-relaxed font-mono text-muted-foreground overflow-x-auto whitespace-pre-wrap break-words">
                  {cmd}
                </pre>
              </div>
            ))}
          </div>

          <ul className="space-y-1 text-xs text-muted-foreground list-disc list-inside">
            {activeGuide.tips.map((tip, idx) => (
              <li key={idx} className="leading-relaxed">
                {tip}
              </li>
            ))}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}
