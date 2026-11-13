import { TestBed } from '@angular/core/testing';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { AUTH_CLIENT, AuthService } from './auth.service';

function createAuthClient() {
  const session: Session = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_in: 3600,
    expires_at: 1_900_000_000,
    token_type: 'bearer',
    user: {
      id: 'user-1',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'user@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01T00:00:00.000Z',
    },
  };
  const auth = {
    getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    onAuthStateChange: vi.fn().mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
      error: null,
    }),
    signInWithPassword: vi
      .fn()
      .mockResolvedValue({ data: { session, user: session.user }, error: null }),
    signUp: vi.fn().mockResolvedValue({ data: { session: null, user: session.user }, error: null }),
    resetPasswordForEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
    updateUser: vi.fn().mockResolvedValue({ data: { user: session.user }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };

  return {
    client: { auth } as unknown as SupabaseClient,
    auth,
    session,
    user: session.user as User,
  };
}

describe('AuthService', () => {
  it('restaura la sesión y actualiza el estado cuando Supabase emite cambios', async () => {
    const fake = createAuthClient();
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: fake.client }],
    });
    const service = TestBed.inject(AuthService);

    await service.whenReady();
    expect(service.session()).toBeNull();
    expect(service.user()).toBeNull();
    expect(service.isLoading()).toBe(false);

    const callback = fake.auth.onAuthStateChange.mock.calls[0]?.[0] as (
      event: string,
      session: Session | null,
    ) => void;
    callback('SIGNED_IN', fake.session);

    expect(service.session()).toBe(fake.session);
    expect(service.user()).toBe(fake.user);
  });

  it('expone el error de login y lo limpia al iniciar una nueva operación', async () => {
    const fake = createAuthClient();
    fake.auth.signInWithPassword.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { message: 'Credenciales inválidas' },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: fake.client }],
    });
    const service = TestBed.inject(AuthService);

    const failed = await service.signIn('user@example.com', 'wrong-password');

    expect(failed.error?.message).toBe('Credenciales inválidas');
    expect(service.errorMessage()).toBe('Credenciales inválidas');

    await service.signIn('user@example.com', 'correct-password');
    expect(service.errorMessage()).toBeNull();
  });

  it('actualiza la sesión inmediatamente al completar un login correcto', async () => {
    const fake = createAuthClient();
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: fake.client }],
    });
    const service = TestBed.inject(AuthService);

    await service.whenReady();
    await service.signIn('user@example.com', 'correct-password');

    expect(service.session()).toBe(fake.session);
    expect(service.user()).toBe(fake.user);
  });

  it('envía el enlace de recuperación a la ruta pública de recuperación', async () => {
    const fake = createAuthClient();
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: fake.client }],
    });
    const service = TestBed.inject(AuthService);

    await service.requestPasswordReset('user@example.com');

    expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith('user@example.com', {
      redirectTo: expect.stringContaining('/auth/update-password'),
    });
  });

  it('cierra sesión y vacía el estado local', async () => {
    const fake = createAuthClient();
    fake.auth.getSession.mockResolvedValueOnce({ data: { session: fake.session }, error: null });
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: fake.client }],
    });
    const service = TestBed.inject(AuthService);
    await service.whenReady();
    expect(service.session()).toBe(fake.session);

    await service.signOut();

    expect(fake.auth.signOut).toHaveBeenCalledOnce();
    expect(service.session()).toBeNull();
    expect(service.user()).toBeNull();
  });
});
