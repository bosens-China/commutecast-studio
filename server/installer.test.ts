import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from './app.ts';
import { getEnhancedPath } from './envPath.ts';
import {
  InstallValidationError,
  parseInstallMirror,
  parseInstallTarget,
  resolveInstallPlan,
} from './installPlans.ts';

describe('Transparent Allowlisted Dependency Installer', () => {
  it('enforces strict allowlist for install targets and mirrors', () => {
    assert.equal(parseInstallTarget('yt-dlp'), 'yt-dlp');
    assert.equal(parseInstallTarget('ffmpeg'), 'ffmpeg');
    assert.equal(parseInstallTarget('mlx-audio'), 'mlx-audio');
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
