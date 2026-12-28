import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from './app.ts';
import { closeDb } from './db/database.ts';
import {
  computeAvailableRadarMonths,
  filterRadarItems,
  loadRadarSources,
  removeRadarSource,
  resetDefaultRadarSources,
  saveRadarCache,
  saveRadarSources,
} from './radar.ts';
import { buildDefaultRadarSources } from './radarPresets.ts';
import {
  buildRadarFeedUrl,
  decodeXmlEntities,
  parseYouTubeAtomFeed,
  resolveYouTubeRadarInput,
} from './radarRss.ts';
import {
  hasSufficientChineseTitle,
  needsRadarTranslation,
  parseBatchTranslationJson,
} from './radarTranslate.ts';
import type { RadarVideoItem } from './radarTypes.ts';

const SAMPLE_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Andrej Karpathy</title>
  <entry>
    <yt:videoId>EWvNQjAaOHw</yt:videoId>
    <title>Deep Dive into LLMs &amp; Agents</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=EWvNQjAaOHw"/>
    <published>2026-12-26T10:00:00+00:00</published>
    <media:group>
      <media:thumbnail url="https://i2.ytimg.com/vi/EWvNQjAaOHw/hqdefault.jpg"/>
      <media:description>A long deep dive into how modern LLMs work.</media:description>
      <media:statistics views="123456"/>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>AbCdEfGhIjK</yt:videoId>
    <title>Quick 30s Short</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/AbCdEfGhIjK"/>
    <published>2026-12-27T10:00:00+00:00</published>
  </entry>
</feed>`;

test('parseYouTubeAtomFeed extracts metadata, entities, and detects Shorts', () => {
  const { feedTitle, items } = parseYouTubeAtomFeed(
    SAMPLE_ATOM,
    { id: 'ch_test', name: 'Andrej Karpathy', group: 'ai-frontier' },
    Date.parse('2026-12-28T00:00:00Z')
  );
  assert.equal(feedTitle, 'Andrej Karpathy');
  assert.equal(items.length, 2);
  assert.equal(items[0].videoId, 'EWvNQjAaOHw');
  assert.equal(items[0].title, 'Deep Dive into LLMs & Agents');
  assert.equal(items[0].isShort, false);
  assert.equal(items[0].views, 123456);
  assert.equal(items[1].isShort, true);
});

test('filterRadarItems filters out Shorts, short clips, old videos, and disabled sources', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const base: RadarVideoItem = {
    videoId: 'v1234567890',
    url: 'https://www.youtube.com/watch?v=v1234567890',
    sourceId: 'ch_a',
    sourceName: 'Chan A',
    group: 'frontend-build',
    title: 'Long Talk',
    publishedAt: now - 2 * 86400_000,
    thumbnailUrl: 'https://i.ytimg.com/vi/v1234567890/hqdefault.jpg',
    durationSec: 1800,
    isShort: false,
    fetchedAt: now,
  };
  const items: RadarVideoItem[] = [
    base,
    { ...base, videoId: 'vshort00001', isShort: true, durationSec: 45 },
    { ...base, videoId: 'vmini000002', durationSec: 240 },
    { ...base, videoId: 'vold0000003', publishedAt: now - 15 * 86400_000 },
    { ...base, videoId: 'vunknown004', durationSec: undefined },
  ];
  const filtered = filterRadarItems(items, new Set(['ch_a']), { days: 7, minMinutes: 10 }, now);
  assert.deepEqual(
    filtered.map((i) => i.videoId),
    ['v1234567890', 'vunknown004']
  );
});

test('radar preset & translation JSON helpers validate cleanly', () => {
  const presets = buildDefaultRadarSources();
  assert.ok(presets.length >= 25);
  assert.equal(
    buildRadarFeedUrl(presets[0]),
    `https://www.youtube.com/feeds/videos.xml?channel_id=${presets[0].channelId}`
  );
  assert.equal(hasSufficientChineseTitle('小Lin说：日本经济三十年'), true);
  assert.equal(hasSufficientChineseTitle('Why Rust Borrow Checker Works'), false);

  const parsed = parseBatchTranslationJson(
    '```json\n[{"id":"EWvNQjAaOHw","zhTitle":"深入理解大语言模型与 Agent","zhDesc":"系统拆解现代大模型与智能体的工作原理。"}]\n```'
  );
  assert.equal(parsed.EWvNQjAaOHw.title, '深入理解大语言模型与 Agent');
  assert.equal(parsed.EWvNQjAaOHw.description, '系统拆解现代大模型与智能体的工作原理。');

  const alreadyDone: RadarVideoItem = {
    videoId: 'done0000001',
    url: 'https://www.youtube.com/watch?v=done0000001',
    sourceId: 'ch_a',
    sourceName: 'Chan A',
    group: 'ai-frontier',
    title: 'Already Translated',
    translatedTitle: '已翻译标题',
    descriptionSnippet: 'Already translated description.',
    translatedDescription: '已翻译简介',
    publishedAt: Date.parse('2026-11-15T10:00:00Z'),
    thumbnailUrl: 'https://i.ytimg.com/vi/done0000001/hqdefault.jpg',
    isShort: false,
    fetchedAt: Date.now(),
  };
  assert.equal(needsRadarTranslation(alreadyDone), false);
  assert.equal(needsRadarTranslation({ ...alreadyDone, translatedDescription: undefined }), true);

  const months = computeAvailableRadarMonths([alreadyDone], new Set(['ch_a']));
  assert.deepEqual(months, [{ key: '2026-11', label: '2026年11月', count: 1 }]);
  const novItems = filterRadarItems([alreadyDone], new Set(['ch_a']), { month: '2026-11' });
  assert.equal(novItems.length, 1);
  const decItems = filterRadarItems([alreadyDone], new Set(['ch_a']), { month: '2026-12' });
  assert.equal(decItems.length, 0);
});

