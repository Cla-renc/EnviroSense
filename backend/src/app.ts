import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import type { checkDatabaseHealth } from './db/supabaseClient.js';
import type { MqttRuntimeState } from './mqtt/mqttSubscriber.js';
import type { TelemetryRepository } from './repositories/telemetryRepository.js';
import { createApiRouter } from './routes/apiRoutes.js';

interface CreateAppOptions {
  repository: TelemetryRepository;
  getMqttState: () => MqttRuntimeState;
  checkDbHealth?: typeof checkDatabaseHealth;
}

export function createApp({ repository, getMqttState, checkDbHealth }: CreateAppOptions) {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no Origin header (e.g., ESP32 HTTPS client, curl, Postman)
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.corsOrigins.includes(origin) || env.corsOrigins.includes('*')) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(express.json({ limit: '64kb' }));

  app.use(
    '/api',
    createApiRouter({
      repository,
      getMqttState,
      checkDbHealth,
    })
  );

  // Handle malformed JSON bodies cleanly
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }
    if (err instanceof Error && err.message.includes('not allowed by CORS')) {
      res.status(403).json({ error: err.message });
      return;
    }
    next(err);
  });

  return app;
}
