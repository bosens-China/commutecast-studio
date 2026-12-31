import type {
  BatchTask,
  ChapterTargetMinutes,
  CookiesBrowser,
  PodcastMode,
  RewriteModel,
  SourceProjectDetail,
  SourceProjectSummary,
  TtsEngine,
} from '../types';
import {
  formatCastingErrorMessage,
  VoiceCastingBlockedClientError,
  type VoiceCastingBlockedPayload,
} from '../components/voices/voiceCastingPreflight';

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string; message?: string };
    if (body.error && body.error.trim()) return body.error;
    if (body.message && body.message.trim()) return body.message;
  } catch {
    /* ignore */
  }
  return fallback;
}

export const fetchProjects = async (): Promise<SourceProjectSummary[]> => {
  const res = await fetch('/api/projects');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, '加载长视频章节本失败'));
  }
  const data = (await res.json()) as { projects?: SourceProjectSummary[] };
  return Array.isArray(data.projects) ? data.projects : [];
};

export const fetchProjectDetail = async (id: string): Promise<SourceProjectDetail> => {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, res.status === 404 ? '未找到该长视频项目' : '加载项目详情失败')
    );
  }
  const data = (await res.json()) as { project?: SourceProjectDetail };
  if (!data.project) {
    throw new Error('服务未返回有效的项目数据');
  }
  return data.project;
};

export const createProjectFromYouTube = async (input: {
  url: string;
  autoPlan?: boolean;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: RewriteModel;
  cookiesBrowser?: CookiesBrowser;
}): Promise<{ project: SourceProjectDetail; reused: boolean }> => {
  const res = await fetch('/api/projects/from-youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: input.url,
      autoPlan: input.autoPlan ?? true,
      targetChapterMinutes: input.targetChapterMinutes,
      model: input.model,
      cookiesBrowser: input.cookiesBrowser === 'none' ? undefined : input.cookiesBrowser,
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, '创建长视频章节本失败，请稍后重试'));
  }
  const data = (await res.json()) as { project?: SourceProjectDetail; reused?: boolean };
  if (!data.project) {
    throw new Error('服务未返回创建后的项目数据');
  }
  return { project: data.project, reused: Boolean(data.reused) };
};

export const planProjectChapters = async (
  id: string,
  options?: {
    targetChapterMinutes?: ChapterTargetMinutes;
    model?: RewriteModel;
    force?: boolean;
  }
): Promise<SourceProjectDetail> => {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options ?? {}),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, '章节目录规划失败，请稍后重试'));
  }
  const data = (await res.json()) as { project?: SourceProjectDetail };
  if (!data.project) {
    throw new Error('服务未返回规划后的章节目录');
  }
  return data.project;
};

export const generateProjectChapters = async (
  id: string,
  payload: {
    chapterIds: string[];
    mode?: PodcastMode;
    targetChapterMinutes?: ChapterTargetMinutes;
    model?: RewriteModel;
    customNote?: string;
    ttsEngine?: TtsEngine;
    dualTtsCompare?: boolean;
    enableSearch?: boolean;
    allowDuplicateVoices?: boolean;
  }
): Promise<{ queuedTasks: BatchTask[]; project: SourceProjectDetail }> => {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as VoiceCastingBlockedPayload;
    if (body.code === 'VOICE_CASTING_BLOCKED') {
      throw new VoiceCastingBlockedClientError(
        formatCastingErrorMessage(body, '多角色音色不足或冲突，请先补齐音色或勾选确认后继续。'),
        body.castingCheck
      );
    }
    throw new Error(formatCastingErrorMessage(body, '加入后台生成失败，请稍后重试'));
  }
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, '加入后台生成失败，请稍后重试'));
  }
  const data = (await res.json()) as {
    queuedTasks?: BatchTask[];
    project?: SourceProjectDetail;
  };
  if (!data.project) {
    throw new Error('服务未返回更新后的项目状态');
  }
  return {
    queuedTasks: Array.isArray(data.queuedTasks) ? data.queuedTasks : [],
    project: data.project,
  };
};

export const deleteProject = async (id: string): Promise<{ ok: true; id: string }> => {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, '删除长视频项目失败，请稍后重试'));
  }
  const data = (await res.json()) as { ok?: boolean; id?: string };
  return { ok: true, id: data.id ?? id };
};
