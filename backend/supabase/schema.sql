-- ==============================================================================
-- EnviroSense: Supabase PostgreSQL Schema
-- Project: IoT-Based Indoor Environmental Monitoring System Using ESP32
-- ==============================================================================
-- Run this script in the Supabase SQL Editor (Dashboard -> SQL Editor -> New Query)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. Environmental Readings Table
-- Stores validated telemetry from DHT22 (temp/humidity) and BH1750 (light).
-- Unique `sample_id` prevents duplicate records across retries / dual protocols.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.environmental_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sample_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  temperature DOUBLE PRECISION NOT NULL CHECK (temperature >= -40 AND temperature <= 85),
  humidity DOUBLE PRECISION NOT NULL CHECK (humidity >= 0 AND humidity <= 100),
  light_intensity_lux DOUBLE PRECISION NOT NULL CHECK (light_intensity_lux >= 0 AND light_intensity_lux <= 100000),
  protocol TEXT NOT NULL CHECK (protocol IN ('MQTT', 'HTTPS')),
  telemetry_origin TEXT NOT NULL DEFAULT 'unverified' CHECK (telemetry_origin IN ('esp32', 'test', 'unverified')),
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_readings_device_recorded_at
  ON public.environmental_readings (device_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_readings_device_origin_recorded_at
  ON public.environmental_readings (device_id, telemetry_origin, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_readings_recorded_at
  ON public.environmental_readings (recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_readings_protocol
  ON public.environmental_readings (protocol);

-- ------------------------------------------------------------------------------
-- 2. Device Status Table
-- Tracks real-time connectivity, protocol health, and transmission counters.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.device_status (
  device_id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL DEFAULT 'Indoor Environmental Node (ESP32)',
  firmware_version TEXT NOT NULL DEFAULT 'v1.0.0-esp32',
  status TEXT NOT NULL DEFAULT 'Waiting for device data' CHECK (status IN ('Online', 'Offline', 'Waiting for device data')),
  last_successful_transmission TIMESTAMPTZ,
  last_protocol TEXT CHECK (last_protocol IN ('MQTT', 'HTTPS')),
  mqtt_status TEXT NOT NULL DEFAULT 'Disconnected' CHECK (mqtt_status IN ('Connected', 'Disconnected', 'Degraded')),
  mqtt_last_message_at TIMESTAMPTZ,
  https_status TEXT NOT NULL DEFAULT 'Disconnected' CHECK (https_status IN ('Connected', 'Disconnected', 'Degraded')),
  https_last_request_at TIMESTAMPTZ,
  https_last_status_code INTEGER,
  successful_transmissions INTEGER NOT NULL DEFAULT 0 CHECK (successful_transmissions >= 0),
  failed_transmissions INTEGER NOT NULL DEFAULT 0 CHECK (failed_transmissions >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed default ESP32_01 row as Waiting for device data until genuine ESP32 telemetry arrives
INSERT INTO public.device_status (device_id, status, mqtt_status, https_status)
VALUES ('ESP32_01', 'Waiting for device data', 'Disconnected', 'Disconnected')
ON CONFLICT (device_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 3. Transmission & Error Audit Log (Optional diagnostics table)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transmission_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id TEXT,
  protocol TEXT NOT NULL CHECK (protocol IN ('MQTT', 'HTTPS', 'SYSTEM')),
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILED', 'DUPLICATE')),
  sample_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tx_logs_created_at
  ON public.transmission_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tx_logs_sample_id
  ON public.transmission_logs (sample_id)
  WHERE sample_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tx_logs_protocol_outcome
  ON public.transmission_logs (protocol, outcome, created_at DESC);

-- ------------------------------------------------------------------------------
-- 4. Row Level Security (RLS)
-- Lock down direct anon/authenticated PostgREST access; the Express backend
-- uses SUPABASE_SERVICE_ROLE_KEY server-side (which bypasses RLS).
-- ------------------------------------------------------------------------------
ALTER TABLE public.environmental_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transmission_logs ENABLE ROW LEVEL SECURITY;
