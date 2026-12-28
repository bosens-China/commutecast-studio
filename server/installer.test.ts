import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from './app.ts';
import { getEnhancedPath } from './envPath.ts';
import {
  InstallValidationError,
  parseInstallMirror,
  parseInstallTarget,
  resolveInstallPlan,
} from './installPlans.ts';
import {
  detectLocalTtsInstallation,
  getLocalTtsModelDir,
  getLocalTtsVenvPython,
  resolveLocalTtsModelSource,
  writeLocalTtsServerScript,
} from './localTtsScript.ts';

describe('Transparent Allowlisted Dependency Installer', () => {
  it('enforces strict allowlist for install targets and mirrors', () => {
    assert.equal(parseInstallTarget('yt-dlp'), 'yt-dlp');
    assert.equal(parseInstallTarget('ffmpeg'), 'ffmpeg');
    assert.equal(parseInstallTarget('python3'), 'python3');
    assert.equal(parseInstallTarget('mlx-audio'), 'mlx-audio');
    assert.equal(parseInstallTarget('local-tts'), 'local-tts');
    assert.equal(parseInstallMirror('official'), 'official');
    assert.equal(parseInstallMirror('china'), 'china');

    for (const bad of ['', 'curl', 'yt-dlp; rm -rf /', 'yt-dlp && whoami', '../bash']) {
      assert.throws(() => parseInstallTarget(bad), InstallValidationError);
    }
    assert.throws(() => parseInstallMirror('evil'), InstallValidationError);
  });

  it('builds safe platform-specific plans with mirror support', async () => {
    // macOS with Homebrew
    const macYtBrew = await resolveInstallPlan('yt-dlp', 'china', {
      platform: 'darwin',
      arch: 'arm64',
      hasBrew: true,
      hasUv: true,
    });
    assert.equal(macYtBrew.binary, 'brew');
    assert.deepEqual(macYtBrew.args, ['install', 'yt-dlp']);
    assert.ok(macYtBrew.envOverrides?.HOMEBREW_BOTTLE_DOMAIN?.includes('tuna.tsinghua.edu.cn'));

    // macOS without Homebrew -> uv fallback
    const macYtUv = await resolveInstallPlan('yt-dlp', 'china', {
      platform: 'darwin',
      arch: 'arm64',
      hasBrew: false,
      hasUv: true,
    });
    assert.equal(macYtUv.binary, 'uv');
    assert.deepEqual(macYtUv.args, [
      'tool',
      'install',
      '--index-url',
      'https://pypi.tuna.tsinghua.edu.cn/simple',
      'yt-dlp',
    ]);

    // macOS arm64 mlx-audio via uv with china mirror
    const mlxPlan = await resolveInstallPlan('mlx-audio', 'china', {
      platform: 'darwin',
      arch: 'arm64',
      hasUv: true,
    });
    assert.equal(mlxPlan.binary, 'uv');
    assert.ok(mlxPlan.args.includes('mlx-audio[server]'));
    assert.ok(mlxPlan.args.includes('--index-url'));
    assert.ok(mlxPlan.commandDisplay.includes('uv tool install'));

    // Windows winget plans
    const winYt = await resolveInstallPlan('yt-dlp', 'official', { platform: 'win32' });
    assert.equal(winYt.binary, 'winget');
    assert.deepEqual(winYt.args, ['install', '-e', '--id', 'yt-dlp.yt-dlp']);

    const winFfmpeg = await resolveInstallPlan('ffmpeg', 'official', { platform: 'win32' });
    assert.equal(winFfmpeg.binary, 'winget');
    assert.deepEqual(winFfmpeg.args, ['install', '-e', '--id', 'Gyan.FFmpeg']);

    // mlx-audio rejected on Windows
    await assert.rejects(
      () => resolveInstallPlan('mlx-audio', 'official', { platform: 'win32', arch: 'x64' }),
      InstallValidationError
    );

    // python3 plans
    const winPy = await resolveInstallPlan('python3', 'official', { platform: 'win32' });
    assert.equal(winPy.binary, 'winget');
    assert.deepEqual(winPy.args, ['install', '-e', '--id', 'Python.Python.3.12']);

    const macPy = await resolveInstallPlan('python3', 'china', {
      platform: 'darwin',
      hasBrew: true,
    });
    assert.equal(macPy.binary, 'brew');
    assert.deepEqual(macPy.args, ['install', 'python']);
    assert.ok(macPy.envOverrides?.HOMEBREW_BOTTLE_DOMAIN?.includes('tuna.tsinghua.edu.cn'));

    // local-tts on Windows with uv + china mirror (Tsinghua PyPI + ModelScope)
    const winLocalTts = await resolveInstallPlan('local-tts', 'china', {
      platform: 'win32',
      arch: 'x64',
      hasUv: true,
    });
    assert.equal(winLocalTts.target, 'local-tts');
    assert.ok(Array.isArray(winLocalTts.steps) && winLocalTts.steps.length === 4);
    assert.equal(winLocalTts.steps[0].binary, 'uv');
    assert.ok(winLocalTts.steps[0].args.includes('3.12'));
    assert.equal(winLocalTts.steps[1].binary, 'uv');
    assert.ok(winLocalTts.steps[1].args.includes('https://pypi.tuna.tsinghua.edu.cn/simple'));
    assert.ok(winLocalTts.steps[1].args.includes('qwen-tts'));
    assert.ok(winLocalTts.steps[1].args.includes('modelscope'));
    assert.ok(winLocalTts.steps[2].args.join(' ').includes('modelscope'));
    assert.ok(winLocalTts.steps[2].args.includes('Qwen/Qwen3-TTS-12Hz-1.7B-Base'));
    assert.equal(winLocalTts.steps[3].writeOnly, true);

    // local-tts on Linux with official mirror uses huggingface_hub
    const linuxLocalTts = await resolveInstallPlan('local-tts', 'official', {
      platform: 'linux',
      arch: 'x64',
      hasUv: false,
    });
    assert.ok(Array.isArray(linuxLocalTts.steps) && linuxLocalTts.steps.length === 4);
    assert.equal(linuxLocalTts.steps[0].binary, 'python3');
    assert.ok(linuxLocalTts.steps[2].args.join(' ').includes('huggingface_hub'));

    // local-tts on macOS arm64 keeps mlx-audio
    const macLocalTts = await resolveInstallPlan('local-tts', 'china', {
      platform: 'darwin',
      arch: 'arm64',
      hasUv: true,
    });
    assert.equal(macLocalTts.binary, 'uv');
    assert.ok(macLocalTts.args.includes('mlx-audio[server]'));
  });

  it('writes OpenAI-compatible local-tts server.py and detects installation cleanly', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-local-tts-test-'));
    const prevHome = process.env.COMMUTECAST_HOME;
    process.env.COMMUTECAST_HOME = tmpHome;
    try {
      const beforeDetect = await detectLocalTtsInstallation();
      assert.equal(beforeDetect.installed, false);

      const scriptPath = await writeLocalTtsServerScript();
      const content = await fs.readFile(scriptPath, 'utf8');
      assert.ok(content.includes('/v1/models'));
      assert.ok(content.includes('/v1/audio/speech'));
      assert.ok(content.includes('pcm_s16le'));
      assert.ok(content.includes('x_vector_only_mode'));
      assert.ok(content.includes('silenceremove=start_periods=1'));
      assert.ok(content.includes('loudnorm=I=-18:TP=-1.5:LRA=9'));
      assert.ok(content.includes('Qwen/Qwen3-TTS-12Hz-1.7B-Base'));

      // Model source resolution: fallback 0.6B -> prefer 1.7B -> respect explicit override
      assert.equal(await resolveLocalTtsModelSource(), 'Qwen/Qwen3-TTS-12Hz-1.7B-Base');
      const dir06b = getLocalTtsModelDir('Qwen/Qwen3-TTS-12Hz-0.6B-Base');
      await fs.mkdir(dir06b, { recursive: true });
      await fs.writeFile(path.join(dir06b, 'config.json'), '{}', 'utf8');
      assert.equal(await resolveLocalTtsModelSource('mlx-community/foo'), dir06b);

      const dir17b = getLocalTtsModelDir('Qwen/Qwen3-TTS-12Hz-1.7B-Base');
      await fs.mkdir(dir17b, { recursive: true });
      await fs.writeFile(path.join(dir17b, 'config.json'), '{}', 'utf8');
      assert.equal(await resolveLocalTtsModelSource('mlx-community/foo'), dir17b);
      assert.equal(await resolveLocalTtsModelSource('Qwen/Qwen3-TTS-12Hz-0.6B-Base'), dir06b);

      // Simulate venv python file presence
      const pyPath = getLocalTtsVenvPython();
      await fs.mkdir(path.dirname(pyPath), { recursive: true });
      await fs.writeFile(pyPath, '', 'utf8');

      const afterDetect = await detectLocalTtsInstallation();
      assert.equal(afterDetect.installed, true);
      assert.equal(afterDetect.serverPath, scriptPath);
      assert.equal(afterDetect.pythonPath, pyPath);
    } finally {
      if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
      else process.env.COMMUTECAST_HOME = prevHome;
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });

  it('includes ~/.local/bin and /opt/homebrew/bin in enhanced PATH on macOS/Linux', () => {
    if (process.platform !== 'win32') {
      const enhanced = getEnhancedPath('/usr/bin');
      assert.ok(enhanced.includes('.local/bin'));
      assert.ok(enhanced.includes('/opt/homebrew/bin'));
    }
  });

  it('serves installer plan/status routes and rejects unknown targets with HTTP 400', async () => {
    const { app } = createApp();

    const planRes = await app.request('/api/doctor/install/plan?target=yt-dlp&mirror=official');
    assert.equal(planRes.status, 200);
    const plan = (await planRes.json()) as {
      target: string;
      binary: string;
      commandDisplay: string;
    };
    assert.equal(plan.target, 'yt-dlp');
    assert.ok(plan.commandDisplay.length > 0);

    const badPlanRes = await app.request('/api/doctor/install/plan?target=rm%20-rf');
    assert.equal(badPlanRes.status, 400);

    const badStartRes = await app.request('/api/doctor/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'sh -c id' }),
    });
    assert.equal(badStartRes.status, 400);

    const localTtsPlanRes = await app.request(
      '/api/doctor/install/plan?target=local-tts&mirror=china'
    );
    assert.equal(localTtsPlanRes.status, 200);
    const localTtsPlan = (await localTtsPlanRes.json()) as Record<string, unknown>;
    assert.equal(localTtsPlan.target, 'local-tts');
    assert.equal(localTtsPlan.steps, undefined);

    const statusRes = await app.request('/api/doctor/install/status');
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      activeTask: unknown;
      recentLogs: unknown[];
    };
    assert.equal(statusJson.activeTask, null);
    assert.ok(Array.isArray(statusJson.recentLogs));
  });
});
