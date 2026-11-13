# ExamApp — Qüestionari de coneixements (Angular)

SPA en Angular (standalone components) para realizar exámenes tipo test sincronizados con un visor PDF.
Especificación: [`docs/specs/exam_app_architecture_spec.md`](../docs/specs/exam_app_architecture_spec.md).

Esta fase (integración F2 + F3 + F4) reúne el workspace, el modelo de datos con el JSON del
examen real, la maquetación responsive split-screen (panel de preguntas a la izquierda y visor PDF
a la derecha, 50/50 en escritorio y pestañas en móvil) y el visor PDF.js integrado.

## Stack

| Pieza            | Versión                                           |
| ---------------- | ------------------------------------------------- |
| Angular          | 22.2 (standalone, TypeScript estricto)            |
| Angular Material | 22.2 (tema precompilado `azure-blue`)             |
| Tailwind CSS     | 4.x (vía `@tailwindcss/postcss`)                  |
| Visor PDF        | `pdfjs-dist` 6.x (visor PDF.js en canvas, Fase 3) |
| Tests            | Vitest + jsdom (`ng test`)                        |

## Puesta en marcha

```bash
npm install
npm start        # http://localhost:4200
npm run build    # build de producción en dist/
npx ng test --watch=false
```

## Autenticación Supabase

El cliente de Supabase usa únicamente credenciales públicas por entorno. Las credenciales se
inyectan antes de cada despliegue desde los secretos de GitHub (`SUPABASE_URL_DEV`,
`SUPABASE_ANON_KEY_DEV`, `SUPABASE_URL_PROD` y `SUPABASE_ANON_KEY_PROD`) mediante
`scripts/configure-environment.mjs`; nunca se registran en el repositorio.

Para desarrollo local, copia `.env.example` a `.env.local` y ejecuta el generador con el
fichero de entorno de Node:

```bash
cp .env.example .env.local
node --env-file=.env.local scripts/configure-environment.mjs development
npm start -- --configuration secure-development
```

- `src/environments/generated/environment.ts` contiene los valores de desarrollo generados y no se versiona.
- `src/environments/generated/environment.prod.ts` se selecciona mediante `secure-production` en los despliegues de producción.
- Los builds locales sin inyección siguen usando los módulos placeholder versionados y no deben desplegarse.
- `supabaseAnonKey` es la anon key pública; nunca se debe añadir `service_role`, claves de Stripe ni otros secretos al bundle.
- El generador rechaza placeholders y URLs que no usen HTTPS para evitar despliegues contra `your-project.supabase.co`.

Las rutas `/auth/login`, `/auth/register`, `/auth/confirm`, `/auth/recovery` y
`/auth/update-password` cubren los flujos de sesión, confirmación y recuperación. El runner
`/exam/:examId` requiere una sesión restaurada mediante `authGuard`; los visitantes sin sesión
son enviados al login conservando la URL de destino.

### Cabecera del catálogo

En `/` y `/catalog`, la cabecera observa las señales de `AuthService` con detección
`OnPush`. Mientras se restaura la sesión muestra un indicador con nombre accesible
«Comprovant la sessió»; para visitantes ofrece «Iniciar sessió». Con sesión activa muestra
«Plans i pagament» (`/billing`) y un botón de cuenta con nombre accesible y tooltip.
Su menú conserva el acceso a pagos y permite «Tancar sessió» mediante el
flujo existente `/auth/logout`. No se muestran correos, identificadores ni tokens.

El enlace no sustituye la autorización: `/billing`, `/billing/success` y `/billing/cancel`
siguen protegidos por `authGuard`. Las pruebas del catálogo cubren restauración, cambios
de sesión, menú, navegación a pagos y redirecciones anónimas, sin acceder a Supabase real.

## Estructura

```
src/app/
├── app.ts / app.html        # shell raíz: solo <router-outlet> (ruta raíz perezosa)
├── components/
│   ├── exam-runner/         # ruta raíz: cabecera, temporizador y split-screen (F2) + estado F4
│   ├── exam-results/        # revisión y corrección del examen (F4.2)
│   ├── question-panel/      # columna izquierda: pregunta, opciones y navegación
│   └── pdf-viewer/          # columna derecha: visor del temario con PDF.js
├── services/
│   ├── exam-state.service.ts       # respuestas, navegación y temporizador (F4.1)
│   ├── exam-scoring.ts             # gradeExam(): corrección pura (F4.2)
│   └── pdf-navigation.service.ts   # bus de salto de página al visor (F4.2/F3)
└── models/exam.model.ts     # ExamConfig, ExamQuestion, PdfReference, StudyReference
content-source/              # fuente privada para el importador; no forma parte del bundle
├── data/                    # catálogo y JSON de preguntas versionados
└── documents/               # PDF originales conservados byte a byte
scripts/                     # utilidades de extracción, importación y verificación del build
└── study-references.json    # cartografía verificada pregunta → página de la guía
```

