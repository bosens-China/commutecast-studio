import type { Hono } from 'hono';
import { mountDoctorInstallRoutes } from './doctorInstallRoutes.ts';
import { mountEpisodeRoutes } from './episodeRoutes.ts';
import { mountQueueRoutes } from './queueRoutes.ts';
import { mountVoiceRoutes } from './voiceRoutes.ts';

export function mountPhase2Routes(app: Hono): void {
  mountVoiceRoutes(app);
  mountEpisodeRoutes(app);
  mountQueueRoutes(app);
  mountDoctorInstallRoutes(app);
}
