import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type {
  AppView,
  EngineSettings,
  PodcastCastMember,
  PodcastChapter,
  PodcastEpisode,
  PronunciationHint,
  PublicConfig,
  RewriteQualityReport,
  ScriptSegment,
  VoiceProfile,
  WorkflowProfile,
  WorkflowSession,
  WorkflowStep,
} from '../types';
import {
  extractUniqueSpeakers,
  parsePodcastScript,
  syncSpeakerVoiceConfigs,
} from '../utils/podcastPipeline';
import { resolveDirectScriptTitle } from '../utils/scriptParser';
import { clearSessionDraft, saveEngineSettings } from '../utils/storage';
import { SAMPLE_EXPERIMENT_A, SAMPLE_EXPERIMENT_B, SAMPLE_VIDEO_META } from '../utils/sampleData';
import {
  applyCastAndHintsToVoices,
  buildSessionFromEpisode,
  createInitialSession,
} from './workspaceSessionHelpers';

interface UseWorkspaceActionsParams {
  session: WorkflowSession;
  engineSettings: EngineSettings;
  voiceProfiles: VoiceProfile[];
  setSession: Dispatch<SetStateAction<WorkflowSession>>;
  setEngineSettings: Dispatch<SetStateAction<EngineSettings>>;
  setServerConfig: Dispatch<SetStateAction<PublicConfig | null>>;
  setEpisodes: Dispatch<SetStateAction<PodcastEpisode[]>>;
  setActiveView: Dispatch<SetStateAction<AppView>>;
  setWorkflowStep: Dispatch<SetStateAction<WorkflowStep>>;
  setFineTuneOpen: Dispatch<SetStateAction<boolean>>;
  applyQueueRes: (res: Response) => void;
}