### Layout split-screen

- Escritorio (`lg`, ≥ 1024 px): dos columnas iguales con `lg:grid lg:grid-cols-2`.
- Móvil / tablet: pestañas «Preguntes» / «Temari PDF» que alternan la columna visible
  (`pane--collapsed`). La maquetación se valida en `exam-runner.spec.ts`.
- El panel derecho monta el visor real (`app-pdf-viewer`) y `ExamRunner` lo registra en
  `PdfNavigationService.registerViewer(...)`: los saltos de página del cuestionario y de la
  revisión se resuelven en el propio visor, sin abrir pestañas nuevas.

## Visor PDF (Fase 3)

`PdfViewer` (`app-pdf-viewer`) es un componente standalone que renderiza el PDF
con `pdfjs-dist` sobre un `<canvas>`:

```html
<app-pdf-viewer
  [pdfUrl]="'documents/guia-estudi-agentrural.pdf'"
  [initialPage]="210"
  [pageRequest]="requestId"
  (pageChange)="onPageChange($event)"
/>
```

- `goToPage(page: number)` es el método público de salto: ajusta el número al
  rango válido (`1..numPages`) y, si el documento aún se está cargando, aplica el
  salto en cuanto termina la carga.
- `initialPage` fija la página al cargar el documento; `pageRequest` es un contador que
  fuerza un nuevo salto a `initialPage` aunque el número no cambie (por ejemplo, al pulsar
  dos veces la referencia de la misma pregunta). Al cambiar `pdfUrl`, el visor recarga el
  documento y aplica `initialPage` vigente.
- `pageChange` emite la página (1-based) cada vez que el visor muestra una nueva.
- `goToPage` está pensado para conectarse desde otros componentes (referencias
  del cuestionario o revisión) mediante `@ViewChild`, o registrando el visor en
  el servicio de navegación de la Fase 4 con
  `registerViewer((page) => viewer.goToPage(page))`.
- El ancho de página se adapta al contenedor y se re-renderiza al redimensionar.

Los recursos auxiliares de PDF.js (worker, `cmaps`, `standard_fonts`, `wasm` e
`iccs`) se copian desde `node_modules/pdfjs-dist` a `/pdfjs/**` en el build
(ver `assets` en `angular.json`), resolviéndose con rutas relativas a la base del
documento para funcionar también bajo un subdirectorio (GitHub Pages). El módulo
`pdfjs-dist` se importa de forma diferida, por lo que queda en un chunk aparte.

## Datos del examen

`content-source/data/` se ha generado a partir de los documentos oficiales y se importa a
Supabase Storage privado mediante `scripts/import-exam-content.mjs`. Los ficheros no se
incluyen en el bundle Angular. La fuente corresponde a la convocatoria 01/23, accés a
l'escala bàsica del Cos d'Agents Rurals:

- `Annex-1.-Queestionari-de-coneixements-model-A.pdf` → enunciados y opciones (80 preguntas, págs. 3-27).
- `Annex-1.Plantilles-correccio_modificades.pdf` → columna **Model A** de la plantilla de corrección.
- `GUIA_ESTUDI_AGENTRURAL.pdf` → guía de estudio (608 páginas) con la explicación de cada pregunta.

Detalles relevantes:

- Las opciones se guardan sin la letra (`options[0]` = opción A) y `correctAnswer` es el índice 0-based.
- 5 preguntas están anuladas (`19, 26, 39, 46, 56`): `correctAnswer` es `null` y `annulled` es `true`.
- La pregunta 21 tiene un cambio de respuesta oficial: la correcta es la B, no la D.
- `pdfReference.page` es la página del cuadernillo donde aparece cada pregunta (**dato histórico**).
- `studyReference` es la página de la **guía de estudio** donde se explica la pregunta y su respuesta
  correcta: `{ page, label, anchor, needsReview? }`. Es la que usan los botones «Veure a la guia».
- Las preguntas 81-88 de la plantilla son de reserva y el test aptitudinal (numeración 1-8 al final
  del cuadernillo) queda fuera de este JSON: la plantilla de corrección no los incluye.

### Referencias a la guía de estudio

