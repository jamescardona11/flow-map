# Informe del ejecutor: historia 15 (ligar el mapa desde la app, parte del servidor)

BASE: 110232ad8e4ea2b949404fb02a51f7831c762cd8 (ADR 0003). Commit de la historia: 3dc425b, rama `feat/link-session-from-app`. Ejecutor: Sonnet (`--agent=s`), una sola parte, supervisada.

## Checklist
- [x] Listar solo sesiones vivas, con nombre, carpeta y estado, ordenadas (carpeta del mapa dentro de su cwd primero, cwd más larga, libres antes que ocupadas, más recientes) → test 1 (rojo visto: 404 ≠ 200; verde: pasa).
- [x] Ligar a la elegida: `GET /session` dice linked y alive, la petición llega solo a esa y sin línea auth, el enlace guarda socket + sessionId y ningún token → test 2 (rojo 404 ≠ 200; verde).
- [x] Sesión sin socket: 409 «not reachable» con `flow-map link`, el enlace anterior se conserva → test 3, 2 casos (rojo 404 ≠ 409; verde).
- [ ] Selector en el visor: NO hecho (UI pendiente; ver el diseño de `.scratch/dock-bar/`).

## Evidencia
- Línea base: `npm test` 127 verdes, typecheck limpio.
- Final: `npm test` 25 archivos, 131 verdes (127 + 4); typecheck limpio; 5 archivos de consumidores (session-status, cli, attach, design, capture-new) 30 verdes.
- Huella del archivo de tests igual antes y después de la fase de código (990cbb33…).
- Escaneo de restos: limpio.

## Lista de tests
Aprobada por el usuario con «TODO en el orden que te parezca mejor» sin revisarla línea a línea. 3 tests (4 casos) contra presupuesto 3 (+1 de seguridad, fundido en el test 2). Líneas: 203 de tests frente a ~170 de código añadido.

## Podado
Test 4 (el enlace no guarda token) fundido en el 2. El 403 sin `X-Flowmap` no tiene test: lo cubre la guardia compartida.

## Riesgos vistos, sin test
- El filtro «solo interactivas» no está fijado por ningún test.
- 502 si `claude agents --json` falla y 404 para un id desconocido: sin test.
- El registro real muestra varios pids con el mismo `sessionId` (sesiones reanudadas). Si dos procesos vivos lo comparten, ligar por `sessionId` elige el primero de la lista. Habría que desambiguar por pid.
- El formato real de `updatedAt` de `claude agents --json` no está verificado; el código acepta número o texto ISO y lo deja nulo si no lo entiende.
- Verificación pendiente del ADR 0003: envío a una sesión en bypass y la ruta `/tmp/cc-socks/` frente a `/tmp/cc-socks-<uid>`.

## Decisiones tomadas
Orden: contiene la carpeta del mapa, cwd más larga, libres antes que ocupadas, más recientes. Sesión viva sin registro: se lista con `linkable: false`.

## Desviaciones
El ejecutor añadió un rechazo 409 cuando la app no tiene `dataDir`. `sessionId` y `updatedAt` salen en el listado.

## No verificado
Nada probado contra el `claude agents --json` real ni en un navegador.

## Sugerencias de refactor (a decisión del usuario)
`src/server.ts` ronda las 900 líneas con cada endpoint dentro de `createServer`; los dos manejadores nuevos podrían salir junto al código de sesiones.

## Siguiente paso
Cuando la tengas por terminada: `/cc-review` (compara contra 110232a).
