import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AUTH_CLIENT } from './auth-client';
import { ExamBackendService, ServerExamResult, stripAnswerKey } from './exam-backend.service';

function buildClient() {
  return {
    functions: {
      invoke: vi.fn(),
    },
  };
}

describe('ExamBackendService', () => {
  let service: ExamBackendService;
  let client: ReturnType<typeof buildClient>;

  beforeEach(() => {
    client = buildClient();
    TestBed.configureTestingModule({
      providers: [{ provide: AUTH_CLIENT, useValue: client }],
    });
    service = TestBed.inject(ExamBackendService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('inicia el examen invocando la función con el slug exacto', async () => {
    const response = {
      attemptId: 'attempt-1',
      exam: { examId: 'exam-1', title: 'Examen', questions: [] },
    };
    client.functions.invoke.mockResolvedValue({ data: response, error: null });

    await expect(service.startExam('exam-1')).resolves.toEqual(response);
    expect(client.functions.invoke).toHaveBeenCalledWith('start-exam', {
      body: { examId: 'exam-1' },
    });
  });

  it('persiste respuestas y entrega el intento usando funciones server-side', async () => {
    client.functions.invoke
      .mockResolvedValueOnce({ data: { saved: true }, error: null })
      .mockResolvedValueOnce({
        data: { total: 1, correct: 1 } satisfies Partial<ServerExamResult>,
        error: null,
      });

    await service.saveAnswer('attempt-1', 7, 2);
    await service.submitExam('attempt-1', [{ questionId: 7, selectedOption: 2 }]);

    expect(client.functions.invoke).toHaveBeenNthCalledWith(1, 'save-answer', {
      body: { attemptId: 'attempt-1', questionId: '7', selectedOption: 2 },
    });
    expect(client.functions.invoke).toHaveBeenNthCalledWith(2, 'submit-exam', {
      body: {
        attemptId: 'attempt-1',
        answers: [{ questionId: '7', selectedOption: 2 }],
      },
    });
  });

  it('convierte un examen completo en su representación pública sin clave de respuestas', () => {
    const publicExam = stripAnswerKey({
      examId: 'exam-1',
      title: 'Examen',
      pdfUrl: 'signed-questionnaire.pdf',
      studyPdfUrl: 'signed-study.pdf',
      questions: [
        {
          id: 1,
          question: 'Pregunta',
          options: ['A', 'B'],
          correctAnswer: 1,
          pdfReference: { page: 1, label: 'p. 1' },
          studyReference: { page: 2, label: 'p. 2' },
          explanation: 'Explicación',
        },
      ],
    });

    expect(publicExam.questions[0]).not.toHaveProperty('correctAnswer');
    expect(publicExam.questions[0]).toMatchObject({ question: 'Pregunta', options: ['A', 'B'] });
  });
});
