import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { AUTH_CLIENT } from './auth-client';
import { AuthService } from './auth.service';
import {
  T1PilotService,
  T1PilotServiceError,
  newT1IdempotencyKey,
} from './t1-pilot.service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function buildClient() {
  return {
    functions: { invoke: vi.fn() },
  } as unknown as SupabaseClient & { functions: { invoke: ReturnType<typeof vi.fn> } };
}

function buildAuthService(authenticated = true) {
  return {
    session: signal(authenticated ? { user: { id: 'synthetic-user' } } : null),
    whenReady: vi.fn(async () => null),
  } as unknown as AuthService;
}

function availability() {
  return {
    total: 100,
    unseen: 15,
    possibleSizes: [10, 20, 30, 50],
    needsConsent: true,
    availabilityRevision: 'revision-1',
  };
}

function attempt(mode: 'exam' | 'study' = 'exam') {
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
    })),
  };
}

function summary() {
  return {
    attemptId: 'attempt-1',
    completedAt: '2026-12-15T10:00:00.000Z',
    correct: 7,
    incorrect: 2,
    blank: 1,
    checked: 0,
    gradedAtClose: 3,
    score: 5.67,
  };
}

describe('T1PilotService', () => {
  let service: T1PilotService;
  let client: ReturnType<typeof buildClient>;
  let auth: AuthService;

  beforeEach(() => {
    client = buildClient();
    auth = buildAuthService();
    TestBed.configureTestingModule({
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        { provide: AuthService, useValue: auth },
      ],
    });
    service = TestBed.inject(T1PilotService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('consulta la disponibilitat y proyecta solo los campos públicos', async () => {
    client.functions.invoke.mockResolvedValue({
      data: { data: { ...availability(), hiddenKey: 'not-forwarded' } },
      error: null,
    });

    await expect(service.availability('exam', 10)).resolves.toEqual(availability());
    expect(client.functions.invoke).toHaveBeenCalledWith('t1-pilot', {
      body: { action: 'availability', mode: 'exam', size: 10 },
    });
    expect(auth.whenReady).toHaveBeenCalledOnce();
  });

  it('inicia examen y estudio con el contrato exacto y sin campos de solución ocultos', async () => {
    const start = {
      ...attempt(),
      questions: attempt().questions.map((question) => ({
        ...question,
        correctOption: null,
        explanation: null,
        reference: null,
      })),
    };
    client.functions.invoke.mockResolvedValueOnce({ data: { data: start }, error: null });

    const projection = await service.start('exam', {
      size: 10,
      availabilityRevision: 'revision-1',
      allowSeen: true,
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
    });

    expect(client.functions.invoke).toHaveBeenCalledWith('t1-pilot', {
      body: {
        action: 'start_exam',
        size: 10,
        availabilityRevision: 'revision-1',
        allowSeen: true,
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      },
    });
    expect(projection.deadline).toBeNull();
    expect(projection.questions).toHaveLength(10);
    expect(projection.questions[0].correctOption).toBeNull();
    expect(projection.questions[0].explanation).toBeNull();
    expect(projection.questions[0].reference).toBeNull();

    client.functions.invoke.mockResolvedValueOnce({ data: { data: attempt('study') }, error: null });
    await service.start('study', {
      size: 20,
      availabilityRevision: 'revision-1',
      allowSeen: false,
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
    });
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: {
        action: 'start_study',
        size: 20,
        availabilityRevision: 'revision-1',
        allowSeen: false,
        idempotencyKey: '22222222-2222-4222-8222-222222222222',
      },
    });
  });

  it('envía view, save y check con los campos permitidos', async () => {
    client.functions.invoke.mockResolvedValueOnce({
      data: {
        data: {
          ordinal: 1,
          prompt: 'Synthetic prompt 1',
          options: ['Opció A', 'Opció B', 'Opció C', 'Opció D'],
          selectedOption: null,
          firstCheck: null,
          correctOption: null,
          explanation: null,
          reference: null,
        },
      },
      error: null,
    });

    const view = await service.view('attempt-1', 1, 'presentation-1');
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: { action: 'view', attemptId: 'attempt-1', ordinal: 1, presentationId: 'presentation-1' },
    });
    expect(view.selectedOption).toBeNull();
    expect(view.correctOption).toBeNull();
    expect(view.explanation).toBeNull();
    expect(view.reference).toBeNull();

    client.functions.invoke.mockResolvedValueOnce({
      data: {
        data: {
          ordinal: 1,
          prompt: 'Synthetic prompt 1',
          options: ['Opció A', 'Opció B', 'Opció C', 'Opció D'],
          selectedOption: 2,
          firstCheck: { correct: true, selectedOption: 2, revision: 2 },
          correctOption: 2,
          explanation: 'Explicació de la pregunta',
          reference: 'Tema 1, pàgina 3',
        },
      },
      error: null,
    });
    const revealed = await service.view('attempt-1', 1, 'presentation-1');
    expect(revealed.correctOption).toBe(2);
    expect(revealed.explanation).toBe('Explicació de la pregunta');
    expect(revealed.reference).toBe('Tema 1, pàgina 3');

    client.functions.invoke.mockResolvedValueOnce({ data: { data: { revision: 1 } }, error: null });
    await expect(
      service.save({
        attemptId: 'attempt-1',
        ordinal: 1,
        selectedOption: 2,
        revision: 0,
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
      }),
    ).resolves.toEqual({ revision: 1 });
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: {
        action: 'save',
        attemptId: 'attempt-1',
        ordinal: 1,
        selectedOption: 2,
        revision: 0,
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
      },
    });

    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { revision: 2, correct: true } },
      error: null,
    });
    await expect(
      service.check({
        attemptId: 'attempt-1',
        ordinal: 1,
        selectedOption: 2,
        revision: 1,
      }),
    ).resolves.toEqual({ revision: 2, correct: true });
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: {
        action: 'check',
        attemptId: 'attempt-1',
        ordinal: 1,
        selectedOption: 2,
        revision: 1,
      },
    });
  });

  it('mapea la proyección de intento no disponible de view, save y check a ATTEMPT_UNAVAILABLE', async () => {
    const unavailable = {
      data: { data: { processed: true, detailAvailable: false } },
      error: null,
    };

    client.functions.invoke.mockResolvedValueOnce(unavailable);
    await expect(
      service.view('attempt-1', 1, 'presentation-1'),
    ).rejects.toMatchObject({ code: 'ATTEMPT_UNAVAILABLE' });

    client.functions.invoke.mockResolvedValueOnce(unavailable);
    await expect(
      service.save({
        attemptId: 'attempt-1',
        ordinal: 1,
        selectedOption: 0,
        revision: 0,
        idempotencyKey: '55555555-5555-4555-8555-555555555555',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_UNAVAILABLE' });

    client.functions.invoke.mockResolvedValueOnce(unavailable);
    await expect(
      service.check({ attemptId: 'attempt-1', ordinal: 1, selectedOption: 0, revision: 0 }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_UNAVAILABLE' });
  });

  it('restaura el estado y reconoce un intento ya no disponible', async () => {
    client.functions.invoke.mockResolvedValueOnce({
      data: {
        data: {
          ...attempt(),
          revision: 3,
          questions: attempt().questions.map((question, index) =>
            index === 0 ? { ...question, selectedOption: 1, firstCheck: null } : question,
          ),
        },
      },
      error: null,
    });

    const restored = await service.restore('attempt-1');
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: { action: 'restore', attemptId: 'attempt-1' },
    });
    expect(restored).toMatchObject({ revision: 3, status: 'in_progress' });
    if ('questions' in restored) {
      expect(restored.questions[0].selectedOption).toBe(1);
    }

    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { processed: true, detailAvailable: false } },
      error: null,
    });
    await expect(service.restore('attempt-1')).resolves.toEqual({
      processed: true,
      detailAvailable: false,
    });
  });

  it('cierra el intento y consulta el último resultado retenido por modo', async () => {
    client.functions.invoke.mockResolvedValueOnce({ data: { data: summary() }, error: null });
    await expect(service.submit('attempt-1')).resolves.toEqual(summary());
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: { action: 'submit', attemptId: 'attempt-1' },
    });

    client.functions.invoke.mockResolvedValueOnce({ data: { data: summary() }, error: null });
    await expect(service.latest('exam')).resolves.toEqual(summary());
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: { action: 'latest', mode: 'exam' },
    });

    client.functions.invoke.mockResolvedValueOnce({ data: { data: null }, error: null });
    await expect(service.latest('study')).resolves.toBeNull();
  });

  it('rechaza un intento con deadline o preguntas mal formadas', async () => {
    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { ...attempt(), deadline: '2026-12-15T10:30:00.000Z' } },
      error: null,
    });
    await expect(
      service.start('exam', {
        size: 10,
        availabilityRevision: 'revision-1',
        allowSeen: false,
        idempotencyKey: '44444444-4444-4444-8444-444444444444',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { data: { invalid: true } } },
      error: null,
    });
    await expect(service.availability('exam', 10)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('no invoca la función sin sesión activa', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AUTH_CLIENT, useValue: client },
        { provide: AuthService, useValue: buildAuthService(false) },
      ],
    });
    service = TestBed.inject(T1PilotService);

    await expect(service.availability('exam', 10)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });

  it('normaliza errores del contrato sin registrar detalles', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
    ];
    client.functions.invoke.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Edge function returned a non-2xx status code',
        context: { status: 403, json: async () => ({ error: 'PILOT_ACCESS_REQUIRED' }) },
      },
    });

    await expect(service.availability('exam', 10)).rejects.toEqual(
      expect.objectContaining<Partial<T1PilotServiceError>>({
        code: 'PILOT_ACCESS_REQUIRED',
        status: 403,
      }),
    );
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();

    client.functions.invoke.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Error controlado',
        context: {
          status: 400,
          json: async () => ({ error: { code: 'INVALID_SIZE', message: 'Mida no admesa' } }),
        },
      },
    });
    await expect(service.availability('exam', 10)).rejects.toMatchObject({
      code: 'INVALID_SIZE',
      status: 400,
      message: 'Mida no admesa',
    });
  });

  it('solicita la guía firmada y mapea GUIDE_UNAVAILABLE o intent no disponible', async () => {
    client.functions.invoke.mockResolvedValueOnce({
      data: {
        data: {
          url: 'https://example.invalid/storage/guides/guia.pdf?token=synthetic',
          expiresAt: '2026-12-15T11:00:00.000Z',
        },
      },
      error: null,
    });

    await expect(service.guide('attempt-1')).resolves.toEqual({
      url: 'https://example.invalid/storage/guides/guia.pdf?token=synthetic',
      expiresAt: '2026-12-15T11:00:00.000Z',
    });
    expect(client.functions.invoke).toHaveBeenLastCalledWith('t1-pilot', {
      body: { action: 'guide', attemptId: 'attempt-1' },
    });

    client.functions.invoke.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Edge function returned a non-2xx status code',
        context: { status: 409, json: async () => ({ error: 'GUIDE_UNAVAILABLE' }) },
      },
    });
    await expect(service.guide('attempt-1')).rejects.toMatchObject({
      code: 'GUIDE_UNAVAILABLE',
      status: 409,
    });

    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { processed: true, detailAvailable: false } },
      error: null,
    });
    await expect(service.guide('attempt-old')).rejects.toMatchObject({
      code: 'ATTEMPT_UNAVAILABLE',
    });

    client.functions.invoke.mockResolvedValueOnce({
      data: { data: { url: '', expiresAt: '2026-12-15T11:00:00.000Z' } },
      error: null,
    });
    await expect(service.guide('attempt-1')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('genera claves de idempotencia UUID nuevas', () => {
    const first = newT1IdempotencyKey();
    const second = newT1IdempotencyKey();
    expect(first).toMatch(UUID_PATTERN);
    expect(second).toMatch(UUID_PATTERN);
    expect(first).not.toBe(second);
  });
});
