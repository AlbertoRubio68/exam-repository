import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { provideRouter } from '@angular/router';
import { AUTH_CLIENT } from '../../services/auth-client';
import { ExamCatalogComponent } from './exam-catalog';

describe('ExamCatalogComponent', () => {
  let fixture: ComponentFixture<ExamCatalogComponent>;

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
  ];

  beforeEach(async () => {
    const query = {
      select: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
    };
    const client = {
      from: vi.fn(() => query),
    } as unknown as SupabaseClient;

    await TestBed.configureTestingModule({
      imports: [ExamCatalogComponent],
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExamCatalogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('muestra el catálogo en las secciones oficiales, por temas y autogenerados', async () => {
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
    expect(element.textContent ?? '').toContain('Generador intel·ligent');
    expect(element.querySelector('a[href="/generated"]')).not.toBeNull();
    expect(element.querySelector('a[href="/billing"]')?.textContent).toContain('Planes y pago');
    expect(element.textContent ?? '').toContain('En desenvolupament');
  });

  it('marca los exámenes no disponibles y enlaza los disponibles por id', async () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('a[href="/exam/official-a"]')).not.toBeNull();
    const tabs = element.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs[1].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('button[disabled]')).not.toBeNull();
    expect(element.querySelectorAll('mat-card').length).toBeGreaterThanOrEqual(1);
  });
});
