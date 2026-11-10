# RFC AUTH-0 — Arquitectura de usuarios autenticados, pagos y exámenes privados

**Estado:** Propuesto (aprobado por Tech Lead)  
**Autor:** Documenter  
**Tarea:** t_9f5fccca (AUTH-0)  
**Rama:** `agent/documenter`  
**Relacionado:** AUTH-1, AUTH-2, AUTH-3, AUTH-SETUP

---

## 1. Resumen

Este RFC define la arquitectura objetivo para evolucionar la aplicación Angular actual (exámenes públicos estáticos en GitHub Pages) hacia un sistema con usuarios autenticados, pagos y contenido de examen privado, **sin introducir Firebase Auth/Firestore ni LLM** en esta fase.

Decisión base aprobada por el Tech Lead:

- **Firebase Hosting** para servir el bundle Angular desde un repositorio GitHub privado.
- **Supabase Free** para Auth, PostgreSQL con RLS, Storage privado y Edge Functions.
- **Stripe Checkout + Webhooks** para pagos.

El contenido de examen deja de ser público (`public/data/*.json`, PDF público) y pasa a servirse de forma privada y autorizada por entitlements.

---

## 2. Diagrama de arquitectura y responsabilidades

```mermaid
flowchart LR
  U[Usuario / Navegador] --> FH[Firebase Hosting\nAngular SPA]
  FH -->|HTTPS| SB[Supabase\nAuth + PostgREST + Storage]
  U -->|Checkout| ST[Stripe Checkout]
  ST -->|Webhook firmado| EF[Supabase Edge Function\nstripe-webhook]
  EF -->|service_role| DB[(PostgreSQL\nRLS)]
  EF -->|actualiza| DB
  SB --> DB
  SB --> STO[(Storage privado\nPDF/exámenes)]
  FH -->|JWT| SB
```

### Responsabilidades por servicio

| Servicio | Responsabilidad | No hace |
|---|---|---|
| **Firebase Hosting** | Servir bundle Angular, SPA fallback, preview channels, dominio/SSL | Auth, base de datos, secretos de servidor |
| **Supabase Auth** | Registro/login, confirmación de email, recuperación de contraseña, sesiones JWT | Pagos, lógica de negocio de examen |
| **Supabase PostgreSQL + RLS** | Modelo de datos, autorización por fila, entitlements, intentos | Servir archivos binarios |
| **Supabase Storage (privado)** | PDFs y JSON de examen privados, URLs firmadas | Lógica de negocio |
| **Supabase Edge Functions** | Webhook de Stripe (verificación firma, idempotencia), creación de Checkout Session | Servir SPA |
| **Stripe** | Checkout, gestión de clientes/suscripciones, webhooks | Almacenar contenido de examen |

Principio: cada servicio hace una sola cosa; la autorización efectiva vive en RLS + Edge Functions con `service_role`.

---

## 3. Modelo de datos

Todas las tablas viven en el esquema `public` de Supabase. RLS activado en todas.

### 3.1 `profiles`

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK, = auth.users.id) | Identidad del usuario |
| `email` | text | Email sincronizado desde Auth |
| `display_name` | text | Nombre visible |
| `created_at` / `updated_at` | timestamptz | Auditoría |

### 3.2 `exam_catalog`

Catálogo público de exámenes disponibles (sin contenido).

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | text (PK) | Slug estable (p.ej. `agents-rurals-01-23-model-a`) |
| `title` | text | Título |
| `subtitle` | text | Subtítulo |
| `category` | text | `official`, `generated`, `topic` |
| `question_count` | int | Número de preguntas |
| `duration_minutes` | int | Duración |
| `available` | boolean | Visible en catálogo |
| `price_cents` | int | Precio en céntimos (0 = gratuito) |
| `stripe_price_id` | text | Price ID de Stripe (nullable) |
| `created_at` / `updated_at` | timestamptz | Auditoría |

### 3.3 `exam_versions`

