import type { Hono } from 'hono';
import { dependencyInstaller, InstallConflictError } from '../installer.ts';
import {
  InstallValidationError,
  parseInstallMirror,
  parseInstallTarget,
  resolveInstallPlan,
} from '../installPlans.ts';

export function mountDoctorInstallRoutes(app: Hono): void {
  app.get('/api/doctor/install/plan', async (c) => {
    try {
      const {
        envOverrides: _ignored,
        steps: _steps,
        ...plan
      } = await resolveInstallPlan(
        parseInstallTarget(c.req.query('target')),
        parseInstallMirror(c.req.query('mirror'))
      );
      return c.json(plan);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '生成安装计划失败' }, 400);
    }
  });

  app.get('/api/doctor/install/status', (c) => c.json(dependencyInstaller.getStatus()));

  app.post('/api/doctor/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { target?: string; mirror?: string };
    try {
      return c.json(
        await dependencyInstaller.startInstall(
          parseInstallTarget(body.target),
          parseInstallMirror(body.mirror)
        ),
        202
      );
    } catch (err) {
      if (err instanceof InstallValidationError) return c.json({ error: err.message }, 400);
      if (err instanceof InstallConflictError) return c.json({ error: err.message }, 409);
      return c.json({ error: err instanceof Error ? err.message : '启动依赖安装失败' }, 500);
    }
  });

  app.post('/api/doctor/install/cancel', (c) => c.json(dependencyInstaller.cancelInstall()));
}
