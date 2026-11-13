import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Session } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { AuthService } from './auth.service';
import { authGuard } from './auth.guard';

describe('authGuard', () => {
  const route = {} as never;
  const session = { user: { id: 'user-1' } } as Session;

  it('permite la ruta protegida después de restaurar una sesión', async () => {
    const auth = {
      whenReady: vi.fn().mockResolvedValue(session),
      session: vi.fn().mockReturnValue(session),
    } as unknown as AuthService;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authGuard(route, { url: '/exam/official-a' } as never),
    );

    expect(result).toBe(true);
    expect(auth.whenReady).toHaveBeenCalledOnce();
  });

  it('redirige al login conservando la URL solicitada si no hay sesión', async () => {
    const auth = {
      whenReady: vi.fn().mockResolvedValue(null),
      session: vi.fn().mockReturnValue(null),
    } as unknown as AuthService;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authGuard(route, { url: '/exam/official-a' } as never),
    );
    const router = TestBed.inject(Router);

    expect(result).toEqual(
      router.createUrlTree(['/auth/login'], { queryParams: { redirect: '/exam/official-a' } }),
    );
  });

  it('consulta el estado actual después de restaurar la sesión inicial', async () => {
    const auth = {
      whenReady: vi.fn().mockResolvedValue(null),
      session: vi.fn().mockReturnValue(session),
    } as unknown as AuthService;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authGuard(route, { url: '/exam/official-a' } as never),
    );

    expect(result).toBe(true);
    expect(auth.session).toHaveBeenCalledOnce();
  });
});
