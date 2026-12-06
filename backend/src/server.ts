import { createApp } from './app.js';
import { env } from './config/env.js';
import { MqttSubscriberService } from './mqtt/mqttSubscriber.js';
import { SupabaseTelemetryRepository } from './repositories/telemetryRepository.js';

const repository = new SupabaseTelemetryRepository();
const mqttSubscriber = new MqttSubscriberService(repository);

const app = createApp({
  repository,
  getMqttState: () => mqttSubscriber.getState(),
});

const server = app.listen(env.PORT, () => {
  console.log('============================================================');
  console.log(`EnviroSense Cloud Backend running on http://localhost:${env.PORT}`);
  console.log(`Supabase configured: ${env.isSupabaseConfigured ? 'Yes' : 'No (check backend/.env)'}`);
  console.log(`MQTT enabled: ${env.MQTT_ENABLED}`);
  console.log('============================================================');
  mqttSubscriber.start();
});

async function shutdown(signal: string) {
  console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
  await mqttSubscriber.stop();
  server.close(() => {
    console.log('[Server] HTTP server closed.');
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
