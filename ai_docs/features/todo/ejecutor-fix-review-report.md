# Ejecutor --yolo: arreglos del cc-review (rama fix-review, base ba957ec)

Siete commits locales (6a7d206..1f30dac), sin push, sin merge a main. Suite: 16 archivos, 75 tests (base 66); typecheck limpio.
Historias: S1 BE1 BE2 BE3 BE8 | S2 BE4 BE5 | S3 ST5 BE7 | S4 BE6/ST4 ST3 ST2 SP4 ST6 ST7(doc) | S5 SP1 FE1 FE3 FE7 | S6 FE2 FE4 FE5 FE6 FE8 | S7 ST1.
Tests nuevos: 9 (4 + 2 + 2 + 1). Rojo visto por mí antes del código en S1, S2, S3, S5. S4 y S7 son refactor (suite y listado de tests iguales antes/después). Visor (S5, S6): sin test automático; verificado con 10 escenarios de Playwright (rojo antes, verde después, en mapa sin sesión y con sesión muerta) en un driver fuera del repo.
Decisiones tomadas: BE7 = una línea y 200 caracteres para texto del mapa en prompts (DESIGN.md y comentarios intactos; ids con caracteres de control se rechazan sin test propio); BE4 = resumen completo hasta 2000 caracteres y sin regla por encima; BE5 = el run en needs-approval caduca con el timeout del worker; ST7 = solo documentado en el ADR 0001; resumen de denegación cubre todas las herramientas (no solo Bash).
Desviaciones: el ejecutor de S1 hizo un git stash/pop (lista vacía después); en S2 una aserción de carrera del propio test se eliminó con mi OK; en S6 una regresión (texto ya enviado contado como borrador) detectada por mi driver y corregida (1 de 2 correcciones).
Flaky: "burst" de open-map.test.ts falló una vez en S1 y otra en S7 (junto con history "newest first" una vez); sin causa explicada.
No hecho: SP3 (pregunta: falta `add --html` en la skill), groups.json en el watcher, candidatos de arquitectura, sentValues compartido entre formularios (riesgo anotado), `#rcSend` re-habilitado por render() durante un envío en vuelo, AGENTS.md pide verificar el visor a mano y nada lo cubre en CI.
Siguiente: /cc-review sobre fix-review, o fusionar con git merge --ff-only fix-review desde main.

## Ronda 2 y 3 (mismo día)
Review 2 de fix-review: BE1 (symlink de temp, verificado) y BE2 (texto crudo en prompts) importantes; el resto sugerencias. Cerrados en 65eae39 (servidor), 86fe713 (visor), 2fd50ae (driver de navegador a tools/), 9804ad9 (groups.json vigilado, temp symlink rechazado en todo), a2a3a57 (polling sin solapes, Space para agrupar), 440fa18 (duplicados de tests).
HEAD 440fa18: 82 tests, typecheck limpio, 16 escenarios de navegador (tools/viewer-check.ts) en verde, regla --disallowedTools probada con la CLI real.
Decisiones: ids de BE2 = solo campos del mapa colapsados, texto del comentario intacto; DESIGN.md intacto; temp symlink = 400 para lectura y escritura (cambió una aserción del test viejo con mi OK); AbortSignal.timeout(10 s) en pollRun (extra del ejecutor, necesario para que la guardia no se atasque).
No hecho: SP3 (`add --html` en la skill: amplía el contrato compartido y la skill no tiene git; decidir), las 7 candidatas de arquitectura, ventana real de `flow-map app` y `flow-map link`.

