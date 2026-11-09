# Runbook AUTH-SETUP — Cuentas, ambientes y secretos

**Tarea:** t_e35e7bc2 (AUTH-SETUP)  
**Depende de:** AUTH-0 (RFC `docs/RFC-AUTH-0-firebase-supabase-stripe.md`)  
**Estado:** Provisional — a validar con el propietario.

> ⚠️ Este runbook **no contiene valores reales** de tokens, claves ni IDs de proyecto.  
> Todas las credenciales se gestionan fuera del repositorio (consolas, GitHub Secrets, Supabase Secrets).  
> **Nunca** comitear archivos `.env*`, `firebase-service-account.json` ni claves.

---

## 1. Resumen

Guía operativa para que el **propietario** cree y configure:

- Proyecto **Firebase Hosting** (servir bundle Angular).
- Proyecto **Supabase Free** (Auth, PostgreSQL + RLS, Storage, Edge Functions).
- Cuenta **Stripe** (modo Test inicialmente).
- Ambientes **dev** y **prod**.
- URLs, CORS, redirects, secretos y GitHub Actions.

Cada sección indica qué acciones requieren al propietario con el marcador **[PROPIETARIO]**.

---

## 2. Prerrequisitos

- Repositorio GitHub privado con acceso de administrador.
- Cuenta Google (Firebase), Supabase y Stripe.
- Node/Angular CLI local para build.
- `firebase-tools` y `supabase` CLI instalados localmente (opcional, recomendado).

---

## 3. Firebase Hosting

### 3.1 Crear proyecto [PROPIETARIO]

1. Ir a https://console.firebase.google.com → **Add project**.
2. Nombre sugerido: `exam-app-prod` (prod) y `exam-app-dev` (dev) — o un único proyecto con canales de preview.
3. Desactivar Google Analytics si no se necesita.
4. Anotar **Project ID** (no secreto, puede ir en config).

### 3.2 Configurar Hosting [PROPIETARIO]

- En Firebase Console → Hosting → **Get started**.
- Dominio por defecto: `https://<project-id>.web.app` y `https://<project-id>.firebaseapp.com`.
- (Opcional) Dominio personalizado: añadir y verificar DNS.

### 3.3 SPA fallback

`firebase.json` (en raíz del deploy, no en repo con secretos):

```json
{
  "hosting": {
    "public": "dist/exam-app/browser",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "rewrites": [{ "source": "**", "destination": "/index.html" }]
  }
}
```

### 3.4 GitHub Actions — despliegue [PROPIETARIO]

- Crear Service Account en Google Cloud con rol **Firebase Hosting Admin**.
- Generar clave JSON → guardarla como secreto de GitHub `FIREBASE_SERVICE_ACCOUNT` (no en repo).
- Workflow `.github/workflows/deploy-firebase.yml` (a crear en AUTH-2) usa `FirebaseExtended/action-hosting-deploy`.

---

## 4. Supabase

### 4.1 Crear proyectos [PROPIETARIO]

Crear **dos proyectos** (dev y prod) en https://supabase.com/dashboard:

| Ambiente | Nombre sugerido | Región | Plan |
|---|---|---|---|
| dev | `exam-app-dev` | la más cercana | Free |
| prod | `exam-app-prod` | la más cercana | Free (Pro cuando haga falta) |

Anotar para cada uno:
- **Project URL**: `https://<ref>.supabase.co`
- **anon key** (pública, por entorno)
- **service_role key** (secreta, solo Edge Functions/GitHub)

### 4.2 Base de datos [PROPIETARIO / Developer]

- Ejecutar el DDL de `docs/RFC-AUTH-0-firebase-supabase-stripe.md` (sección 3.10) en el SQL Editor de cada proyecto.
- Verificar RLS activado en todas las tablas.
- Crear bucket privado `exam-content` en Storage (Public: false).

### 4.3 Auth [PROPIETARIO]

- Authentication → Providers → Email: habilitar.
- Confirmación de email: habilitar (recomendado).
- Recuperación de contraseña: habilitada por defecto.
- Site URL y Redirect URLs (ver sección 6).

### 4.4 Edge Functions [Developer]

- Desplegar `stripe-webhook`, `create-checkout-session`, `start-exam`, `submit-exam`, `save-answer`.
- Configurar secretos en Supabase (ver sección 7).

---

## 5. Stripe

### 5.1 Cuenta y modo Test [PROPIETARIO]

1. Crear cuenta en https://dashboard.stripe.com.
2. Trabajar en **modo Test** hasta validar flujos.
3. Crear productos/precios (Price IDs) para cada examen de pago.
4. Anotar `price_...` IDs (no secretos, pero por entorno).

### 5.2 Webhook [PROPIETARIO / Developer]

