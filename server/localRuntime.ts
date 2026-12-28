import { type ChildProcess, spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { loadConfig } from './config.ts';
import { pingLocalEndpoint, runDoctor } from './doctor.ts';
import { findBinaryInEnhancedPath, getEnhancedEnv } from './envPath.ts';
import {
  detectLocalTtsInstallation,
  getLocalTtsRootDir,
  resolveLocalTtsModelSource,
} from './localTtsScript.ts';
import type {
  DownloadMirror,
  LocalRuntimeBackend,
  LocalRuntimeLogEntry,
  LocalRuntimeRole,
  LocalRuntimeStatusResponse,
  LocalServiceRuntime,
} from './p0p1Types.ts';
import { isChildAlive, safeKillChild } from './urlSecurity.ts';
import { wsHub } from './ws.ts';

const HF_MIRROR_URL = 'https://hf-mirror.com';
const MAX_RUNTIME_LOGS = 120;

interface ManagedSlot {
  child: ChildProcess | null;
  status: 'stopped' | 'starting' | 'running' | 'error';
  mirror?: DownloadMirror;
  startedAt?: number;
  lastError?: string;
  logs: LocalRuntimeLogEntry[];
}

function parsePortFromUrl(rawUrl: string, fallbackPort: number): number {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.port) {
      const n = Number.parseInt(parsed.port, 10);
      if (Number.isFinite(n) && n > 0 && n <= 65535) return n;
    }
  } catch {
    // Fallback
  }
  return fallbackPort;
}

function isMacArm64(): boolean {
  return process.platform === 'darwin' && process.arch === 'arm64';
}

class LocalRuntimeManager {
  private readonly slots: Record<LocalRuntimeRole, ManagedSlot> = {
    asr: { child: null, status: 'stopped', logs: [] },
    tts: { child: null, status: 'stopped', logs: [] },
  };
  private readonly startingRoles = new Set<LocalRuntimeRole>();

  private pushLog(
    role: LocalRuntimeRole,
    stream: LocalRuntimeLogEntry['stream'],
    line: string
  ): void {
    const cleaned = stripVTControlCharacters(line).trimEnd();
    if (!cleaned) return;
    const entry: LocalRuntimeLogEntry = {
      role,
      stream,
      line: cleaned,
      timestamp: Date.now(),
    };
    const slot = this.slots[role];
    slot.logs.push(entry);
    if (slot.logs.length > MAX_RUNTIME_LOGS) {
      slot.logs = slot.logs.slice(-MAX_RUNTIME_LOGS);
    }
    wsHub.emitRuntimeLog(entry);
  }

  private async buildSlotStatus(
    role: LocalRuntimeRole,
    baseUrl: string,
    defaultPort: number
  ): Promise<LocalServiceRuntime> {
    const slot = this.slots[role];
    const port = parsePortFromUrl(baseUrl, defaultPort);
    const ping = await pingLocalEndpoint(baseUrl);
    const managedByApp = isChildAlive(slot.child);

    let status: LocalServiceRuntime['status'] = slot.status;
    if (ping.ok) {
      status = 'running';
      if (managedByApp) slot.status = 'running';
    } else if (!managedByApp) {
      status = slot.status === 'error' ? 'error' : 'stopped';
    }

    return {
      role,
      port,
      baseUrl,
      status,
      managedByApp,
      ...(managedByApp && slot.child?.pid ? { pid: slot.child.pid } : {}),
      ...(slot.mirror ? { mirror: slot.mirror } : {}),
      ...(slot.startedAt ? { startedAt: slot.startedAt } : {}),
      ...(slot.lastError ? { lastError: slot.lastError } : {}),
      recentLogs: [...slot.logs],
    };
  }