`scripts/study-references.json` es la fuente de la cartografía: 80 entradas con la página física
(1-based) del PDF de la guía, el tema/apartado, un fragmento literal (`anchor`) verificado sobre el
texto extraído del PDF y el método de asignación. `apply-study-references.mjs` la vuelca en
los JSON privados, valida las páginas (1..608) y regenera el informe de trazabilidad
[`docs/estudi-referencies-guia.md`](../docs/estudi-referencies-guia.md):

```bash
node scripts/apply-study-references.mjs
```

- `studyReference.needsReview: true` marca las referencias **aproximadas** (p. ej. catálogos que
  ocupan varias páginas): la UI las señala con la insignia «Referència aproximada».
- El PDF se sirve desde Storage privado mediante URLs firmadas por la Edge Function
  `exam-content`; la guía y el cuadernillo conservan las mismas páginas y referencias.
- El visor arranca mostrando la guía y permite alternar con el cuadernillo desde el selector
  «Guia d'estudi / Qüestionari»; el botón «Qüestionari» de la cabecera (y el enlace secundario de
  la revisión) salta a la página histórica del cuadernillo.

### Regenerar el JSON

Los scripts usan `pdfjs-dist` para extraer texto y coordenadas de los PDF originales:

```bash
node scripts/extract-pdf-pages.mjs <cuadernillo.pdf> /tmp/questions.json
node scripts/extract-pdf-rows.mjs  <plantilla.pdf>   /tmp/corrections.json
node scripts/build-exam-data.mjs /tmp/questions.json /tmp/corrections.json ../content-source/data/exam-data.json
```

`build-exam-data.mjs` falla si el número de preguntas, las opciones o las respuestas de la plantilla no cuadran,
de modo que el JSON no se puede generar a medias. Como `build-exam-data.mjs` no conoce la guía, después de
regenerar el JSON hay que volver a aplicar la cartografía:

```bash
node scripts/apply-study-references.mjs
```

## CI/CD (GitHub Actions)

El repositorio define tres workflows en `.github/workflows/`:

| Workflow | Fichero | Disparadores | Qué hace |
| --- | --- | --- | --- |
| CI | `ci.yml` | `push` a `main`, PRs contra `main`, manual | `npm ci` → `lint` → `test:ci` → `build` y publica el artefacto `exam-app-dist` |
| Deploy GitHub Pages | `deploy-pages.yml` | `push` a `main`, manual | `npm ci` → `lint` → `test:ci` → `build` con `--base-href` del sitio → despliegue en Pages |
| Firebase Hosting | `firebase-hosting.yml` | PRs contra `main`, `push` a `main` | Build con `--base-href=/` → preview por PR o canal `live` tras merge |

Comandos locales equivalentes:

```bash
npm ci
npm run lint          # ESLint (angular-eslint + typescript-eslint, flat config)
npm run test:ci       # ng test --watch=false
npm run build
npm run verify:private-content # comprueba que el bundle no contiene preguntas ni respuestas
```

### Requisitos para el despliegue

El workflow `deploy-pages.yml` usa la fuente de publicación **GitHub Actions**:

1. En el repositorio: _Settings → Pages → Build and deployment → Source: **GitHub Actions**_.
2. El entorno `github-pages` debe permitir el despliegue desde `main` (por defecto, sí).
3. GitHub Pages en repositorios **privados** requiere un plan de pago (Pro/Team/Enterprise).
4. El `base-href` se toma de `actions/configure-pages` (`base_path`), de modo que el sitio funciona
   tanto en `https://<usuario>.github.io/<repo>/` como con un dominio propio. Se genera además un
   `404.html` copia de `index.html` para el fallback de rutas SPA.

El despliegue solo se ejecuta cuando el build, el lint y los tests pasan.

> **Contenido privado:** `ExamContentService` solicita el examen a la Edge Function
> `exam-content`. Esta función comprueba la sesión y la entitlement antes de devolver
> preguntas y URLs firmadas de Storage; el catálogo solo contiene metadatos públicos.
### Firebase Hosting

La configuración está en [`../firebase.json`](../firebase.json) y publica el resultado de Angular
(`exam-app/dist/exam-app/browser`). La regla `rewrites` dirige cualquier ruta que no sea un recurso
estático a `index.html`, por lo que las rutas SPA funcionan al recargar la página o acceder
directamente a `/catalog` y `/exam/:examId`. El build de Firebase usa explícitamente
`--base-href=/`, que es la base correcta para un sitio servido en el dominio raíz de Firebase.

