import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Catàleg d’exàmens — Agents Rurals',
    loadComponent: () =>
      import('./components/exam-catalog/exam-catalog').then(
        (module) => module.ExamCatalogComponent,
      ),
  },
  {
    path: 'catalog',
    title: 'Catàleg d’exàmens — Agents Rurals',
    loadComponent: () =>
      import('./components/exam-catalog/exam-catalog').then(
        (module) => module.ExamCatalogComponent,
      ),
  },
  {
    path: 'generated',
    title: 'Configura el teu examen — Agents Rurals',
    loadComponent: () =>
      import('./components/generated-exam-config/generated-exam-config').then(
        (module) => module.GeneratedExamConfigComponent,
      ),
  },
  {
    path: 'exam/:examId',
    title: 'Examen — Agents Rurals',
    loadComponent: () =>
      import('./components/exam-runner/exam-runner').then((module) => module.ExamRunner),
  },
  { path: '**', redirectTo: '' },
];
