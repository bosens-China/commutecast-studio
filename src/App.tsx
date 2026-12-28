import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppView,
  BatchTask,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  PodcastEpisode,
  ScriptSegment,
  SpeakerVoiceConfig,
  TaskPriority,
  WorkflowSession,
  WorkflowStep,
} from './types';
import {
  BUILTIN_PROMPT_PRESETS,
  chunkScriptForTts,
  extractUniqueSpeakers,
  mergeWavBuffers,
  parsePodcastScript,
  syncSpeakerVoiceConfigs,
} from './utils/podcastPipeline';
import {
  loadBatchTasks,
  pickNextQueuedTask,
  promoteTaskToTop,
  reorderQueuedTask,
  restartAllFailedTasks,
  restartTask,
  saveBatchTasks,
  setTaskPriority,
  summarizeQueueCounts,
} from './utils/batchQueue';
import {
  deleteEpisodeFromLibrary,
  listSavedEpisodes,
  loadEngineSettings,
  loadThemePreference,
  saveEngineSettings,
  saveEpisodeToLibrary,
  saveThemePreference,
} from './utils/storage';
import { synthesizeChunkWithLocalTts, transcribeWithLocalAsr } from './utils/localEngine';
import { SAMPLE_EXPERIMENT_A, SAMPLE_EXPERIMENT_B, SAMPLE_VIDEO_META } from './utils/sampleData';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { ExtractStage } from './components/ExtractStage';
import { RewriteStage } from './components/RewriteStage';
import { SynthesizeStage } from './components/SynthesizeStage';
import { BatchQueueView } from './components/BatchQueueView';
import { LibraryView } from './components/LibraryView';
import { EngineSettingsView } from './components/EngineSettingsView';

function createInitialSession(): WorkflowSession {
  return {
    videoUrl: '',
    videoMeta: null,
    experimentA: null,
    experimentB: null,
    directText: null,
    activeSource: null,
    selectedPresetId: BUILTIN_PROMPT_PRESETS[0].id,
    customPromptNote: '',
    podcastTitle: '',
    outline: [],
    segments: [],
    speakerVoices: [],
    latestEpisodeId: null,
  };
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('读取附加音频文件失败'));
    reader.readAsDataURL(file);
  });
}