Versiones inmutables del contenido de un examen (JSON + PDF).

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | Identificador de versión |
| `exam_id` | text (FK exam_catalog.id) | Examen al que pertenece |
| `version` | text | Etiqueta de versión (semver o fecha) |
| `content_path` | text | Ruta en Storage privado del JSON |
| `pdf_path` | text | Ruta en Storage privado del PDF (nullable) |
| `checksum` | text | Hash del contenido |
| `is_current` | boolean | Versión activa |
| `created_at` | timestamptz | Fecha de publicación |

### 3.4 `entitlements`

Derecho de un usuario a acceder a un examen.

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `user_id` | uuid (FK profiles.id) | |
| `exam_id` | text (FK exam_catalog.id) | |
| `source` | text | `purchase`, `subscription`, `grant` |
| `stripe_subscription_id` | text (nullable) | Si procede |
| `valid_from` / `valid_until` | timestamptz | Ventana de validez (null = sin caducidad) |
| `created_at` | timestamptz | |

Restricción única: `(user_id, exam_id)` para evitar duplicados; las renovaciones actualizan `valid_until`.

### 3.5 `stripe_customers`

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `user_id` | uuid (FK profiles.id, unique) | |
| `stripe_customer_id` | text (unique) | `cus_...` |
| `created_at` | timestamptz | |

### 3.6 `stripe_subscriptions`

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `user_id` | uuid (FK profiles.id) | |
| `stripe_subscription_id` | text (unique) | `sub_...` |
| `stripe_price_id` | text | |
| `status` | text | `active`, `past_due`, `canceled`, `incomplete` |
| `current_period_end` | timestamptz | |
| `created_at` / `updated_at` | timestamptz | |

### 3.7 `stripe_webhook_events`

Idempotencia de webhooks.

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `stripe_event_id` | text (unique) | `evt_...` |
| `type` | text | Tipo de evento |
| `processed_at` | timestamptz | |
| `payload` | jsonb | Evento completo (sin secretos) |
| `status` | text | `processed`, `ignored`, `failed` |

### 3.8 `exam_attempts`

Intento de examen de un usuario.

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `user_id` | uuid (FK profiles.id) | |
| `exam_id` | text (FK exam_catalog.id) | |
| `exam_version_id` | uuid (FK exam_versions.id) | Versión usada (inmutable) |
| `started_at` | timestamptz | |
| `submitted_at` | timestamptz (nullable) | |
| `score` | numeric (nullable) | Calculado en servidor |
| `status` | text | `in_progress`, `submitted`, `expired` |

### 3.9 `exam_attempt_answers`

Respuestas por pregunta.

| Columna | Tipo | Descripción |
|---|---|---|
| `id` | uuid (PK) | |
| `attempt_id` | uuid (FK exam_attempts.id) | |
| `question_id` | text | Id de pregunta dentro de la versión |
| `selected_option` | int | Opción elegida |
| `is_correct` | boolean (nullable) | Rellenado al enviar |
| `answered_at` | timestamptz | |

---

### 3.10 DDL SQL consolidado (Supabase / PostgreSQL)

