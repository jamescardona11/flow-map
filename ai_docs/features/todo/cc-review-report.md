# CC Review: flow-map, rama main (5eb1b7b..main)

Revisado: todo `git diff 5eb1b7b..main` (solo commits, árbol limpio). Revisores: Spec, Standards, Backend, Frontend (todos en Sonnet por la regla global de subagentes; el skill pedía Backend con el modelo heredado, lo cambié por tu regla "código = Sonnet"). Fuente de la especificación: ai_docs/plan/ (backlog app y claude), ai_docs/adr/0001 y 0002, ai_docs/socket-de-sesion.md. Nadie ejecutó tests ni el servidor: todo es lectura de código, salvo BE8.

Los ids son los de cada revisor. Duplicados fusionados: SP2 pasó a FE1; ST4 pasó a BE6; la deriva de documentación de Spec pasó a ST6.

## Spec
- SP1 [important] El worker no se puede alcanzar desde la UI en un mapa que nunca se ligó. viewer.html:1478-1483 oculta Ask, "Run with a new Claude", New screen y Re-capture cuando `!session.linked`; el README dice que la API no necesita ligar. Es justo el caso "sin terminal" de claude#5.
- SP3 [question] El flujo de pantallas HTML no está cerrado entre claude#8 y app#9: "New screen" no pone `html` en map.json y la skill no tiene `add --html`, así que la vista "Capture | HTML" no aparece para pantallas creadas por la app. ¿Está planeado `--html` en la skill?
- SP4 [suggestion] La ayuda "How to set this up" (session-help.ts:14-17) no lista `Bash(npx playwright screenshot *)` ni agent-device, que New screen y Re-capture necesitan: por sesión ligada la terminal sí preguntará.
- Notas: el worker hereda `ANTHROPIC_API_KEY`, que pisaría el login de suscripción (el README lo dice). Ninguna conducta de la UI tiene test; todos los tests son HTTP.
- Cobertura: app#1–#8, #10, #11 y claude#1–#3, #7–#11 hechas; app#9, claude#4, #5, #6 parciales (SP1, SP3, SP4, FE1); app#12 no construida, como se decidió.

## Standards
- ST1 [important] Los helpers de test están copiados en cada archivo (`startFakeSession` en 7, `waitFor` en 10, `buildMapFolder` en 10, `fromPage`/`send` en ~8) y ya derivan entre copias. Solo `fake-claude.ts` se comparte.
- ST2 [suggestion] `AnnotationError` es el error de "mala petición" de toda la app (server.ts lo lanza para cuerpo grande y JSON inválido; layout-groups.ts lo usa 17 veces). Renombrar a `RequestError` en un módulo neutro.
- ST3 [suggestion] `isMissing` existe pero 6 sitios repiten `code === "ENOENT"` (design-contract:14, annotations:93, layout-groups:53, map-watcher:39, recents:20, session-link:36); `isMissing` también cubre ENOTDIR.
- ST5 [suggestion] `handle(...).catch(() => reply(500))` (server.ts:599) no registra nada y llamaría a `reply` aunque ya se enviaron cabeceras.
- ST6 [suggestion] El README dice que nada está en `main` (falso) y cuenta 66 tests sin verificar. Además (Spec): ai_docs/plan/backlog.md sigue con 8 historias de app y omite app#9–#12; `groups.json` no está en `WATCHED_ENTRIES`, así que un cambio de otro proceso no recarga la página.
- ST7 [decision] La app depende de la CLI de la skill y de su ruta de instalación (`python3 ~/.claude/skills/flow-map/scripts/flowmap.py`, subcomandos y banderas de `add`/`update`) más allá del contrato de la carpeta; ningún ADR lo documenta. Opciones: registrarlo en ADR 0001 (versionado junto a map.json), hacerlo configurable, o que la skill publique la línea de comando en la carpeta.

