import { Routes } from '@angular/router';
import { authGuard } from './services/auth.guard';

const loadAuthPage = () =>
  import('./components/auth/auth-page').then((module) => module.AuthPageComponent);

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
    path: 'auth/login',
    title: 'Iniciar sessió — Agents Rurals',
    data: { authMode: 'login' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/register',
    title: 'Crear compte — Agents Rurals',
    data: { authMode: 'register' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/confirm',
    title: 'Confirmar correu — Agents Rurals',
    data: { authMode: 'confirm' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/recovery',
    title: 'Recuperar contrasenya — Agents Rurals',
    data: { authMode: 'recovery' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/update-password',
    title: 'Canviar contrasenya — Agents Rurals',
    data: { authMode: 'update-password' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/logout',
    title: 'Tancar sessió — Agents Rurals',
    data: { authMode: 'logout' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'billing/success',
    title: 'Pagament completat — Agents Rurals',
    canActivate: [authGuard],
    data: { billingStatus: 'success' },
    loadComponent: () =>
      import('./components/billing/billing').then((module) => module.BillingComponent),
  },
  {
    path: 'billing/cancel',
    title: 'Pagament cancel·lat — Agents Rurals',
    canActivate: [authGuard],
    data: { billingStatus: 'cancel' },
    loadComponent: () =>
      import('./components/billing/billing').then((module) => module.BillingComponent),
  },
  {
    path: 'billing',
    title: 'Plans i pagament — Agents Rurals',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./components/billing/billing').then((module) => module.BillingComponent),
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
    path: 'auth/login',
    title: 'Iniciar sessió — Agents Rurals',
    data: { authMode: 'login' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/register',
    title: 'Crear compte — Agents Rurals',
    data: { authMode: 'register' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/confirm',
    title: 'Confirmar correu — Agents Rurals',
    data: { authMode: 'confirm' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/recovery',
    title: 'Recuperar contrasenya — Agents Rurals',
    data: { authMode: 'recovery' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/update-password',
    title: 'Canviar contrasenya — Agents Rurals',
    data: { authMode: 'update-password' },
    loadComponent: loadAuthPage,
  },
  {
    path: 'auth/logout',
    title: 'Tancar sessió — Agents Rurals',
    data: { authMode: 'logout' },
    loadComponent: loadAuthPage,
  },
  {
    path: 't1-pilot',
    title: 'Pilot privat T1-100 — Agents Rurals',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./components/t1-pilot/t1-pilot').then((module) => module.T1PilotComponent),
  },
  {
    path: 'exam/:examId',
    title: 'Examen — Agents Rurals',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./components/exam-runner/exam-runner').then((module) => module.ExamRunner),
  },
  { path: '**', redirectTo: '' },
];