```sql
-- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- exam_catalog
create table public.exam_catalog (
  id text primary key,
  title text not null,
  subtitle text,
  category text check (category in ('official','generated','topic')),
  question_count int not null default 0,
  duration_minutes int,
  available boolean not null default true,
  price_cents int not null default 0,
  stripe_price_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- exam_versions
create table public.exam_versions (
  id uuid primary key default gen_random_uuid(),
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  version text not null,
  content_path text not null,
  pdf_path text,
  checksum text,
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);

-- entitlements
create table public.entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  source text not null check (source in ('purchase','subscription','grant')),
  stripe_subscription_id text,
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, exam_id)
);

-- stripe_customers
create table public.stripe_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now()
);

-- stripe_subscriptions
create table public.stripe_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  stripe_subscription_id text not null unique,
  stripe_price_id text,
  status text not null check (status in ('active','past_due','canceled','incomplete')),
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- stripe_webhook_events
create table public.stripe_webhook_events (
  id uuid primary key default gen_random_uuid(),
  stripe_event_id text not null unique,
  type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  status text not null check (status in ('processed','ignored','failed'))
);

-- exam_attempts
create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  exam_version_id uuid not null references public.exam_versions(id),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric,
  status text not null check (status in ('in_progress','submitted','expired'))
);

-- exam_attempt_answers
create table public.exam_attempt_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  question_id text not null,
  selected_option int,
  is_correct boolean,
  answered_at timestamptz not null default now()
);

-- RLS
alter table public.profiles enable row level security;
alter table public.exam_catalog enable row level security;
alter table public.exam_versions enable row level security;
alter table public.entitlements enable row level security;
alter table public.stripe_customers enable row level security;
alter table public.stripe_subscriptions enable row level security;
alter table public.stripe_webhook_events enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.exam_attempt_answers enable row level security;

-- Políticas mínimas (ver sección 5)
create policy "profiles_own" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "entitlements_select_own" on public.entitlements
  for select using (auth.uid() = user_id);
create policy "exam_attempts_own" on public.exam_attempts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "exam_attempt_answers_own" on public.exam_attempt_answers
  for all using (exists (select 1 from public.exam_attempts a where a.id = attempt_id and a.user_id = auth.uid()))
  with check (exists (select 1 from public.exam_attempts a where a.id = attempt_id and a.user_id = auth.uid()));
create policy "exam_catalog_read_authenticated" on public.exam_catalog
  for select to authenticated using (true);
create policy "exam_versions_read_authenticated" on public.exam_versions
  for select to authenticated using (true);
```

Storage: bucket privado `exam-content`; acceso solo mediante URLs firmadas generadas por Edge Functions.

## 4. Flujos

### 4.1 Autenticación

1. Usuario se registra con email/contraseña en Supabase Auth.
2. Confirmación de email (link). Recuperación de contraseña disponible.
3. Angular almacena sesión (JWT) en memoria/localStorage según configuración; guards protegen rutas.
4. Logout invalida sesión local; Supabase invalida refresh token.

### 4.2 Compra (Checkout)

1. Usuario autenticado pulsa "Comprar" en un examen de pago.
2. Angular llama a Edge Function `create-checkout-session` con `exam_id` y JWT.
3. Edge Function valida entitlements, crea/obtiene `stripe_customers`, crea Checkout Session con `price_id` y `success_url`/`cancel_url`, devuelve URL.
4. Usuario redirigido a Stripe Checkout.
5. Stripe procesa el pago y redirige de vuelta.

### 4.3 Webhook idempotente

1. Stripe envía evento a Edge Function `stripe-webhook` con firma.
2. Edge Function verifica firma con `STRIPE_WEBHOOK_SECRET`.
3. Comprueba `stripe_webhook_events` por `stripe_event_id`: si ya existe, responde 200 (idempotente).
4. Inserta fila `processed` y aplica efectos:
   - `checkout.session.completed` → crea/actualiza `entitlements`, `stripe_customers`.
   - `customer.subscription.*` → actualiza `stripe_subscriptions` y entitlements asociados.
   - `invoice.payment_failed` → marca suscripción `past_due`.
5. En caso de error, responde 5xx para que Stripe reintente; no se marca como processed.

### 4.4 Autorización

- RLS por tabla: un usuario solo lee sus propios `profiles`, `entitlements`, `exam_attempts`, `exam_attempt_answers`.
- `exam_catalog` y `exam_versions` (metadatos) son legibles por autenticados (o anon según decisión).
- Contenido real (JSON/PDF) solo accesible vía Storage privado con URL firmada generada por Edge Function tras verificar entitlement.
- `service_role` solo en Edge Functions; nunca en cliente.

### 4.5 Inicio y envío de examen

1. Usuario con entitlement llama a Edge Function `start-exam` con `exam_id`.
2. Verifica entitlement vigente; crea `exam_attempts` + `exam_version_id` actual; devuelve contenido del examen (JSON) mediante URL firmada o payload.
3. Usuario responde; Angular guarda respuestas locales y/o envía `save-answer`.
4. Al finalizar, Edge Function `submit-exam` calcula puntuación contra respuestas correctas (servidor), actualiza `exam_attempts` y `exam_attempt_answers.is_correct`.
5. Cliente recibe resultado; no se exponen respuestas correctas antes del envío.

