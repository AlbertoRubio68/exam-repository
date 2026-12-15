# Deduplicación de la guía PDF compartida en Storage

Propuesta e implementación local; **no se ha aplicado ninguna migración ni
escritura/borrado en Supabase o producción**. Cualquier aplicación remota exige
autorización explícita del propietario y una tarjeta separada.

## Problema

El catálogo referencia `documents/guia-estudi-agentrural.pdf` en 26 entradas
(25 temas y `tema-general-1-practica`, añadido después). El importador sube la
guía una vez a `guides/guia-estudi-agentrural.pdf`, pero antes además creaba una
copia por examen en `pdf/<examId>/guia-estudi-agentrural.pdf` y apuntaba
`exam_versions.pdf_path` a esa copia. Las copias son privadas y redundantes.

## Convención del catálogo

Una entrada que comparte la guía declara las dos claves juntas:

```json
"pdfFile": "documents/guia-estudi-agentrural.pdf",
"sharedPdf": true
```

El importador falla si `sharedPdf: true` no apunta a la guía canónica, si falta
`pdfFile` o si una entrada referencia la guía sin `sharedPdf: true`. Los PDFs
propios de cada examen (cuestionarios, plantillas y PDFs específicos) no llevan
la marca y conservan su ruta independiente `pdf/<examId>/<fichero>` o
`corrections/<examId>/<fichero>`.

## Importador

`scripts/import-exam-content.mjs` sube la guía solo en
`guides/guia-estudi-agentrural.pdf`; las versiones con `sharedPdf: true` guardan
esa ruta compartida en `exam_versions.pdf_path`, reutilizan el SHA-256 de la guía
y no suben ninguna copia `pdf/<examId>/...`. El resto de PDFs mantiene su subida
y verificación de checksum existentes. El bucket `exam-content` se crea o
corrige con `public: false` y el importador no lo hace público.

## Migración preparada: `scripts/migrate-shared-guide.mjs`

Fases separadas, con manifiesto privado (`0600`) para trazabilidad y rollback:

1. **Plan / dry-run (por defecto, solo lectura).** Comprueba que el bucket sigue
   privado; descarga `guides/guia-estudi-agentrural.pdf` y exige que su SHA-256
   coincida con `content-source/documents/guia-estudi-agentrural.pdf`; inventaría
   las referencias de `exam_versions.pdf_path` a los candidatos
   `pdf/<examId>/guia-estudi-agentrural.pdf` y exige que cada objeto candidato
   existente tenga el mismo SHA-256 que la guía. Devuelve contajes de filas a
   actualizar, ya migradas, no relacionadas, nulas, objetos presentes/ausentes y
   referencias a candidatos. No escribe nada.
2. **`--apply --manifest <ruta>`.** Primero actualiza cada fila de
   `exam_versions` que apunta a un candidato para poner
   `pdf_path = guides/guia-estudi-agentrural.pdf` (PATCH condicional por id y ruta
   antigua), escribe el manifiesto antes de mutar y después relee `exam_versions`
   para exigir **cero referencias** a cualquier candidato y que las filas del
   manifiesto apunten a la ruta compartida. **No borra objetos.**
3. **`--apply --delete-objects --manifest <ruta>`.** Ejecuta la fase anterior y,
   solo tras una nueva lectura que confirme cero referencias a candidatos y tras
   comprobar de nuevo el SHA-256 de cada objeto, elimina los objetos candidatos.
   Los PDFs propios y la guía compartida nunca están en la lista de borrado. Es
   idempotente: una segunda ejecución no actualiza filas ni repite borrados.
4. **`--rollback --manifest <ruta>`.** Comprueba que la guía local versionada
   coincide con el SHA-256 del manifiesto; si un objeto candidato ya fue borrado,
   lo restaura desde esa guía (verificando el hash) antes de devolver las
   referencias de `exam_versions` a sus rutas antiguas.

Los contajes reales de producción solo puede obtenerlos el plan en modo lectura
con credenciales autorizadas: el catálogo actual tiene 26 entradas compartidas
frente a las 25 referencias históricas de la tarjeta; el script calcula los
números dinámicamente y no los da por supuestos.

Comandos previstos (no ejecutados en esta tarea):

```sh
# Solo lectura
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/migrate-shared-guide.mjs --source content-source

# Actualizar referencias sin borrar (requiere autorización y tarjeta separada)
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/migrate-shared-guide.mjs --apply --manifest /ruta/privada/manifest.json

# Borrado posterior, solo tras verificar cero referencias (autorización separada)
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/migrate-shared-guide.mjs --apply --delete-objects --manifest /ruta/privada/manifest.json

# Rollback
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/migrate-shared-guide.mjs --rollback --manifest /ruta/privada/manifest.json
```

## Validación local

- `node --test scripts/shared-guide-dedup.test.mjs`: pruebas del importador
  (ruta compartida, PDFs propios independientes, rechazo de marcas inválidas,
  bucket privado) y de la migración contra un Supabase simulado local
  (plan de solo lectura, orden actualizar→verificar→borrar, idempotencia,
  bloqueo por bucket público o hash incorrecto, bloqueo si quedan referencias y
  rollback tras borrado).
- `npm run test:private-content` desde `exam-app/`: incluye esas pruebas junto
  al resto de validaciones de contenido.
- `npx --yes deno test --allow-env supabase/functions/_shared`: incluye
  `createSignedUrl` con la ruta compartida privada `guides/...` y la
  comprobación existente de `studyPath`; el bucket privado se valida además en
  las pruebas del importador.

## Fuera de alcance

No se ejecutaron escrituras, borrados, moves, cambios de permisos del bucket,
despliegues ni cambios en el contenido de la guía. La aplicación remota,
especialmente `--delete-objects`, queda pendiente de autorización y tarjeta
separada.
