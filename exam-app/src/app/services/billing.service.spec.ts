import { TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';
import { BillingService } from './billing.service';

describe('BillingService', () => {
  const session = { user: { id: 'user-1' } } as never;
  let invoke: ReturnType<typeof vi.fn>;
  let from: ReturnType<typeof vi.fn>;
  let auth: { whenReady: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    invoke = vi.fn();
    from = vi.fn();
    auth = { whenReady: vi.fn().mockResolvedValue(session) };

    TestBed.configureTestingModule({
      providers: [
        BillingService,
        {
          provide: AUTH_CLIENT,
          useValue: { functions: { invoke }, from } as unknown as SupabaseClient,
        },
        { provide: AuthService, useValue: auth },
      ],
    });
  });

  it('inicia Checkout con el código público del producto y devuelve la URL', async () => {
    invoke.mockResolvedValue({ data: { sessionId: 'cs_test', url: 'https://checkout.test' }, error: null });
    const service = TestBed.inject(BillingService) as BillingService;

    await expect(service.createCheckoutSession('premium')).resolves.toEqual({
      sessionId: 'cs_test',
      url: 'https://checkout.test',
    });
    expect(invoke).toHaveBeenCalledWith('create-checkout-session', {
      body: { productCode: 'premium' },
    });
  });

  it('propaga el error de Checkout', async () => {
    const error = new Error('Stripe no disponible');
    invoke.mockResolvedValue({ data: null, error });

    await expect(
      (TestBed.inject(BillingService) as BillingService).createCheckoutSession('premium'),
    ).rejects.toThrow('Stripe no disponible');
  });

  it('abre el portal de facturación', async () => {
    invoke.mockResolvedValue({ data: { sessionId: 'bps_test', url: 'https://portal.test' }, error: null });
    const service = TestBed.inject(BillingService) as BillingService;

    await expect(service.createBillingPortalSession()).resolves.toEqual({
      sessionId: 'bps_test',
      url: 'https://portal.test',
    });
    expect(invoke).toHaveBeenCalledWith('create-billing-portal-session', { body: {} });
  });

  it('propaga el error del portal de facturación', async () => {
    const error = new Error('No hi ha cap subscripció');
    invoke.mockResolvedValue({ data: null, error });

    await expect(
      (TestBed.inject(BillingService) as BillingService).createBillingPortalSession(),
    ).rejects.toThrow('No hi ha cap subscripció');
  });

  it('lee y normaliza los entitlements activos del usuario', async () => {
    const query = {
      select: vi.fn(),
      order: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'entitlement-1',
            exam_id: 'exam-1',
            source: 'subscription',
            valid_from: new Date(0).toISOString(),
            valid_until: null,
          },
          {
            id: 'entitlement-2',
            exam_id: 'exam-2',
            source: 'purchase',
            valid_from: new Date(0).toISOString(),
            valid_until: new Date(1).toISOString(),
          },
        ],
        error: null,
      }),
    };
    query.select.mockReturnValue(query);
    from.mockReturnValue(query);

    await expect((TestBed.inject(BillingService) as BillingService).loadActiveEntitlements()).resolves.toEqual([
      {
        id: 'entitlement-1',
        examId: 'exam-1',
        source: 'subscription',
        validFrom: new Date(0).toISOString(),
        validUntil: null,
      },
    ]);
  });

  it('no llama a Supabase si no hay sesión', async () => {
    auth.whenReady.mockResolvedValue(null);

    await expect(
      (TestBed.inject(BillingService) as BillingService).createCheckoutSession('premium'),
    ).rejects.toThrow('Inicia sessió');
    expect(invoke).not.toHaveBeenCalled();
  });
});
