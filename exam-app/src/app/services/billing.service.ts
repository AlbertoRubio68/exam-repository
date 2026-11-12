import { inject, Injectable } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';

export interface BillingSession {
  sessionId: string;
  url: string;
}

export interface ActiveEntitlement {
  id: string;
  examId: string;
  source: 'purchase' | 'subscription' | 'grant';
  validFrom: string;
  validUntil: string | null;
}

type BillingRow = {
  id: string;
  exam_id: string;
  source: ActiveEntitlement['source'];
  valid_from: string;
  valid_until: string | null;
};

/** Cliente del contrato de facturación; la autorización siempre la aplica la Edge Function. */
@Injectable({ providedIn: 'root' })
export class BillingService {
  private readonly client = inject<SupabaseClient>(AUTH_CLIENT);
  private readonly auth = inject(AuthService);

  async createCheckoutSession(productCode: string): Promise<BillingSession> {
    await this.requireSession();
    return this.invokeSession('create-checkout-session', { productCode });
  }

  async createBillingPortalSession(): Promise<BillingSession> {
    await this.requireSession();
    return this.invokeSession('create-billing-portal-session', {});
  }

  /** Lee solo los accesos del usuario; nunca concede ni modifica entitlements. */
  async loadActiveEntitlements(): Promise<readonly ActiveEntitlement[]> {
    await this.requireSession();
    const { data, error } = await this.client
      .from('entitlements')
      .select('id,exam_id,source,valid_from,valid_until')
      .order('created_at', { ascending: false });
    if (error) throw error;

    const now = Date.now();
    return ((data ?? []) as BillingRow[])
      .filter((row) => {
        const validFrom = Date.parse(row.valid_from);
        const validUntil = row.valid_until ? Date.parse(row.valid_until) : Number.POSITIVE_INFINITY;
        return validFrom <= now && validUntil > now;
      })
      .map((row) => ({
        id: row.id,
        examId: row.exam_id,
        source: row.source,
        validFrom: row.valid_from,
        validUntil: row.valid_until,
      }));
  }

  private async requireSession(): Promise<void> {
    if (!(await this.auth.whenReady())) {
      throw new Error('Inicia sessió per gestionar el teu pla.');
    }
  }

  private async invokeSession(
    functionName: 'create-checkout-session' | 'create-billing-portal-session',
    body: Record<string, string>,
  ): Promise<BillingSession> {
    const { data, error } = await this.client.functions.invoke<BillingSession>(functionName, {
      body,
    });
    if (error) throw error;
    if (!data?.url || !data.sessionId) {
      throw new Error('La resposta de facturació no conté una URL vàlida.');
    }
    return data;
  }
}
