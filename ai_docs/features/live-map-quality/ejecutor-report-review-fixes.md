# Reporte ejecutor: arreglos del cc-review (BE1 a BE4)

Punto fijo (BASE): 87a20b3. Commits (locales, sin push): 3d524f7 (BE1), 9642ab0 (BE2), 0e37467 (BE3), 79bdfa9 (BE4). Ejecutor: Sonnet, `--yolo`, `--seq`, modo "reproducir un hallazgo" (Verify: test).

## Checklist
- [x] BE1: `final` vale para un solo aviso (`final_seq` contra `done_seq`). Rojo visto: el aviso ordinario posterior corría ya, (1, False) en vez de (0, True).
- [x] BE2: `claude -p` recibe `--tools Read,Edit`. Rojo visto: '--tools' not found in argv. Comprobado además con una corrida real: solo se ofrecen Edit y Read (más los servidores MCP), sin Bash, sin denegaciones.
- [x] BE3 (a): un rechazo o un corte por su tope se abandona a la primera. Rojo: 3 != 1 llamadas, con la cadena real de `run_claude` (subprocess.run simulado).
- [x] BE3 (b): el 2.º intento no arranca si el presupuesto del día ya se alcanzó (>=). Rojo: 2 != 1.
- [x] BE4: un aviso llegado durante la actualización de otra sesión se procesa antes de salir. Rojo: B con done_seq 0 de 1.

## Evidencia
- Línea base 99 tests OK. Final 104 tests OK (suite completa, agent-run, exit 0). 5 tests nuevos (BE3 con 3 subtests).
- Huellas del archivo de test iguales entre rojo y verde en las cuatro corridas.
- Escaneo de sobras limpio en las cuatro. Diff por corrida dentro de live.py y test_live.py.
- Los tests pesan más que el código (BE1 +11/−4 y 11 de test, BE2 1 línea y 10, BE3 +16/−9 y 25, BE4 3 líneas y 18). Cada test es la única prueba de su línea.

## Lista de pruebas
No revisada por el usuario (`--yolo`): la revisé yo. En BE3 corregí una vez el test (a): inventaba un resultado de 3 elementos y el rojo venía de un error de desempaquetado, no de la cadena de producción.

## Decisiones tomadas
- BE3: no se construyó el freno entre sesiones tras N fallos (parte del pedido del revisor). Sin las causas (BE1, BE2) ya no hay fallos sistemáticos; el freno añade estado compartido.
- BE3: un rechazo ahora descarta ese tramo del transcript y solo queda en `drain.log`. Antes se reintentaba 3 veces pagando.
- BE1: `queue["final"]` queda como bool informativo y redundante, porque dos tests existentes lo comprueban y no se podían editar. Los avisos viejos sin `final_seq` se leen como no finales (limpia las sesiones atascadas).
- BE4: no se tocó el cálculo de `waiting` dentro de `drain_once`; el re-escaneo del bucle cubre el caso.
- No se subió el presupuesto diario (US$10).

## No verificado
- Con el modelo real y el presupuesto: el tope de hoy (US$10,21) bloquea las corridas del drenador. No sé aún cuánto gasta una sesión tras BE1 a BE3.
- Que el modelo ponga el tema como primera etiqueta (de la tanda anterior).

## Riesgos vistos, sin prueba
- BE6 (pregunta del revisor) tiene ya respuesta parcial: una corrida mínima real ("responde ok", `--tools Read,Edit`) costó US$0,31 y superó su tope de US$0,05. La lista de herramientas ofrecidas incluye todos los servidores MCP de tu entorno (agent-device, context7, datadog). El piso de cada corrida es el contexto de tu entorno, no el mapa. Candidatos para bajarlo: `--strict-mcp-config`, `--setting-sources`, `--disable-slash-commands`. Pendiente de tu decisión.
- BE5 (el gasto de una corrida con timeout no se registra), FE1 a FE5, SP1, SP4, SP5, ST1 a ST7: sin tocar.

## Siguiente paso
`/cc-review` otra vez si quieres verificar estos cuatro commits (compara contra 87a20b3).

## Adenda: costo por corrida (commit d284dbf)
- Medición real (misma corrida mínima, `--tools Read,Edit`): sin flag 86.861 tokens de caché y US$0,217; con `--strict-mcp-config` 8.241 tokens y US$0,021. Las variantes `--disable-slash-commands` y `--setting-sources project,local` quedan dentro del ruido de la caché (una salió casi gratis por un acierto de caché) y cambian permisos y hooks: no adoptadas.
- Test: 1 aserción añadida a la prueba del argv (104 tests OK, rojo visto: flag ausente, huella igual). El flag va antes de `--allowedTools` porque éste acepta varios valores.
- Prueba real de `run_claude` con los flags del código sobre una carpeta de /tmp: ok, `note.txt` pasó de alpha a beta, US$0,026. Dentro de `~/.claude/` Edit se niega (trampa conocida de Claude Code, no es el flag); ese caso sirvió de paso para ver el rechazo detectado y su costo contado.
- No verificado: gasto de una sesión real (el tope del día sigue agotado, US$10,21).
