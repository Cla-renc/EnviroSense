-- ==============================================================================
-- EnviroSense Migration 001: Separate Test Records from Genuine ESP32 Telemetry
-- Safe, non-destructive migration (preserves all existing rows in Supabase).
-- Run this in Supabase Dashboard -> SQL Editor -> New Query.
-- ==============================================================================

-- 1. Add telemetry_origin column to environmental_readings
ALTER TABLE public.environmental_readings
  ADD COLUMN IF NOT EXISTS telemetry_origin TEXT NOT NULL DEFAULT 'esp32'
  CHECK (telemetry_origin IN ('esp32', 'test'));

-- 2. Tag existing software-generated test records without deleting them
UPDATE public.environmental_readings
SET telemetry_origin = 'test'
WHERE sample_id LIKE 'TEST_%'
  AND telemetry_origin <> 'test';

-- 3. Add composite index for fast Live dashboard queries
CREATE INDEX IF NOT EXISTS idx_readings_device_origin_recorded_at
  ON public.environmental_readings (device_id, telemetry_origin, recorded_at DESC);

-- 4. Allow 'Waiting for device data' in device_status.status
ALTER TABLE public.device_status
  DROP CONSTRAINT IF EXISTS device_status_status_check;

ALTER TABLE public.device_status
  ADD CONSTRAINT device_status_status_check
  CHECK (status IN ('Online', 'Offline', 'Waiting for device data'));

-- 5. Reset ESP32_01 status if only test records exist (no genuine 'esp32' readings)
UPDATE public.device_status ds
SET
  status = 'Waiting for device data',
  last_successful_transmission = NULL,
  last_protocol = NULL
WHERE ds.device_id = 'ESP32_01'
  AND NOT EXISTS (
    SELECT 1
    FROM public.environmental_readings er
    WHERE er.device_id = ds.device_id
      AND er.telemetry_origin = 'esp32'
      AND er.sample_id NOT LIKE 'TEST_%'
  );
