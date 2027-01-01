import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type {
  ChapterTargetMinutes,
  PodcastEpisode,
  PodcastMode,
  RewriteModel,
  SettingsTab,
  SourceProjectDetail,
  SourceProjectSummary,
  TtsEngine,
  VoiceCastingValidationResult,
} from '../../types';
import {
  deleteProject,
  fetchProjectDetail,
  generateProjectChapters,
  planProjectChapters,
} from '../../api/projectsApi';
import { sharedWsClient } from '../../utils/wsClient';
import { VoiceCastingGuardBanner } from '../voices/VoiceCastingGuardBanner';
import { VoiceCastingBlockedClientError } from '../voices/voiceCastingPreflight';
import { buildProjectQueueSignature } from './projectHelpers';
import {
  ProjectDeleteDialog,
  ProjectEmptyStateCard,
  ProjectSelectionBar,
} from './ProjectActionOverlays';
import { ProjectChapterRow } from './ProjectChapterRow';
import { ProjectHeaderSection } from './ProjectHeaderSection';
import { ProjectPrefsToolbar } from './ProjectPrefsToolbar';

interface ProjectDetailViewProps {
  projectId: string;
  episodes: PodcastEpisode[];
  hasMiniPlayer: boolean;
  defaultMode: PodcastMode;
  defaultTargetMinutes: ChapterTargetMinutes;
  defaultModel: RewriteModel;
  textLlmLabel?: string;
  defaultCustomNote: string;
  defaultTtsEngine: TtsEngine;
  defaultEnableSearch: boolean;
  rewriteDisabledReason: string | null;
  synthesizeDisabledReason: string | null;
  onPlayEpisode: (ep: PodcastEpisode) => void;
  onOpenImmersive: (ep: PodcastEpisode) => void;
  onBackToStudio: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenVoiceLibrary?: () => void;
  onRefreshVoices?: () => Promise<void>;
  onProjectSynced: (project: SourceProjectSummary) => void;
  onProjectDeleted: (id: string) => void;
}

