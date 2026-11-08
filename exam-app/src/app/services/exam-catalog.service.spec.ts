import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ExamCatalogItem } from '../models/exam-catalog.model';
import { ExamConfig } from '../models/exam.model';
import { ExamCatalogService } from './exam-catalog.service';

describe('ExamCatalogService', () => {
  let service: ExamCatalogService;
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

  const exam: ExamConfig = {
    examId: 'official-a',
    title: 'Convocatòria 01/23 · Model A',
    pdfUrl: 'documents/official-a.pdf',
    studyPdfUrl: 'documents/study.pdf',
    questions: [],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ExamCatalogService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('carga el catálogo y permite filtrarlo por categoría e id', () => {
    service.loadCatalog().subscribe();
    http.expectOne('data/exam-catalog.json').flush(catalog);

    expect(service.getAll()).toEqual(catalog);
    expect(service.filterByCategory('official')).toEqual([catalog[0]]);
    expect(service.findById('topic-general')).toEqual(catalog[1]);
    expect(service.findById('missing')).toBeUndefined();
  });

  it('carga el JSON de preguntas indicado por la entrada seleccionada', () => {
    service.loadExam('official-a').subscribe((loaded) => expect(loaded).toEqual(exam));
    http.expectOne('data/exam-catalog.json').flush(catalog);
    http.expectOne('data/official-a.json').flush(exam);
  });

  it('rechaza intentar cargar un examen no disponible', () => {
    let error: unknown;
    service.loadExam('topic-general').subscribe({ error: (value) => (error = value) });
    http.expectOne('data/exam-catalog.json').flush(catalog);

    expect(error).toEqual(expect.objectContaining({ code: 'EXAM_NOT_AVAILABLE' }));
  });
});
