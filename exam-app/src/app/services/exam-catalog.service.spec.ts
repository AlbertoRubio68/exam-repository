import { TestBed } from '@angular/core/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AUTH_CLIENT } from './auth-client';
import { ExamCatalogItem } from '../models/exam-catalog.model';
import { ExamCatalogService } from './exam-catalog.service';

type CatalogQuery = {
  select: (columns: string) => CatalogQuery;
  order: (column: string) => Promise<{ data: unknown[]; error: null }>;
};

describe('ExamCatalogService', () => {
  let service: ExamCatalogService;
  let query: CatalogQuery;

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

  beforeEach(() => {
    query = {
      select: vi.fn(() => query),
      order: vi.fn(async () => ({ data: rows, error: null })),
    };
    const client = {
      from: vi.fn(() => query),
    } as unknown as SupabaseClient;
    TestBed.configureTestingModule({ providers: [{ provide: AUTH_CLIENT, useValue: client }] });
    service = TestBed.inject(ExamCatalogService);
  });

  it('carga solo los metadatos del catálogo desde Supabase', async () => {
    let result: readonly ExamCatalogItem[] | undefined;
    service.loadCatalog().subscribe((items) => (result = items));
    await Promise.resolve();

    expect(result).toEqual([
      {
        id: 'official-a',
        title: 'Convocatòria 01/23 · Model A',
        subtitle: 'Qüestionari oficial',
        category: 'official',
        questionCount: 80,
        durationMinutes: 90,
        available: true,
      },
      {
        id: 'topic-general',
        title: 'Temari general',
        subtitle: 'Pròximament',
        category: 'topic',
        questionCount: 30,
        durationMinutes: 45,
        available: false,
      },
    ]);
    expect(query.select).toHaveBeenCalledWith(
      'id,title,subtitle,category,question_count,duration_minutes,available',
    );
    expect(service.filterByCategory('official')).toEqual([result?.[0]]);
    expect(service.findById('topic-general')).toEqual(result?.[1]);
  });

  it('comparte la petición y no expone rutas de contenido privado', async () => {
    const first = service.loadCatalog();
    const second = service.loadCatalog();
    expect(first).toBe(second);

    await Promise.all([first.toPromise(), second.toPromise()]);
    expect(query.order).toHaveBeenCalledOnce();
    expect(service.getAll().every((item) => !('dataFile' in item))).toBe(true);
  });
});
