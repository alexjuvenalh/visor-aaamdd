# GeoJSON monthly update — December 2026
Objective: publish the 2026-12-14 exports of faja_hito, faja_poligono and uso_temporal, add the new RADA SHP points through geo.rada, and deliver one commit to remote master.
Base: 967e56b (= origin/master); delivery: one commit, push to master; checks: per-ID diffs, hash identity, geo.rada backup with before/after preservation, GeoJSON validation.

## Specs
- S1: "haz el 1 y 2". Step 1: compare the 4 layers ID by ID. Step 2: update `faja_hito`, `faja_poligono` and `uso_temporal` in web (`visor/geojson/`) and www (`www/visor/geojson/`).
- S2: "el punto 3 lo del RADA lo sacamos de un shp y ese SHP esta aqui "D:\Datos\OneDrive - Autoridad Nacional del Agua\MDD 2026\AAA\SHP\New folder" Revisa bien eso 16 puntos comparando con el SHP que te estoy dando hoy."
- S3: RADA answer: "Cargarlos a la BD y regenerar RADA". The option text was: "Como en noviembre: respaldo de geo.rada, importar solo lo nuevo y regenerar rada_fuente.json. Antes confirmo con vos qué base usar."
- S4: Git answer: "Commit y push a GitHub (master)". Then: "actualiza rada mas y luego un commit".
- S5: "haber la base de datos de produccion esta en el .67 el de pruebas es la .66 osea esta maquina si desas hago un restore de la .67 a la .66 para que coincidan los datos o mejor parecer indicame tu". Decision: "Hacela vos desde esta PC". The option text was: "Necesito la IP completa de la .67 y tu OK para escribir en producción (si Sisgeoalfa de esta PC puede conectarse). Mismo proceso: simulación, respaldo, importación y verificación."

## Tasks
- T1 | S1 | inline | done | Per-ID diffs; 3 layers copied to web+www, sha-identical to the export | commit: pending (T4)
- T2 | S2 | inline | done | 16 points 5575-5590 verified against the SHP | no files
- T3 | S3 | DB preflight (L6); backup and insert-only import into this PC's DB (L8-L9) | done | Risk: item 1 (stored-data import)
- T4 | S3 | Regenerate only RADA, verify by ID against the before export and the SHP, copy RADA to web+www (L9) | done; independent verification unavailable (L10)
- T5 | S4 | one commit containing this document, pushed non-force to remote master after RDD was disabled for this clone (L11); the final remote hash is recorded in Engram and in the final report | done
- T6 | S5 | Load the SHP into production (.67) from this PC: derive the .67 address from this PC's .66, take a read-only export as backup, require production RADA to equal the analyzed export, run the insert-only import (27 expected), verify against the published visor | done (L13) | Risk: item 1 (production stored-data import)
- T7 | S5 | The user restores .67 -> .66 after T6, so the test DB mirrors production | pending (user)

## Log
- L1: "en que nos quedamos en este proyecto y revisa si hay geojson nuevos para actualizar el visor ojo solo indicame no quiero que toques codigo ni git hastaque yo te confirme"
- L2: "haz el 1 y 2 el punto 3 lo del RADA lo sacamos de un shp y ese SHP esta aqui "D:\Datos\OneDrive - Autoridad Nacional del Agua\MDD 2026\AAA\SHP\New folder" Revisa bien eso 16 puntos comparando con el SHP que te estoy dando hoy. ojo te confirmo para tocar codigo"
- L3: Answers: Git = "Commit y push a GitHub (master)"; RADA = "Cargarlos a la BD y regenerar RADA". Then: "actualiza rada mas y luego un commit".
- L4: T1 evidence. Raw exports from 2026-12-14 12:58 in aaamdd/ (web = www).
  - faja_hito: 6224 -> 6829 (+605 ids 8048-8652, 0 removed); 553 records changed `archivo` case only (.PDF -> .pdf).
  - faja_poligono: 383 -> 432 (+49 ids 459-507, 0 removed); 48 records changed `archivo` case only.
  - uso_temporal: 128 -> 133 (+5 ids 391-395); no changes to existing records.
  - No geometry changes in any layer.
  - After the copy, the 6 files are sha-identical to the raw export and valid JSON; git status shows only those 6 modified plus untracked aaamdd/.
  - The `archivo` case change has no link effect: faja RD PDFs return 404 for both cases on dir_rada; control RADA PDFs return 206.
  - Native assess: medium (native unassessable because of untracked aaamdd/); the plan requires self-verification only.
- L5: T2 evidence. SHP `RADA.shp` (modified 2026-12-01): 2828 points, EPSG:4326, UTF-8.
  - All 16 ids 5575-5590 match the SHP by Archivo + coordinates (0.00 m) with equal attributes; only the date format differs.
  - The raw RADA export (2831) lacks exactly ids 5575-5590, so it was not copied; the active RADA (2847) is preserved.
  - The SHP has 11 rows not in the visor: 10 new resolutions from Oct-Nov 2026.
  - 4 old records have other coordinates in the SHP (341 m to 18 km).
  - 30 visor points have no SHP row.
  - The explorer subagent was unavailable (OpenAI OAuth invalid_grant), so this exploration ran inline.
