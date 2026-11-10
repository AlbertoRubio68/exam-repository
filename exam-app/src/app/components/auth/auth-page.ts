import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';

type AuthMode = 'login' | 'register' | 'confirm' | 'recovery' | 'update-password' | 'logout';

function isAuthMode(value: unknown): value is AuthMode {
  return (
    typeof value === 'string' &&
    ['login', 'register', 'confirm', 'recovery', 'update-password', 'logout'].includes(value)
  );
}

@Component({
  selector: 'app-auth-page',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthPageComponent {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly mode = signal<AuthMode>('login');
  readonly isLogin = computed(() => this.mode() === 'login');
  readonly isRegister = computed(() => this.mode() === 'register');
  readonly isRecovery = computed(() => this.mode() === 'recovery');
  readonly isUpdatePassword = computed(() => this.mode() === 'update-password');
  readonly isConfirmation = computed(() => this.mode() === 'confirm');
  readonly isLogout = computed(() => this.mode() === 'logout');
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
    passwordConfirmation: new FormControl('', { nonNullable: true }),
  });

  constructor() {
    const configuredMode = this.route.snapshot.data['authMode'];
    const requestedMode = isAuthMode(configuredMode) ? configuredMode : this.readModeFromUrl();
    this.mode.set(requestedMode);
    if (requestedMode === 'logout') {
      void this.logout();
    }
  }

  get title(): string {
    switch (this.mode()) {
      case 'register':
        return 'Crea el teu compte';
      case 'confirm':
        return 'Confirma el teu correu';
      case 'recovery':
        return 'Recupera la contrasenya';
      case 'update-password':
        return 'Tria una contrasenya nova';
      case 'logout':
        return 'Tancant la sessió';
      default:
        return 'Inicia sessió';
    }
  }

  get submitLabel(): string {
    if (this.isRegister()) return 'Crear compte';
    if (this.isRecovery()) return 'Enviar enllaç';
    if (this.isUpdatePassword()) return 'Canviar contrasenya';
    return 'Iniciar sessió';
  }

  async submit(): Promise<void> {
    this.errorMessage.set(null);
    this.successMessage.set(null);

    if (!this.validateForm()) {
      return;
    }

    this.submitting.set(true);
    try {
      const email = this.form.controls.email.value;
      const password = this.form.controls.password.value;
      if (this.isRegister()) {
        const response = await this.auth.signUp(email, password);
        if (response.error) {
          this.showError(response.error);
        } else {
          this.successMessage.set(
            'Compte creat. Revisa el correu per confirmar-lo abans d’iniciar sessió.',
          );
        }
      } else if (this.isRecovery()) {
        const response = await this.auth.requestPasswordReset(email);
        if (response.error) {
          this.showError(response.error);
        } else {
          this.successMessage.set(
            'Si el correu existeix, rebràs un enllaç per recuperar la contrasenya.',
          );
        }
      } else if (this.isUpdatePassword()) {
        if (password !== this.form.controls.passwordConfirmation.value) {
          this.errorMessage.set('Les contrasenyes no coincideixen.');
          return;
        }
        const response = await this.auth.updatePassword(password);
        if (response.error) {
          this.showError(response.error);
        } else {
          this.successMessage.set('Contrasenya actualitzada. Ja pots iniciar sessió.');
        }
      } else {
        const response = await this.auth.signIn(email, password);
        if (response.error) {
          this.showError(response.error);
        } else {
          const redirect = this.route.snapshot.queryParamMap.get('redirect');
          const target =
            redirect?.startsWith('/') && !redirect.startsWith('//') ? redirect : '/catalog';
          await this.router.navigateByUrl(target);
        }
      }
    } catch (error) {
      this.showError(error);
    } finally {
      this.submitting.set(false);
    }
  }

  fieldError(control: FormControl<string>, label: string): string | null {
    if (!control.touched || !control.errors) return null;
    if (control.hasError('required')) return `${label} és obligatori.`;
    if (control.hasError('email')) return 'Escriu un correu vàlid.';
    if (control.hasError('minlength')) return 'La contrasenya ha de tenir almenys 8 caràcters.';
    return null;
  }

  private validateForm(): boolean {
    const controls = this.form.controls;
    controls.email.markAsTouched();
    if (!this.isConfirmation() && !this.isLogout()) {
      if (this.isUpdatePassword() || this.isLogin() || this.isRegister()) {
        controls.password.markAsTouched();
      }
      if (this.isUpdatePassword()) controls.passwordConfirmation.markAsTouched();
    }

    if (this.isRecovery()) return controls.email.valid;
    if (this.isUpdatePassword()) {
      return controls.password.valid && controls.passwordConfirmation.valid;
    }
    if (this.isLogin() || this.isRegister()) return controls.email.valid && controls.password.valid;
    return true;
  }

  private async logout(): Promise<void> {
    try {
      const response = await this.auth.signOut();
      if (response.error) this.showError(response.error);
      else this.successMessage.set('Sessió tancada correctament.');
    } catch (error) {
      this.showError(error);
    }
  }

  private showError(error: unknown): void {
    this.errorMessage.set(
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String(error.message)
          : 'No s’ha pogut completar l’operació.',
    );
  }

  private readModeFromUrl(): AuthMode {
    const path = typeof window === 'undefined' ? '' : window.location.pathname;
    const value = path.split('/').filter(Boolean).at(-1);
    return isAuthMode(value) ? value : 'login';
  }
}
