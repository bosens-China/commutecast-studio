import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PodcastEpisode, SourceProjectSummary } from '../types';
import {
  collectSeriesPlayQueue,
  dedupeEpisodesById,
  reorderQueueItems,
} from '../hooks/playQueueUtils';
import { buildLibraryDisplayItems, isSafeHttpUrl } from '../components/library/libraryGrouping';

function makeEpisode(
  patch: Partial<PodcastEpisode> & { id: string; title: string }
): PodcastEpisode {
  return {
    sourceUrl: 'https://www.youtube.com/watch?v=test',
    sourceAuthor: 'Tester',
    createdAt: 1000,
    durationSec: 120,
    engineLabel: 'Gemini TTS',
    speakers: ['主播'],
    outline: [],
    segments: [],
    audioMimeType: 'audio/mpeg',
    byteSize: 1024,
    ...patch,
  };
}

function makeProject(
  patch: Partial<SourceProjectSummary> & { id: string; title: string }
): SourceProjectSummary {
  return {
    sourceUrl: 'https://www.youtube.com/watch?v=test',
    durationSec: 36000,
    charCount: 400000,
    status: 'ready',
    chapterCount: 19,
    completedChapterCount: 2,
    queuedChapterCount: 0,
    createdAt: 1000,
    updatedAt: 2000,
    ...patch,
  };
}

