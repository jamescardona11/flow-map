# Ejecutor, app#1 (--yolo)
Commits: 00a7a94 (tooling, mío), 7e420f6 (historia). BASE = 00a7a94b3bcfe710344bb964f22893ee17ec50b8. Rama app-1-abrir-carpeta-del-mapa, sin pushear ni integrar.
Checklist: [x] 1 chooser sin mapa; [x] 2 mapa con capturas y flechas; [x] 3 cambiar de mapa sin reiniciar. Test extra de seguridad (Host local + cabecera X-Flowmap).
Evidencia: línea base `npm test` = 0 tests verde. Rojo: ../src/server.ts no existía (fallo de suite, 4 `it` contados con grep). Verde: 4/4, typecheck limpio, hashes de tests iguales antes y después.
Lista de tests no revisada por el usuario. 4 de presupuesto 3+1 (seguridad). Tests 191 líneas, código 210.
Decisiones tomadas (yolo): Node 24 + TS + Vitest + node:http (alt: Python); visor copiado al repo (alt: leerlo del skill, rompe ADR 0001); diálogo nativo osascript + ruta escrita (alt: solo ruta); guardia Host/X-Flowmap añadida fuera del checklist (alt: dejar el servidor abierto a CSRF).
No verificado: diálogo nativo osascript (GUI). Verificado a mano: la app abre `artifacts/design/compare` de pikanaut (151 pantallas) en un navegador real; capturas y flechas dibujadas, sin errores de consola.
Riesgos sin test: percent-encoding malformado y cuerpo no JSON dan 500 (app#4).
Siguiente: /cc-review (compara contra BASE).
