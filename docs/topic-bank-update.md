# Actualización privada de bancos por tema

`scripts/topic-bank-update.mjs` reconstruye los bancos de `content-source/data/topics/`
con las preguntas de los tres Model A oficiales privados:

```bash
node scripts/topic-bank-update.mjs --dry-run
node scripts/topic-bank-update.mjs --apply
```

El modo predeterminado es `dry-run`; `--apply` es la única opción que escribe.
El script solo lee y escribe `content-source` y no contacta Supabase. La fuente
versionada y la importación remota son pasos separados y explícitos. Nunca genera
ficheros en `exam-app/public`, assets o el bundle Angular.

## Criterio de clasificación

La asignación usa, en este orden, el encabezado literal `Temari ... - Tema N` de
la fuente de referencias privada o el encabezado de la guía
`content-source/documents/guia-estudi-agentrural.pdf` en la página de
`studyReference.page`. Las páginas entre encabezados heredan el intervalo
inmediatamente anterior de la guía; esto es determinista y auditable, no una
clasificación semántica del enunciado.

Cuando no existe encabezado o página documental válida, la pregunta no se añade:
queda en `content-source/references/topic-bank-pending.json`. El estado
`studyReference.status` original se conserva aunque la pregunta tenga una
clasificación curricular por encabezado.

Cada pregunta añadida conserva `provenance` con `examId`/`questionId` y una o más
`topicReferences` con documento, página, encabezado y estado de trazabilidad. La
huella de enunciado, opciones, respuesta y anulación evita duplicados; las
procedencias de duplicados se fusionan en la entrada conservada.

Las referencias usan el mismo matcher reproducible: NFKC, whitespace y trim,
con límites Unicode para letras, marcas y números. El informe de referencias se
recalcula contra el PDF antes de controlar el resultado derivado; el caso ambiguo
permanece `unmapped` con su motivo explícito. La corrección actual conserva 25
temas y 319 preguntas sin cambiar enunciados, opciones, respuestas, anulaciones,
IDs, orden, provenance ni clasificación.

El informe reproducible queda en
`content-source/references/topic-bank-update-report.json` e incluye totales
por tema, clasificadas, excluidas, duplicados y añadidas.
