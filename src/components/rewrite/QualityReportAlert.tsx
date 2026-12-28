import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import type { RewriteQualityReport } from '../../types';

interface QualityReportAlertProps {
  searchInfo: string | null;
  modeReason?: string;
  qualityReport?: RewriteQualityReport | null;
}

export function QualityReportAlert({
  searchInfo,
  modeReason,
  qualityReport,
}: QualityReportAlertProps) {
  const [showQualityDetails, setShowQualityDetails] = useState(false);

  if (!searchInfo && !modeReason && !qualityReport) return null;

  return (
    <Alert>
      <Sparkles className="h-4 w-4 text-emerald-600" />
      <AlertDescription className="text-xs space-y-2 w-full">
        <div className="flex flex-wrap items-center gap-2">
          {qualityReport && (
            <Badge
              variant="outline"
              className={
                qualityReport.passed
                  ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-600/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }
            >
              {qualityReport.passed
                ? qualityReport.attempts <= 1
                  ? '质检通过 · 1 轮直出'
                  : `经 ${qualityReport.attempts - 1} 轮自动修复通过`
                : `已修复 ${qualityReport.attempts - 1} 轮（剩余 ${qualityReport.remainingIssues.length} 项提示）`}
            </Badge>
          )}
          {modeReason && <span>形式依据：{modeReason}</span>}
          {searchInfo && <span className="text-muted-foreground">· {searchInfo}</span>}
          {qualityReport && qualityReport.remainingIssues.length > 0 && (
            <button
              type="button"
              onClick={() => setShowQualityDetails((v) => !v)}
              className="underline underline-offset-2 text-amber-800 dark:text-amber-300 font-medium"
            >
              {showQualityDetails ? '收起提示详情' : '查看提示详情'}
            </button>
          )}
        </div>
        {showQualityDetails && qualityReport && qualityReport.remainingIssues.length > 0 && (
          <ul className="list-disc list-inside space-y-1 text-amber-900 dark:text-amber-200 bg-amber-500/10 dark:bg-amber-500/15 rounded-md px-3 py-2">
            {qualityReport.remainingIssues.map((issue, idx) => (
              <li key={`${issue.rule}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}
