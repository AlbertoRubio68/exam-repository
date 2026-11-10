import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { AuthService } from '../../services/auth.service';
import { AuthPageComponent } from './auth-page';

describe('AuthPageComponent', () => {
  let fixture: ComponentFixture<AuthPageComponent>;
  let auth: {
    signIn: ReturnType<typeof vi.fn>;
    signUp: ReturnType<typeof vi.fn>;
    requestPasswordReset: ReturnType<typeof vi.fn>;
    updatePassword: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
    errorMessage: ReturnType<typeof signal<string | null>>;
  };

  beforeEach(async () => {
    auth = {
      signIn: vi
        .fn()
        .mockResolvedValue({ data: null, error: { message: 'Credenciales inválidas' } }),
      signUp: vi.fn().mockResolvedValue({ data: null, error: null }),
      requestPasswordReset: vi.fn().mockResolvedValue({ data: {}, error: null }),
      updatePassword: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      errorMessage: signal(null),
    };

    await TestBed.configureTestingModule({
      imports: [AuthPageComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    }).compileComponents();

    fixture = TestBed.createComponent(AuthPageComponent);
    fixture.detectChanges();
  });

  it('muestra el formulario de login y presenta errores del proveedor', async () => {
    const element = fixture.nativeElement as HTMLElement;
    const email = element.querySelector<HTMLInputElement>('input[type="email"]');
    const password = element.querySelector<HTMLInputElement>('input[type="password"]');
    email!.value = 'user@example.com';
    email!.dispatchEvent(new Event('input'));
    password!.value = 'wrong-password';
    password!.dispatchEvent(new Event('input'));
    element.querySelector<HTMLButtonElement>('[data-testid="auth-submit"]')!.click();

    await fixture.whenStable();
    fixture.detectChanges();

    expect(auth.signIn).toHaveBeenCalledWith('user@example.com', 'wrong-password');
    expect(element.textContent).toContain('Credenciales inválidas');
  });

  it('no envía el formulario cuando faltan campos obligatorios', async () => {
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('[data-testid="auth-submit"]')!.click();

    await fixture.whenStable();

    expect(auth.signIn).not.toHaveBeenCalled();
    expect(element.textContent).toContain('El correu és obligatori');
  });
});
