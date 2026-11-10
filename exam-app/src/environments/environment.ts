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
  supabaseUrl: 'https://hcokbmzuorrcbgvuohtm.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhjb2tibXp1b3JyY2JndnVvaHRtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQyMzIxMjQsImV4cCI6MjEwOTgwODEyNH0.xc_yhfEdZQVqDyM5qy-GvxtUVDnIKCbXyJGzD1G1H7k',
};
