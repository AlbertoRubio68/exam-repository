import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { BillingService, type ActiveEntitlement } from '../../services/billing.service';

/** Información comercial pública; el precio y la autorización efectiva se resuelven en el servidor. */
const BILLING_PRODUCT = {
  code: 'premium',
  name: 'Pla Premium',
  price: '30,00 € / mes',
  benefits: [
    'Accés als exàmens premium disponibles',
    'Progrés i intents associats al teu compte',
    'Gestió segura de la subscripció des del portal de Stripe',
  ],
} as const;

type CheckoutStatus = 'success' | 'cancel' | null;

/** Apartat de plans, Checkout i gestió de la subscripció. */
@Component({
  selector: 'app-billing',
  imports: [MatButtonModule, MatCardModule, MatIconModule, RouterLink],
  templateUrl: './billing.html',
  styleUrl: './billing.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingComponent {
  private readonly auth = inject(AuthService);
  private readonly billing = inject(BillingService);
  private readonly route = inject(ActivatedRoute);

  readonly product = BILLING_PRODUCT;
  readonly authenticated = computed(() => Boolean(this.auth.session()));
  readonly activeEntitlements = signal<readonly ActiveEntitlement[]>([]);
  readonly hasActiveEntitlement = computed(() => this.activeEntitlements().length > 0);
  readonly entitlementsLoading = signal(false);
  readonly checkoutLoading = signal(false);
  readonly portalLoading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly statusMessage = signal<string | null>(null);
  readonly checkoutStatus = signal<CheckoutStatus>(this.readCheckoutStatus());

  constructor() {
    void this.initialize();
  }

  /** Inicia Checkout solo para una sesión autenticada y evita peticiones duplicadas. */
  async startCheckout(): Promise<void> {
    if (!this.authenticated() || this.checkoutLoading() || this.portalLoading()) return;

    this.resetOperationMessages();
    this.checkoutLoading.set(true);
    try {
      const url = await this.billing.createCheckoutSession(this.product.code);
      this.redirectTo(url);
    } catch (error) {
      this.showError(error);
    } finally {
      this.checkoutLoading.set(false);
    }
  }

  /** Abre el portal solo para una sesión autenticada y evita operaciones simultáneas. */
  async openBillingPortal(): Promise<void> {
    if (!this.authenticated() || this.portalLoading() || this.checkoutLoading()) return;

    this.resetOperationMessages();
    this.portalLoading.set(true);
    try {
      const url = await this.billing.createBillingPortalSession();
      this.redirectTo(url);
    } catch (error) {
      this.showError(error);
    } finally {
      this.portalLoading.set(false);
    }
  }

  private async initialize(): Promise<void> {
    const session = await this.auth.whenReady();
    if (!session) return;

    this.entitlementsLoading.set(true);
    try {
      this.activeEntitlements.set(await this.billing.loadActiveEntitlements());
    } catch (error) {
      this.showError(error);
    } finally {
      this.entitlementsLoading.set(false);
    }

    const status = this.checkoutStatus();
    if (status === 'success') {
      this.statusMessage.set(
        'Hem tornat de Checkout. El servidor confirmarà el pagament i actualitzarà l’accés quan reba la notificació de Stripe.',
      );
    } else if (status === 'cancel') {
      this.statusMessage.set('No s’ha completat el pagament. Pots tornar-ho a intentar quan vulguis.');
    }
  }

  private readCheckoutStatus(): CheckoutStatus {
    const configuredStatus = this.route.snapshot.data['billingStatus'];
    if (configuredStatus === 'success' || configuredStatus === 'cancel') return configuredStatus;

    const path = typeof window === 'undefined' ? '' : window.location.pathname;
    if (path.endsWith('/success')) return 'success';
    if (path.endsWith('/cancel')) return 'cancel';
    return null;
  }

  private resetOperationMessages(): void {
    this.errorMessage.set(null);
    this.statusMessage.set(null);
  }

  private showError(error: unknown): void {
    this.errorMessage.set(
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String(error.message)
          : 'No s’ha pogut completar l’operació de facturació.',
    );
  }

  private redirectTo(url: string): void {
    if (typeof window !== 'undefined') window.open(url, '_self');
  }
}
