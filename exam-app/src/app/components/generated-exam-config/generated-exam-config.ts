import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { GenerationLoadingComponent } from '../generation-loading/generation-loading';

interface ExamTopicOption {
  id: string;
  label: string;
}

/** Pantalla de configuración para el futuro generador de exámenes. */
@Component({
  selector: 'app-generated-exam-config',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    ReactiveFormsModule,
    RouterLink,
    GenerationLoadingComponent,
  ],
  templateUrl: './generated-exam-config.html',
  styleUrl: './generated-exam-config.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GeneratedExamConfigComponent {
  readonly topics: readonly ExamTopicOption[] = [
    { id: 'general', label: 'Temari general' },
    { id: 'specific', label: 'Temari específic' },
    { id: 'legislation', label: 'Legislació i administració' },
    { id: 'natural-environment', label: 'Medi natural i biodiversitat' },
  ];
  readonly questionOptions = [10, 20, 30, 40, 50] as const;
  readonly generationAvailable = signal(false);
  readonly configuration = new FormGroup({
    topics: new FormControl<string[]>(['general'], { nonNullable: true }),
    questionCount: new FormControl(20, { nonNullable: true }),
    timed: new FormControl(true, { nonNullable: true }),
  });

  toggleTopic(topicId: string, selected: boolean): void {
    const currentTopics = this.configuration.controls.topics.value;
    const topics = selected
      ? [...new Set([...currentTopics, topicId])]
      : currentTopics.filter((topic) => topic !== topicId);

    this.configuration.controls.topics.setValue(topics);
  }

  onSubmit(): void {
    // La generación queda deliberadamente fuera de alcance hasta disponer del servicio futuro.
    this.configuration.markAllAsTouched();
  }
}