export function ProjectDetailView(props: ProjectDetailViewProps) {
  const { projectId, episodes, onProjectSynced, onProjectDeleted } = props;

  const [project, setProject] = useState<SourceProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [podcastMode, setPodcastMode] = useState<PodcastMode>(props.defaultMode);
  const model: RewriteModel = props.defaultModel;
  const [customNote, setCustomNote] = useState(props.defaultCustomNote);
  const [dualTtsCompare, setDualTtsCompare] = useState(false);
  const targetMinutes = project?.targetChapterMinutes ?? props.defaultTargetMinutes;

  const [replanning, setReplanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [castingBlockedCheck, setCastingBlockedCheck] =
    useState<VoiceCastingValidationResult | null>(null);
  const [allowDuplicateVoices, setAllowDuplicateVoices] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const onProjectSyncedRef = useRef(onProjectSynced);
  const mountedRef = useRef(true);
  const lastQueueSigRef = useRef('');
  useEffect(() => {
    onProjectSyncedRef.current = onProjectSynced;
  }, [onProjectSynced]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const resetCastingGuard = () => {
    setCastingBlockedCheck(null);
    setAllowDuplicateVoices(false);
  };
  const selectChapters = (ids: string[]) => {
    resetCastingGuard();
    setSelectedIds(ids);
  };

  const loadDetail = useCallback(
    async (silent = false) => {
      try {
        const detail = await fetchProjectDetail(projectId);
        if (!mountedRef.current) return;
        setLoadError(null);
        setProject(detail);
        onProjectSyncedRef.current(detail);
      } catch (err) {
        if (!silent && mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : '加载项目失败');
        }
      } finally {
        if (!silent && mountedRef.current) setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDetail(false), 0);
    return () => window.clearTimeout(timer);
  }, [loadDetail]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'project:updated') {
        const raw = (msg.payload.project ?? msg.payload) as Partial<SourceProjectDetail>;
        if (raw?.id === projectId) {
          if (Array.isArray(raw.chapters)) {
            const full = raw as SourceProjectDetail;
            setProject(full);
            onProjectSyncedRef.current(full);
          } else {
            void loadDetail(true);
          }
        }
      } else if (msg.type === 'episode:created') {
        const ep = msg.payload as unknown as PodcastEpisode;
        if (ep?.projectId === projectId) {
          void loadDetail(true);
        }
      } else if (msg.type === 'queue:updated') {
        const sig = buildProjectQueueSignature(msg.payload, projectId);
        if (sig !== null && sig !== lastQueueSigRef.current) {
          lastQueueSigRef.current = sig;
          void loadDetail(true);
        }
      }
    });
  }, [projectId, loadDetail]);

  const episodeMap = useMemo(() => new Map(episodes.map((ep) => [ep.id, ep])), [episodes]);
  const chapters = useMemo(() => project?.chapters ?? [], [project?.chapters]);

  const uncompletedSelectableIds = useMemo(
    () =>
      chapters.filter((ch) => ch.status === 'pending' || ch.status === 'failed').map((ch) => ch.id),
    [chapters]
  );

  const validSelectedIds = useMemo(() => {
    const busySet = new Set(
      chapters.filter((ch) => ch.status === 'queued' || ch.status === 'running').map((ch) => ch.id)
    );
    const validSet = new Set(chapters.map((ch) => ch.id));
    return selectedIds.filter((id) => validSet.has(id) && !busySet.has(id));
  }, [chapters, selectedIds]);
  const selectedSet = useMemo(() => new Set(validSelectedIds), [validSelectedIds]);

  const handleToggleChapter = (chapterId: string, nextChecked: boolean) => {
    resetCastingGuard();
    setSelectedIds((prev) =>
      nextChecked
        ? prev.includes(chapterId)
          ? prev
          : [...prev, chapterId]
        : prev.filter((id) => id !== chapterId)
    );
  };

  const handleReplan = async () => {
    if (!project) return;
    setActionError(null);
    setActionNotice(null);
    setReplanning(true);
    try {
      const updated = await planProjectChapters(project.id, {
        targetChapterMinutes: targetMinutes,
        model,
        force: true,
      });
      setProject(updated);
      onProjectSynced(updated);
      setSelectedIds([]);
      setActionNotice(`目录已重新规划，共拆分 ${updated.chapters.length} 个章节。`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '重新规划目录失败，请稍后重试。');
    } finally {
      setReplanning(false);
    }
  };

  const handleGenerateSelected = async () => {
    if (!project || validSelectedIds.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    setCastingBlockedCheck(null);
    setSubmitting(true);
    try {
      const res = await generateProjectChapters(project.id, {
        chapterIds: validSelectedIds,
        mode: podcastMode,
        targetChapterMinutes: targetMinutes,
        model,
        customNote: customNote.trim() || undefined,
        ttsEngine: props.defaultTtsEngine,
        dualTtsCompare: dualTtsCompare || undefined,
        enableSearch: props.defaultEnableSearch,
        allowDuplicateVoices: allowDuplicateVoices || undefined,
      });
      setProject(res.project);
      onProjectSynced(res.project);
      setSelectedIds([]);
      setAllowDuplicateVoices(false);
      const count = res.queuedTasks.length || validSelectedIds.length;
      setActionNotice(`已将 ${count} 个章节加入后台生成队列，进度会自动刷新。`);
    } catch (err) {
      if (err instanceof VoiceCastingBlockedClientError && err.castingCheck) {
        setCastingBlockedCheck(err.castingCheck);
      }
      setActionError(err instanceof Error ? err.message : '加入后台生成失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!project) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteProject(project.id);
      setDeleteDialogOpen(false);
      onProjectDeleted(project.id);
      props.onBackToStudio();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除项目失败，请稍后重试。');
      setDeleting(false);
    }
  };
  const generateBlockedReason = props.rewriteDisabledReason || props.synthesizeDisabledReason;
  if (loading) return <ProjectEmptyStateCard mode="loading" />;
  if (loadError || !project)
    return (
      <ProjectEmptyStateCard mode="error" errorMessage={loadError} onBack={props.onBackToStudio} />
    );

  return (
    <div
      className={`w-full flex flex-col gap-5 min-w-0 ${props.hasMiniPlayer ? 'pb-24 lg:pb-16' : 'pb-10'}`}
    >
      <ProjectHeaderSection
        project={project}
        replanning={replanning}
        canPlan={!props.rewriteDisabledReason}
        onBack={props.onBackToStudio}
        onReplan={() => void handleReplan()}
        onRequestDelete={() => setDeleteDialogOpen(true)}
      />

      {generateBlockedReason && (
        <Alert>
          <AlertCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <AlertDescription className="text-xs flex flex-wrap items-center justify-between gap-2">
            <span>当前无法自动生成章节：{generateBlockedReason}</span>
            <button
              type="button"
              onClick={() => props.onOpenSettings(props.rewriteDisabledReason ? 'keys' : 'engines')}
              className="underline underline-offset-2 font-medium text-foreground"
            >
              前往设置
            </button>
          </AlertDescription>
        </Alert>
      )}
      {castingBlockedCheck && !castingBlockedCheck.ok && (
        <VoiceCastingGuardBanner
          validation={castingBlockedCheck}
          allowDuplicateVoices={allowDuplicateVoices}
          onToggleAllowDuplicateVoices={setAllowDuplicateVoices}
          onOpenVoiceLibrary={props.onOpenVoiceLibrary}
          onRefreshVoices={async () => {
            resetCastingGuard();
            await props.onRefreshVoices?.();
          }}
          checkboxId="project-allow-duplicate-voices"
        />
      )}

      {(actionError || (project.status === 'failed' && project.errorMessage)) && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="text-xs">
            {actionError || `目录规划失败：${project.errorMessage}`}
          </AlertDescription>
        </Alert>
      )}
      {actionNotice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{actionNotice}</AlertDescription>
        </Alert>
      )}

      {project.status === 'planning' || project.status === 'extracting' ? (
        <ProjectEmptyStateCard mode={project.status} />
      ) : chapters.length === 0 ? (
        <ProjectEmptyStateCard
          mode="empty"
          replanning={replanning}
          planDisabled={Boolean(props.rewriteDisabledReason)}
          onReplan={() => void handleReplan()}
        />
      ) : (
        <div className="flex flex-col gap-4 min-w-0">
          <ProjectPrefsToolbar
            selectedCount={validSelectedIds.length}
            uncompletedCount={uncompletedSelectableIds.length}
            podcastMode={podcastMode}
            model={model}
            textLlmLabel={props.textLlmLabel}
            customNote={customNote}
            dualTtsCompare={dualTtsCompare}
            onSelectAllUncompleted={() => selectChapters(uncompletedSelectableIds)}
            onClearSelection={() => selectChapters([])}
            onChangeMode={(next) => {
              resetCastingGuard();
              setPodcastMode(next);
            }}
            onChangeCustomNote={setCustomNote}
            onChangeDualTtsCompare={(next) => {
              resetCastingGuard();
              setDualTtsCompare(next);
            }}
          />

          <section
            aria-label="章节列表"
            className="rounded-xl border border-border bg-card overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/25">
              <h2 className="text-sm font-semibold text-foreground">
                章节目录（共 {chapters.length} 章）
              </h2>
              <span className="text-xs text-muted-foreground">
                勾选想要收听的章节，其余留待下次续做
              </span>
            </div>

            <div className="divide-y divide-border">
              {chapters.map((ch) => (
                <ProjectChapterRow
                  key={ch.id}
                  chapter={ch}
                  selected={selectedSet.has(ch.id)}
                  linkedEpisode={ch.episodeId ? episodeMap.get(ch.episodeId) : undefined}
                  onToggleSelect={handleToggleChapter}
                  onPlayEpisode={props.onPlayEpisode}
                  onOpenImmersive={props.onOpenImmersive}
                />
              ))}
            </div>
          </section>
        </div>
      )}
      <ProjectSelectionBar
        selectedCount={validSelectedIds.length}
        submitting={submitting}
        disabled={Boolean(generateBlockedReason)}
        hasMiniPlayer={props.hasMiniPlayer}
        onClear={() => selectChapters([])}
        onGenerate={() => void handleGenerateSelected()}
      />

      <ProjectDeleteDialog
        open={deleteDialogOpen}
        projectTitle={project.title}
        deleting={deleting}
        error={actionError}
        onOpenChange={(v) => {
          setDeleteDialogOpen(v);
          if (!v) setActionError(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
