import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AuthService } from '../../services/auth.service';
import { BillingService } from '../../services/billing.service';
import { BillingComponent } from './billing';

describe('BillingComponent', () => {
  let fixture: ComponentFixture<BillingComponent>;
  let element: HTMLElement;
  let billing: {
    createCheckoutSession: ReturnType<typeof vi.fn>;
    createBillingPortalSession: ReturnType<typeof vi.fn>;
    loadActiveEntitlements: ReturnType<typeof vi.fn>;
  };
  let auth: { session: ReturnType<typeof signal>; whenReady: ReturnType<typeof vi.fn> };

  async function createComponent(session: unknown = null): Promise<void> {
    auth = {
      session: signal(session),
      whenReady: vi.fn().mockResolvedValue(session),
    };
    billing = {
      createCheckoutSession: vi.fn().mockResolvedValue({ url: 'https://checkout.test' }),
      createBillingPortalSession: vi.fn().mockResolvedValue({ url: 'https://portal.test' }),
      loadActiveEntitlements: vi.fn().mockResolvedValue([
        {
          id: 'entitlement-1',
          examId: 'premium-exam',
          source: 'subscription',
          validFrom: new Date(0).toISOString(),
          validUntil: null,
        },
      ]),
    };

    await TestBed.configureTestingModule({
      imports: [BillingComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: BillingService, useValue: billing },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(BillingComponent);
    element = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  it('ofrece iniciar sesión a visitantes y no consulta suscripción', async () => {
    await createComponent();

    expect(element.textContent).toContain('Inicia sessió per comprar un pla');
    expect(element.querySelector('a[routerlink="/auth/login"]')).not.toBeNull();
    expect(billing.loadActiveEntitlements).not.toHaveBeenCalled();
  });

  it('muestra el acceso activo y permite solicitar Checkout', async () => {
    await createComponent({ user: { id: 'user-1' } });

    expect(element.textContent).toContain('Accés actiu');
    const checkout = element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]');
    expect(checkout?.disabled).toBe(false);
    vi.spyOn(window, 'open').mockImplementation(() => null);
    checkout?.click();
    await fixture.whenStable();

    expect(billing.createCheckoutSession).toHaveBeenCalledWith('premium');
  });

  it('muestra el error de Checkout y permite reintentarlo', async () => {
    await createComponent({ user: { id: 'user-1' } });
    billing.createCheckoutSession.mockRejectedValue(new Error('Checkout no disponible'));

    element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Checkout no disponible');
    expect(element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]')?.disabled).toBe(
      false,
    );
  });

  it('muestra el error del portal y conserva el estado accionable', async () => {
    await createComponent({ user: { id: 'user-1' } });
    billing.createBillingPortalSession.mockRejectedValue(new Error('No hi ha cap subscripció'));

    element.querySelector<HTMLButtonElement>('[data-testid="portal-button"]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('No hi ha cap subscripció');
    expect(element.querySelector<HTMLButtonElement>('[data-testid="portal-button"]')?.disabled).toBe(
      false,
    );
  });
});
