import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Protege contenido de examen esperando a la restauración de sesión. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.whenReady().then(() => {
    const session = auth.session();
    if (session) {
      return true;
    }
    return router.createUrlTree(['/auth/login'], { queryParams: { redirect: state.url } });
  });
};