function splitForMaxTwoSpeakers(segments: ScriptSegment[]): ScriptSegment[][] {
  const groups: ScriptSegment[][] = [];
  let current: ScriptSegment[] = [];
  let activeSpeakers = new Set<string>();

  for (const seg of segments) {
    if (!activeSpeakers.has(seg.speaker) && activeSpeakers.size >= 2) {
      groups.push(current);
      current = [];
      activeSpeakers = new Set<string>();
    }
    current.push(seg);
    activeSpeakers.add(seg.speaker);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('workflow');
  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>(1);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadThemePreference());
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(() => loadEngineSettings());
  const [session, setSession] = useState<WorkflowSession>(createInitialSession);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);

  // Batch queue persistent state & background runner refs
  const [batchTasks, setBatchTasks] = useState<BatchTask[]>(() => loadBatchTasks());
  const [queueEnabled, setQueueEnabled] = useState(false);
  const runningTaskIdRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const attachedAudioMapRef = useRef<Map<string, File>>(new Map());
  const engineSettingsRef = useRef<EngineSettings>(engineSettings);

  useEffect(() => {
    engineSettingsRef.current = engineSettings;
  }, [engineSettings]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveThemePreference(theme);
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeView, workflowStep]);

  useEffect(() => {
    listSavedEpisodes()
      .then(setEpisodes)
      .catch(() => {});
  }, []);

  useEffect(() => {
    saveBatchTasks(batchTasks);
  }, [batchTasks]);

  const queueCounts = useMemo(() => summarizeQueueCounts(batchTasks), [batchTasks]);

  const activeTranscript = useMemo(() => {
    if (session.activeSource === 'captions' && session.experimentA) {
      return session.experimentA.rawText;
    }
    if (session.activeSource === 'asr' && session.experimentB) {
      return session.experimentB.rawText;
    }
    if (session.activeSource === 'text' && session.directText) {
      return session.directText.rawText;
    }
    return (
      session.experimentA?.rawText ??
      session.experimentB?.rawText ??
      session.directText?.rawText ??
      ''
    );
  }, [session.activeSource, session.experimentA, session.experimentB, session.directText]);

  const latestEpisode = useMemo(() => {
    if (!session.latestEpisodeId) return null;
    return episodes.find((e) => e.id === session.latestEpisodeId) ?? null;
  }, [episodes, session.latestEpisodeId]);

  const handleUpdateSettings = useCallback((patch: Partial<EngineSettings>) => {
    setEngineSettings((prev) => {
      const next = { ...prev, ...patch };
      saveEngineSettings(next);
      return next;
    });
  }, []);

  const handleSetSegments = useCallback((segments: ScriptSegment[]) => {
    setSession((prev) => {
      const speakers = extractUniqueSpeakers(segments);
      const speakerVoices = syncSpeakerVoiceConfigs(speakers, prev.speakerVoices);
      return { ...prev, segments, speakerVoices };
    });
  }, []);

  const handleSetExperimentA = useCallback((res: ExperimentResult) => {
    setSession((prev) => ({
      ...prev,
      experimentA: res,
      activeSource: 'captions',
      podcastTitle: prev.podcastTitle || prev.videoMeta?.title || '',
    }));
  }, []);

  const handleSetExperimentB = useCallback((res: ExperimentResult) => {
    setSession((prev) => ({
      ...prev,
      experimentB: res,
      activeSource: 'asr',
      podcastTitle: prev.podcastTitle || prev.videoMeta?.title || '',
    }));
  }, []);

  const handleSetDirectText = useCallback((res: ExperimentResult, title?: string) => {
    setSession((prev) => ({
      ...prev,
      directText: res,
      activeSource: 'text',
      podcastTitle: title || prev.podcastTitle || prev.videoMeta?.title || '',
    }));
  }, []);

  const handleDirectTextToSynthesize = useCallback((rawText: string, title?: string) => {
    const parsed = parsePodcastScript(rawText);
    if (parsed.length === 0) return;
    setSession((prev) => {
      const speakers = extractUniqueSpeakers(parsed);
      const speakerVoices = syncSpeakerVoiceConfigs(speakers, prev.speakerVoices);
      return {
        ...prev,
        podcastTitle: title || prev.podcastTitle || prev.videoMeta?.title || '直接文本播客',
        segments: parsed,
        speakerVoices,
      };
    });
    setWorkflowStep(3);
  }, []);

  const handleUpdateVideoDescription = useCallback((description: string) => {
    setSession((prev) => {
      if (!prev.videoMeta) return prev;
      return {
        ...prev,
        videoMeta: { ...prev.videoMeta, description },
      };
    });
  }, []);

  const handleLoadSample = useCallback(() => {
    setSession((prev) => ({
      ...prev,
      videoUrl: SAMPLE_VIDEO_META.url,
      videoMeta: SAMPLE_VIDEO_META,
      experimentA: SAMPLE_EXPERIMENT_A,
      experimentB: SAMPLE_EXPERIMENT_B,
      activeSource: 'captions',
      podcastTitle: SAMPLE_VIDEO_META.title,
    }));
  }, []);

  const handleResetSession = useCallback(() => {
    setSession(createInitialSession());
    setActiveView('workflow');
    setWorkflowStep(1);
  }, []);

  const handleEpisodeCreated = useCallback(async (episode: PodcastEpisode) => {
    await saveEpisodeToLibrary(episode);
    setEpisodes((prev) => [episode, ...prev.filter((e) => e.id !== episode.id)]);
    setSession((prev) => ({ ...prev, latestEpisodeId: episode.id }));
  }, []);

  const handleDeleteEpisode = useCallback(async (id: string) => {
    await deleteEpisodeFromLibrary(id);
    setEpisodes((prev) => prev.filter((e) => e.id !== id));
    setSession((prev) => (prev.latestEpisodeId === id ? { ...prev, latestEpisodeId: null } : prev));
  }, []);

  const handleUpdateSpeakerVoice = useCallback(
    (speaker: string, patch: Partial<SpeakerVoiceConfig>) => {
      setSession((prev) => ({
        ...prev,
        speakerVoices: prev.speakerVoices.map((v) =>
          v.speaker === speaker ? { ...v, ...patch } : v
        ),
      }));
    },
    []
  );

  const handleSelectActiveSource = useCallback((method: ExtractionMethod) => {
    setSession((prev) => ({ ...prev, activeSource: method }));
  }, []);

  // --- Batch Queue Handlers ---
  const patchBatchTask = useCallback((taskId: string, patch: Partial<BatchTask>) => {
    setBatchTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
  }, []);

  const handleAddBatchTasks = useCallback(
    (
      items: Array<{ url: string; videoId: string; title?: string; isDemoTask?: boolean }>,
      options: {
        priority: TaskPriority;
        presetId: string;
        customNote: string;
        autoStart: boolean;
      }
    ) => {
      setBatchTasks((prev) => {
        const maxOrder = prev.reduce((max, t) => Math.max(max, t.order), 0);
        const now = Date.now();
        const created: BatchTask[] = items.map((item, idx) => ({
          id: `task-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          url: item.url,
          videoId: item.videoId,
          title: item.title || `YouTube 视频 (${item.videoId})`,
          priority: options.priority,
          order: maxOrder + idx + 1,
          presetId: options.presetId,
          customNote: options.customNote,
          status: 'queued',
          stage: 'idle',
          stageMessage: '等待后台按优先级调度',
          progressPct: 0,
          attempts: 0,
          createdAt: now + idx,
          isDemoTask: item.isDemoTask,
        }));
        return [...prev, ...created];
      });
      if (options.autoStart) {
        setQueueEnabled(true);
      }
    },
    []
  );

  const handleCancelRunningTask = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleRestartSingleTask = useCallback((taskId: string) => {
    setBatchTasks((prev) => restartTask(prev, taskId));
    setQueueEnabled(true);
  }, []);

  const handleRestartAllFailed = useCallback(() => {
    setBatchTasks((prev) => restartAllFailedTasks(prev));
    setQueueEnabled(true);
  }, []);

  const handleAttachAudioAndRetry = useCallback((taskId: string, file: File) => {
    attachedAudioMapRef.current.set(taskId, file);
    setBatchTasks((prev) =>
      restartTask(prev, taskId).map((t) =>
        t.id === taskId
          ? {
              ...t,
              stageMessage: `已附加本地音轨「${file.name}」，等待转写重试`,
            }
          : t
      )
    );
    setQueueEnabled(true);
  }, []);

  // --- Background Sequential Queue Runner (runs even when user switches views) ---
  const executeBatchTask = useCallback(
    async (task: BatchTask) => {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const { signal } = controller;
      const settings = engineSettingsRef.current;

      const checkAborted = () => {
        if (signal.aborted) {
          throw new Error('任务已被用户手动终止');
        }
      };

      patchBatchTask(task.id, {
        status: 'running',
        stage: 'extracting',
        stageMessage: '正在提取视频信息与字幕...',
        progressPct: 10,
        attempts: task.attempts + 1,
        startedAt: Date.now(),
        errorMessage: undefined,
      });

      try {
        let transcript = '';
        let videoTitle = task.title;
        let videoAuthor = task.author || 'YouTube 频道';
        let videoDescription = task.videoDescription || '';

        const attachedFile = attachedAudioMapRef.current.get(task.id);

        if (attachedFile) {
          patchBatchTask(task.id, {
            stage: 'transcribing',
            stageMessage: `正在使用${settings.asrMode === 'local' ? '本地 ASR' : '云端 Gemini 3.5'} 转写音轨「${attachedFile.name}」...`,
            progressPct: 18,
          });
          if (settings.asrMode === 'local') {
            const localRes = await transcribeWithLocalAsr(attachedFile, settings);
            transcript = localRes.text;
          } else {
            const audioBase64 = await fileToBase64(attachedFile);
            checkAborted();
            const asrRes = await fetch('/api/asr/transcribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64,
                mimeType: attachedFile.type || 'audio/mp3',
                fileName: attachedFile.name,
              }),
              signal,
            });
            const asrData = await asrRes.json();
            if (!asrRes.ok) {
              throw new Error(asrData.error || '云端音轨转写失败');
            }
            transcript = asrData.rawText;
          }
          attachedAudioMapRef.current.delete(task.id);
        } else if (task.isDemoTask) {
          await new Promise((resolve) => window.setTimeout(resolve, 450));
          checkAborted();
          transcript = SAMPLE_EXPERIMENT_A.rawText;
          videoTitle = SAMPLE_VIDEO_META.title;
          videoAuthor = SAMPLE_VIDEO_META.author;
          videoDescription = SAMPLE_VIDEO_META.description || '';
        } else {
          const capRes = await fetch('/api/youtube/captions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: task.url }),
            signal,
          });
          const capData = await capRes.json();
          if (!capRes.ok) {
            throw new Error(capData.error || 'YouTube 字幕接口调用失败');
          }
          if (capData.meta) {
            videoTitle = capData.meta.title || videoTitle;
            videoAuthor = capData.meta.author || videoAuthor;
            videoDescription = capData.meta.description || videoDescription;
            patchBatchTask(task.id, {
              title: videoTitle,
              author: videoAuthor,
              videoDescription: videoDescription || undefined,
            });
          }
          if (!capData.hasCaptions || !capData.rawText) {
            throw new Error(
              capData.reason ||
                '该视频未提供公开字幕，请点击「传音轨转写重试」上传本地下载的音频文件。'
            );
          }
          transcript = capData.rawText;
        }

        checkAborted();

        // Step 2: AI Road-friendly podcast rewrite
        patchBatchTask(task.id, {
          title: videoTitle,
          author: videoAuthor,
          stage: 'rewriting',
          stageMessage: '正在调用 AI 改写为车载多角色播客稿...',
          progressPct: 38,
          charCount: transcript.length,
        });

        const optRes = await fetch('/api/script/optimize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript,
            presetId: task.presetId,
            customNote: task.customNote,
            videoTitle,
            videoDescription,
          }),
          signal,
        });
        const optData = await optRes.json();
        if (!optRes.ok) {
          throw new Error(optData.error || 'AI 车载改写失败');
        }

        checkAborted();

        const finalTitle = optData.title || videoTitle;
        const outline: string[] = Array.isArray(optData.outline) ? optData.outline : [];
        const segments: ScriptSegment[] = Array.isArray(optData.segments) ? optData.segments : [];
        if (segments.length === 0) {
          throw new Error('AI 改写返回了空脚本');
        }

        const speakers = extractUniqueSpeakers(segments);
        const speakerVoices = syncSpeakerVoiceConfigs(speakers, []);

        // Step 3: Safe Chunked TTS Synthesis
        const wavBuffers: Uint8Array[] = [];
        let usedEngineLabel =
          settings.ttsMode === 'local' ? `本地 ${settings.ttsLocalModel}` : 'Gemini 3.8 TTS';

        if (settings.ttsMode === 'local') {
          const voiceMap = new Map(speakerVoices.map((v) => [v.speaker, v.localVoice]));
          for (let i = 0; i < segments.length; i++) {
            checkAborted();
            const pct = 50 + Math.round(((i + 1) / segments.length) * 44);
            patchBatchTask(task.id, {
              title: finalTitle,
              stage: 'synthesizing',
              stageMessage: `本机合成第 ${i + 1} / ${segments.length} 段（${segments[i].speaker}）...`,
              progressPct: pct,
            });
            const bytes = await synthesizeChunkWithLocalTts(
              segments[i].text,
              voiceMap.get(segments[i].speaker) || 'zh-host-warm',
              settings
            );
            wavBuffers.push(bytes);
          }
        } else {
          const plans = chunkScriptForTts(segments, 420);
          const batches = plans.flatMap((plan) =>
            plan.speakers.length > 2 ? splitForMaxTwoSpeakers(plan.segments) : [plan.segments]
          );

          for (let i = 0; i < batches.length; i++) {
            checkAborted();
            const pct = 50 + Math.round(((i + 1) / batches.length) * 44);
            patchBatchTask(task.id, {
              title: finalTitle,
              stage: 'synthesizing',
              stageMessage: `正在合成第 ${i + 1} / ${batches.length} 批播客音频...`,
              progressPct: pct,
            });
            const ttsRes = await fetch('/api/tts/synthesize', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                segments: batches[i],
                speakerVoices,
              }),
              signal,
            });
            const ttsData = await ttsRes.json();
            if (!ttsRes.ok) {
              throw new Error(ttsData.error || `第 ${i + 1} 批音频合成失败`);
            }
            if (ttsData.engineLabel) usedEngineLabel = ttsData.engineLabel;
            wavBuffers.push(base64ToUint8Array(ttsData.audioBase64));
          }
        }

        checkAborted();

        patchBatchTask(task.id, {
          stage: 'synthesizing',
          stageMessage: '正在无缝拼接 WAV 并写入本地音频库...',
          progressPct: 96,
        });

        const { wavBytes, durationSec } = mergeWavBuffers(wavBuffers, 260);
        const audioBlob = new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
        const episode: PodcastEpisode = {
          id: `ep-batch-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: finalTitle,
          sourceUrl: task.url,
          sourceAuthor: videoAuthor,
          createdAt: Date.now(),
          durationSec,
          engineLabel: usedEngineLabel,
          speakers,
          outline,
          segments,
          audioBlob,
          audioMimeType: 'audio/wav',
          byteSize: audioBlob.size,
        };

        await saveEpisodeToLibrary(episode);
        setEpisodes((prev) => [episode, ...prev.filter((e) => e.id !== episode.id)]);

        patchBatchTask(task.id, {
          title: finalTitle,
          author: videoAuthor,
          status: 'completed',
          stage: 'done',
          stageMessage: '播客已合成并存储至本地音频库',
          progressPct: 100,
          completedAt: Date.now(),
          episodeId: episode.id,
          durationSec,
          errorMessage: undefined,
        });
      } catch (err) {
        const message =
          err instanceof DOMException && err.name === 'AbortError'
            ? '任务已被手动终止，点击「重启任务」可重新执行。'
            : err instanceof Error
              ? err.message
              : '后台执行出现未知错误';

        patchBatchTask(task.id, {
          status: 'failed',
          stage: 'idle',
          stageMessage: '执行失败',
          errorMessage: message,
        });
      } finally {
        runningTaskIdRef.current = null;
        abortControllerRef.current = null;
      }
    },
    [patchBatchTask]
  );

  // Trigger next highest-priority queued task automatically whenever scheduler is enabled & idle
  useEffect(() => {
    if (!queueEnabled) return;
    if (runningTaskIdRef.current !== null) return;

    const nextTask = pickNextQueuedTask(batchTasks);
    if (!nextTask) {
      const timer = window.setTimeout(() => setQueueEnabled(false), 0);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(() => {
      if (runningTaskIdRef.current !== null) return;
      runningTaskIdRef.current = nextTask.id;
      void executeBatchTask(nextTask);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [queueEnabled, batchTasks, executeBatchTask]);

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      <Sidebar
        activeView={activeView}
        workflowStep={workflowStep}
        hasTranscript={activeTranscript.length > 0}
        hasScript={session.segments.length > 0}
        episodeCount={episodes.length}
        queuePendingCount={queueCounts.running + queueCounts.queued}
        queueRunning={queueCounts.running > 0}
        engineSettings={engineSettings}
        theme={theme}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectView={setActiveView}
        onSelectStep={setWorkflowStep}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeView={activeView}
          workflowStep={workflowStep}
          onSelectStep={setWorkflowStep}
          onResetSession={handleResetSession}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {activeView === 'workflow' && workflowStep === 1 && (
            <ExtractStage
              videoUrl={session.videoUrl}
              videoMeta={session.videoMeta}
              experimentA={session.experimentA}
              experimentB={session.experimentB}
              directText={session.directText}
              activeSource={session.activeSource}
              engineSettings={engineSettings}
              onChangeUrl={(videoUrl) => setSession((prev) => ({ ...prev, videoUrl }))}
              onUpdateVideoMeta={(videoMeta) =>
                setSession((prev) => ({
                  ...prev,
                  videoMeta,
                  podcastTitle: prev.podcastTitle || videoMeta?.title || '',
                }))
              }
              onUpdateVideoDescription={handleUpdateVideoDescription}
              onSetExperimentA={handleSetExperimentA}
              onSetExperimentB={handleSetExperimentB}
              onSetDirectText={handleSetDirectText}
              onDirectTextToSynthesize={handleDirectTextToSynthesize}
              onSelectActiveSource={handleSelectActiveSource}
              onLoadSample={handleLoadSample}
              onProceedToRewrite={() => setWorkflowStep(2)}
              onOpenEngineSettings={() => setActiveView('engines')}
            />
          )}

          {activeView === 'workflow' && workflowStep === 2 && (
            <RewriteStage
              sourceTranscript={activeTranscript}
              videoTitle={session.videoMeta?.title || ''}
              videoDescription={session.videoMeta?.description || ''}
              selectedPresetId={session.selectedPresetId}
              customPromptNote={session.customPromptNote}
              podcastTitle={session.podcastTitle}
              outline={session.outline}
              segments={session.segments}
              onSelectPreset={(selectedPresetId) =>
                setSession((prev) => ({ ...prev, selectedPresetId }))
              }
              onChangeCustomNote={(customPromptNote) =>
                setSession((prev) => ({ ...prev, customPromptNote }))
              }
              onChangePodcastTitle={(podcastTitle) =>
                setSession((prev) => ({ ...prev, podcastTitle }))
              }
              onChangeOutline={(outline) => setSession((prev) => ({ ...prev, outline }))}
              onChangeSegments={handleSetSegments}
              onProceedToSynthesize={() => setWorkflowStep(3)}
              onBackToExtract={() => setWorkflowStep(1)}
            />
          )}

          {activeView === 'workflow' && workflowStep === 3 && (
            <SynthesizeStage
              podcastTitle={session.podcastTitle}
              videoMeta={session.videoMeta}
              outline={session.outline}
              segments={session.segments}
              speakerVoices={session.speakerVoices}
              engineSettings={engineSettings}
              latestEpisode={latestEpisode}
              onUpdateSpeakerVoice={handleUpdateSpeakerVoice}
              onEpisodeCreated={handleEpisodeCreated}
              onBackToRewrite={() => setWorkflowStep(2)}
              onOpenEngineSettings={() => setActiveView('engines')}
            />
          )}

          {activeView === 'queue' && (
            <BatchQueueView
              tasks={batchTasks}
              episodes={episodes}
              queueEnabled={queueEnabled}
              engineSettings={engineSettings}
              onAddBatchTasks={handleAddBatchTasks}
              onToggleQueueEnabled={() => setQueueEnabled((v) => !v)}
              onCancelRunningTask={handleCancelRunningTask}
              onChangePriority={(taskId, priority) =>
                setBatchTasks((prev) => setTaskPriority(prev, taskId, priority))
              }
              onPromoteToTop={(taskId) => setBatchTasks((prev) => promoteTaskToTop(prev, taskId))}
              onReorderTask={(taskId, direction) =>
                setBatchTasks((prev) => reorderQueuedTask(prev, taskId, direction))
              }
              onRestartTask={handleRestartSingleTask}
              onRestartAllFailed={handleRestartAllFailed}
              onAttachAudioAndRetry={handleAttachAudioAndRetry}
              onDeleteTask={(taskId) =>
                setBatchTasks((prev) => prev.filter((t) => t.id !== taskId))
              }
              onClearCompletedHistory={() =>
                setBatchTasks((prev) => prev.filter((t) => t.status !== 'completed'))
              }
            />
          )}

          {activeView === 'library' && (
            <LibraryView
              episodes={episodes}
              onDeleteEpisode={handleDeleteEpisode}
              onGoCreateNew={handleResetSession}
            />
          )}

          {activeView === 'engines' && (
            <EngineSettingsView settings={engineSettings} onUpdateSettings={handleUpdateSettings} />
          )}
        </main>
      </div>
    </div>
  );
}
