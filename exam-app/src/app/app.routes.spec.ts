import { routes } from './app.routes';
import { authGuard } from './services/auth.guard';

describe('app routes', () => {
  it('usa el catálogo como pantalla de inicio y conserva la ruta dinámica de examen', () => {
    expect(routes[0]).toMatchObject({ path: '', pathMatch: 'full' });
    expect(routes[0].title).toContain('Catàleg');

    const examRoute = routes.find((route) => route.path === 'exam/:examId');
    expect(examRoute).toBeDefined();
    expect(examRoute?.loadComponent).toBeTypeOf('function');
  });

  it('carga los componentes independientes del catálogo, la configuración, billing y el examen', async () => {
    const catalogComponent = await routes[0].loadComponent?.();
    const generatedConfigComponent = await routes
      .find((route) => route.path === 'generated')
      ?.loadComponent?.();
    const billingComponent = await routes
      .find((route) => route.path === 'billing')
      ?.loadComponent?.();
    const examComponent = await routes
      .find((route) => route.path === 'exam/:examId')
      ?.loadComponent?.();

    expect(catalogComponent).toBeDefined();
    expect(generatedConfigComponent).toBeDefined();
    expect(billingComponent).toBeDefined();
    expect(examComponent).toBeDefined();
    expect(catalogComponent).not.toBe(generatedConfigComponent);
    expect(generatedConfigComponent).not.toBe(billingComponent);
    expect(billingComponent).not.toBe(examComponent);
  });

  it('protege el runner, billing y el piloto privado T1-100, incluye retornos de Checkout y ofrece autenticación', () => {
    const examRoute = routes.find((route) => route.path === 'exam/:examId');
    const billingRoute = routes.find((route) => route.path === 'billing');
    const successRoute = routes.find((route) => route.path === 'billing/success');
    const cancelRoute = routes.find((route) => route.path === 'billing/cancel');
    const t1PilotRoute = routes.find((route) => route.path === 't1-pilot');

    expect(examRoute?.canActivate).toContain(authGuard);
    expect(billingRoute?.canActivate).toContain(authGuard);
    expect(t1PilotRoute?.canActivate).toContain(authGuard);
    expect(t1PilotRoute?.loadComponent).toBeTypeOf('function');
    expect(successRoute).toMatchObject({ canActivate: [authGuard], data: { billingStatus: 'success' } });
    expect(cancelRoute).toMatchObject({ canActivate: [authGuard], data: { billingStatus: 'cancel' } });
    expect(routes.find((route) => route.path === 'auth/login')?.loadComponent).toBeTypeOf(
      'function',
    );
    expect(routes.find((route) => route.path === 'auth/update-password')?.loadComponent).toBeTypeOf(
      'function',
    );
  });

  it('redirige las rutas desconocidas al catálogo', () => {
    expect(routes.at(-1)).toMatchObject({ path: '**', redirectTo: '' });
  });
});
