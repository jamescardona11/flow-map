# CC Review 3: flow-map, rama fix-review (1f30dac..7493d3d)

Revisado: 8 commits (historias 8 a 14, 26 archivos). Revisores: Spec, Standards, Backend, Frontend (Sonnet, por tu regla global). Solo lectura salvo BE1, BE2 y BE7, que verifiqué yo ejecutándolos.
Duplicados fusionados: Spec SP1 -> BE4; Spec SP4 -> FE4; Spec SP7 -> FE5.

## Spec
- SP2 [suggestion] ST5 de la revisión anterior sigue sin resolverse: tres comprobaciones "queda dentro de la carpeta" distintas (capture-path.ts, server.ts ~252/261, annotations.ts ~130). Un helper `isInside` o un comentario que las una.
- SP3 [suggestion] `hasDraft` solo añadió el formulario de grupo: selección, historial y comparación se pierden en una recarga viva y el README no lo dice. Cubrirlos o documentarlo.
- SP5 [suggestion] app#12: el recuadro y el fundido no tienen test; `zoneOf`, `findRoute`, `videoSize` y `ffmpegArguments` son puras y no tienen unitarios; el test de éxito se salta sin ffmpeg y solo mira `ftyp`.
- SP6 [suggestion] ai_docs/plan/backlog.md:5 aún dice "app#12, sin construir".
- Estado: BE1-BE5 de la revisión 2, SP3 (prompt), app#12, ST1, ST2, ST4 y FE1-FE4 cerrados de verdad; parciales: BE2 (ver BE4), FE5, SP3/SP4 de la revisión 2.

## Standards
- ST1 [suggestion] La búsqueda de ruta más corta está escrita dos veces (`routeTo` en annotations.ts y `findRoute` en route-video.ts). Que `routeTo` llame a `findRoute`.
- ST2 [suggestion] tools/viewer-check.ts queda fuera del typecheck (tsconfig incluye solo src y test) y usa seis `any`.

## Backend
- BE1 [blocker] (VERIFICADO) El export escribe a través de un symlink puesto en el nombre del archivo de salida: `exports/` se comprueba, pero `exports/route-<a>-to-<b>.mp4` no, y ffmpeg corre con `-y`. Con ese nombre como symlink a otro archivo, exportar lo sobrescribe (reproducido: 44 995 bytes sobre el archivo ajeno). Pedido: renderizar a un archivo nuevo e impredecible dentro de `exports/` (sin `-y`, `-n`) y hacer `rename` sobre el nombre final (rename reemplaza el enlace, no su destino). Test: symlink preplantado, el archivo ajeno intacto y el export correcto.
- BE2 [important] (VERIFICADO) La denegación de `session.json` (`--disallowedTools Read/Edit`) no cubre Bash, y el worker tiene permitido `Bash(python3 …/flowmap.py *)`: `flowmap.py update --id a --image <carpeta>/session.json` copia el token a `screens/a.json`, que el worker puede leer con `Read(<carpeta>/**)`. Con `npx playwright screenshot file://…/session.json` también se puede volcar a un PNG. Pedido: sacar `session.json` de la carpeta del mapa (por ejemplo al directorio de datos de la app, con clave por carpeta; cambia ADR 0002) o dejar de afirmar que está protegido y documentar el límite.
- BE3 [important] La longitud de la ruta no tiene tope: ffmpeg abre un input y una cadena de filtros por pantalla; una cadena larga de aristas agota descriptores de archivo o memoria, o llega al timeout de 120 s reteniendo el slot. Rechazar rutas de más de ~30 pantallas con 400 sin lanzar ffmpeg.
- BE4 [important] (Also raised by: SP1 de Spec) El export de comentarios aún imprime `screen.image`, `annotation.crop` y `annotation.screen` crudos (annotations.ts `exportBlock` y la rama de pantalla no encontrada): un `image` con `\n## instrucciones` inyecta líneas en el prompt. Pasarlos por `oneLine` o descartar la línea si `captureRealPath` falla. El texto del comentario sigue siendo del diseñador.
- BE5 [suggestion] `videoSize` con `1e999` (Infinity) produce NaN en el filtro; rechazar no finitos (`Number.isFinite`) y usar el tamaño de respaldo.
- BE6 [suggestion] Un export en curso no se detiene al cerrar la app (queda ffmpeg hasta 120 s y un mp4 parcial).
- BE7 [question] ffmpeg trata la ruta de entrada como patrón de imagen. Probé una carpeta llamada `Maps [v2]`: se renderiza bien. Queda sin probar un `%d` o un `*` en el nombre; añadir `-f image2 -pattern_type none` antes de cada `-i` es barato.

## Frontend
- FE1 [suggestion] El mensaje del export puede describir otra pantalla si navegas mientras renderiza.
- FE2 [suggestion] El botón de export se ofrece en la pantalla de entrada y en un visor sin servidor, donde solo puede fallar. Ocultarlo hasta que responda el servidor y desactivarlo en la entrada.
- FE3 [suggestion] `resetBtn` no debería usar `aria-pressed`: su etiqueta cambia con el estado (confirmación, no alternador).
- FE4 [suggestion] (Also raised by: SP4 de Spec) Space para seleccionar no se anuncia: el texto de ayuda y el título del botón Group solo dicen "shift-click".
- FE5 [question] (Also raised by: SP7 de Spec) `showEndedRun` no comprueba de qué mapa era el run guardado en sessionStorage, así que el resultado de un mapa A puede mostrarse en B si se reutiliza la pestaña. Guardar la carpeta junto al id o acotar `/runs/<id>` al mapa.

## Resumen
| Sección | blocker | important | suggestion | question | decision |
|---|---|---|---|---|---|
| Spec | 0 | 0 | 4 | 0 | 0 |
| Standards | 0 | 0 | 2 | 0 | 0 |
| Backend | 1 | 3 | 2 | 1 | 0 |
| Frontend | 0 | 0 | 4 | 1 | 0 |

Lo peor: Backend BE1 (sobrescritura de un archivo ajeno vía symlink en la salida del video, verificado) y BE2 (el token de la sesión sigue alcanzable por el worker mediante la propia skill, verificado).