---

## 5. Reglas de seguridad / RLS y secretos

- RLS activado en **todas** las tablas; por defecto denegar.
- Políticas mínimas:
  - `profiles`: `SELECT/UPDATE` solo `auth.uid() = id`.
  - `entitlements`: `SELECT` solo `auth.uid() = user_id`.
  - `exam_attempts` / `exam_attempt_answers`: solo propietario.
  - `exam_catalog`/`exam_versions`: lectura para `authenticated` (metadatos).
  - Tablas Stripe: sin acceso directo para `authenticated`; solo `service_role`.
  - `stripe_webhook_events`: solo `service_role`.
- Storage: bucket `exam-content` privado; acceso solo mediante URLs firmadas generadas por Edge Functions.
- Secretos (nunca en repo):
  - `SUPABASE_SERVICE_ROLE_KEY` (solo Edge Functions/GitHub Secrets).
  - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY` (públicos, por entorno).
  - Firebase config (público, por entorno).
- `.env*` y archivos de secretos en `.gitignore`.

---

## 6. Estrategia de costes

- **Plan gratuito Supabase**: proyecto se pausa tras 7 días de inactividad. Mitigación: cron/heartbeat o aceptar pausa en dev; en prod considerar Pro.
- Cuotas gratuitas: DB 500MB, Storage 1GB, Edge Functions 500k invocaciones/mes, egress 2GB/mes.
- **Egress del PDF**: principal riesgo. Mitigaciones: PDFs solo para usuarios con entitlement, URLs firmadas con expiración corta, caché, compresión; monitorizar egress.
- Transición a Pro cuando: egress recurrente > límite, necesidad de no-pausa, o volumen de usuarios. Documentar umbrales en AUTH-SETUP.

---

## 7. Migración desde `public/data/*.json` y PDF público

1. Inventario de archivos en `exam-app/public/data/` y `exam-app/public/documents/`.
2. Script de migración (a ejecutar en AUTH-1/AUTH-4) que:
   - Lee cada JSON, crea fila en `exam_catalog` + `exam_versions` (content_path).
   - Sube JSON y PDF a bucket privado `exam-content`.
   - Registra checksum y versión.
3. Eliminar del bundle público los JSON/PDF migrados; mantener solo assets estáticos no sensibles.
4. Actualizar Angular para consumir catálogo desde Supabase y contenido vía Edge Functions.
5. Mantener compatibilidad temporal: flag de feature `usePrivateContent` durante transición.

---

## 8. Criterios de aceptación

- [ ] RFC aprobado por Tech Lead.
- [ ] Modelo de datos documentado y sin ambigüedades para AUTH-1.
- [ ] Flujos cubren auth, compra, webhook idempotente, autorización, inicio/envío.
- [ ] RLS y secretos definidos.
- [ ] Costes y migración documentados.
- [ ] No se incluyen credenciales ni valores secretos.
- [ ] PR abierto contra `main`.

---

## 9. Riesgos

- Pausa de proyecto Supabase Free en prod si no hay tráfico.
- Egress del PDF superando cuota gratuita.
- Complejidad de RLS mal configurada → exposición de contenido.
- Webhook no idempotente → entitlements duplicados.
- Vendor lock-in (Supabase/Firebase) aceptable para esta fase.

---

## 10. Decisiones pendientes

- ¿`exam_catalog` legible por anon o solo authenticated?
- Política de precios: por examen individual vs suscripción.
- Duración de validez de entitlements comprados (perpetuo vs tiempo limitado).
- Estrategia de caché de PDF en cliente.
- Dominio personalizado y coste asociado en Firebase Hosting.
- Entorno de staging: proyecto Supabase separado vs mismo proyecto con RLS.

---

## 11. Referencias

- `exam-app/public/data/exam-catalog.json`, `exam-data.json`, `topics/*.json`.
- `exam-app/public/documents/*.pdf`.
- AGENTS.md del repositorio.
- Tareas hijas: AUTH-1, AUTH-2, AUTH-3, AUTH-SETUP.
