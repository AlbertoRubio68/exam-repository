# AGENTS.md — normas del repositorio

Normas comunes a cualquier agente o persona que trabaje en
`AlbertoRubio68/exam-repository`.

El ciclo de trabajo por rol (cómo se lee una tarjeta, qué profundidad de revisión o de
pruebas aplicar, cómo se cierra y cuántas rondas se permiten) está en el `SOUL.md` de cada
agente y **no se repite aquí**. Si una norma de este fichero y un `SOUL.md` discrepan,
manda este fichero.

## Ramas y worktrees
- Cada agente trabaja en su propia rama `agent/<perfil>` y su worktree
  `.worktrees/<perfil>`, o en el worktree y la rama que asigne la tarjeta Kanban.
- No se comparte un worktree entre dos tareas simultáneas.
- `main` es la rama de integración y está protegida: no se trabaja sobre ella.

## Integración
- Todo cambio llega a `main` por Pull Request. No hay push directo.
- Ningún cambio se integra sin revisión: la hace el Reviewer cuando la tarjeta la declara y,
  en cambios de riesgo bajo, el Tech Lead sobre el diff.
- Antes de solicitar la integración se ejecutan las comprobaciones del alcance afectado —
  no necesariamente la suite completa— y se declara lo que no se haya podido ejecutar.
- El merge en `main` lo autoriza y lo ejecuta el propietario del repositorio.

## Documentación
- Se documenta lo que la tarjeta declare relevante, preferiblemente en los documentos que ya
  existen. No se reescribe documentación no afectada.

## Seguridad
- No se guardan credenciales, tokens ni datos personales en el repositorio, en comentarios de
  tarjeta ni en el chat.
- No se ejecutan operaciones destructivas sobre datos sin autorización explícita.

## Evidencias
- No se afirma haber ejecutado lo que no se ejecutó. Se distingue siempre entre ejecutado,
  no ejecutado y verificado por inspección.
- Los bloqueos y limitaciones se declaran; no se maquillan.
