# RADA monthly reconciliation — November 2026
Objective: reconcile the authorized SHP with geo.rada and publish regenerated Visor data.
Branch: chore/rada-monthly-2026-11; delivery: single work-unit commit to remote master; checks: database snapshots, source reconciliation, GeoJSON validation.

## Specs
- S1: "si el nuevo SHP esta en la misma ruta." Authorized source: `D:/Datos/OneDrive - Autoridad Nacional del Agua/MDD 2026/AAA/SHP/New folder/RADA.shp`.
- S2: "si te autorizo pero ojo para sisgeoalfa ya deberian estar todos verifica sino estan ya sabes solo ingresar lo que no esta lo demas no toques en cuanto al visor eso si regeneras el GeoJson y haces commit y push."

## Tasks
- T1 | S1-S2 | inline reconciliation/export, independent verification required for database effects | done | data commit: c870921b6b710eca60c934e953fe1e323a886cec.

## Log
- L1: User request: "si te autorizo pero ojo para sisgeoalfa ya deberian estar todos verifica sino estan ya sabes solo ingresar lo que no esta lo demas no toques en cuanto al visor eso si regeneras el GeoJson y haces commit y push."
- L2: Explicit access granted to sibling `../Sisgeoalfa` and the exact source SHP. Preserve all existing dirty Sisgeoalfa files. Do not modify source code or the existing raw `aaamdd/` exports.
- L3: Baseline Visor commit `9ba02d9c9a8e77451b7403a4fb6815f6d79877e4`. Sisgeoalfa has unrelated existing modifications; none belong to this work unit.
- L4: Read-only preflight: SHP 2818 records, 2802 with archivo already in geo.rada, 16 missing rows covering 14 new PDF identities. The two repeated new PDF identities have distinct point coordinates and must retain their source rows. No empty archivo or invalid point coordinates. Baseline table counts: geo.rada=2831, geo.resolucion=4744, geo.derecho=2770, geo.punto_derecho=4721.
- L5: Route: inline, no independent writer units; bounded read-only exploration delegated to map generator after evidence budget. High-risk database operation receives independent verification. Existing importer is insert-only against its initial archivo set; no updates, deletes or truncation authorized. Snapshot every existing geo.rada row and protected tables before applying; back up geo.rada first.
- L6: No behavior code changes planned, so a test-first RED is not meaningful. Validate this operational run through read-only preflight and before/after data preservation checks. Forecast: under 100 authored documentation lines; generated GeoJSON excluded.
- L7: Logical backup saved and read back: `../Sisgeoalfa/backups/rada-monthly-2026-11/before.json` (2,988,016 bytes), containing all 2831 original geo.rada rows plus count/digest evidence for protected tables. Existing importer completed: 2818 read, 16 inserted, 2802 skipped, 0 errors. geo.rada now has 2847 rows, all with resolucion, archivo and uso.
- L8: Parent post-import checks PASS: every original geo.rada row is identical; all protected table counts AND whole-row digests match their baseline. Evidence: `../Sisgeoalfa/backups/rada-monthly-2026-11/after-check.json`. No Sisgeoalfa source edits.
- L9: Regenerated only RADA through the existing generator's exported `exportarTabla(client,'geo.rada','rada_fuente.json')`, with VISOR_GEOJSON_DIR set to this Visor root and DB connection read-only. Both active GeoJSONs are byte-identical, have 2847 points, preserve all 2831 previous features exactly, and contain 16 new IDs. git diff --check PASS.
- L10: Native assessment and inspect unavailable (`package-local-binary-missing`); no lineage created or native approval claimed. Native installation/configuration changes are outside scope.
- L11: Independent gentle-ai-verify PASS for S1 and data-state S2. All 2818 source rows reconciled; no missing source PDF identities; the 16 new point/archive pairs match DB exactly. All 2831 original DB rows and exported features unchanged. Protected tables' counts and whole-row digests unchanged. Both GeoJSON files are identical (3,303,489 bytes), with new IDs 5575-5590. Intended repository scope only; diff check PASS.
- L12: Work-unit data commit: `c870921b6b710eca60c934e953fe1e323a886cec` (`chore(geojson): update RADA with 16 new source points`). Remote master was confirmed at baseline before pushing. Authorized non-force push to remote master completed; git ls-remote confirmed exact remote hash `c870921b6b710eca60c934e953fe1e323a886cec`.
- L13: S1-S2 complete. RADA data published; this document records verification and delivery evidence. No APK rebuild or live-site deployment/browser check was requested or performed. Risk: item 1 (stored-data import); backup, exact before/after preservation checks and independent verification passed. No existing rows updated/deleted, other tables unchanged.
