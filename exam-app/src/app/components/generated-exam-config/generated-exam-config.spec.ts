import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GeneratedExamConfigComponent } from './generated-exam-config';

describe('GeneratedExamConfigComponent', () => {
  let fixture: ComponentFixture<GeneratedExamConfigComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GeneratedExamConfigComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(GeneratedExamConfigComponent);
    fixture.detectChanges();
  });

  it('muestra los selectores de temas, preguntas y cronometrado', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('form[aria-labelledby="generated-config-title"]')).not.toBeNull();
    expect(element.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(1);
    expect(element.querySelector('select[name="questionCount"]')).not.toBeNull();
    expect(element.querySelector('input[name="timed"]')).not.toBeNull();
    expect(element.textContent).toContain('Temes a incloure');
    expect(element.textContent).toContain('Nombre de preguntes');
    expect(element.textContent).toContain('Cronometrat');
  });

  it('indica que la generación está en desarrollo y no inicia ninguna acción', () => {
    const element = fixture.nativeElement as HTMLElement;
    const submit = element.querySelector('button[type="submit"]') as HTMLButtonElement;

    expect(element.textContent).toContain('En desenvolupament');
    expect(submit.disabled).toBe(true);
  });

  it('incluye una previsualización visual de carga para la futura generación', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('app-generation-loading')).not.toBeNull();
    expect(element.querySelector('[role="status"]')).not.toBeNull();
  });
});
