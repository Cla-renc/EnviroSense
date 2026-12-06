import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

let supabaseInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!env.isSupabaseConfigured) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env'
    );
  }

  if (!supabaseInstance) {
    supabaseInstance = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }

  return supabaseInstance;
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  configured: boolean;
  error?: string;
}> {
  if (!env.isSupabaseConfigured) {
    return {
      ok: false,
      configured: false,
      error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.',
    };
  }

  try {
    const client = getSupabaseClient();
    const { error } = await client.from('device_status').select('device_id').limit(1);
    if (error) {
      return { ok: false, configured: true, error: error.message };
    }
    return { ok: true, configured: true };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unknown database error',
    };
  }
}
