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
- T2 | S2 | Production export runner: spawn the Sisgeoalfa generator with DB_HOST into a temp dir; validate the four layers | inline | done (L5)
- T3 | S4 | RADA SHP check with tests: parse SHP/DBF; list SHP rows missing from production by Archivo + coordinates | inline | library done (L4); report wiring in T4
- T4 | S1-S4 | CLI scripts/actualizar-visor.js: report by default, --aplicar copies, removals need --aceptar-bajas, never git; npm script and docs | inline | done (L5)
- T5 | S1-S4 | Read-only end-to-end run against .67 in report mode, plus verification | inline + verify | done (L6); independent verification pending until the helper agents use Anthropic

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
  - Slice 1 ends at commit 37e88ee (library and tests). Together with the earlier docs commit 03618d1 it reached 481 authored lines; choose the delivery shape when publishing.
- L5: T2/T4 evidence.
  - RED: the 11 new end-to-end tests failed with MODULE_NOT_FOUND for scripts/actualizar-visor.js, and the clasificarFaltantes test failed with "clasificarFaltantes is not a function".
  - GREEN: 20/20 tests pass: 9 library and 11 end-to-end. The end-to-end tests use a fake generator in temp dirs.
  - They assert exact stdout, stderr and exit codes for: missing host; report only; --aplicar copying only changed layers to web and www; refusal on removals with exit 2; --aceptar-bajas; generator failure; VISOR_DB_HOST; no changes; missing SHP; --help; unknown option.
  - They also check that published files stay untouched when nothing should be copied, that the generator gets DB_HOST, a temp output dir and the Sisgeoalfa cwd, and that the temp dir is removed.
  - `npm run actualizar -- --help` exits 0. Docs are in scripts/README.md.
  - Slice 2 (command, tests, docs) goes beyond about 400 lines because the end-to-end tests spell out exact outputs. It is kept as one behavior unit.
  - Commit: fa04e28.
- L6: T5 evidence. Ran `npm run actualizar -- --host <.67>` in report mode against production. It exited 0.
  - All four layers came back unchanged: faja_poligono 432, faja_hito 6829, uso_temporal 133, rada_fuente 2858.
  - The SHP check reported 2828 points, of which 4 have the same archivo with other coordinates: 59-RA-0232-2004-02, 59-RA-0192-2010-02, 59-RA-0004-2024-04.pdf and 64-RA-0178-2013-02. The command classified them as ones the importer skips.
  - Final line: "El visor ya está al día." git status shows only the untracked aaamdd/.
  - RDD is off for this clone, so no native assessment applies.
  - Independent gentle-ai-verify stays pending until the user switches the helper agents to Anthropic with /gentle:profiles.
  - Risk: none. The command is new; it copies data files only with --aplicar, refuses removals without --aceptar-bajas, and never writes to git or the database. 20 tests cover it.