## Ronda 4: app#12 y SP3
app#12 (video de ruta) en 796ec7f: POST /__flowmap-app/export-route, src/route-video.ts, botón en el detalle; ffmpeg directo sobre las capturas (sin Remotion ni navegador), exports/ en la carpeta del mapa. Fotogramas inspeccionados: recuadro sobre la zona tocada y fundido visibles.
SP3 en 7493d3d: el prompt de New screen pide editar la clave `html` de la pantalla nueva y correr `flowmap.py check` (la skill no cambia: conserva la clave, verificado). Autoprueba real con claude -p: html solo en la pantalla normal, check ok, interruptor Capture | HTML y vista HTML en vivo en el visor.
HEAD 7493d3d, 15 commits sobre main, 86 tests, 17 escenarios de navegador. Sin merge, sin push.
No hecho: 7 candidatas de arquitectura; ventana real de `flow-map app`, `install-app` y `flow-map link` desde tu sesión; la CLI de claude pidió aprobar comandos compuestos (cd && ...) en las dos autopruebas: son aprobaciones legítimas de la UI, mi driver las denegó.

## Ronda 5 (cc-review 3)
Informe: .scratch/todo/cc-review-3-report.md. Cerrados: S15 ebd3919 (BE1 symlink en la salida del video verificado y arreglado: render a .part y rename, -n; tope de 30 pantallas; tamaños no finitos; -f image2 -pattern_type none; tests unitarios de route-video), S16 9df3fcb (image/crop/screen del export en una línea; routeTo reutiliza findRoute; comentarios cruzados de contención), S17 c645117 (BE2 verificado: el token vive en <dataDir>/sessions/<sha256(realpath)>.json modo 600; la carpeta del mapa no recibe nada; session.json heredado se ignora; se retiran las reglas de denegación), S18 83ac5ed (FE1-FE5, runs/<id> por mapa, README, tools/ en el typecheck).
HEAD 83ac5ed: 19 commits sobre main, 95 tests, 19 escenarios de navegador (sin sesión) y 9 (con sesión ligada muerta), typecheck limpio incluyendo tools/.
Decisión tomada: mover el token al directorio de datos (la alternativa barata era documentar el límite). BE6 (detener ffmpeg al cerrar la app) y BE7 sin test propio: BE7 se cerró con la bandera, BE6 no se hizo.
No hecho: BE6; las 7 candidatas de arquitectura; ventana real, install-app y link desde tu sesión viva; el cc-review de esta ronda 5.

## Cierre (integración y ronda 6)
fix-review integrada en main por ff (e8af25d); luego rama finish-1, también integrada: main = e3799e0.
BE6 (92738fd): cerrar la app detiene ffmpeg y borra el .part (AbortSignal, SIGTERM y SIGKILL a los 2 s; ni siquiera se lanza si ya estaba abortado).
cc-review 4 (6 commits, ebd3919..92738fd): sin blocker. Importantes: BE1 (session.json heredado con token vivo) y BE2 (rutas del export recortadas a 200 caracteres: regresión mía). Cerrados en e4c766e junto con BE3, BE4 (decisiones por mapa), ST2 (findRoute en src/route.ts), ST3 (límite de 30 pantallas en el README) y la corrección honesta de la afirmación de BE6; e3799e0 cierra FE1 y ST1. BE5 respondida con la CLI real: un symlink dentro del mapa hacia fuera no se puede leer con solo la regla de la carpeta.
Decisión tomada: el enlace fuera de la carpeta NO impide que un worker dirigido por texto hostil lo copie con los comandos que se le permiten (flowmap.py --image, playwright screenshot file://); se documenta como riesgo residual aceptado, no como protección.
No hecho: SP4 de la revisión 4 (test del symlink con ffmpeg falso; no hay CI sin ffmpeg), 7 candidatas de arquitectura (necesitan elección tuya), ventana real de `flow-map app` y `flow-map link` desde una sesión viva (probados `install-app` a un directorio temporal y toda la UI con Playwright).
Estado final: main e3799e0, 102 tests, 19 escenarios de navegador sin sesión y 9 con sesión ligada muerta, typecheck con tools/, autoprueba real con claude -p en verde. Ramas fix-review y finish-1 siguen existiendo (borrarlas es decisión tuya). Sin remoto, sin push.