  async getStatus(): Promise<LocalRuntimeStatusResponse> {
    const backend: LocalRuntimeBackend = isMacArm64() ? 'mlx-audio' : 'qwen-tts-local';
    const [config, mlxPath, localTts] = await Promise.all([
      loadConfig(),
      isMacArm64() ? findBinaryInEnhancedPath('mlx_audio.server') : Promise.resolve(null),
      isMacArm64()
        ? Promise.resolve({ installed: false, pythonPath: '', serverPath: '' })
        : detectLocalTtsInstallation(),
    ]);

    const [asr, tts] = await Promise.all([
      this.buildSlotStatus('asr', config.asrLocalBaseUrl, 8000),
      this.buildSlotStatus('tts', config.ttsLocalBaseUrl, 8001),
    ]);

    const asrActive = asr.status === 'running' || asr.status === 'starting';
    const ttsActive = tts.status === 'running' || tts.status === 'starting';

    const ttsInstalled = backend === 'mlx-audio' ? mlxPath !== null : localTts.installed;
    const asrInstalled = backend === 'mlx-audio' ? mlxPath !== null : false;
    const binaryPath =
      backend === 'mlx-audio'
        ? mlxPath || undefined
        : localTts.installed
          ? localTts.pythonPath
          : undefined;

    return {
      asr,
      tts,
      bothRunningWarning: asrActive && ttsActive,
      installed: ttsInstalled || asrInstalled,
      ttsInstalled,
      asrInstalled,
      backend,
      platform: process.platform,
      ...(binaryPath ? { binaryPath } : {}),
    };
  }

  private async broadcastStatusAndDoctor(): Promise<LocalRuntimeStatusResponse> {
    const status = await this.getStatus();
    wsHub.emitRuntimeStatus(status);
    const doctorReport = await runDoctor().catch(() => undefined);
    if (doctorReport) wsHub.emitDoctorStatus(doctorReport);
    return status;
  }

  private watchUntilReady(role: LocalRuntimeRole, child: ChildProcess, baseUrl: string): void {
    const slot = this.slots[role];
    const deadline = Date.now() + 90_000;
    const timer = setInterval(async () => {
      if (slot.child !== child || !isChildAlive(child) || slot.status === 'running') {
        clearInterval(timer);
        return;
      }
      if (Date.now() > deadline) {
        clearInterval(timer);
        return;
      }
      const ready = await pingLocalEndpoint(baseUrl);
      if (ready.ok && slot.child === child) {
        clearInterval(timer);
        slot.status = 'running';
        void this.broadcastStatusAndDoctor();
      }
    }, 1500);
    timer.unref?.();
  }

