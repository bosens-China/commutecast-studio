import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getPublicConfig, loadConfig, saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { buildStaticProjectContext } from './longVideo/chapterPrompts.ts';
import { buildSkillExportMarkdown, buildSkillTemplateMarkdown } from './skillExport.ts';
import { buildSkillPromptPackage } from '../src/utils/skillProtocol.ts';

test('listenerProfile persists in config.json and injects into Skill template, export, and static KV context', async () => {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-listener-profile-'));
  const prevHome = process.env.COMMUTECAST_HOME;
  process.env.COMMUTECAST_HOME = tmpHome;

  try {
    const profileText =
      '听众是应用层工程师，常规开发常识无需科普；跨界与底层概念先用 15 秒拆清关键名词并用类比铺垫。';
    await saveConfig({ listenerProfile: `  ${profileText}  ` });

    const loaded = await loadConfig();
    assert.equal(loaded.listenerProfile, profileText);

    const pub = await getPublicConfig();
    assert.equal(pub.listenerProfile, profileText);

    const template = await buildSkillTemplateMarkdown({ ttsEngine: 'gemini', mode: 'dual' });
    assert.ok(template.markdown.includes('听众背景与讲解偏好'));
    assert.ok(template.markdown.includes(profileText));

    const exported = await buildSkillExportMarkdown({
      meta: { url: 'https://example.com', videoId: 'test', title: 'Test Talk', author: 'Host' },
      timestampedText: '[00:00:00] Sample transcript content for testing.',
      ttsEngine: 'gemini',
    });
    assert.ok(exported.includes('听众背景与讲解偏好'));
    assert.ok(exported.includes(profileText));

    const staticCtx = buildStaticProjectContext({
      skillProtocol: '# Skill',
      catalogMarkdown: '### Voices',
      listenerProfile: profileText,
      videoTitle: 'Deep Dive',
      allChapters: [
        {
          index: 1,
          title: 'Ch 1',
          startSec: 0,
          endSec: 600,
          timeRange: '00:00:00 - 00:10:00',
          outline: ['A'],
        },
      ],
    });
    assert.ok(staticCtx.staticProjectPrefix.includes('### 听众背景与讲解偏好（Listener Profile）'));
    assert.ok(staticCtx.staticProjectPrefix.includes(profileText));

    const clientPkg = buildSkillPromptPackage({
      transcript: '测试素材正文',
      listenerProfile: profileText,
    });
    assert.ok(clientPkg.includes('听众背景与讲解偏好'));
    assert.ok(clientPkg.includes(profileText));

    // Clearing restores default empty string and omits the section cleanly
    await saveConfig({ listenerProfile: '   ' });
    const cleared = await loadConfig();
    assert.equal(cleared.listenerProfile, '');
    const clearedTemplate = await buildSkillTemplateMarkdown({ ttsEngine: 'gemini' });
    assert.ok(!clearedTemplate.markdown.includes('听众背景与讲解偏好'));
  } finally {
    closeDb();
    if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
    else process.env.COMMUTECAST_HOME = prevHome;
    await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
  }
});
