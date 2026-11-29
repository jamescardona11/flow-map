# 15: Ligar el mapa a una sesión elegida desde la app

## Story
Como diseñador, quiero ver en la app las sesiones de Claude Code abiertas, con las del proyecto del mapa primero, y elegir a cuál ligarlo, para no tener que ir a esa sesión a ejecutar `flow-map link`.

Requires: claude#1
UI: pending → /ui-creator

## Acceptance criteria
- [ ] Given tengo un mapa abierto y varias sesiones de Claude Code abiertas, when pido ligarlo desde la app, then veo solo las sesiones vivas con su nombre, su carpeta y si están ocupadas, y arriba las que contienen la carpeta del mapa, libres antes que ocupadas y la más reciente primero.
- [ ] Given elijo una sesión de la lista, when la app me muestra su nombre, su carpeta y su estado y confirmo, then el mapa queda ligado a ella (la app muestra «Session linked») y la próxima petición llega a esa sesión y no a otra.
- [ ] Given elijo una sesión que la app no puede alcanzar, when intento ligarla, then la app me dice que no es alcanzable desde aquí y me indica ligarla desde dentro de esa sesión con `flow-map link`, y el mapa conserva el enlace que tenía.

## Plan
- Primero un guion desechable que confirma lo que falta del ADR 0003: qué pasa al enviar a una sesión en modo bypass de permisos y por qué el socket está en `/tmp/cc-socks/` y no en `/tmp/cc-socks-<uid>`. Lo aprendido se anota en `session-socket.md`.
- La app lista las sesiones con la vía soportada de Claude Code, descarta las muertas y las ordena como dice el ADR 0003 (carpeta del mapa dentro de su carpeta, libres antes que ocupadas, más recientes primero).
- Para cada sesión elegida, la app obtiene su socket del registro local de sesiones; si no hay registro o socket, la marca como no alcanzable con la salida de `flow-map link`.
- El enlace guarda el socket y la identidad de la sesión, nunca un token, y reemplaza al anterior; los enlaces hechos con token desde dentro de una sesión siguen funcionando.
- Se actualizan el texto «the linked session's token is a credential» de `AGENTS.md` y el glosario si hace falta, para que digan lo que el ADR 0003 decide.

## Out of scope
- Ligar sin que la persona elija y confirme (autoenlace por carpeta).
- Cambiar los ajustes de la sesión elegida (`crossSessionInbound`, permisos): la app solo los explica (ADR 0002).
- Saber si un mensaje llegó o quedó retenido en una sesión con bypass: la app dice «enviado», como hoy.
- Sesiones de otras máquinas, de la nube o en segundo plano.
- Volver a ligar sola cuando la sesión se cierra o se reinicia.
- Ver el progreso o la respuesta de Claude en la app.

## Suggestions (your call)
- Reutilizar la comprobación de «sesión viva» que ya existe para el chip «Session linked / Session gone». Señal concreta: ya consulta el socket del enlace.

## Decisions
- r1-adr: lista con `claude agents --json`, socket del registro, confirmación antes de ligar, sin token ni línea auth (by a source: ai_docs/adr/0003-the-app-picks-the-linked-session.md).
- r1-reemplaza: ligar desde la app reemplaza el enlace anterior del mapa (by a source: un enlace nuevo reemplaza al anterior, ai_docs/adr/0002 y src/session-link.ts).
- r1-historia-nueva: es una historia nueva (claude#15), no una reescritura de claude#1 (assumption: claude#1 ya está construida, el código tiene `link` y el estado del chip).
- r1-interactivas: solo se listan sesiones interactivas; las de segundo plano o sin socket no aparecen como opción (assumption: la mensajería entre sesiones solo existe en interactivas y mostrar las demás es ruido).
- r1-spike-dentro: el guion de verificación vive dentro de esta historia (assumption: igual que claude#2, una historia no es una investigación técnica; si el guion contradice el ADR, se para y se revisa el ADR).
- r1-enviado: la app sigue diciendo «enviado» sin prometer entrega (assumption: desde fuera no se distingue entregado de retenido, ai_docs/session-socket.md).
- r1-confirma-siempre: la confirmación se pide siempre, aunque la carpeta coincida (assumption: enviar a la sesión equivocada pone un prompt en otro proyecto, y la confirmación es un clic).