## Backend
- BE1 [blocker] Borrar un comentario puede borrar un archivo fuera de la carpeta. annotations.ts:119 hace `rm(join(folder, annotation.crop), {force:true})` y `crop` sale sin validar de `temp/annotations.json` (`crop: "../../Documents/x.pdf"`).
- BE2 [important] Un `id` de pantalla de map.json se usa como segmento de ruta al guardar un recorte (annotations.ts:141-154) y en `screens-src/${id}.recapture.png` (recapture.ts:28): un id `../../x` escribe un PNG fuera de la carpeta.
- BE3 [important] Un SVG abierto directamente ejecuta scripts en el origen de la app: server.ts:236 sirve lo que no es HTML sin CSP y el visor tiene el enlace "open full" (`target=_blank`). Desde ahí se pueden enviar POST con `X-Flowmap`.
- BE4 [important] El diálogo de aprobación muestra el comando truncado a 200 caracteres (stream-events.ts:25), pero la regla que se permite es el comando completo.
- BE5 [important] Un run en `needs-approval` retiene el slot para siempre (worker.ts:54 limpia el timeout; server.ts:321 responde 409). Sin caducidad ni cancelación. Se agrava con FE1, pero la causa de servidor es esta.
- BE6 [suggestion] `temp/annotations.json` (annotations.ts:109), el PNG del recorte (:126) y `app.json` (server.ts:608) se escriben con `writeFile`, no con `writeFileAtomic`; la skill lee annotations.json y `findRunningApp` parsea app.json (Also raised by: ST4).
- BE7 [decision] El texto que viene de la carpeta del mapa (título, flows, DESIGN.md, comentarios) entra crudo en los prompts. La inyección solo la limita el modelo de permisos de Claude Code. El worker tiene Edit sobre toda la carpeta, incluido `session.json`. Opciones: colapsar a una línea y limitar largo, rodear como datos no confiables, sacar `session.json` del alcance del worker.
- BE8 [important] (añadido por mí a partir del explorador de arquitectura, #4; lo verifiqué ejecutándolo con un token falso) Un symlink dentro de la carpeta del mapa, p. ej. `screens/a.png -> ../session.json`, se sirve con 200 y devuelve el contenido de `session.json`, que contiene el token de la sesión. `serveMapFile` comprueba que la ruta real esté dentro de la carpeta entera, no del subdirectorio servido. Con BE3 sería exfiltrable desde un SVG. Una carpeta de mapa llega por git y puede traer un symlink.

## Frontend
- FE1 [important] Un reload a mitad de un run del worker lo deja huérfano: viewer.html:1642 recarga en cada `changed` y los edits del propio worker disparan `changed`; el `runId` vive solo en el cierre de `pollRun`. Se pierden progreso, resultado y casillas de aprobación (Also raised by: SP2, y por la causa de servidor BE5).
- FE2 [important] El reload en `changed` descarta borradores y estado de UI (`annText`, `pending`, `designText`, `nsTitle`, selección, historial, comparación).
- FE3 [important] Un run terminado borra lo que escribiste mientras corría: `clear` se ejecuta al ver `done`, incondicional.
- FE4 [suggestion] "Re-capture" y "Reached from selected" actúan sobre `cur`, que `closeNav` no limpia; el botón no nombra la pantalla.
- FE5 [suggestion] El selector de carpeta no tiene etiqueta, los errores no se anuncian, los fallos de `fetch` no se muestran y el botón no se bloquea mientras está el diálogo nativo.
- FE6 [suggestion] El estado de los toggles solo lo da la clase CSS (`.active`/`.picked`), sin `aria-pressed`; agrupar exige shift/ctrl-click, sin teclado.
- FE7 [suggestion] `pollRun` traga errores de fetch para siempre y deja la salida del run anterior en pantalla.
- FE8 [suggestion] Tras un reload con `#/s/<id>`, `rebuildMap()` quita los nodos y nadie reaplica `cur`: se pierde el resaltado.
- Sin XSS: no hay `innerHTML`/`insertAdjacent`; el iframe HTML va con sandbox sin allow-same-origin.

## Resumen
| Sección | blocker | important | suggestion | question | decision |
|---|---|---|---|---|---|
| Spec | 0 | 1 | 1 | 1 | 0 |
| Standards | 0 | 1 | 4 | 0 | 1 |
| Backend | 1 | 4 | 1 | 0 | 1 |
| Frontend | 0 | 3 | 5 | 0 | 0 |

(Backend cuenta BE8; contando solo lo que reportó el revisor serían 1 blocker, 3 important.)

Lo peor de cada sección: Spec SP1 (el worker no se alcanza sin ligar); Standards ST1 (helpers de test copiados); Backend BE1 (borrado fuera de la carpeta) y BE8 (token por symlink); Frontend FE1 (run huérfano tras reload).
