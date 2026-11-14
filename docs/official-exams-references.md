# Trazabilidad de los exámenes oficiales Model A

Las tres incorporaciones utilizan la guía privada
`content-source/documents/guia-estudi-agentrural.pdf`. Cada pregunta conserva un
`studyReference` con página física 1-based y un `anchor` literal de esa página,
normalizado únicamente en espacios para tolerar saltos de línea del PDF.

| Examen | Preguntas | Referencias | Sin mapear |
| --- | ---: | ---: | ---: |
| Convocatòria 01/20 · Model A | 80 | 56 | 24 |
| Convocatòria 04/22 · Model A | 80 | 47 | 33 |
| Convocatòria 01/24 · Model A | 80 | 39 | 41 |
| **Total** | **240** | **142** | **98** |

Las referencias verificadas llevan `studyReference.status: "verified"` y las 98
restantes llevan `status: "unmapped"`, `page: 0` y un motivo explícito; la interfaz
no ofrece navegación a la guía para estas preguntas. El informe completo, con las
240 parejas `(página, anchor)`, el resultado de PDF.js y el estado publicado, es
`content-source/references/official-exams-study-reference-report.json`.

La comprobación reproducible es `node scripts/study-reference-validation.mjs`.
Une los fragmentos de texto de PDF.js con espacios, normaliza únicamente whitespace
y comprueba el anchor contra la página declarada. El mismo gate se ejecuta desde
`npm run verify:private-content` y antes de cualquier importación, incluida `node
scripts/import-exam-content.mjs --dry-run`.

El manifiesto auditable es
`content-source/references/official-exams-unmapped-questions.json`; sus 98 entradas
enumeran examen, pregunta, página declarada y motivo de bloqueo. Los ficheros por
examen se encuentran junto a él y no se copian a `exam-app/public` ni a los
artefactos Angular.

## Diagnóstico del dry-run

`node scripts/import-exam-content.mjs --dry-run` se ejecutó sin variables de Supabase
ni llamadas remotas: terminó con exit 0 en 3,8 s e incluyó las 240 preguntas
Model A.
La medición reproducible del proceso observó un pico de `VmRSS=860516 KiB`; por
eso el importador usa el gate determinista del informe comprometido y no vuelve a
abrir el PDF. La comprobación PDF.js completa sigue en
`node scripts/study-reference-validation.mjs` y en `verify:private-content`.

Las respuestas y anulaciones proceden de las plantillas oficiales conservadas en
`content-source/documents/official/`. La pregunta 49 de la convocatoria 01/20 se
conserva como anulada (`correctAnswer: null`, `annulled: true`); las demás
preguntas publicadas tienen respuestas 0-based.
