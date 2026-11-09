import type { AppEnvironment } from './environment.model';

/** Valores públicos inyectados por el pipeline de producción. */
export const environment: AppEnvironment = {
  production: true,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseAnonKey: 'your-anon-key',
};
