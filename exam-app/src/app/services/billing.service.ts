import { inject, Injectable } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';

/** Código estable para que la UI pueda escoger un mensaje apropiado. */
export type BillingServiceErrorCode =
  | 'UNAUTHENTICATED'
  | 'AUTHENTICATION_ERROR'
  | 'FUNCTION_ERROR'
  | 'INVALID_RESPONSE';

export type EntitlementSource = 'purchase' | 'subscription' | 'grant';

export interface ActiveEntitlement {
  id: string;
  examId: string;
  source: EntitlementSource;
  validFrom: string;
  validUntil: string | null;
}

/** Error normalizado de las operaciones de Checkout y portal. */
export class BillingServiceError extends Error {
  constructor(
    message: string,
    readonly code: BillingServiceErrorCode,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'BillingServiceError';
  }
}

/**
 * Forma pública común que devuelven ambas Edge Functions de Stripe.
 *
 * El `sessionId` es opcional porque el cliente solo necesita la URL. La
 * autorización, el precio y el entitlement se resuelven exclusivamente en la
 * Edge Function; no se aceptan esos valores desde Angular.
 */
export interface BillingSessionResponse {
  url: string;
  sessionId?: string;
}

/** Cliente de las operaciones protegidas de facturación. */
@Injectable({ providedIn: 'root' })
export class BillingService {
  private readonly client = inject<SupabaseClient>(AUTH_CLIENT);
  private readonly auth = inject(AuthService);

  /**
   * Crea una sesión de Stripe Checkout para el código de producto existente.
   * Devuelve la URL server-side sin exponer precio, clave ni entitlement.
   */
  createCheckoutSession(productCode: string): Promise<string> {
    return this.createSession('create-checkout-session', { productCode });
  }

  /** Crea una sesión del portal de facturación del usuario autenticado. */
  createBillingPortalSession(): Promise<string> {
    return this.createSession('create-billing-portal-session');
  }

  /**
   * Carga los derechos vigentes del usuario desde la tabla protegida por RLS.
   * Las fechas se filtran en Supabase para que la UI solo reciba accesos activos.
   */
  async loadActiveEntitlements(): Promise<readonly ActiveEntitlement[]> {
    await this.requireAuthenticatedSession();
    const now = new Date().toISOString();

    let response: {
      data: unknown[] | null;
      error: unknown;
    };
    try {
      response = await this.client
        .from('entitlements')
        .select('id,exam_id,source,valid_from,valid_until')
        .lte('valid_from', now)
        .or(`valid_until.is.null,valid_until.gt.${now}`)
        .order('valid_from', { ascending: false });
    } catch (error) {
      throw this.functionError(error);
    }

    if (response.error) {
      throw this.functionError(response.error);
    }

    return (response.data ?? []).map((row) => {
      const entitlement = row as {
        id: string;
        exam_id: string;
        source: EntitlementSource;
        valid_from: string;
        valid_until: string | null;
      };
      return {
        id: entitlement.id,
        examId: entitlement.exam_id,
        source: entitlement.source,
        validFrom: entitlement.valid_from,
        validUntil: entitlement.valid_until,
      };
    });
  }

  private async createSession(
    functionName: 'create-checkout-session' | 'create-billing-portal-session',
    body?: Record<string, unknown>,
  ): Promise<string> {
    await this.requireAuthenticatedSession();

    let response: {
      data: BillingSessionResponse | null;
      error: unknown;
    };
    try {
      // El portal no necesita payload. Checkout recibe únicamente el código
      // público del producto; la Edge Function resuelve precio y autorización.
      response = body
        ? await this.client.functions.invoke<BillingSessionResponse>(functionName, { body })
        : await this.client.functions.invoke<BillingSessionResponse>(functionName);
    } catch (error) {
      throw this.functionError(error);
    }

    if (response.error) {
      throw this.functionError(response.error);
    }

    return this.readRedirectUrl(response.data);
  }

  private async requireAuthenticatedSession(): Promise<void> {
    try {
      await this.auth.whenReady();
    } catch (error) {
      throw new BillingServiceError(
        'No se ha podido comprobar la sesión activa.',
        'AUTHENTICATION_ERROR',
        undefined,
        { cause: error },
      );
    }

    if (!this.auth.session()) {
      throw new BillingServiceError(
        'Debes iniciar sesión para gestionar la facturación.',
        'UNAUTHENTICATED',
        401,
      );
    }
  }

  private readRedirectUrl(data: BillingSessionResponse | null): string {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new BillingServiceError(
        'La respuesta de facturación no es válida.',
        'INVALID_RESPONSE',
      );
    }

    const url = data.url;
    if (typeof url !== 'string' || url.trim() === '') {
      throw new BillingServiceError(
        'La respuesta de facturación no contiene una URL válida.',
        'INVALID_RESPONSE',
      );
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') {
        throw new Error('unsupported protocol');
      }
    } catch {
      throw new BillingServiceError(
        'La respuesta de facturación no contiene una URL válida.',
        'INVALID_RESPONSE',
      );
    }

    return url;
  }

  private functionError(error: unknown): BillingServiceError {
    if (error instanceof BillingServiceError) return error;

    const details = asErrorDetails(error);
    return new BillingServiceError(
      details.message ?? 'No se ha podido iniciar la operación de facturación.',
      'FUNCTION_ERROR',
      details.status,
      { cause: error },
    );
  }
}

function asErrorDetails(error: unknown): { message?: string; status?: number } {
  if (!error || typeof error !== 'object') {
    return {};
  }

  const value = error as {
    message?: unknown;
    status?: unknown;
    context?: { status?: unknown };
  };
  const message = typeof value.message === 'string' && value.message.trim() ? value.message : undefined;
  const status =
    typeof value.status === 'number'
      ? value.status
      : typeof value.context?.status === 'number'
        ? value.context.status
        : undefined;
  return { message, status };
}
