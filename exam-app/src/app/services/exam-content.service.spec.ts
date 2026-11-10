import { TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { ExamContentService } from './exam-content.service';

describe('ExamContentService', () => {
  let service: ExamContentService;
  let invoke: ReturnType<typeof vi.fn>;

  const content = {
    examId: 'official-a',
    title: 'Examen oficial',
    pdfUrl: 'https://signed.example/questionnaire.pdf?token=one',
    studyPdfUrl: 'https://signed.example/study.pdf?token=one',
    questions: [
      {
        id: 1,
        question: 'Pregunta privada',
        options: ['A', 'B'],
        correctAnswer: 0,
        pdfReference: { page: 1, label: 'p. 1' },
        studyReference: { page: 2, label: 'Tema', anchor: 'fragmento' },
        explanation: 'Respuesta privada',
      },
    ],
  };

  beforeEach(() => {
    invoke = vi.fn().mockResolvedValue({ data: content, error: null });
    const client = { functions: { invoke } } as unknown as SupabaseClient;
    TestBed.configureTestingModule({ providers: [{ provide: AUTH_CLIENT, useValue: client }] });
    service = TestBed.inject(ExamContentService);
  });

  it('solicita el examen a la Edge Function autorizada y conserva las referencias', async () => {
    const loaded = await service.loadExam('official-a').toPromise();

    expect(invoke).toHaveBeenCalledWith('exam-content', { body: { examId: 'official-a' } });
    expect(loaded).toEqual(content);
    expect(loaded?.questions[0].studyReference.anchor).toBe('fragmento');
  });

  it('comparte la petición mientras la respuesta está cacheada', async () => {
    const first = service.loadExam('official-a');
    const second = service.loadExam('official-a');

    expect(first).toBe(second);
    await Promise.all([first.toPromise(), second.toPromise()]);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('permite renovar las URLs firmadas invalidando la entrada', async () => {
    await service.loadExam('official-a').toPromise();
    service.invalidate('official-a');
    await service.loadExam('official-a').toPromise();

    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('convierte una respuesta sin contenido en un error estructurado', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: null });

    await expect(service.loadExam('missing').toPromise()).rejects.toMatchObject({
      code: 'CONTENT_UNAVAILABLE',
      examId: 'missing',
    });
  });

  it('clasifica por el estado HTTP de un error de Edge Function', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: { name: 'FunctionsHttpError', context: { status: 403 } },
    });

    await expect(service.loadExam('private-exam').toPromise()).rejects.toMatchObject({
      code: 'CONTENT_UNAUTHORIZED',
      examId: 'private-exam',
    });
  });
});