`.firebaserc` contiene solo el marcador `your-firebase-project-id`; debe sustituirse localmente por
el ID real del proyecto Firebase antes de usar la CLI. No se deben commitear IDs de servicio,
tokens ni archivos de credenciales.

#### Configuración que debe introducir el propietario

En *Settings → Secrets and variables → Actions* del repositorio, crear estos **Repository secrets**:

| Secret | Valor |
| --- | --- |
| `FIREBASE_PROJECT_ID` | ID del proyecto Firebase (por ejemplo, el valor de *Project settings → General → Project ID*) |
| `FIREBASE_SERVICE_ACCOUNT` | JSON completo de una cuenta de servicio con permisos para desplegar Firebase Hosting |

La cuenta de servicio se genera en Firebase/Google Cloud y su JSON se guarda únicamente como secret
de GitHub. El workflow no contiene valores reales. El job `preview` se ejecuta para PRs cuyo origen
pertenece al propio repositorio; así no se exponen secretos a PRs de forks. El job `production`
solo se activa en `push` a `main`, no en el evento `pull_request`, de modo que un PR no puede
publicar directamente en el canal `live`.

#### Preview local

Con Firebase CLI instalada (por ejemplo, `npm install --global firebase-tools`) y tras sustituir el
marcador de `.firebaserc`, ejecutar desde la raíz del repositorio:

```bash
firebase emulators:start --only hosting
```

El emulador sirve `exam-app/dist/exam-app/browser`; por tanto, primero hay que construir:

```bash
cd exam-app
npm run build -- --base-href=/
cd ..
firebase emulators:start --only hosting
```

Al probar una ruta profunda, comprobar que `/catalog` o `/exam/<id>` se recarga correctamente y que
los PDF y los recursos de PDF.js siguen resolviéndose desde `/documents/` y `/pdfjs/`.

> **Rutas del PDF:** `src/app/data/exam-data.json` guarda `pdfUrl` como ruta **relativa**
> (`documents/...`) y `resolvePdfUrl()` (en `pdf-navigation.service.ts`) la resuelve contra el
> `base href`. Así el visor y los enlaces `#page=N` funcionan tanto en local como bajo el
> subdirectorio de GitHub Pages (`/exam-repository/`).

## Corrección y revisión (F4.2)

La pantalla del examen (`src/app/components/exam-runner/`) permite responder, navegar entre
preguntas y pulsar **Comprovar resultats**. La corrección se muestra en
`src/app/components/exam-results/`: nota, aciertos, fallos, preguntas en blanco y anuladas, más
la revisión de cada pregunta con la respuesta marcada, la correcta y su justificación.

### Cálculo de resultados

`src/app/services/exam-scoring.ts` expone `gradeExam(questions, answers)`, una función pura sin
dependencias de Angular:

- Las preguntas anuladas (`annulled: true` / `correctAnswer: null`) no puntúan.
- Acierto: la opción marcada coincide con `correctAnswer`.
- Fallo: la opción marcada es válida pero distinta de la correcta.
- En blanco: sin respuesta o con un índice inexistente/fuera de rango.
- No hay penalización: `nota = aciertos / preguntas que puntúan × 10`.

`answers` acepta un `Map<number, number>` o un objeto plano `Record<number, number>` indexado por
`id` de pregunta, que es el contrato previsto con el estado del examen (F4.1).

### Salto a la página del PDF

Cada pregunta (panel de preguntas, revisión) es clicable y salta a su **guía de estudio**
(`studyReference.page`). El salto se delega en `src/app/services/pdf-navigation.service.ts`, que
emite un destino compuesto `{ document: 'study' | 'questionnaire', page }`:

- Con el visor PDF (F3) montado, este se registra una sola vez:

  ```ts
  private readonly unregister = this.pdfNavigation.registerViewer((target) =>
    this.applyNavigation(target),
  );
  // ngOnDestroy(): this.unregister();
  ```

  `applyNavigation` cambia el documento del visor (`activePdfUrl`) y la página destino; si el
  documento ya era el activo, llama directamente a `viewer.goToPage(page)`.

- `goToStudyPage(page)` es el salto a la guía; `goToQuestionnairePage(page)` conserva el acceso
  histórico al cuadernillo (botón «Qüestionari»), sin usarse para el botón de la guía.

- Sin visor conectado, el componente abre `<pdfUrl>#page=N` en una pestaña nueva (guía o
  cuadernillo según el destino). El componente también emite `referenceJumped` con el destino
  para que el contenedor pueda reaccionar sin usar el servicio.