  async startService(
    role: LocalRuntimeRole,
    mirror: DownloadMirror = 'modelscope'
  ): Promise<LocalRuntimeStatusResponse> {
    if (this.startingRoles.has(role)) {
      return this.getStatus();
    }
    this.startingRoles.add(role);
    try {
      const config = await loadConfig();
      const baseUrl = role === 'asr' ? config.asrLocalBaseUrl : config.ttsLocalBaseUrl;
      const port = parsePortFromUrl(baseUrl, role === 'asr' ? 8000 : 8001);
      const slot = this.slots[role];

      const ping = await pingLocalEndpoint(baseUrl);
      if (ping.ok) {
        return this.broadcastStatusAndDoctor();
      }

      let spawnBinary = '';
      let spawnArgs: string[] = [];
      let spawnCwd: string | undefined;
      let envOverrides: Record<string, string> = {
        PYTHONUNBUFFERED: '1',
        ...(mirror === 'hf-mirror' ? { HF_ENDPOINT: HF_MIRROR_URL } : {}),
      };
      let displayCmd = '';
      let serviceName = 'mlx_audio.server';

      if (isMacArm64()) {
        const binaryPath = await findBinaryInEnhancedPath('mlx_audio.server');
        if (!binaryPath) {
          throw new Error(
            '未检测到 mlx_audio.server。请先在上方「启动前环境体检」点击「一键安装」后再启动本地服务。'
          );
        }
        spawnBinary = binaryPath;
        spawnArgs = ['--host', '127.0.0.1', '--port', String(port), '--allowed-origins', '*'];
        displayCmd = `$ mlx_audio.server ${spawnArgs.join(' ')}`;
      } else {
        if (role !== 'tts') {
          throw new Error(
            'Windows / Linux 本机托管目前支持 Qwen3-TTS 本地克隆服务（端口 8001）；语音识别建议使用云端 Gemini 或在端口 8000 独立运行 OpenAI 兼容 ASR 服务。'
          );
        }
        const localTts = await detectLocalTtsInstallation();
        if (!localTts.installed) {
          throw new Error(
            '未检测到 ~/.commutecast/local-tts 环境。请先在上方「启动前环境体检」点击「一键安装」部署 Qwen3-TTS 本地克隆服务。'
          );
        }
        const modelSource = await resolveLocalTtsModelSource(config.ttsLocalModel);
        spawnBinary = localTts.pythonPath;
        spawnArgs = [localTts.serverPath];
        spawnCwd = getLocalTtsRootDir();
        serviceName = 'Qwen3-TTS server.py';
        envOverrides = {
          ...envOverrides,
          LOCAL_TTS_HOST: '127.0.0.1',
          LOCAL_TTS_PORT: String(port),
          LOCAL_TTS_MODEL: modelSource,
        };
        displayCmd = `$ ${localTts.pythonPath} ${localTts.serverPath} (port=${port}, model=${modelSource})`;
      }

      if (isChildAlive(slot.child)) {
        safeKillChild(slot.child, 'SIGTERM');
        slot.child = null;
      }

      slot.status = 'starting';
      slot.mirror = mirror;
      slot.startedAt = Date.now();
      slot.lastError = undefined;
      slot.logs = [];

      this.pushLog(role, 'system', displayCmd);

      // Strict allowlist: ONLY spawns resolved mlx_audio.server or ~/.commutecast/local-tts venv python with shell: false
      const child = spawn(spawnBinary, spawnArgs, {
        shell: false,
        ...(spawnCwd ? { cwd: spawnCwd } : {}),
        env: getEnhancedEnv(envOverrides),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      slot.child = child;

      const attachReader = (stream: NodeJS.ReadableStream | null, kind: 'stdout' | 'stderr') => {
        if (!stream) return;
        let buf = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          const parts = (buf + chunk).split(/\r\n|\n|\r/);
          buf = parts.pop() ?? '';
          for (const line of parts) this.pushLog(role, kind, line);
        });
      };
      attachReader(child.stdout, 'stdout');
      attachReader(child.stderr, 'stderr');

      child.on('error', (err) => {
        if (slot.child !== child) return;
        slot.child = null;
        slot.status = 'error';
        slot.lastError = `启动 ${serviceName} 失败：${err.message}`;
        this.pushLog(role, 'system', slot.lastError);
        void this.broadcastStatusAndDoctor();
      });

      child.on('close', (code) => {
        if (slot.child !== child) return;
        const wasStartingOrRunning = slot.status === 'starting' || slot.status === 'running';
        slot.child = null;
        if (code === 0 || !wasStartingOrRunning) {
          slot.status = 'stopped';
        } else {
          slot.status = 'error';
          slot.lastError = `${serviceName} 已退出（exit code ${code ?? 'unknown'}）`;
          this.pushLog(role, 'system', slot.lastError);
        }
        void this.broadcastStatusAndDoctor();
      });

      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && slot.child === child && isChildAlive(child)) {
        const ready = await pingLocalEndpoint(baseUrl);
        if (ready.ok) {
          slot.status = 'running';
          break;
        }
        await new Promise((r) => setTimeout(r, 350));
      }

      if (slot.status === 'starting' && slot.child === child && isChildAlive(child)) {
        this.watchUntilReady(role, child, baseUrl);
      }

      return this.broadcastStatusAndDoctor();
    } finally {
      this.startingRoles.delete(role);
    }
  }

  async stopService(role: LocalRuntimeRole): Promise<LocalRuntimeStatusResponse> {
    const slot = this.slots[role];
    slot.status = 'stopped';
    slot.lastError = undefined;

    if (isChildAlive(slot.child)) {
      const child = slot.child!;
      slot.child = null;
      this.pushLog(role, 'system', '正在停止本机托管语音服务...');
      safeKillChild(child, 'SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          safeKillChild(child, 'SIGKILL');
          resolve();
        }, 2500);
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    return this.broadcastStatusAndDoctor();
  }

  stopAllSync(): void {
    for (const role of ['asr', 'tts'] as const) {
      safeKillChild(this.slots[role].child, 'SIGTERM');
      this.slots[role].child = null;
    }
  }
}

export const localRuntimeManager = new LocalRuntimeManager();
