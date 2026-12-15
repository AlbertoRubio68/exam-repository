import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import type {
  T1AttemptProjection,
  T1Availability,
  T1PilotMode,
  T1QuestionView,
  T1Summary,
} from '../../models/t1-pilot.model';
import { AuthService } from '../../services/auth.service';
import { T1PilotService, T1PilotServiceError } from '../../services/t1-pilot.service';
import { T1PilotComponent } from './t1-pilot';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function availability(overrides: Partial<T1Availability> = {}): T1Availability {
  return {
    total: 100,
    unseen: 40,
    possibleSizes: [10, 20, 30, 50],
    needsConsent: false,
    availabilityRevision: 'revision-1',
    ...overrides,
  };
}

function attempt(mode: T1PilotMode = 'exam', overrides: Partial<T1AttemptProjection> = {}) {
  return {
    attemptId: 'attempt-1',
    presentationId: 'presentation-1',
    mode,
    deadline: null,
    size: 10,
    status: 'in_progress',
    revision: 0,
    questions: Array.from({ length: 10 }, (_, index) => ({
      ordinal: index + 1,
      prompt: `Synthetic prompt ${index + 1}`,
      options: ['Opció A', 'Opció B', 'Opció C', 'Opció D'],
      selectedOption: null,
      firstCheck: null,
    })),
    ...overrides,
  } satisfies T1AttemptProjection;
}

function viewFor(ordinal: number, overrides: Partial<T1QuestionView> = {}): T1QuestionView {
  return {
    ordinal,
    prompt: `Synthetic prompt ${ordinal}`,
    options: ['Opció A', 'Opció B', 'Opció C', 'Opció D'],
    selectedOption: null,
    firstCheck: null,
    ...overrides,
  };
}

function summary(overrides: Partial<T1Summary> = {}): T1Summary {
  return {
    attemptId: 'attempt-1',
    completedAt: '2026-12-15T10:00:00.000Z',
    correct: 7,
    incorrect: 2,
    blank: 1,
    checked: 0,
    gradedAtClose: 3,
    score: 5.67,
    ...overrides,
  };
}

type PilotMock = {
  availability: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  view: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  check: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
  submit: ReturnType<typeof vi.fn>;
  latest: ReturnType<typeof vi.fn>;
  guide: ReturnType<typeof vi.fn>;
};

