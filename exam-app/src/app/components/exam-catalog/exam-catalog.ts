import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { ExamCatalogCategory, ExamCatalogItem } from '../../models/exam-catalog.model';
import { AuthService } from '../../services/auth.service';
import { ExamCatalogService } from '../../services/exam-catalog.service';

/** Hub principal de selección de exámenes. */
@Component({
  selector: 'app-exam-catalog',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatChipsModule,
    MatIconModule,
    MatMenuModule,
    MatTabsModule,
    MatTooltipModule,
    NgTemplateOutlet,
    RouterLink,
  ],
  templateUrl: './exam-catalog.html',
  styleUrl: './exam-catalog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamCatalogComponent {
  private readonly auth = inject(AuthService);
  private readonly catalogService = inject(ExamCatalogService);

  readonly authLoading = this.auth.isLoading;
  readonly authenticated = computed(() => Boolean(this.auth.session()));
  readonly exams = this.catalogService.catalog;
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly officialExams = computed(() => this.byCategory('official'));
  readonly topicExams = computed(() => this.byCategory('topic'));
  readonly generatedExams = computed(() => this.byCategory('generated'));

  constructor() {
    this.catalogService.loadCatalog().subscribe({
      next: () => this.loading.set(false),
      error: () => {
        this.loading.set(false);
        this.loadError.set(true);
      },
    });
  }

  /** Etiqueta de estado para mostrar el contenido de cada chip. */
  statusLabel(item: ExamCatalogItem): string {
    return item.available ? 'Disponible' : 'Pròximament';
  }

  /** Formatea la duración evitando mostrar una duración ficticia en una previsualización. */
  durationLabel(item: ExamCatalogItem): string {
    return item.durationMinutes > 0 ? `${item.durationMinutes} min` : 'Configuració pendent';
  }

  private byCategory(category: ExamCatalogCategory): readonly ExamCatalogItem[] {
    return this.exams()
      .filter((item: ExamCatalogItem) => item.category === category)
      .sort((a: ExamCatalogItem, b: ExamCatalogItem) =>
        a.id.localeCompare(b.id, undefined, { numeric: true }),
      );
  }
}
