import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Indicador visual reutilizable para la futura generación de exámenes. */
@Component({
  selector: 'app-generation-loading',
  imports: [MatIconModule],
  templateUrl: './generation-loading.html',
  styleUrl: './generation-loading.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GenerationLoadingComponent {
  @Input() title = 'Generació d’examen en preparació';
  @Input() description = 'Aquest procés estarà disponible pròximament.';
}
