import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';
import { BillingService, BillingServiceError } from './billing.service';

function buildClient() {
  return {
    functions: {
      invoke: vi.fn(),
    },
  } as unknown as SupabaseClient;
}

function buildAuthService(authenticated = true) {
  return {
    session: signal(authenticated ? { user: { id: 'user-1' } } : null),
    whenReady: vi.fn(async () => null),
  } as unknown as AuthService;
}

describe('BillingService', () => {
  let service: BillingService;
  let client: SupabaseClient & { functions: { invoke: ReturnType<typeof vi.fn> } };
  let auth: AuthService;

  beforeEach(() => {
    client = buildClient() as SupabaseClient & {
      functions: { invoke: ReturnType<typeof vi.fn> };
    };
    auth = buildAuthService();
    TestBed.configureTestingModule({
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        { provide: AuthService, useValue: auth },
      ],
    });
    service = TestBed.inject(BillingService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('inicia Checkout con el código de producto y devuelve su URL', async () => {
    client.functions.invoke.mockResolvedValue({
      data: { sessionId: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/test' },
      error: null,
    });

    await expect(service.createCheckoutSession('exam-basic')).resolves.toBe(
      'https://checkout.stripe.com/c/pay/test',
    );
    expect(client.functions.invoke).toHaveBeenCalledWith('create-checkout-session', {
      body: { productCode: 'exam-basic' },
    });
    expect(auth.whenReady).toHaveBeenCalledOnce();
  });

  it('inicia el portal de facturación sin duplicar datos de autenticación', async () => {
    client.functions.invoke.mockResolvedValue({
      data: { sessionId: 'bps_test_123', url: 'https://billing.stripe.com/p/session/test' },
      error: null,
    });

    await expect(service.createBillingPortalSession()).resolves.toBe(
      'https://billing.stripe.com/p/session/test',
    );
    expect(client.functions.invoke).toHaveBeenCalledWith('create-billing-portal-session');
  });

  it('no invoca funciones protegidas si no existe una sesión activa', async () => {
    auth = buildAuthService(false);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        { provide: AuthService, useValue: auth },
      ],
    });
    service = TestBed.inject(BillingService);

    await expect(service.createCheckoutSession('exam-basic')).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });

  it('normaliza un fallo al comprobar la sesión y no invoca Supabase', async () => {
    const whenReady = vi.fn().mockRejectedValue(new Error('Sesión no disponible'));
    auth = {
      session: signal({ user: { id: 'user-1' } }),
      whenReady,
    } as unknown as AuthService;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        { provide: AuthService, useValue: auth },
      ],
    });
    service = TestBed.inject(BillingService);

    await expect(service.createCheckoutSession('exam-basic')).rejects.toMatchObject({
      code: 'AUTHENTICATION_ERROR',
      message: 'No se ha podido comprobar la sesión activa.',
    });
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });

  it('convierte una excepción de Supabase en un error de Checkout controlable', async () => {
    client.functions.invoke.mockRejectedValueOnce(new Error('Red no disponible'));

    await expect(service.createCheckoutSession('exam-basic')).rejects.toMatchObject({
      code: 'FUNCTION_ERROR',
      message: 'Red no disponible',
    });
  });

  it('propaga el error del portal sin llamar a Checkout', async () => {
    client.functions.invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'No existe una suscripción.', status: 404 },
    });

    await expect(service.createBillingPortalSession()).rejects.toMatchObject({
      code: 'FUNCTION_ERROR',
      status: 404,
      message: 'No existe una suscripción.',
    });
    expect(client.functions.invoke).toHaveBeenCalledWith('create-billing-portal-session');
  });

  it('rechaza una respuesta vacía de Checkout', async () => {
    client.functions.invoke.mockResolvedValue({ data: null, error: null });

    await expect(service.createCheckoutSession('exam-basic')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('propaga los errores de la Edge Function como errores controlables', async () => {
    client.functions.invoke.mockResolvedValue({
      data: null,
      error: { message: 'Producto no disponible.', context: { status: 404 } },
    });

    await expect(service.createCheckoutSession('missing-product')).rejects.toMatchObject({
      code: 'FUNCTION_ERROR',
      status: 404,
      message: 'Producto no disponible.',
    });
  });

  it('rechaza respuestas sin una URL HTTPS válida', async () => {
    client.functions.invoke.mockResolvedValue({ data: { url: 'http://insecure.example.test' }, error: null });

    await expect(service.createCheckoutSession('exam-basic')).rejects.toEqual(
      expect.objectContaining<Partial<BillingServiceError>>({ code: 'INVALID_RESPONSE' }),
    );
  });
});
