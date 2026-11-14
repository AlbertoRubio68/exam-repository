# Trazabilidad de los exámenes oficiales Model A

Las tres incorporaciones utilizan la guía privada
`content-source/documents/guia-estudi-agentrural.pdf`. Cada pregunta conserva un
`studyReference` con página física 1-based y un `anchor` literal de esa página,
normalizado únicamente en espacios para tolerar saltos de línea del PDF.

| Examen | Preguntas | Referencias | Sin mapear |
| --- | ---: | ---: | ---: |
| Convocatòria 01/20 · Model A | 80 | 80 | 0 |
| Convocatòria 04/22 · Model A | 80 | 80 | 0 |
| Convocatòria 01/24 · Model A | 80 | 80 | 0 |
| **Total** | **240** | **240** | **0** |

Vuit referències tenen `needsReview: true`: la pàgina i l’anchor són literals i
comprovables, però la correlació automàtica és aproximada i queda identificada
per a revisió editorial abans d’una publicació remota.

El manifiesto auditable es
`content-source/references/official-exams-unmapped-questions.json`; su lista
`unmapped` está vacía. Los ficheros por examen se encuentran junto a él y no se
copian a `exam-app/public` ni a los artefactos Angular.

Las respuestas y anulaciones proceden de las plantillas oficiales conservadas en
`content-source/documents/official/`. La pregunta 49 de la convocatoria 01/20 se
conserva como anulada (`correctAnswer: null`, `annulled: true`); las demás
preguntas publicadas tienen respuestas 0-based.
