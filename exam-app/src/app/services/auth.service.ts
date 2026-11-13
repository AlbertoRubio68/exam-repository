import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import type {
  AuthResponse,
  AuthTokenResponsePassword,
  EmailOtpType,
  Session,
  SupabaseClient,
  UserResponse,
} from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';

export { AUTH_CLIENT } from './auth-client';

/** Estado de error mostrado por las pantallas de autenticación. */
export interface AuthErrorState {
  message: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService implements OnDestroy {
  private readonly client = inject<SupabaseClient>(AUTH_CLIENT);
  private readonly sessionState = signal<Session | null>(null);
  private readonly loadingState = signal(true);
  private readonly errorState = signal<AuthErrorState | null>(null);
  private readonly ready: Promise<Session | null>;
  private resolveReady!: (session: Session | null) => void;
  private readonly subscription: { unsubscribe: () => void };

  /** Sesión JWT actual, o null si el visitante no está autenticado. */
  readonly session = this.sessionState.asReadonly();

  /** Usuario derivado de la sesión actual. */
  readonly user = computed(() => this.sessionState()?.user ?? null);

  /** Indica si todavía se está restaurando la sesión persistida. */
  readonly isLoading = this.loadingState.asReadonly();

  /** Último error de una operación de autenticación. */
  readonly error = this.errorState.asReadonly();
  readonly errorMessage = computed(() => this.errorState()?.message ?? null);

  constructor() {
    this.ready = new Promise<Session | null>((resolve) => {
      this.resolveReady = resolve;
    });

    const { data } = this.client.auth.onAuthStateChange((_event, session) => {
      this.setSession(session);
    });
    this.subscription = data.subscription;
    void this.restoreSession();
  }

  /** Espera a que Supabase haya restaurado la sesión persistida. */
  whenReady(): Promise<Session | null> {
    return this.ready;
  }

  async signIn(email: string, password: string): Promise<AuthTokenResponsePassword> {
    this.clearError();
    const response = await this.execute(() =>
      this.client.auth.signInWithPassword({ email: email.trim(), password }),
    );
    if (!response.error) {
      this.setSession(response.data.session);
    }
    return response;
  }

  async signUp(email: string, password: string): Promise<AuthResponse> {
    this.clearError();
    return this.execute(() =>
      this.client.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: this.authRedirectUrl('confirm') },
      }),
    );
  }

  async requestPasswordReset(email: string): Promise<{ data: unknown; error: Error | null }> {
    this.clearError();
    return this.execute(() =>
      this.client.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: this.authRedirectUrl('update-password'),
      }),
    );
  }

  async updatePassword(password: string): Promise<UserResponse> {
    this.clearError();
    return this.execute(() => this.client.auth.updateUser({ password }));
  }

  /** Completa manualmente el intercambio PKCE si el proveedor no lo detectó automáticamente. */
  async exchangeCodeForSession(code: string): Promise<AuthResponse> {
    this.clearError();
    return this.execute(() => this.client.auth.exchangeCodeForSession(code));
  }

  /** Completa el flujo de recuperación cuando Supabase entrega un token en el hash. */
  async verifyOtp(tokenHash: string, type: EmailOtpType = 'recovery'): Promise<AuthResponse> {
    this.clearError();
    return this.execute(() => this.client.auth.verifyOtp({ token_hash: tokenHash, type }));
  }

  async signOut(): Promise<{ error: Error | null }> {
    this.clearError();
    const response = await this.execute(() => this.client.auth.signOut());
    if (!response.error) {
      this.setSession(null);
    }
    return response;
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
  }

  private async restoreSession(): Promise<void> {
    try {
      const { data, error } = await this.client.auth.getSession();
      if (error) {
        this.setError(error);
      } else {
        this.setSession(data.session);
      }
    } catch (error) {
      this.setError(error);
    } finally {
      this.loadingState.set(false);
      this.resolveReady(this.sessionState());
    }
  }

  private async execute<T extends { error: Error | null }>(
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      const response = await operation();
      this.setError(response.error);
      return response;
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  private setSession(session: Session | null): void {
    this.sessionState.set(session);
    this.loadingState.set(false);
  }

  private clearError(): void {
    this.errorState.set(null);
  }

  private setError(error: unknown): void {
    if (!error) {
      this.errorState.set(null);
      return;
    }
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String(error.message)
          : 'No s’ha pogut completar l’operació.';
    this.errorState.set({ message });
  }

  private authRedirectUrl(path: 'confirm' | 'recovery' | 'update-password'): string {
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return `${origin}/auth/${path}`;
  }
}
