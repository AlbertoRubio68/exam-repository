import type { AppEnvironment } from './environment.model';

/**
 * La anon key de Supabase es pública y se puede incluir en el bundle. Nunca
 * añadas aquí la service role key ni otros secretos de servidor.
 *
 * Sustituye estos valores por los del proyecto de desarrollo sin versionarlos,
 * o usa el mecanismo de configuración de CI antes de crear el bundle.
 */
export const environment: AppEnvironment = {
  production: false,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseAnonKey: 'your-anon-key',
};
