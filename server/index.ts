import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { cleanupJobCache, ensureAppDirs, loadConfig } from './config.ts';
import { runDoctor } from './doctor.ts';
import { localRuntimeManager } from './localRuntime.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function readPackageVersion(): Promise<string> {
  try {
    const raw = await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version || '2.0.0';
  } catch {
    return '2.0.0';
  }
}

export interface StartServerOptions {
  host?: string;
  port?: number;
  prod?: boolean;
  runPreflightDoctor?: boolean;
}

export async function startStudioServer(options: StartServerOptions = {}): Promise<{
  server: http.Server;
  host: string;
  port: number;
  close: () => Promise<void>;
}> {
  const config = await loadConfig();
  const host = options.host || process.env.HOST || config.host || '127.0.0.1';
  const port = options.port || Number(process.env.PORT) || config.port || 3000;
  const prod = options.prod ?? process.env.NODE_ENV === 'production';
  const version = await readPackageVersion();

  await ensureAppDirs(config.outputDir);

  // Auto-clean cached jobs older than configured retention (default 7 days)
  cleanupJobCache(config.cacheRetentionDays).catch(() => {
    // Non-fatal background cache cleanup
  });

  // Pre-flight doctor warning when local ASR/TTS mode is enabled
  if (
    options.runPreflightDoctor !== false &&
    (config.asrMode === 'local' || config.ttsMode === 'local')
  ) {
    const report = await runDoctor();
    const problems = report.checks.filter((c) => c.status === 'error' || c.status === 'missing');
    if (problems.length > 0) {
      console.warn('[CommuteCast Doctor] 检测到本地依赖或服务存在缺项：');
      for (const item of problems) {
        console.warn(`  - [${item.status.toUpperCase()}] ${item.label}: ${item.detail}`);
      }
    }
  }

  const { app, injectWebSocket } = createApp({ host, port, version });

  let server: http.Server;
  let closeVite: (() => Promise<void>) | null = null;

  if (!prod) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: ROOT_DIR,
      server: { middlewareMode: true },
      appType: 'spa',
    });
    closeVite = () => vite.close();

    const honoListener = getRequestListener(app.fetch);
    server = http.createServer((req, res) => {
      const url = req.url || '/';
      if (url.startsWith('/api/') || url === '/api' || url === '/ws' || url.startsWith('/ws?')) {
        void honoListener(req, res);
        return;
      }
      vite.middlewares(req, res, () => {
        void honoListener(req, res);
      });
    });
  } else {
    const distRelative = path.relative(process.cwd(), path.join(ROOT_DIR, 'dist')) || 'dist';
    app.use('/*', serveStatic({ root: distRelative }));
    app.get('*', async (c) => {
      try {
        const indexHtml = await fs.readFile(path.join(ROOT_DIR, 'dist', 'index.html'), 'utf8');
        return c.html(indexHtml);
      } catch {
        return c.text('Frontend build not found. Run `pnpm build` first.', 404);
      }
    });
    server = http.createServer(getRequestListener(app.fetch));
  }

  injectWebSocket(server);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  console.log(
    `CommuteCast Studio (${prod ? 'production' : 'dev'}) listening on http://${host}:${port}`
  );

  const handleShutdownSignal = () => {
    localRuntimeManager.stopAllSync();
  };
  process.once('exit', handleShutdownSignal);
  process.once('SIGINT', () => {
    handleShutdownSignal();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    handleShutdownSignal();
    process.exit(0);
  });

  return {
    server,
    host,
    port,
    close: async () => {
      localRuntimeManager.stopAllSync();
      if (closeVite) {
        await closeVite();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  startStudioServer().catch((err) => {
    console.error('Failed to start CommuteCast Studio server:', err);
    process.exit(1);
  });
}
