import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEnvironment, resolveConfig, writeEnvironment } from './configure-environment.mjs';

const validEnv = {
  SUPABASE_URL_PROD: 'https://prod-ref.supabase.co',
  SUPABASE_ANON_KEY_PROD: 'public-prod-anon-key',
  SUPABASE_URL_DEV: 'https://dev-ref.supabase.co',
  SUPABASE_ANON_KEY_DEV: 'public-dev-anon-key',
};

test('resuelve credenciales separadas para producción y desarrollo', () => {
  assert.deepEqual(resolveConfig('production', validEnv), {
    production: true,
    supabaseUrl: 'https://prod-ref.supabase.co',
    supabaseAnonKey: 'public-prod-anon-key',
  });
  assert.deepEqual(resolveConfig('development', validEnv), {
    production: false,
    supabaseUrl: 'https://dev-ref.supabase.co',
    supabaseAnonKey: 'public-dev-anon-key',
  });
});

test('exige variables específicas para evitar mezclar entornos', () => {
  assert.throws(
    () =>
      resolveConfig('production', {
        SUPABASE_URL: 'https://local-ref.supabase.co',
        SUPABASE_ANON_KEY: 'public-local-anon-key',
      }),
    /SUPABASE_URL_PROD/,
  );
});

test('rechaza placeholders, URLs inseguras y claves de servidor', () => {
  assert.throws(
    () =>
      resolveConfig('production', {
        SUPABASE_URL_PROD: 'https://your-project.supabase.co',
        SUPABASE_ANON_KEY_PROD: 'your-anon-key',
      }),
    /placeholder/,
  );
  assert.throws(
    () =>
      resolveConfig('production', {
        SUPABASE_URL_PROD: 'http://prod-ref.supabase.co',
        SUPABASE_ANON_KEY_PROD: 'public-prod-anon-key',
      }),
    /HTTPS/,
  );
  assert.throws(
    () =>
      resolveConfig('production', {
        SUPABASE_URL_PROD: 'https://prod-ref.supabase.co',
        SUPABASE_ANON_KEY_PROD:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature',
      }),
    /clave de servidor/,
  );
  assert.throws(
    () =>
      resolveConfig('production', {
        SUPABASE_URL_PROD: 'https://prod-ref.supabase.co',
        SUPABASE_ANON_KEY_PROD:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic3VwYWJhc2VfYWRtaW4ifQ.signature',
      }),
    /clave de servidor/,
  );
});

test('genera un módulo Angular únicamente con la configuración pública', () => {
  const source = renderEnvironment({
    production: true,
    supabaseUrl: 'https://prod-ref.supabase.co',
    supabaseAnonKey: 'public-prod-anon-key',
  });

  assert.match(source, /production: true/);
  assert.match(source, /supabaseUrl: "https:\/\/prod-ref\.supabase\.co"/);
  assert.doesNotMatch(source, /service_role|STRIPE_SECRET_KEY/);
});

test('escribe los módulos generados separados de los entornos versionados', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-environment-'));
  try {
    const developmentPath = writeEnvironment('development', validEnv, outputDir);
    const productionPath = writeEnvironment('production', validEnv, outputDir);

    assert.equal(path.basename(developmentPath), 'environment.ts');
    assert.equal(path.basename(productionPath), 'environment.prod.ts');
    assert.match(fs.readFileSync(developmentPath, 'utf8'), /production: false/);
    assert.match(fs.readFileSync(productionPath, 'utf8'), /production: true/);
    assert.match(fs.readFileSync(productionPath, 'utf8'), /\.\.\/environment\.model/);
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});