describe('playQueueUtils & libraryGrouping', () => {
  it('collects series episodes sorted by chapterIndex ascending and picks latest branch per chapter', () => {
    const ch6 = makeEpisode({
      id: 'ep-6',
      title: 'ViteConf · 第6章',
      projectId: 'proj-1',
      chapterId: 'ch-6',
      groupId: 'grp-6',
      chapterIndex: 6,
      createdAt: 3000,
    });
    const ch1Old = makeEpisode({
      id: 'ep-1-old',
      title: 'ViteConf · 第1章',
      projectId: 'proj-1',
      chapterId: 'ch-1',
      groupId: 'grp-1',
      chapterIndex: 1,
      createdAt: 1000,
    });
    const ch1New = makeEpisode({
      id: 'ep-1-new',
      title: 'ViteConf · 第1章（重配）',
      projectId: 'proj-1',
      chapterId: 'ch-1',
      groupId: 'grp-1',
      chapterIndex: 1,
      createdAt: 4000,
    });
    const solo = makeEpisode({ id: 'ep-solo', title: '独立单集', createdAt: 5000 });

    const queue = collectSeriesPlayQueue(ch6, [ch6, ch1Old, ch1New, solo]);
    assert.deepEqual(
      queue.map((e) => e.id),
      ['ep-1-new', 'ep-6']
    );
  });

  it('collapses >=2 chapter project into SeriesLibraryItem while keeping 1-chapter project and standalone single', () => {
    const epCh6 = makeEpisode({
      id: 'ep-6',
      title: 'ViteConf · 第6章',
      projectId: 'proj-vite',
      chapterId: 'ch-6',
      groupId: 'grp-6',
      chapterIndex: 6,
      durationSec: 196,
      createdAt: 3000,
    });
    const epCh1 = makeEpisode({
      id: 'ep-1',
      title: 'ViteConf · 第1章',
      projectId: 'proj-vite',
      chapterId: 'ch-1',
      groupId: 'grp-1',
      chapterIndex: 1,
      durationSec: 133,
      createdAt: 2000,
    });
    const epSingleProj = makeEpisode({
      id: 'ep-only-1',
      title: '单章长视频 · 第1章',
      projectId: 'proj-one',
      chapterId: 'ch-one-1',
      groupId: 'grp-one-1',
      chapterIndex: 1,
      createdAt: 2500,
    });
    const epStandalone = makeEpisode({
      id: 'ep-standalone',
      title: '普通短视频',
      createdAt: 1500,
    });

    const items = buildLibraryDisplayItems(
      [epCh6, epCh1, epSingleProj, epStandalone],
      [makeProject({ id: 'proj-vite', title: 'ViteConf 2026', chapterCount: 19 })]
    );

    assert.equal(items.length, 3);
    assert.equal(items[0].kind, 'series');
    if (items[0].kind === 'series') {
      assert.equal(items[0].title, 'ViteConf 2026');
      assert.equal(items[0].generatedChapterCount, 2);
      assert.equal(items[0].totalChapterCount, 19);
      assert.equal(items[0].totalDurationSec, 329);
      assert.deepEqual(
        items[0].chapters.map((c) => c.chapterIndex),
        [1, 6]
      );
    }
    assert.equal(items[1].kind, 'single');
    assert.equal(items[2].kind, 'single');
  });

  it('reorders queue items immutably and handles out-of-bounds indices safely', () => {
    const src = ['a', 'b', 'c'];
    assert.deepEqual(reorderQueueItems(src, 0, 2), ['b', 'c', 'a']);
    assert.deepEqual(reorderQueueItems(src, 2, 0), ['c', 'a', 'b']);
    assert.deepEqual(reorderQueueItems(src, -1, 1), src);
    assert.deepEqual(src, ['a', 'b', 'c']);
  });

  it('keeps 1 chapter with 2 branches as a single card instead of folding into a series', () => {
    const branchA = makeEpisode({
      id: 'ep-b1',
      title: '单章长视频 · 第 1 章（女声）',
      projectId: 'proj-one-ch',
      chapterId: 'ch-1',
      groupId: 'grp-ch-1',
      chapterIndex: 1,
      createdAt: 1000,
    });
    const branchB = makeEpisode({
      id: 'ep-b2',
      title: '单章长视频 · 第 1 章（男声）',
      projectId: 'proj-one-ch',
      chapterId: 'ch-1',
      groupId: 'grp-ch-1',
      chapterIndex: 1,
      createdAt: 2000,
    });

    const items = buildLibraryDisplayItems(
      [branchA, branchB],
      [makeProject({ id: 'proj-one-ch', title: '单章长视频', chapterCount: 10 })]
    );

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'single');
    if (items[0].kind === 'single') {
      assert.deepEqual(
        items[0].branches.map((b) => b.id),
        ['ep-b2', 'ep-b1']
      );
    }
  });

  it('preserves target branch, parses 第N章 fallback without chapterIndex, and dedupes queue IDs', () => {
    const ch2 = makeEpisode({
      id: 'ep-ch2',
      title: '大会实录 · 第 2 章',
      projectId: 'proj-fallback',
      chapterId: 'ch-2',
      groupId: 'grp-2',
      createdAt: 1000,
    });
    const ch1OlderTarget = makeEpisode({
      id: 'ep-ch1-old',
      title: '大会实录 · 第 1 章（旧版）',
      projectId: 'proj-fallback',
      chapterId: 'ch-1',
      groupId: 'grp-1',
      createdAt: 2000,
    });
    const ch1Newer = makeEpisode({
      id: 'ep-ch1-new',
      title: '大会实录 · 第 1 章（新版）',
      projectId: 'proj-fallback',
      chapterId: 'ch-1',
      groupId: 'grp-1',
      createdAt: 3000,
    });

    const queue = collectSeriesPlayQueue(ch1OlderTarget, [ch2, ch1OlderTarget, ch1Newer]);
    assert.deepEqual(
      queue.map((e) => e.id),
      ['ep-ch1-old', 'ep-ch2']
    );

    const deduped = dedupeEpisodesById([ch1OlderTarget, ch2, ch1OlderTarget, ch1Newer, ch2]);
    assert.deepEqual(
      deduped.map((e) => e.id),
      ['ep-ch1-old', 'ep-ch2', 'ep-ch1-new']
    );
  });

  it('validates safe http/https URLs and rejects unsafe schemes', () => {
    assert.equal(isSafeHttpUrl('https://www.youtube.com/watch?v=PfyIEgLzNYI'), true);
    assert.equal(isSafeHttpUrl('http://example.com/article'), true);
    assert.equal(isSafeHttpUrl('  https://example.com  '), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('data:text/html,1'), false);
    assert.equal(isSafeHttpUrl('file:///etc/passwd'), false);
    assert.equal(isSafeHttpUrl('   '), false);
    assert.equal(isSafeHttpUrl(''), false);
    assert.equal(isSafeHttpUrl(undefined), false);
  });
});