- L6: T3 read-only DB preflight.
  - Ran ../Sisgeoalfa/scripts/generar-geojson.js into temp dirs, once with the configured DB and once with DB_HOST=localhost. The outputs are identical, so both are the same DB.
  - Local geo.rada: 2831 rows, max id_rada 5574. Ids 5575-5590 are absent and none of the 10 new SHP archivos are present.
  - Its RADA equals the 2026-12-14 export byte for byte.
  - Its faja_hito, faja_poligono and uso_temporal differ from that export; uso_temporal equals the 2026-11-03 version (128 features).
  - So the 12:58 export did not come from this PC's current DB.
  - The importer (migrar-rada.js) is insert-only by archivo. The generator only reads.
  - No DB writes were made; aaamdd/ and the active RADA are untouched.
  - Asked the user which DB to load, per the S3 promise.
- L7: User decision (DB): "Lo cargo yo en mi Sisgeoalfa y regenero". Option text: "Importás el SHP en la base de donde sale tu export (entrarían los 16 de noviembre + los 11 nuevos) y volvés a generar; yo verifico ID por ID y hago el commit con todo."
  - Expected import result in the user's DB: migrar-rada.js inserts 27 rows (16 November rows covering 14 PDFs, plus 11 new rows covering 10 PDFs) and skips the rest; geo.rada goes 2831 -> 2858.
  - Temp preflight exports were deleted. This session made no DB writes.
- L8: User: "el 2 y 3 correlo y me haces preguntas si hay dudas". Confirmation: "Sí, cargalo aquí con respaldo". Backup location: D:/Datos/OneDrive - Autoridad Nacional del Agua/Programacion/IA/Sisgeoalfa/backups/rada-monthly-2026-12/.
  - Dry run of the importer's exact archivo dedupe against the DB set: 27 inserts (16 November rows + 11 new; 24 distinct PDFs).
  - The repeated PDFs 64-RD-0290/0313/0343-2026 have distinct points. No case-only collisions; no empty archivo.
  - Step 3 runs the generator into the backup folder, not aaamdd/, and takes only RADA, because this PC's faja and uso temporal data are older than the user's export.
- L9: T3-T4 evidence (gated background job).
  - Backup: read-only generator export into backups/rada-monthly-2026-12/before/. Its RADA sha dd8cd94867b5 equals the preflight, so the DB did not change before the import.
  - Import (migrar-rada.js): 2831 existing (1939 unique archivos), 2828 read, 27 new, 2801 skipped, 0 errors. Log: backups/rada-monthly-2026-12/import-log.txt.
  - Regenerated into backups/rada-monthly-2026-12/after/, not aaamdd/. RADA now has 2858 rows; all 2831 previous rows are unchanged.
  - The 27 new rows (ids 5575-5601) all match the SHP by exact Archivo + coordinates.
  - The 16 November points were re-created with identical attributes; only their id_rada values changed.
  - The faja and uso exports are identical before and after the import.
  - Active RADA web and www were copied from after/ (sha 4ffb87ce7527, identical). aaamdd/ is untouched (12:58).
  - git status: 8 layer files modified, plus untracked aaamdd/ and this document.
  - Independent gentle-ai-verify launched (task mxnprn20-2-57uq).
- L10: Independent gentle-ai-verify was unavailable (OpenAI OAuth invalid_grant) and was not retried. The gated parent checks in L9 stand as the evidence. T5: one commit on branch chore/geojson-monthly-2026-12 containing the 8 layer files and this document; RDD assess of the committed range before the push.
- L11: RDD assess of the committed range (base 967e56b) returned native risk high (process_scan_limit on visor/geojson/faja_poligono.json), so review was due.
  - Native START stopped at preflight with lens_context_budget_exceeded. No authority was created.
  - Each large data file alone exceeds the reviewer context budget, so splitting into smaller commits cannot help.
  - User decision: "Desactivar RDD en este repo y hacer push". Ran `gentle-ai review mode disable --scope clone`; delivery now follows ordinary repository policy.
- L12: The user explained that production is the .67 host and the test DB is .66 (this PC).
  - Recommendation given: load the SHP into production first, then restore .67 -> .66. Restoring first would erase the 27 rows from .66 while production still lacks them.
  - User chose "Hacela vos desde esta PC".
  - The .67 address is derived from this PC's .66 address. The read-only export from it must equal the 12:58 export's RADA before any write.
  - Backup and evidence go to backups/rada-monthly-2026-12/prod-before, prod-import-log.txt and prod-after.
- L13: T6 evidence (gated background job).
  - The read-only export from production (.67) matched the 12:58 export byte for byte in all 4 layers, which confirms .67 is the export source. That export is the backup (prod-before).
  - Import into production: 2831 existing (1939 unique archivos), 2828 read, 27 new, 2801 skipped, 0 errors.
  - After the import: 2858 rows; all 2831 previous rows unchanged; 27 new rows with ids 5575-5601, the same ids as in the published visor.
  - Production RADA content equals the published visor RADA. The files differ only in feature order from position 2830; sorted by id_rada they are identical. No new commit is needed.
  - T7 (restore .67 -> .66) is safe now and is left to the user.
