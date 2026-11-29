# CC Review: flow-map, rama fix-review (ba957ec..1f30dac)

Revisado: 7 commits, ~35 archivos (src, viewer, docs y tests), solo commits. Revisores: Spec, Standards, Backend, Frontend (todos en Sonnet por tu regla global). Especificación: los hallazgos del review anterior (.scratch/todo/cc-review-report.md) y el informe del ejecutor. Nadie corrió tests ni navegador; BE1 lo verifiqué yo ejecutándolo.
Duplicados fusionados: Spec SP1 -> ST3; Spec SP2 -> FE5; Spec SP-D1 -> BE2.

## Spec
Estado por id: cerrados SP1, SP4, ST1, ST2, ST3, ST5, ST7, BE2-BE6, BE8, FE1, FE3, FE4, FE5, FE7, FE8; parciales ST6, BE1 (ver abajo), BE7, FE2, FE6; SP3 sigue abierto a propósito.
- SP3 [suggestion] `groups.json` sigue fuera de `WATCHED_FILES` (map-watcher.ts:11) aunque el README promete que un cambio de otro proceso recarga; y `hasDraft` no protege selección, historial ni comparación (se pierden al recargar). Aceptarlo y decirlo, o cubrirlos.
- SP4 [suggestion] Seleccionar pantallas para agrupar sigue exigiendo shift/ctrl-click y no hay camino por teclado; un nodo sin seleccionar no se anuncia como alternable. Añadir tecla o dejarlo como decisión explícita.

## Standards
- ST1 [suggestion] Quedan dos copias de `until` (open-map.test.ts:295-305, layout-groups.test.ts:249-259) y un `TOKEN` redefinido (open-map.test.ts:380).
- ST2 [suggestion] `pollRun` repite cuatro líneas de cierre (runEvents, askWorker, askSend, sentValues) en dos salidas; extraer `endFollowing()`.
- ST3 [suggestion] ~115 líneas de lógica de estado del visor (hasDraft, sentValues, followRunInProgress, abandono tras 3 fallos, updateTargetControls) sin test en el repo: el driver de Playwright que las probó vive fuera. Meter al menos 3 escenarios (mapa sin sesión muestra Ask, reload durante un run reengancha, borrador muestra banner). (Also raised by: SP1 de Spec, que lo marcó important.)
- ST4 [suggestion] El test del 500 genérico está en layout-groups.test.ts; moverlo a la suite del servidor.
- ST5 [suggestion] Tres comprobaciones de "queda dentro de la carpeta" distintas (capture-path.ts:19, server.ts:236, annotations.ts:155, esta última solo léxica). Un helper `isInside` o comentario.

## Backend
- BE1 [important] (VERIFICADO) `removeCrop` solo compara cadenas (annotations.ts:117-121): un mapa con `temp` como symlink a una carpeta ajena y `crop: "temp/x"` borra el archivo de fuera. Reproducido: DELETE 204 y el archivo ajeno borrado. Mi arreglo de BE1 de la primera revisión cubría `..` y rutas absolutas pero no este caso. Un `crop` que no es string lanza TypeError (500). Pedido: resolver `temp` con realpath y exigir que el padre sea exactamente esa ruta real, o negarse si `temp` es symlink; ignorar `crop` no string.
- BE2 [important] La limitación a una línea de `mapText` solo cubre parte de lo que entra al prompt: las rutas de capturas con `\n` en el nombre (server.ts:467-475, new-screen/recapture) y todo el export de comentarios (`exportBlock`: títulos, flows, subtitle, `crop`, `comment`) entran crudos. Además (decisión): `Edit(carpeta/**)` del worker sigue incluyendo `session.json` (el token) y DESIGN.md y los comentarios entran como texto. Pedido: `captureRealPath` devuelve null si la ruta real tiene caracteres de control; pasar por `mapText` los campos del mapa en `exportBlock`; decidir si `comment` conserva saltos de línea. Opciones sobre el worker: envolver DESIGN.md/comentarios como datos no confiables, o sacar `session.json` del patrón de Edit. (Also raised by: SP-D1 de Spec.)
- BE3 [suggestion] `GET /runs/current` no se filtra por el mapa abierto: abre el mapa A, lanza un run, abre B en la misma pestaña y B muestra el progreso y las aprobaciones de A. Devolverlo solo si `run.folder` es el mapa abierto.
- BE4 [suggestion] El resumen de una denegación de Edit/Read/Write se corta a 2000 caracteres pero su regla se construye con la ruta completa (solo Bash devuelve null por encima del tope).
- BE5 [suggestion] Un `%` mal formado en la URL (`/screens/%zz`) ahora da 500 y escribe en stderr en vez de 404 (`decodeURIComponent` en server.ts:230).
- Pregunta: `screens/` o `thumbs/` como symlink a otra carpeta dentro del mapa ahora da siempre 404; ¿algún mapa de la skill lo hace?
- Revisado sin problemas: el temporizador de aprobación del worker (sin doble settle ni carrera con decide), el manejador del 500, el cambio a `isMissing`.

## Frontend
- FE1 [suggestion] Al rendirse `pollRun` tras 3 fallos no oculta `#runApproval`: "Lost contact" aparece junto a botones vivos, y si vuelve la app y pulsas uno, nadie sigue ya el run.
- FE2 [suggestion] `sendToClaude` hace `sentValues.clear()` en cada camino que no sigue un run (409, 429, error): un re-capture fallido mientras se sigue un run de Ask borra el valor enviado y la próxima edición del mapa muestra el banner en vez de recargar. Quitar solo los campos de esa llamada.
- FE3 [suggestion] `hasDraft` no cubre el nombre de grupo (`#groupName`); `aria-pressed` falta en annBtn, hotBtn, cmpBtn, histCmp, sbsBtn, resetBtn.
- FE4 [suggestion, baja confianza] Los ticks de `pollRun` pueden solaparse (sin guardia ni timeout).
- FE5 [question] Si el reload cae después de terminar el run, `/runs/current` responde 404 y el resultado o error no se ve nunca (ventana estrecha). Guardar el último resultado o devolver el último run terminado. (Also raised by: SP2 de Spec.)

## Resumen
| Sección | blocker | important | suggestion | question | decision |
|---|---|---|---|---|---|
| Spec | 0 | 0 | 2 | 0 | 0 |
| Standards | 0 | 0 | 5 | 0 | 0 |
| Backend | 0 | 2 | 3 | 1 | 0 (la decisión de SP-D1 va en BE2) |
| Frontend | 0 | 0 | 4 | 1 | 0 |

Lo peor: Backend BE1 (verificado: el borrado fuera de la carpeta sigue posible con `temp` como symlink) y BE2 (texto del mapa aún crudo en prompts, y `session.json` al alcance del worker).
