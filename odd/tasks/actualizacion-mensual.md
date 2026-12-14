# Monthly visor update command
Objective: one command that exports the four published layers from production (.67), compares them by ID with what the visor publishes, reports RADA SHP points missing from production, and copies the layers to web and www only on confirmation. It never touches git.
Branch: feat/actualizacion-mensual (local work-unit commits; push is the user's decision).

## Specs
- S1: Chosen next step: "Automatizar la actualización mensual". The option text was "Un comando que exporta de la .67, compara por ID con lo publicado y deja el commit listo para que lo revises." S3 supersedes the commit part.
- S2: Data source: "Directo de producción (.67)". The option text was "El comando exporta solo de la .67 a una carpeta temporal; vos no generás nada a mano." User clarification: "de produccion .67 pero l visor no utiliza la base de directo utilizo geojson ojo si lo geojson si utiliza la base de datos de .67".
- S3: Scope: "Reporte y copia; git lo decido yo". The option text was "Compara por ID, te muestra altas, bajas y cambios, y copia a web y www solo si confirmás."
- S4: SHP check: "Sí, que me avise". The option text was "Lista los puntos del SHP que faltan en la .67; cargarlos sigue siendo una decisión aparte."

## Tasks
- T1 | S1, S3 | Comparison module with tests: per-ID diff (added, removed, changed fields, geometry), web/www consistency, removal guard | inline | done (L4)
- T2 | S2 | Production export runner: spawn the Sisgeoalfa generator with DB_HOST into a temp dir; validate the four layers | inline | pending
- T3 | S4 | RADA SHP check with tests: parse SHP/DBF; list SHP rows missing from production by Archivo + coordinates | inline | library done (L4); report wiring in T4
- T4 | S1-S4 | CLI scripts/actualizar-visor.js: report by default, --aplicar copies, removals need --aceptar-bajas, never git; npm script and docs | inline | pending
- T5 | S1-S4 | Read-only end-to-end run against .67 in report mode, plus verification | inline + verify | pending

## Log
- L1: "Este proyecto ya no lo utilizara OpenAI lo utilizara Anthropic ai que hazte dueño del proyecto dime ahora que sigue para mi visor??" The user then chose "Automatizar la actualización mensual" from the proposed roadmap.
- L2: Answers:
  - Source: "Directo de producción (.67)".
  - Scope: "Reporte y copia; git lo decido yo".
  - SHP: first "no entiendo bien que quieres decir"; after the explanation, "Sí, que me avise".
- L3: Known context from the December update (odd/tasks/geojson-monthly-2026-12.md):
  - The generator ../Sisgeoalfa/scripts/generar-geojson.js only runs SELECTs and writes to VISOR_GEOJSON_DIR (default ../../Visor/aaamdd). It must never run with that default here.
  - DB_HOST overrides the host and keeps Sisgeoalfa's own credentials, which must never be read.
  - Id keys: rada_fuente id_rada, faja_hito id_punto_hito, faja_poligono id_poligono_faja_marginal, uso_temporal id_poligono_aut.
  - The production host must not be committed to this public repo, so it is passed by flag or env.
- L4: T1/T3 library evidence.
  - RED: `node --test` failed with "Cannot find module '../lib/actualizacion'".
  - GREEN: 8/8 tests pass: compararCapa x3, resumirRangos, leerPuntosShp, puntosShpFaltantes, evaluarAplicacion, copiarCapas.
  - Real data: the real RADA.shp reads 2828 points, none without archivo. Against the published RADA (2858, equal to production), only the 4 known old records with other coordinates are missing.
  - Node 24 does not run a directory passed to `node --test`, so `npm test` uses the glob "scripts/test/*.test.js".