export function useWorkspaceActions({
  session,
  engineSettings,
  voiceProfiles,
  setSession,
  setEngineSettings,
  setServerConfig,
  setEpisodes,
  setActiveView,
  setWorkflowStep,
  setFineTuneOpen,
  applyQueueRes,
}: UseWorkspaceActionsParams) {
  const handleUpdateSettings = useCallback(
    (patch: Partial<EngineSettings>) => {
      setEngineSettings((prev) => {
        const next = { ...prev, ...patch };
        saveEngineSettings(next);
        return next;
      });
    },
    [setEngineSettings]
  );

  const handleSetSegments = useCallback(
    (segments: ScriptSegment[]) => {
      setSession((p) => ({
        ...p,
        segments,
        speakerVoices: syncSpeakerVoiceConfigs(extractUniqueSpeakers(segments), p.speakerVoices),
        chapters:
          p.activeChapterId && p.chapters.length > 0
            ? p.chapters.map((ch) => (ch.id === p.activeChapterId ? { ...ch, segments } : ch))
            : p.chapters,
      }));
    },
    [setSession]
  );

  const handleApplyChapters = useCallback(
    (
      title: string,
      chapters: PodcastChapter[],
      activeId: string | null,
      meta?: {
        modeReason?: string;
        qualityReport?: RewriteQualityReport | null;
        cast?: PodcastCastMember[];
        pronunciationHints?: PronunciationHint[];
      }
    ) => {
      setSession((p) => {
        const target = chapters.find((c) => c.id === activeId) ?? chapters[0] ?? null;
        const segments = target?.segments ?? [];
        return {
          ...p,
          podcastTitle: title || p.podcastTitle,
          modeReason: meta?.modeReason,
          qualityReport: meta ? meta.qualityReport : null,
          cast: meta?.cast,
          pronunciationHints: meta?.pronunciationHints,
          chapters,
          activeChapterId: target?.id ?? null,
          segments,
          outline: target?.outline ?? [],
          speakerVoices: applyCastAndHintsToVoices(
            syncSpeakerVoiceConfigs(extractUniqueSpeakers(segments), p.speakerVoices),
            target?.roleHints,
            meta?.cast,
            voiceProfiles
          ),
        };
      });
    },
    [voiceProfiles, setSession]
  );

  const handleSelectChapter = useCallback(
    (chapterId: string) => {
      setSession((p) => {
        const target = p.chapters.find((c) => c.id === chapterId);
        if (!target) return p;
        return {
          ...p,
          activeChapterId: target.id,
          podcastTitle: target.title || p.podcastTitle,
          outline: target.outline,
          segments: target.segments,
          speakerVoices: applyCastAndHintsToVoices(
            syncSpeakerVoiceConfigs(extractUniqueSpeakers(target.segments), p.speakerVoices),
            target.roleHints,
            p.cast,
            voiceProfiles
          ),
        };
      });
    },
    [voiceProfiles, setSession]
  );

  const handleSelectProfile = useCallback(
    async (profile: WorkflowProfile, patch: Partial<EngineSettings>) => {
      handleUpdateSettings(patch);
      try {
        const res = await fetch('/api/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workflowProfile: profile,
            asrMode: patch.asrMode,
            ttsEngine: patch.ttsEngine,
          }),
        });
        if (res.ok) setServerConfig((await res.json()) as PublicConfig);
      } catch {
        /* ignore */
      }
    },
    [handleUpdateSettings, setServerConfig]
  );

  const handleDirectTextToSynthesize = useCallback(
    (rawText: string, title?: string) => {
      const parsed = parsePodcastScript(rawText);
      if (parsed.length === 0) return;
      const extractedTitle = resolveDirectScriptTitle(rawText, title, '');
      setSession((p) => ({
        ...p,
        podcastTitle: extractedTitle || p.podcastTitle || p.videoMeta?.title || '直接文本播客',
        segments: parsed,
        speakerVoices: syncSpeakerVoiceConfigs(extractUniqueSpeakers(parsed), p.speakerVoices),
      }));
      setFineTuneOpen(true);
      setWorkflowStep(3);
    },
    [setSession, setFineTuneOpen, setWorkflowStep]
  );

  const handleLoadSample = useCallback(() => {
    setSession((p) => ({
      ...p,
      videoUrl: SAMPLE_VIDEO_META.url,
      videoMeta: SAMPLE_VIDEO_META,
      experimentA: SAMPLE_EXPERIMENT_A,
      experimentB: SAMPLE_EXPERIMENT_B,
      activeSource: 'captions',
      podcastTitle: SAMPLE_VIDEO_META.title,
    }));
  }, [setSession]);

  const handleEnqueueYouTubeUrls = useCallback(
    (urls: string[], opts?: { dualTtsCompare?: boolean; cloneSourceSpeaker?: boolean }) => {
      const dualTtsCompare = Boolean(opts?.dualTtsCompare);
      const cloneSourceSpeaker = Boolean(opts?.cloneSourceSpeaker);
      void fetch('/api/queue/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls,
          priority: 'normal',
          presetId: session.selectedPresetId,
          mode: session.podcastMode,
          targetChapterMinutes: session.chapterTargetMinutes,
          customNote: session.customPromptNote,
          ttsEngine: engineSettings.ttsEngine,
          ...(dualTtsCompare ? { dualTtsCompare: true } : {}),
          ...(cloneSourceSpeaker ? { cloneSourceSpeaker: true } : {}),
          autoStart: true,
        }),
      })
        .then(applyQueueRes)
        .catch(() => {});
    },
    [
      session.selectedPresetId,
      session.podcastMode,
      session.chapterTargetMinutes,
      session.customPromptNote,
      engineSettings.ttsEngine,
      applyQueueRes,
    ]
  );

  const handleEnqueueAudioTask = useCallback(
    (file: File, opts?: { dualTtsCompare?: boolean }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('presetId', session.selectedPresetId);
      form.append('mode', session.podcastMode);
      form.append('targetChapterMinutes', String(session.chapterTargetMinutes));
      form.append('customNote', session.customPromptNote);
      form.append('ttsEngine', engineSettings.ttsEngine);
      if (opts?.dualTtsCompare) form.append('dualTtsCompare', 'true');
      form.append('autoStart', 'true');
      void fetch('/api/queue/audio-task', { method: 'POST', body: form })
        .then(applyQueueRes)
        .catch(() => {});
    },
    [
      session.selectedPresetId,
      session.podcastMode,
      session.chapterTargetMinutes,
      session.customPromptNote,
      engineSettings.ttsEngine,
      applyQueueRes,
    ]
  );

  const handleEnqueueTextTask = useCallback(
    (payload: {
      title?: string;
      rawText: string;
      skipRewrite: boolean;
      dualTtsCompare?: boolean;
    }) => {
      const { dualTtsCompare, ...rest } = payload;
      void fetch('/api/queue/text-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...rest,
          mode: session.podcastMode,
          targetChapterMinutes: session.chapterTargetMinutes,
          customNote: session.customPromptNote,
          ttsEngine: engineSettings.ttsEngine,
          ...(dualTtsCompare ? { dualTtsCompare: true } : {}),
          autoStart: true,
        }),
      })
        .then(applyQueueRes)
        .catch(() => {});
    },
    [
      session.podcastMode,
      session.chapterTargetMinutes,
      session.customPromptNote,
      engineSettings.ttsEngine,
      applyQueueRes,
    ]
  );

  const handleBringBackToStudio = useCallback(
    (ep: PodcastEpisode) => {
      setSession((p) => buildSessionFromEpisode(p, ep));
      setActiveView('studio');
      setFineTuneOpen(true);
      setWorkflowStep(2);
    },
    [setSession, setActiveView, setFineTuneOpen, setWorkflowStep]
  );

  const handleRenameEpisode = useCallback(
    async (id: string, patch: { title: string; branchLabel?: string }) => {
      const res = await fetch(`/api/episodes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `重命名失败（HTTP ${res.status}）`);
      }
      const data = (await res.json()) as { episode?: PodcastEpisode };
      if (data.episode) {
        const updated = data.episode;
        setEpisodes((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      }
    },
    [setEpisodes]
  );

  const handleResetSession = useCallback(() => {
    clearSessionDraft();
    setSession(createInitialSession());
    setActiveView('studio');
    setWorkflowStep(1);
    setFineTuneOpen(false);
  }, [setSession, setActiveView, setWorkflowStep, setFineTuneOpen]);

  return {
    handleUpdateSettings,
    handleSetSegments,
    handleApplyChapters,
    handleSelectChapter,
    handleSelectProfile,
    handleDirectTextToSynthesize,
    handleLoadSample,
    handleEnqueueYouTubeUrls,
    handleEnqueueAudioTask,
    handleEnqueueTextTask,
    handleBringBackToStudio,
    handleRenameEpisode,
    handleResetSession,
  };
}