test('resolveYouTubeRadarInput rejects non-YouTube URLs strictly (SSRF guard)', async () => {
  await assert.rejects(
    () => resolveYouTubeRadarInput('https://169.254.169.254/latest/meta-data/'),
    /仅支持官方 youtube\.com/
  );
  await assert.rejects(
    () => resolveYouTubeRadarInput('https://evil.example.com/@channel'),
    /仅支持官方 youtube\.com/
  );
});

test('decodeXmlEntities handles out-of-range numeric entities and single-pass &amp; safely', () => {
  assert.equal(decodeXmlEntities('A &amp;lt;div&amp;gt; &amp; B'), 'A &lt;div&gt; & B');
  assert.equal(
    decodeXmlEntities('Bad &#99999999; and &#x110000; ok &#39;hi&#39;'),
    "Bad &#99999999; and &#x110000; ok 'hi'"
  );
});

test('GET /api/radar and source toggle/delete/empty/reset routes work end-to-end with isolated home', async () => {
  const prevHome = process.env.COMMUTECAST_HOME;
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-radar-test-'));
  process.env.COMMUTECAST_HOME = tmpHome;

  try {
    const sources = await loadRadarSources();
    const first = sources[0];
    const now = Date.now();
    await saveRadarCache({
      lastRefreshedAt: now,
      errors: [],
      items: [
        {
          videoId: 'EWvNQjAaOHw',
          url: 'https://www.youtube.com/watch?v=EWvNQjAaOHw',
          sourceId: first.id,
          sourceName: first.name,
          group: first.group,
          title: 'Modern Build Tools Deep Dive',
          translatedTitle: '现代构建工具深度拆解',
          publishedAt: now - 3600_000,
          thumbnailUrl: 'https://i.ytimg.com/vi/EWvNQjAaOHw/hqdefault.jpg',
          durationSec: 1500,
          isShort: false,
          fetchedAt: now,
        },
      ],
    });

    const { app } = createApp();
    const getRes = await app.request('/api/radar?days=7&minMinutes=10');
    assert.equal(getRes.status, 200);
    const body = (await getRes.json()) as {
      items: Array<{ videoId: string; translatedTitle?: string }>;
      sources: Array<{ id: string }>;
    };
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].translatedTitle, '现代构建工具深度拆解');

    const patchRes = await app.request(`/api/radar/sources/${encodeURIComponent(first.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(patchRes.status, 200);

    const afterDisable = (await (await app.request('/api/radar?days=7')).json()) as {
      items: unknown[];
    };
    assert.equal(afterDisable.items.length, 0);

    // Deleting all sources must remain empty instead of silently resurrecting defaults
    await saveRadarSources([first]);
    assert.equal(await removeRadarSource(first.id), true);
    assert.deepEqual(await loadRadarSources(), []);

    // Resetting defaults deduplicates re-added custom copy of a builtin channel
    await saveRadarSources([{ ...first, builtin: false }]);
    const restored = await resetDefaultRadarSources();
    assert.equal(restored.filter((s) => s.id === first.id).length, 1);
  } finally {
    if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
    else process.env.COMMUTECAST_HOME = prevHome;
    closeDb(tmpHome);
    await fs.rm(tmpHome, { recursive: true, force: true });
  }
});
