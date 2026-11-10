import type { AppEnvironment } from './environment.model';

/** Valores públicos inyectados por el pipeline de producción. */
export const environment: AppEnvironment = {
  production: true,
  supabaseUrl: 'https://hcokbmzuorrcbgvuohtm.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhjb2tibXp1b3JyY2JndnVvaHRtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQyMzIxMjQsImV4cCI6MjEwOTgwODEyNH0.xc_yhfEdZQVqDyM5qy-GvxtUVDnIKCbXyJGzD1G1H7k',
};
