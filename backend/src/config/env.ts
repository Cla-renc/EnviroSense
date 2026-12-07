import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  DEVICE_OFFLINE_THRESHOLD_SEC: z.coerce.number().int().min(10).default(120),
  ESP32_INGEST_TOKEN: z.string().optional().default(''),

  SUPABASE_URL: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),

  MQTT_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  MQTT_BROKER_URL: z.string().default('mqtt://localhost:1883'),
  MQTT_USERNAME: z.string().optional().default(''),
  MQTT_PASSWORD: z.string().optional().default(''),
  MQTT_TOPIC: z.string().default('indoor/room01/environment'),
  MQTT_CLIENT_ID: z.string().default('envirosense-backend-subscriber'),
  MQTT_QOS: z.coerce.number().int().min(0).max(2).default(1),
});

const parsed = envSchema.parse(process.env);

function normalizeSupabaseUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl.replace(/\/+$/, '');
  }
}

const normalizedSupabaseUrl = normalizeSupabaseUrl(parsed.SUPABASE_URL);

export const env = {
  ...parsed,
  SUPABASE_URL: normalizedSupabaseUrl,
  corsOrigins: parsed.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  isSupabaseConfigured:
    Boolean(normalizedSupabaseUrl) &&
    Boolean(parsed.SUPABASE_SERVICE_ROLE_KEY) &&
    !normalizedSupabaseUrl.includes('your-project-ref'),
};