describe('T1PilotComponent', () => {
  let fixture: ComponentFixture<T1PilotComponent>;
  let element: HTMLElement;
  let component: T1PilotComponent;
  let pilot: PilotMock;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    pilot = {
      availability: vi.fn().mockResolvedValue(availability()),
      start: vi.fn().mockImplementation(async (mode: T1PilotMode) => attempt(mode)),
      view: vi.fn().mockImplementation(async (_attemptId: string, ordinal: number) => viewFor(ordinal)),
      save: vi.fn().mockResolvedValue({ revision: 1 }),
      check: vi.fn().mockResolvedValue({ revision: 2, correct: true }),
      restore: vi.fn().mockResolvedValue(attempt()),
      submit: vi.fn().mockResolvedValue(summary()),
      latest: vi.fn().mockImplementation(async (mode: T1PilotMode) =>
        mode === 'exam' ? summary() : null,
      ),
      guide: vi.fn().mockResolvedValue({
        url: 'https://example.invalid/guia.pdf',
        expiresAt: '2026-12-15T11:00:00.000Z',
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  async function stabilize(): Promise<void> {
    for (let index = 0; index < 4; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      await fixture.whenStable();
    }
    fixture.detectChanges();
  }

  async function createComponent(authenticated = true): Promise<void> {
    const session = authenticated ? { user: { id: 'synthetic-user' } } : null;
    const auth = {
      session: signal(session),
      whenReady: vi.fn().mockResolvedValue(session),
    };
    await TestBed.configureTestingModule({
      imports: [T1PilotComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: T1PilotService, useValue: pilot },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(T1PilotComponent);
    component = fixture.componentInstance;
    element = fixture.nativeElement as HTMLElement;
    await stabilize();
  }

  function button(testId: string): HTMLButtonElement | null {
    return element.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
  }

  async function startExamWithoutConsent(): Promise<void> {
    await createComponent();
    const start = button('start-button');
    expect(start?.disabled).toBe(false);
    start?.click();
    await stabilize();
    expect(pilot.start).toHaveBeenCalledOnce();
  }

  it('muestra el inicio de sesión y no consulta el pilot si no hay sesión', async () => {
    await createComponent(false);

    expect(element.textContent).toContain('Cal iniciar sessió');
    expect(element.querySelector('a[routerlink="/auth/login"]')).not.toBeNull();
    expect(pilot.availability).not.toHaveBeenCalled();
    expect(pilot.latest).not.toHaveBeenCalled();
  });

  it('rechaza el acceso cuando el servidor devuelve PILOT_ACCESS_REQUIRED', async () => {
    pilot.availability.mockRejectedValue(
      new T1PilotServiceError('Acceso restringido', 'PILOT_ACCESS_REQUIRED', 403),
    );
    await createComponent();

    expect(element.querySelector('[data-testid="access-denied"]')).not.toBeNull();
    expect(element.textContent).toContain('no té accés actiu');
    expect(pilot.latest).not.toHaveBeenCalled();
  });

  it('ofrece examen y estudio, filtra tamaños a 10/20/30/50 y no simula tiempo', async () => {
    pilot.availability.mockResolvedValue(
      availability({ possibleSizes: [10, 20, 30, 40, 50] as T1Availability['possibleSizes'] }),
    );
    await createComponent();

    expect(element.querySelector('[data-testid="mode-exam"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="mode-study"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="size-10"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="size-20"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="size-30"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="size-50"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="size-40"]')).toBeNull();
    expect(component.visibleSizes()).toEqual([10, 20, 30, 50]);
    expect(element.textContent).toContain('no té cronòmetre ni hora de tancament');
    expect(element.textContent).not.toContain('Temps restant');
    expect(element.textContent).not.toContain('compte enrere');
  });

  it('requiere confirmación explícita antes de repetir preguntas vistas', async () => {
    pilot.availability.mockResolvedValue(availability({ needsConsent: true }));
    await createComponent();

    expect(element.querySelector('[data-testid="consent-box"]')).not.toBeNull();
    expect(button('start-button')?.disabled).toBe(true);
    button('start-button')?.click();
    await stabilize();
    expect(pilot.start).not.toHaveBeenCalled();

    component.consentConfirmed.set(true);
    fixture.detectChanges();
    expect(button('start-button')?.disabled).toBe(false);
    button('start-button')?.click();
    await stabilize();

    expect(pilot.start).toHaveBeenCalledOnce();
    expect(pilot.start.mock.calls[0][0]).toBe('exam');
    expect(pilot.start.mock.calls[0][1]).toMatchObject({
      size: 10,
      availabilityRevision: 'revision-1',
      allowSeen: true,
    });
    expect(pilot.start.mock.calls[0][1].idempotencyKey).toMatch(UUID_PATTERN);
  });

  it('inicia sin consentimiento cuando no hay repetición y muestra el intento sin cronómetro', async () => {
    await startExamWithoutConsent();

    expect(pilot.start.mock.calls[0][1]).toMatchObject({
      size: 10,
      availabilityRevision: 'revision-1',
      allowSeen: false,
    });
    expect(pilot.view).toHaveBeenCalledWith('attempt-1', 1, 'presentation-1');
    expect(element.querySelector('[data-testid="question-prompt"]')?.textContent).toContain(
      'Synthetic prompt 1',
    );
    expect(element.querySelector('[data-testid="check-button"]')).toBeNull();
    expect(element.querySelector('[data-testid="check-feedback"]')).toBeNull();
    expect(element.textContent).toContain('Sense límit de temps');
    expect(element.textContent).not.toContain('Temps restant');
    expect(component.attempt()?.deadline).toBeNull();
  });

  it('reconsulta la disponibilidad al cambiar de modo o tamaño y exige nueva confirmación', async () => {
    pilot.availability.mockImplementation(async (mode: T1PilotMode, size: number) =>
      availability({ needsConsent: mode === 'study' && size === 20 }),
    );
    await createComponent();
    component.consentConfirmed.set(true);

    component.selectMode('study');
    await stabilize();
    expect(pilot.availability).toHaveBeenLastCalledWith('study', 10);
    expect(component.consentConfirmed()).toBe(false);

    component.selectSize(20);
    await stabilize();
    expect(pilot.availability).toHaveBeenLastCalledWith('study', 20);
    expect(component.consentConfirmed()).toBe(false);
    expect(component.needsConsent()).toBe(true);
    expect(button('start-button')?.disabled).toBe(true);
  });

  it('navega entre preguntas, reconoce la presentación y guarda con revisión', async () => {
    await startExamWithoutConsent();

    button('question-nav-2')?.click();
    await stabilize();
    expect(pilot.view).toHaveBeenLastCalledWith('attempt-1', 2, 'presentation-1');
    expect(element.querySelector('[data-testid="question-prompt"]')?.textContent).toContain(
      'Synthetic prompt 2',
    );

    component.selectOption(1);
    fixture.detectChanges();
    button('save-button')?.click();
    await stabilize();

    expect(pilot.save).toHaveBeenCalledWith({
      attemptId: 'attempt-1',
      ordinal: 2,
      selectedOption: 1,
      revision: 0,
      idempotencyKey: expect.stringMatching(UUID_PATTERN),
    });
    expect(element.textContent).toContain('Resposta desada.');

    pilot.save.mockResolvedValueOnce({ revision: 2 });
    component.selectOption(3);
    fixture.detectChanges();
    button('save-button')?.click();
    await stabilize();
    expect(pilot.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ordinal: 2, selectedOption: 3, revision: 1 }),
    );
  });

  it('corrige solo en modo estudio, muestra el resultado del servidor y bloquea la respuesta', async () => {
    await createComponent();
    component.selectMode('study');
    await stabilize();
    button('start-button')?.click();
    await stabilize();

    component.selectOption(2);
    fixture.detectChanges();
    expect(element.querySelector('[data-testid="check-button"]')).not.toBeNull();
    button('check-button')?.click();
    await stabilize();

    expect(pilot.check).toHaveBeenCalledWith({
      attemptId: 'attempt-1',
      ordinal: 1,
      selectedOption: 2,
      revision: 0,
    });
    expect(element.querySelector('[data-testid="check-feedback"]')?.textContent).toContain(
      'Correcció del servidor: correcta.',
    );
    expect(component.currentAnswerLocked()).toBe(true);
    expect(button('check-button')?.disabled).toBe(true);
    expect(button('save-button')?.disabled).toBe(true);
  });

  it('oculta explicacions i referències en estudi fins a la primera comprovació i després les mostra amb la guia', async () => {
    pilot.view
      .mockResolvedValueOnce(viewFor(1))
      .mockResolvedValueOnce(
        viewFor(1, {
          selectedOption: 2,
          firstCheck: { correct: true, selectedOption: 2, revision: 2 },
          correctOption: 2,
          explanation: 'Explicació sintètica',
          reference: 'Tema 1, pàgina 4',
        }),
      );
    await createComponent();
    component.selectMode('study');
    await stabilize();
    button('start-button')?.click();
    await stabilize();

    component.selectOption(2);
    fixture.detectChanges();
    expect(element.querySelector('[data-testid="check-explanation"]')).toBeNull();
    expect(element.querySelector('[data-testid="check-reference"]')).toBeNull();
    expect(element.querySelector('[data-testid="study-guide-link"]')).toBeNull();
    expect(pilot.guide).not.toHaveBeenCalled();

    button('check-button')?.click();
    await stabilize();

    expect(element.querySelector('[data-testid="check-explanation"]')?.textContent).toContain(
      'Explicació sintètica',
    );
    expect(element.querySelector('[data-testid="check-reference"]')?.textContent).toContain(
      'Referència: Tema 1, pàgina 4',
    );
    expect(pilot.guide).toHaveBeenCalledWith('attempt-1');
    expect(
      element.querySelector<HTMLAnchorElement>('[data-testid="study-guide-link"]')?.getAttribute('href'),
    ).toBe('https://example.invalid/guia.pdf');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBe('attempt-1');
  });

  it('no expone solución, referència ni guia durant un examen actiu', async () => {
    pilot.view.mockImplementation(async (_attemptId: string, ordinal: number) =>
      viewFor(ordinal, { correctOption: null, explanation: null, reference: null }),
    );
    await startExamWithoutConsent();

    expect(element.querySelector('[data-testid="exam-reveal-notice"]')?.textContent).toContain(
      'quan tanquis l’examen',
    );
    expect(element.querySelector('[data-testid="check-explanation"]')).toBeNull();
    expect(element.querySelector('[data-testid="check-reference"]')).toBeNull();
    expect(element.querySelector('[data-testid="study-guide-link"]')).toBeNull();
    expect(element.querySelector('[data-testid="study-guide-button"]')).toBeNull();
    expect(pilot.guide).not.toHaveBeenCalled();
  });

  it('muestra la revisión del intento cerrado con respuesta correcta, explicación, referencia y guía', async () => {
    pilot.restore.mockResolvedValueOnce(
      attempt('study', {
        status: 'submitted',
        questions: attempt('study').questions.map((question, index) =>
          index === 0
            ? {
                ...question,
                selectedOption: 2,
                firstCheck: { correct: true, selectedOption: 2, revision: 2 },
                correctOption: 2,
                explanation: 'Explicació de tancament',
                reference: 'Tema 1, pàgina 8',
              }
            : question,
        ),
      }),
    );
    await createComponent();
    component.selectMode('study');
    await stabilize();
    button('start-button')?.click();
    await stabilize();
    pilot.submit.mockResolvedValueOnce(summary({ score: null, checked: 1 }));
    button('submit-button')?.click();
    await stabilize();

    expect(element.querySelector('[data-testid="summary-card"]')).not.toBeNull();
    const review = element.querySelector('[data-testid="summary-review"]');
    expect(review?.textContent).toContain('Resposta correcta: Opció C');
    expect(review?.textContent).toContain('Explicació de tancament');
    expect(review?.textContent).toContain('Referència: Tema 1, pàgina 8');
    expect(
      element
        .querySelector<HTMLAnchorElement>('[data-testid="summary-guide-link"]')
        ?.getAttribute('href'),
    ).toBe('https://example.invalid/guia.pdf');
    expect(pilot.restore).toHaveBeenCalledWith('attempt-1');
    expect(pilot.guide).toHaveBeenCalledWith('attempt-1');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBeNull();
  });

  it('mantiene el resumen aunque falle la revisión o la guía', async () => {
    await startExamWithoutConsent();
    pilot.restore.mockRejectedValueOnce(
      new T1PilotServiceError('Revisión no disponible', 'INTERNAL_ERROR', 500),
    );
    pilot.guide.mockRejectedValueOnce(
      new T1PilotServiceError('Guía no disponible', 'GUIDE_UNAVAILABLE', 409),
    );
    button('submit-button')?.click();
    await stabilize();

    expect(element.querySelector('[data-testid="summary-card"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="summary-correct"]')?.textContent?.trim()).toBe('7');
    expect(element.querySelector('[data-testid="summary-review"]')).toBeNull();
    expect(element.querySelector('[data-testid="summary-review-error"]')).not.toBeNull();
  });

  it('limpia el intento activo si view devuelve un intento no disponible', async () => {
    await startExamWithoutConsent();
    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBe('attempt-1');

    pilot.view.mockRejectedValueOnce(
      new T1PilotServiceError('Aquest intent ja no està disponible.', 'ATTEMPT_UNAVAILABLE', 409),
    );
    pilot.restore.mockResolvedValueOnce({ processed: true, detailAvailable: false });
    button('question-nav-2')?.click();
    await stabilize();

    expect(pilot.restore).toHaveBeenCalledWith('attempt-1');
    expect(component.attempt()).toBeNull();
    expect(component.currentQuestion()).toBeNull();
    expect(component.selection()).toBeNull();
    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBeNull();
    expect(element.textContent).toContain('ja no està disponible');
    expect(element.textContent).not.toContain('no és vàlida');
    expect(button('start-button')).not.toBeNull();
  });

  it('bloquea navegación y cierre con selección sin guardar y los reanuda tras guardar', async () => {
    await startExamWithoutConsent();
    component.selectOption(2);
    fixture.detectChanges();

    expect(component.hasUnsavedSelection()).toBe(true);
    expect(element.querySelector('[data-testid="unsaved-selection"]')).not.toBeNull();

    const viewCalls = pilot.view.mock.calls.length;
    button('question-nav-2')?.click();
    await stabilize();
    expect(pilot.view).toHaveBeenCalledTimes(viewCalls);
    expect(component.currentOrdinal()).toBe(1);
    expect(element.textContent).toContain('selecció sense desar');

    button('submit-button')?.click();
    await stabilize();
    expect(pilot.submit).not.toHaveBeenCalled();
    expect(component.attempt()).not.toBeNull();
    expect(component.summary()).toBeNull();

    pilot.save.mockResolvedValueOnce({ revision: 1 });
    button('save-button')?.click();
    await stabilize();
    expect(component.hasUnsavedSelection()).toBe(false);
    expect(element.querySelector('[data-testid="unsaved-selection"]')).toBeNull();

    button('question-nav-2')?.click();
    await stabilize();
    expect(pilot.view).toHaveBeenLastCalledWith('attempt-1', 2, 'presentation-1');

    button('submit-button')?.click();
    await stabilize();
    expect(pilot.submit).toHaveBeenCalledWith('attempt-1');
  });

  it('restaura el intento ante REVISION_CONFLICT y reutiliza la revisión vigente', async () => {
    const restored = attempt('exam', {
      revision: 4,
      questions: attempt().questions.map((question) =>
        question.ordinal === 2 ? { ...question, selectedOption: 2 } : question,
      ),
    });
    pilot.restore.mockResolvedValue(restored);
    pilot.view
      .mockResolvedValueOnce(viewFor(1))
      .mockResolvedValueOnce(viewFor(2))
      .mockResolvedValueOnce(viewFor(2, { selectedOption: 2 }));
    await startExamWithoutConsent();
    button('question-nav-2')?.click();
    await stabilize();
    pilot.save.mockRejectedValueOnce(
      new T1PilotServiceError('Conflicto', 'REVISION_CONFLICT', 409),
    );
    component.selectOption(0);
    fixture.detectChanges();
    button('save-button')?.click();
    await stabilize();

    expect(pilot.restore).toHaveBeenCalledWith('attempt-1');
    expect(component.selection()).toBe(2);
    expect(element.textContent).toContain('L’estat de l’intent ha canviat');

    pilot.save.mockResolvedValueOnce({ revision: 5 });
    component.selectOption(3);
    fixture.detectChanges();
    button('save-button')?.click();
    await stabilize();
    expect(pilot.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ordinal: 2, selectedOption: 3, revision: 4 }),
    );
  });

  it('reconsulta la disponibilidad y retira el consentimiento ante AVAILABILITY_CHANGED', async () => {
    pilot.availability.mockResolvedValue(availability({ needsConsent: true }));
    pilot.start.mockRejectedValueOnce(
      new T1PilotServiceError('Cambió', 'AVAILABILITY_CHANGED', 409),
    );
    await createComponent();
    component.consentConfirmed.set(true);
    fixture.detectChanges();
    button('start-button')?.click();
    await stabilize();

    expect(pilot.availability).toHaveBeenCalledTimes(2);
    expect(component.consentConfirmed()).toBe(false);
    expect(component.attempt()).toBeNull();
    expect(element.textContent).toContain('La disponibilitat ha canviat');
    expect(button('start-button')?.disabled).toBe(true);
  });

  it('muestra la corrección al cerrar sin exponer soluciones y actualiza el historial', async () => {
    await startExamWithoutConsent();
    const submit = button('submit-button');
    submit?.click();
    await stabilize();

    expect(pilot.submit).toHaveBeenCalledWith('attempt-1');
    expect(component.attempt()).toBeNull();
    expect(element.querySelector('[data-testid="summary-correct"]')?.textContent?.trim()).toBe('7');
    expect(element.querySelector('[data-testid="summary-score"]')?.textContent?.trim()).toBe(
      '5,67 / 10',
    );
    expect(element.querySelector('[data-testid="check-feedback"]')).toBeNull();
    expect(element.textContent).toContain('no es mostra cap solució');
    expect(pilot.latest).toHaveBeenCalledWith('exam');
    expect(pilot.latest).toHaveBeenCalledWith('study');
    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBeNull();
  });

  it('muestra Sense nota para practicas y el error de estado si el servidor rechaza una vista', async () => {
    pilot.availability.mockResolvedValue(availability({ needsConsent: false }));
    pilot.start.mockImplementation(async (mode: T1PilotMode) =>
      mode === 'study' ? attempt('study') : attempt('exam'),
    );
    await createComponent();
    component.selectMode('study');
    await stabilize();
    pilot.view
      .mockResolvedValueOnce(viewFor(1))
      .mockRejectedValueOnce(
        new T1PilotServiceError('Presentación inválida', 'PRESENTATION_MISMATCH', 409),
      );
    button('start-button')?.click();
    await stabilize();
    button('question-nav-2')?.click();
    await stabilize();

    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'La presentació de les preguntes no coincideix',
    );
    expect(component.attempt()).not.toBeNull();

    pilot.submit.mockResolvedValueOnce(summary({ score: null, correct: 5, checked: 5 }));
    button('submit-button')?.click();
    await stabilize();
    expect(element.querySelector('[data-testid="summary-score"]')?.textContent?.trim()).toBe(
      'Sense nota (pràctica)',
    );
  });

  it('muestra historial retenido por modo con la regla de conservación', async () => {
    pilot.latest.mockImplementation(async (mode: T1PilotMode) =>
      mode === 'exam'
        ? summary({ correct: 7, score: 5.67 })
        : summary({ attemptId: 'attempt-2', correct: 5, score: null, checked: 5 }),
    );
    await createComponent();

    expect(element.querySelector('[data-testid="retention-note"]')?.textContent).toContain(
      'Només es conserva el darrer resultat tancat de cada mode',
    );
    expect(element.querySelector('[data-testid="latest-exam"]')?.textContent).toContain('7 correctes');
    expect(element.querySelector('[data-testid="latest-study"]')?.textContent).toContain(
      '5 comprovades durant la pràctica',
    );
  });

  it('restaura un intento guardado en la sesión y trata los ya no disponibles', async () => {
    sessionStorage.setItem('t1-pilot-active-attempt', 'attempt-1');
    await createComponent();

    expect(pilot.restore).toHaveBeenCalledWith('attempt-1');
    expect(pilot.view).toHaveBeenCalledWith('attempt-1', 1, 'presentation-1');
    expect(element.querySelector('[data-testid="question-block"]')).not.toBeNull();

    TestBed.resetTestingModule();
    sessionStorage.setItem('t1-pilot-active-attempt', 'attempt-old');
    pilot.restore.mockResolvedValueOnce({ processed: true, detailAvailable: false });
    fixture = undefined as unknown as ComponentFixture<T1PilotComponent>;
    await createComponent();

    expect(sessionStorage.getItem('t1-pilot-active-attempt')).toBeNull();
    expect(element.textContent).toContain('ja no està disponible');
    expect(button('start-button')).not.toBeNull();
  });
});
