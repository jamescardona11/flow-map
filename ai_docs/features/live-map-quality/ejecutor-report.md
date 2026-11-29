# Reporte ejecutor: el mapa vivo conserva todos los temas de la sesión

Punto fijo (BASE): 77ffcab. Commit: 87a20b3 (local, sin push). Ejecutor: Sonnet (`--agent=s`), supervisado, `--yolo`, `--seq`.

## Checklist
- [x] Decisiones y riesgos aceptan `tags`; se conservan en `map.json`; un tag con `|` se rechaza nombrando el ítem. Prueba: test_pieces.PiecesTest.test_a_decision_and_a_risk_keep_their_tags_and_a_tag_with_a_bar_is_refused_naming_the_item (rojo visto: "FlowMapError not raised", 2 subtests).
- [x] `compact` saca del tema con más ítems; reemplazadas primero; fijadas se quedan; sin etiqueta = un solo tema; empate al tema con el ítem más viejo. Prueba: test_live.DrainTest.test_an_overflow_is_taken_from_the_subject_with_most_items_so_no_subject_is_emptied (rojo visto: ['pr0','pr1','pr2'] != ['pr0','ci1','ci2']).
- [x] live-session.md pide el tema como primera etiqueta (verificación manual: líneas 21-22 y 26-27).

## Evidencia
- Línea base: 97 tests OK. Final: 99 tests OK (suite completa, agent-run, exit 0). Los 2 nuevos: OK.
- Huellas de los archivos de test iguales entre rojo y verde (live bd8f7c61…, pieces 0a13e63c…).
- Diff: 5 archivos, los previstos. Código +25/−8 (live.py, pieces.py, live-session.md), tests +34. Los tests pesan más que el código; cada uno es la única prueba de su línea.
- Escaneo de sobras: limpio.

## Lista de pruebas
No revisada por el usuario (`--yolo`): la revisé yo. 2 de 2 del presupuesto. Nada podado.

## Decisiones tomadas
- Sin etiqueta = un solo tema para todos los ítems sin etiqueta (no uno por ítem).
- Empate de tamaño: sale el del tema con el ítem más antiguo (mantiene verde el test existente).
- Un tema con solo ítems fijados se salta.
- No tocar el visor: filtrar la vista Critical por tema es cambio de UI aparte.
- No subir el presupuesto diario (US$10): lo decide James.

## No verificado
- Con el modelo real: el tope diario (US$10,21 gastado) bloqueó la prueba de punta a punta. No sé si el modelo pone el tema como primera etiqueta.
- Que el recorte de pikanaut evite los fallos "refused: Bash".

## Riesgos vistos, sin prueba
- Sesión pikanaut 78fb7b82: US$6,04 en 16 corridas (US$0,38 cada una), 10 fallos hoy, varios con "claude was refused: Bash". pieces.json pesa 129 KB: nodes 65 KB, de los cuales `facts` 49 KB (un nodo guarda 12,5 KB). Hipótesis: el archivo pasa el límite de lectura del modelo, éste prueba Bash (denegado) y la corrida falla y se paga. El próximo update ya aplica topes 15/12 y quita el recorrido (≈95 KB). Acotar `facts` (p. ej. 5 por nodo, 160 caracteres) lo dejaría cerca de 65 KB. No construido: es una historia nueva con hipótesis sin confirmar.
- Una corrida fallida igual cuesta: hoy 10 fallos.
- Vista Critical sin filtro por tema.

## Siguiente paso
Cuando sientas el trabajo listo: `/cc-review` (compara contra 77ffcab).