- Developers → Webhooks → Add endpoint.
- URL: `https://<supabase-ref>.supabase.co/functions/v1/stripe-webhook`
- Eventos: `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.payment_failed`.
- Copiar **Signing secret** (`whsec_...`) → secreto `STRIPE_WEBHOOK_SECRET`.

---

## 6. URLs, CORS y redirects

### 6.1 URLs por ambiente

| Variable | dev | prod |
|---|---|---|
| `SUPABASE_URL` | `https://<dev-ref>.supabase.co` | `https://<prod-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | anon key dev | anon key prod |
| `FIREBASE_HOSTING_URL` | `https://<dev-project>.web.app` | `https://<prod-project>.web.app` |
| `STRIPE_PUBLISHABLE_KEY` | `pk_test_...` | `pk_live_...` (solo tras validar) |

### 6.2 Redirect URLs en Supabase Auth [PROPIETARIO]

En Authentication → URL Configuration:

- **Site URL**: URL de Firebase Hosting del ambiente.
- **Redirect URLs** (añadir ambos):
  - `https://<project>.web.app/**`
  - `http://localhost:4200/**` (dev local)

### 6.3 CORS

- Supabase gestiona CORS automáticamente para su API; las Edge Functions deben devolver headers CORS adecuados (`Access-Control-Allow-Origin` con el origen de Firebase Hosting, no `*` en prod).
- Firebase Hosting no requiere CORS para servir el bundle.

### 6.4 Stripe success/cancel URLs

En `create-checkout-session`, usar:
- `success_url`: `https://<hosting>/checkout/success?session_id={CHECKOUT_SESSION_ID}`
- `cancel_url`: `https://<hosting>/checkout/cancel`

---

## 7. Secretos

### 7.1 Inventario (nunca en repo)

| Secreto | Dónde se guarda | Quién lo usa |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Secrets + GitHub Secrets | Edge Functions, CI |
| `STRIPE_SECRET_KEY` | Supabase Secrets | Edge Functions |
| `STRIPE_WEBHOOK_SECRET` | Supabase Secrets | Edge Function stripe-webhook |
| `FIREBASE_SERVICE_ACCOUNT` | GitHub Secrets | Workflow de deploy |

### 7.2 Configuración en GitHub [PROPIETARIO]

Settings → Secrets and variables → Actions → New repository secret:
- `FIREBASE_SERVICE_ACCOUNT`
- `SUPABASE_URL_PROD`, `SUPABASE_ANON_KEY_PROD` (para build)
- `SUPABASE_URL_DEV`, `SUPABASE_ANON_KEY_DEV`

### 7.3 Configuración en Supabase [PROPIETARIO / Developer]

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_... \
  STRIPE_WEBHOOK_SECRET=whsec_... \
  --project-ref <ref>
```

Los valores se introducen **solo en la consola/CLI**, nunca en el repositorio.

### 7.4 Archivos locales (no versionados)

- `exam-app/.env.local` (gitignored) para desarrollo.
- `firebase-service-account.json` (gitignored) para deploy local.
- `.gitignore` debe incluir: `.env*`, `*.json` de service account, `firebase-service-account*`.

---

## 8. Ambientes dev/prod

| Aspecto | dev | prod |
|---|---|---|
| Supabase project | separado | separado |
| Firebase project | separado o preview channel | principal |
| Stripe | Test mode | Test → Live tras validación |
| Datos | sintéticos | reales |
| Pausa Free | aceptable | monitorizar / Pro si hace falta |

**Regla:** nunca mezclar credenciales de prod en dev ni viceversa.

---

## 9. Checklist de verificación

- [ ] Proyectos Firebase creados (dev/prod) [PROPIETARIO].
- [ ] Proyectos Supabase creados (dev/prod) [PROPIETARIO].
- [ ] DDL ejecutado y RLS verificado [Developer].
- [ ] Bucket `exam-content` privado creado [PROPIETARIO/Developer].
- [ ] Auth configurado con redirect URLs [PROPIETARIO].
- [ ] Cuenta Stripe en Test mode + precios creados [PROPIETARIO].
- [ ] Webhook Stripe configurado [PROPIETARIO].
- [ ] Secretos en GitHub y Supabase cargados [PROPIETARIO].
- [ ] `.gitignore` actualizado [Developer].
- [ ] No hay valores secretos en el repositorio (verificar con grep) [Reviewer].

---

## 10. Información pendiente de confirmar

- Decisión sobre dominio personalizado en Firebase Hosting.
- Umbral de egress para pasar a Supabase Pro.
- Si se usará un único proyecto Supabase con RLS por ambiente o dos proyectos separados (recomendado: dos).

---

## 11. Referencias

- `docs/RFC-AUTH-0-firebase-supabase-stripe.md`
- AGENTS.md
- Tareas: AUTH-1, AUTH-2, AUTH-3, AUTH-SETUP.
