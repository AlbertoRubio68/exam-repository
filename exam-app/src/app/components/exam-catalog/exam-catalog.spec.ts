import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ExamCatalogItem } from '../../models/exam-catalog.model';
import { ExamCatalogComponent } from './exam-catalog';

describe('ExamCatalogComponent', () => {
  let fixture: ComponentFixture<ExamCatalogComponent>;
  let http: HttpTestingController;

  const catalog: ExamCatalogItem[] = [
    {
      id: 'official-a',
      title: 'Convocatòria 01/23 · Model A',
      subtitle: 'Qüestionari oficial',
      category: 'official',
      questionCount: 80,
      durationMinutes: 90,
      available: true,
      dataFile: 'data/official-a.json',
      pdfFile: 'documents/official-a.pdf',
    },
    {
      id: 'topic-general',
      title: 'Temari general',
      subtitle: 'Pròximament',
      category: 'topic',
      questionCount: 30,
      durationMinutes: 45,
      available: false,
      dataFile: 'data/topic-general.json',
      pdfFile: null,
    },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExamCatalogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(ExamCatalogComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('data/exam-catalog.json').flush(catalog);
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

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
