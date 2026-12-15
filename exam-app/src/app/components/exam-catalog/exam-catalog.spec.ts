import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import { By } from '@angular/platform-browser';
import { MatTooltip } from '@angular/material/tooltip';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AUTH_CLIENT } from '../../services/auth-client';
import { AuthService } from '../../services/auth.service';
import { ExamCatalogComponent } from './exam-catalog';

describe('ExamCatalogComponent', () => {
  let fixture: ComponentFixture<ExamCatalogComponent>;
  let authChange: (event: AuthChangeEvent, session: Session | null) => void;
  const session = {
    access_token: 'test-access',
    refresh_token: 'test-refresh',
    user: { id: 'user-1', email: 'private@example.test' },
  } as Session;

  const rows = [
    {
      id: 'official-a',
      title: 'Convocatòria 01/23 · Model A',
      subtitle: 'Qüestionari oficial',
      category: 'official',
      question_count: 80,
      duration_minutes: 90,
      available: true,
    },
    {
      id: 'topic-general',
      title: 'Temari general',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'tema-especific-1',
      title: 'Tema 1',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'tema-especific-2',
      title: 'Tema 2',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'tema-especific-10',
      title: 'Tema 10',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'tema-especific-11',
      title: 'Tema 11',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'tema-especific-21',
      title: 'Tema 21',
      subtitle: 'Pròximament',
      category: 'topic',
      question_count: 30,
      duration_minutes: 45,
      available: false,
    },
    {
      id: 'official-b',
      title: 'Convocatòria 01/23 · Model B',
      subtitle: 'Qüestionari oficial',
      category: 'official',
      question_count: 80,
      duration_minutes: 90,
      available: true,
    },
    {
      id: 'generated-1',
      title: 'Generat 1',
      subtitle: 'Generat',
      category: 'generated',
      question_count: 10,
      duration_minutes: 30,
      available: false,
    },
    {
      id: 'generated-2',
      title: 'Generat 2',
      subtitle: 'Generat',
      category: 'generated',
      question_count: 10,
      duration_minutes: 30,
      available: false,
    },
    {
      id: 'generated-10',
      title: 'Generat 10',
      subtitle: 'Generat',
      category: 'generated',
      question_count: 10,
      duration_minutes: 30,
      available: false,
    },
  ];

  beforeEach(async () => {
    const query = {
      select: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
    };
    const client = {
      from: vi.fn(() => query),
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
        signOut: vi.fn().mockResolvedValue({ error: null }),
        onAuthStateChange: vi.fn((callback) => {
          authChange = callback;
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        }),
      },
    } as unknown as SupabaseClient;

    await TestBed.configureTestingModule({
      imports: [ExamCatalogComponent],
      providers: [{ provide: AUTH_CLIENT, useValue: client }, provideRouter(routes)],
    }).compileComponents();
  });

  async function createCatalog(): Promise<void> {
    fixture = TestBed.createComponent(ExamCatalogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('no ofrece iniciar sesión mientras restaura una sesión persistida', async () => {
    let restore!: (value: { data: { session: Session }; error: null }) => void;
    const pending = new Promise<{ data: { session: Session }; error: null }>((resolve) => {
      restore = resolve;
    });
    vi.mocked(TestBed.inject(AUTH_CLIENT).auth.getSession).mockReturnValue(pending);
    fixture = TestBed.createComponent(ExamCatalogComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('a[href="/auth/login"]')).toBeNull();
    expect(
      element.querySelector('.hero-actions [role="status"]')?.getAttribute('aria-label'),
    ).toBe('Comprovant la sessió');
    restore({ data: { session }, error: null });
    await TestBed.inject(AuthService).whenReady();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelector('.account-menu-trigger')).not.toBeNull();
    expect(element.querySelector('a[href="/billing"]')).not.toBeNull();
    expect(element.querySelector('.hero-actions [role="status"]')).toBeNull();
  });

  it('sustituye el login por una cuenta accesible al recibir una sesión', async () => {
    await createCatalog();
    authChange('SIGNED_IN', session);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('a[href="/auth/login"]')).toBeNull();
    const account = element.querySelector('button[aria-label="Menú de cuenta"]');
    expect(account).not.toBeNull();
    const tooltip = fixture.debugElement.query(By.directive(MatTooltip));
    expect(tooltip.injector.get(MatTooltip).message).toBe('Menú de cuenta');
    expect(element.querySelector('a[href="/billing"]')?.textContent).toContain('Plans i pagament');
    expect(element.outerHTML).not.toContain(session.user.email);
    expect(element.outerHTML).not.toContain(session.access_token);
    expect(element.outerHTML).not.toContain(session.refresh_token);
  });

  it('ofrece solo el login al visitante y vuelve a ese estado cuando expira la sesión', async () => {
    await createCatalog();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('a[href="/auth/login"]')?.textContent).toContain('Iniciar sessió');
    expect(element.querySelector('a[href="/billing"]')).toBeNull();
    expect(element.querySelector('.account-menu-trigger')).toBeNull();

    authChange('SIGNED_IN', session);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/billing"]')).not.toBeNull();

    authChange('SIGNED_OUT', null);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/auth/login"]')).not.toBeNull();
    expect(element.querySelector('a[href="/billing"]')).toBeNull();
    expect(element.querySelector('.account-menu-trigger')).toBeNull();
  });

  it('abre el menú de cuenta con acceso al cierre de sesión existente', async () => {
    await createCatalog();
    authChange('SIGNED_IN', session);
    fixture.detectChanges();
    const account = fixture.nativeElement.querySelector('.account-menu-trigger') as HTMLButtonElement;
    account.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(account.getAttribute('aria-haspopup')).toBe('menu');
    expect(account.getAttribute('aria-expanded')).toBe('true');
    const logout = document.querySelector('a[role="menuitem"][href="/auth/logout"]');
    expect(logout?.textContent).toContain('Tancar sessió');
  });

  it.each(['/billing', '/billing/success', '/billing/cancel'])(
    'redirige al visitante al login al navegar a %s',
    async (path) => {
      const harness = await RouterTestingHarness.create(path);
      const router = TestBed.inject(Router);

      expect(router.url).toBe(`/auth/login?redirect=${encodeURIComponent(path)}`);
      expect(harness.routeNativeElement?.querySelector('form')).not.toBeNull();
      expect(harness.routeNativeElement?.tagName.toLowerCase()).toBe('app-auth-page');
    },
  );

  it('permite acceder a pagos desde el catálogo con sesión y cerrar sesión desde el menú', async () => {
    const harness = await RouterTestingHarness.create('/catalog');
    authChange('SIGNED_IN', session);
    harness.detectChanges();
    const router = TestBed.inject(Router);
    const billingLink = harness.routeNativeElement?.querySelector(
      'a[href="/billing"]',
    ) as HTMLAnchorElement;
    billingLink.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/billing');
    expect(
      harness.routeNativeElement?.querySelector('[data-testid="checkout-button"]'),
    ).not.toBeNull();

    await harness.navigateByUrl('/catalog');
    const account = harness.routeNativeElement?.querySelector(
      '.account-menu-trigger',
    ) as HTMLButtonElement;
    account.click();
    await harness.fixture.whenStable();
    const logout = document.querySelector(
      'a[role="menuitem"][href="/auth/logout"]',
    ) as HTMLAnchorElement;
    logout.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/auth/logout');
    expect(TestBed.inject(AUTH_CLIENT).auth.signOut).toHaveBeenCalledOnce();
    expect(TestBed.inject(AuthService).session()).toBeNull();

    await harness.navigateByUrl('/catalog');
    expect(harness.routeNativeElement?.querySelector('a[href="/auth/login"]')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('.account-menu-trigger')).toBeNull();
  });

  it('muestra el catálogo en las secciones oficiales, por temas y autogenerados', async () => {
    await createCatalog();
    const element = fixture.nativeElement as HTMLElement;
    const tabs = element.querySelectorAll<HTMLElement>('[role="tab"]');

    expect(element.textContent ?? '').toContain('Exàmens oficials');
    expect(element.textContent ?? '').toContain('Exàmens per temes');
    expect(element.textContent ?? '').toContain('Exàmens autogenerats');
    expect(element.textContent ?? '').toContain('Convocatòria 01/23 · Model A');

    tabs[1].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.textContent ?? '').toContain('Pròximament');

    tabs[2].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('a[href="/generated"]')).not.toBeNull();
    const pilotLink = element.querySelector('a[href="/t1-pilot"]');
    expect(pilotLink).not.toBeNull();
    expect(pilotLink?.textContent).toContain('Obrir el pilot Tema 1 (100 preguntes)');
    expect(element.textContent ?? '').toContain('Generat 1');
    expect(element.textContent ?? '').toContain('Generat 2');
    expect(element.textContent ?? '').toContain('Generat 10');
    expect(element.textContent ?? '').toContain('En desenvolupament');
  });

  it('marca los exámenes no disponibles y enlaza los disponibles por id', async () => {
    await createCatalog();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('a[href="/exam/official-a"]')).not.toBeNull();
    const tabs = element.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs[1].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('button[disabled]')).not.toBeNull();
    expect(element.querySelectorAll('mat-card').length).toBeGreaterThanOrEqual(1);
  });

  it('navega al piloto T1 desde la pestaña de exámenes autogenerados', async () => {
    const harness = await RouterTestingHarness.create('/catalog');
    authChange('SIGNED_IN', session);
    harness.detectChanges();
    const router = TestBed.inject(Router);
    const tabs = harness.routeNativeElement?.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs?.[2].click();
    harness.detectChanges();
    await harness.fixture.whenStable();

    const pilotLink = harness.routeNativeElement?.querySelector(
      'a[href="/t1-pilot"]',
    ) as HTMLAnchorElement | null;
    expect(pilotLink).not.toBeNull();
    expect(pilotLink?.textContent).toContain('Obrir el pilot Tema 1 (100 preguntes)');
    pilotLink?.click();
    await harness.fixture.whenStable();

    expect(router.url).toBe('/t1-pilot');
  });

  it('ordena los exámenes por tema de forma alfanumérica por id', async () => {
    await createCatalog();
    const component = fixture.componentRef.instance;

    expect(component.officialExams().map((item) => item.id)).toEqual([
      'official-a',
      'official-b',
    ]);
    expect(component.topicExams().map((item) => item.id)).toEqual([
      'tema-especific-1',
      'tema-especific-2',
      'tema-especific-10',
      'tema-especific-11',
      'tema-especific-21',
      'topic-general',
    ]);
  });

  it('no afecta el orden de los exámenes oficiales ni de los autogenerados', async () => {
    await createCatalog();
    const component = fixture.componentRef.instance;

    expect(component.officialExams().map((item) => item.id)).toEqual([
      'official-a',
      'official-b',
    ]);
    expect(component.generatedExams().map((item) => item.id)).toEqual([
      'generated-1',
      'generated-2',
      'generated-10',
    ]);
  });
});
