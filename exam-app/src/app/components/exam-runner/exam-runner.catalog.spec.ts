import { ActivatedRoute } from '@angular/router';
import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { ExamConfig } from '../../models/exam.model';
import { ExamCatalogItem } from '../../models/exam-catalog.model';
import { ExamBackendService } from '../../services/exam-backend.service';
import { ExamCatalogService } from '../../services/exam-catalog.service';
import { ExamContentService } from '../../services/exam-content.service';
import { ExamStateService } from '../../services/exam-state.service';
import { PdfViewer } from '../pdf-viewer/pdf-viewer';
import { ExamRunner } from './exam-runner';

@Component({
  selector: 'app-pdf-viewer',
  template: '',
  standalone: true,
})
class PdfViewerStub {
  @Input({ required: true }) pdfUrl!: string;
  @Input() initialPage = 1;
  @Input() pageRequest = 0;
}

const exam: ExamConfig = {
  examId: 'tema-especific-1',
  title: 'Tema específic 1',
  pdfUrl: 'questionnaire.pdf',
  studyPdfUrl: 'study.pdf',
  questions: [
    {
      id: 1,
      question: 'Pregunta',
      options: ['A', 'B'],
      correctAnswer: 0,
      pdfReference: { page: 1, label: 'Pàgina 1' },
      studyReference: { page: 1, label: 'Tema 1', anchor: 'tema-1' },
      explanation: 'Explicació',
    },
  ],
};

const catalogItem: ExamCatalogItem = {
  id: 'tema-especific-1',
  title: 'Tema específic 1',
  subtitle: '',
  category: 'topic',
  questionCount: 1,
  durationMinutes: 20,
  available: true,
};

describe('ExamRunner (carga directa del catálogo)', () => {
  let fixture: ComponentFixture<ExamRunner>;
  let state: ExamStateService;
  let catalogItems: readonly ExamCatalogItem[] = [];

  beforeEach(async () => {
    const catalog = {
      loadCatalog: vi.fn(() => {
        catalogItems = [catalogItem];
        return of(catalogItems);
      }),
      findById: vi.fn((id: string) => catalogItems.find((item) => item.id === id)),
    };

    TestBed.overrideComponent(ExamRunner, {
      remove: { imports: [PdfViewer] },
      add: { imports: [PdfViewerStub] },
    });
    await TestBed.configureTestingModule({
      imports: [ExamRunner],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => 'tema-especific-1' } } },
        },
        {
          provide: ExamBackendService,
          useValue: {
            startExam: vi.fn().mockResolvedValue({
              attemptId: 'attempt-1',
              durationMinutes: 20,
              exam,
            }),
            getPdfUrl: vi.fn().mockResolvedValue({ url: 'document.pdf' }),
          },
        },
        {
          provide: ExamContentService,
          useValue: { loadExam: vi.fn(() => of(exam)) },
        },
        {
          provide: ExamBackendService,
          useValue: {
            startExam: vi.fn().mockResolvedValue({
              attemptId: 'attempt-1',
              durationMinutes: catalogItem.durationMinutes,
              exam,
            }),
            getPdfUrl: vi.fn().mockResolvedValue({ url: exam.studyPdfUrl }),
            saveAnswer: vi.fn().mockResolvedValue(undefined),
            submitExam: vi.fn().mockResolvedValue({}),
          },
        },
        { provide: ExamCatalogService, useValue: catalog },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExamRunner);
    state = TestBed.inject(ExamStateService);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('espera a cargar un catálogo inicialmente vacío antes de usar sus metadatos', () => {
    expect(state.durationSeconds()).toBe(20 * 60);
  });
});
