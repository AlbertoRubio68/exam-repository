import { InjectionToken, Provider } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

/** Cliente público de Supabase. La service role key nunca se usa en Angular. */
export const AUTH_CLIENT = new InjectionToken<SupabaseClient>('AUTH_CLIENT');

export const supabaseClient = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    detectSessionInUrl: true,
    persistSession: true,
    flowType: 'pkce',
  },
});

/** Registra el cliente singleton para AuthService. */
export function provideAuth(): Provider {
  return { provide: AUTH_CLIENT, useValue: supabaseClient };
}
