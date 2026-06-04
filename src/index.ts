import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { authRoutes } from './auth/routes.js';
import { classRoutes } from './classes/routes.js';
import { env } from './lib/env.js';
import type { AppEnv } from './lib/types.js';
import { quizRoutes } from './quizzes/routes.js';

const app = new Hono<AppEnv>();

app.use('*', logger());
// React Native (native) ignores CORS, but Expo web (`pnpm web`) needs it.
app.use('*', cors());

app.get('/health', (c) => c.json({ ok: true }));

const routes = app
  .route('/auth', authRoutes)
  .route('/classes', classRoutes)
  .route('/quizzes', quizRoutes);

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status);
  }
  console.error(err);
  return c.json({ error: 'Internal server error' }, 500);
});

// Export the route type for a future end-to-end typed client (Hono RPC).
export type AppType = typeof routes;

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`DojoLite API listening on http://localhost:${info.port}`);
});
