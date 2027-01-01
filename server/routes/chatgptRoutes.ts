import { Hono } from 'hono';
import { z } from 'zod';
import { getChatGptAuthStatusSync } from '../chatgptAuthStore.ts';
import {
  getChatGptAuthAttempt,
  removeChatGptAccount,
  selectChatGptAccount,
  signOutChatGptAccount,
  startChatGptOAuth,
} from '../chatgptOAuth.ts';
import { listChatGptModels } from '../chatgptResponses.ts';
import { getPublicConfig, loadConfig, saveConfig } from '../config.ts';

const authStartSchema = z
  .object({
    clientId: z.string().min(1).max(160).optional(),
    forceConsent: z.boolean().optional(),
  })
  .optional();

const accountSelectSchema = z.object({
  clientId: z.string().min(1).max(160),
});

const signOutSchema = z
  .object({
    clientId: z.string().min(1).max(160).optional(),
  })
  .optional();

export function mountChatGptRoutes(app: Hono): void {
  app.get('/api/chatgpt/status', async (c) => {
    const status = getChatGptAuthStatusSync();
    const config = await loadConfig();
    return c.json({
      ...status,
      selectedModel: config.chatgptPlanModel,
    });
  });

  app.get('/api/chatgpt/auth/launch', async (c) => {
    const attemptId = c.req.query('attemptId')?.trim() || undefined;
    const clientId = c.req.query('clientId')?.trim() || undefined;
    const forceConsent = c.req.query('forceConsent') === '1';
    try {
      const started = await startChatGptOAuth({ attemptId, clientId, forceConsent });
      return c.redirect(started.authUrl, 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '启动 ChatGPT 登录失败。';
      return c.text(msg, 500);
    }
  });

  app.post('/api/chatgpt/auth/start', async (c) => {
    const raw = await c.req.json().catch(() => undefined);
    const parsed = authStartSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'ChatGPT 登录参数无效。' }, 400);
    }
    try {
      const started = await startChatGptOAuth(parsed.data);
      return c.json(started);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '启动 ChatGPT 登录失败。' }, 500);
    }
  });

  app.get('/api/chatgpt/auth/attempt/:attemptId', async (c) => {
    const attempt = getChatGptAuthAttempt(c.req.param('attemptId'));
    if (!attempt) {
      return c.json({ error: '未找到对应的授权会话。' }, 404);
    }
    const status = getChatGptAuthStatusSync();
    const config = await getPublicConfig();
    return c.json({ attempt, status, config });
  });

  app.get('/api/chatgpt/models', async (c) => {
    try {
      const models = await listChatGptModels();
      let config = await loadConfig();
      if (!config.chatgptPlanModel.trim() && models.length > 0) {
        config = await saveConfig({ chatgptPlanModel: models[0].slug });
      }
      return c.json({
        models,
        selectedModel: config.chatgptPlanModel,
        config: await getPublicConfig(),
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : '获取 ChatGPT 可用模型失败。' },
        400
      );
    }
  });

  app.post('/api/chatgpt/account/select', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = accountSelectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '缺少要切换的账号标识。' }, 400);
    }
    try {
      const status = await selectChatGptAccount(parsed.data.clientId);
      return c.json({ status, config: await getPublicConfig() });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '切换账号失败。' }, 404);
    }
  });

  app.post('/api/chatgpt/auth/signout', async (c) => {
    const raw = await c.req.json().catch(() => undefined);
    const parsed = signOutSchema.safeParse(raw);
    const { status, remoteRevoked } = await signOutChatGptAccount(
      parsed.success ? parsed.data?.clientId : undefined
    );
    return c.json({
      status,
      remoteRevoked,
      config: await getPublicConfig(),
    });
  });

  app.delete('/api/chatgpt/account/:clientId', async (c) => {
    const clientId = c.req.param('clientId');
    const status = await removeChatGptAccount(clientId);
    return c.json({ status, config: await getPublicConfig() });
  });
}
