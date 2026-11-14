import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AuthService } from '../../services/auth.service';
import { BillingService } from '../../services/billing.service';
import { BillingComponent } from './billing';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('BillingComponent', () => {
  let fixture: ComponentFixture<BillingComponent>;
  let element: HTMLElement;
  let billing: {
    createCheckoutSession: ReturnType<typeof vi.fn>;
    createBillingPortalSession: ReturnType<typeof vi.fn>;
    loadActiveEntitlements: ReturnType<typeof vi.fn>;
  };

  async function createComponent(
    session: unknown = null,
    routeData: Record<string, unknown> = {},
    activeEntitlements: readonly unknown[] = [],
  ): Promise<void> {
    const auth = {
      session: signal(session),
      whenReady: vi.fn().mockResolvedValue(session),
    };
    billing = {
      createCheckoutSession: vi.fn().mockResolvedValue('https://checkout.test/session'),
      createBillingPortalSession: vi.fn().mockResolvedValue('https://portal.test/session'),
      loadActiveEntitlements: vi.fn().mockResolvedValue(activeEntitlements),
    };

    await TestBed.configureTestingModule({
      imports: [BillingComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: BillingService, useValue: billing },
        { provide: ActivatedRoute, useValue: { snapshot: { data: routeData } } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(BillingComponent);
    element = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await fixture.whenStable();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('muestra el precio Premium aprobado por Stripe Test', async () => {
    await createComponent();

    const price = element.querySelector<HTMLElement>('.price');

    expect(price?.textContent?.trim()).toBe('30,00 € / mes');
    expect(price?.getAttribute('aria-label')).toBe('Preu del pla: 30,00 € / mes');
  });

  it('presenta un estado claro a visitantes y no llama a operaciones protegidas', async () => {
    await createComponent();

    expect(element.textContent).toContain('Inicia sessió per comprar un pla');
    expect(element.textContent).toContain('Inicia sessió per consultar el teu accés');
    expect(element.querySelector('a[routerlink="/auth/login"]')).not.toBeNull();
    expect(billing.createCheckoutSession).not.toHaveBeenCalled();
    expect(billing.createBillingPortalSession).not.toHaveBeenCalled();
    expect(billing.loadActiveEntitlements).not.toHaveBeenCalled();
  });

  it('oculta Checkout cuando el usuario tiene un entitlement activo', async () => {
    await createComponent({ user: { id: 'user-1' } }, {}, [{ id: 'entitlement-1', examId: 'premium' }]);

    expect(billing.loadActiveEntitlements).toHaveBeenCalledOnce();
    expect(element.querySelector('[data-testid="checkout-button"]')).toBeNull();
    expect(element.textContent).toContain('Accés actiu');
  });

  it('mantiene visible Checkout cuando el usuario no tiene entitlements activos', async () => {
    await createComponent({ user: { id: 'user-1' } });

    expect(billing.loadActiveEntitlements).toHaveBeenCalledOnce();
    expect(element.querySelector('[data-testid="checkout-button"]')).not.toBeNull();
  });

  it('redirige a Checkout, muestra la carga y bloquea envíos duplicados', async () => {
    await createComponent({ user: { id: 'user-1' } });
    const checkout = element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const pending = deferred<string>();
    billing.createCheckoutSession.mockReturnValueOnce(pending.promise);

    checkout?.click();
    checkout?.click();
    fixture.detectChanges();

    expect(billing.createCheckoutSession).toHaveBeenCalledTimes(1);
    expect(checkout?.disabled).toBe(true);
    expect(element.textContent).toContain('Obrint Checkout…');
    expect(element.querySelector<HTMLButtonElement>('[data-testid="portal-button"]')?.disabled).toBe(true);

    pending.resolve('https://checkout.test/pending-session');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(billing.createCheckoutSession).toHaveBeenCalledWith('premium');
    expect(open).toHaveBeenCalledWith('https://checkout.test/pending-session', '_self');
    expect(checkout?.disabled).toBe(false);
  });

  it('redirige al portal, muestra la carga y bloquea Checkout mientras carga', async () => {
    await createComponent({ user: { id: 'user-1' } });
    const portal = element.querySelector<HTMLButtonElement>('[data-testid="portal-button"]');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const pending = deferred<string>();
    billing.createBillingPortalSession.mockReturnValueOnce(pending.promise);

    portal?.click();
    portal?.click();
    fixture.detectChanges();

    expect(billing.createBillingPortalSession).toHaveBeenCalledTimes(1);
    expect(portal?.disabled).toBe(true);
    expect(element.textContent).toContain('Obrint el portal…');
    expect(element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]')?.disabled).toBe(true);

    pending.resolve('https://portal.test/pending-session');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(open).toHaveBeenCalledWith('https://portal.test/pending-session', '_self');
    expect(portal?.disabled).toBe(false);
  });

  it('muestra el error de Checkout y deja la acción disponible para reintentar', async () => {
    await createComponent({ user: { id: 'user-1' } });
    billing.createCheckoutSession.mockRejectedValueOnce(new Error('Checkout no disponible'));

    element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Checkout no disponible');
    expect(element.querySelector<HTMLButtonElement>('[data-testid="checkout-button"]')?.disabled).toBe(
      false,
    );
  });

  it('redirige al portal y muestra los errores del portal', async () => {
    await createComponent({ user: { id: 'user-1' } });
    const portal = element.querySelector<HTMLButtonElement>('[data-testid="portal-button"]');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    portal?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(billing.createBillingPortalSession).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith('https://portal.test/session', '_self');

    billing.createBillingPortalSession.mockRejectedValueOnce(new Error('Portal no disponible'));
    portal?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Portal no disponible');
    expect(portal?.disabled).toBe(false);
  });

  it('renderiza el estado de acceso confirmado por servidor sin concederlo desde el cliente', async () => {
    await createComponent({ user: { id: 'user-1' } });

    expect(element.textContent).toContain('L’accés s’actualitzarà quan el servidor confirme el pagament');
    expect(element.textContent).not.toContain('Accés actiu');
    expect(billing.createCheckoutSession).not.toHaveBeenCalled();
    expect(billing.createBillingPortalSession).not.toHaveBeenCalled();
  });

  it('muestra el retorno de Checkout sin conceder acceso desde el cliente', async () => {
    await createComponent({ user: { id: 'user-1' } }, { billingStatus: 'success' });

    expect(element.textContent).toContain('Hem tornat de Checkout');
    expect(element.textContent).toContain('servidor confirmarà el pagament');
    expect(element.textContent).not.toContain('Accés actiu');
  });

  it('informa cuando el visitante cancela Checkout', async () => {
    await createComponent({ user: { id: 'user-1' } }, { billingStatus: 'cancel' });

    expect(element.textContent).toContain('No s’ha completat el pagament');
  });
});
