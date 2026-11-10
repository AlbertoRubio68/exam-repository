import { routes } from './app.routes';

describe('app routes', () => {
  it('usa el catálogo como pantalla de inicio y conserva la ruta dinámica de examen', () => {
    expect(routes[0]).toMatchObject({ path: '', pathMatch: 'full' });
    expect(routes[0].title).toContain('Catàleg');

    const examRoute = routes.find((route) => route.path === 'exam/:examId');
    expect(examRoute).toBeDefined();
    expect(examRoute?.loadComponent).toBeTypeOf('function');
  });

  it('carga los componentes independientes del catálogo, la configuración y el examen', async () => {
    const catalogComponent = await routes[0].loadComponent?.();
    const generatedConfigComponent = await routes
      .find((route) => route.path === 'generated')
      ?.loadComponent?.();
    const examComponent = await routes
      .find((route) => route.path === 'exam/:examId')
      ?.loadComponent?.();

    expect(catalogComponent).toBeDefined();
    expect(generatedConfigComponent).toBeDefined();
    expect(examComponent).toBeDefined();
    expect(catalogComponent).not.toBe(generatedConfigComponent);
    expect(generatedConfigComponent).not.toBe(examComponent);
  });

  it('redirige las rutas desconocidas al catálogo', () => {
    expect(routes.at(-1)).toMatchObject({ path: '**', redirectTo: '' });
  });
});
