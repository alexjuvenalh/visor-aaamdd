# Full review, Play Store and iPhone (PWA)
Objective: fix what the 4-front review found, make the Android app acceptable for Google Play from a personal account as a NON-official project, provide an installable iPhone PWA, and guide the user through Play Console.
Review details live in Engram topics visor/security-review-2026-12, visor/reliability-review-2026-12, visor/playstore-pwa-readiness and visor/review-plan-2026-12.

## Specs
- S1: "1. revises exaustivamente todo el codigo fuente de la web y la app 2. lndicarme que hago para que funcione en celulares Iphone la app 3. preparar la app para ponerlo a la playstore, osea dejarlo todo bien para que nos acepte subirlo. 4. Ya me registre pague los 25 dolares soy nuevo en esto asi que me tienes que ayudar ni recurdo como entrar asi que me tienes que guiar."
- S2: Decisions: "Personal (a mi nombre)"; "Proyecto personal de apoyo" (it must not look official); "Web instalable (PWA), sin costo"; "Revisión del código primero". Standing rules: "no me rompas nada del código"; "siempre verificando en no romper nada".
- S3: Phase 0: "Sí, arrancá ya". Phase order: "Sí, ese orden" (0 → 1 → 2 → 3 → 4).
- S4: Publish Phase 0: "Sí, publicá si el verificador da OK". Review advisories: "Sí, sumalas a la Fase 1" (R3-002, R3-003, R3-005, R3-006).
- S5: Publish Phase 1: "Sí, publicá si el verificador da OK". Phase 1B review advisories: "Sí, sumalas a la Fase 2".
- S6: Phase 2 decisions:
  - "Solo redondear a ~10 cm (Recomendado)": geometry only, and it also affects downloads;
  - "Sí, abrir al instante (Recomendado)": the app opens with its bundled data and fetches new monthly data in the background.

## Tasks
- T0 | S3 | Phase 0: remove the hardcoded password; restrict server.js | DONE, commit 1b7d4fa.
  - The user rotated the postgres password (.67/.66 OK) and the keystore password.
  - The APK built outside OneDrive kept the same cert 762d3b0581a6.
  - Native review approved (review-21c258bf240ee835); the independent verifier passed.
  - Pushed to origin/master 1b7d4fa.
- T1 | S1, S3, S4 | Phase 1A, web security | worker A | DONE, commit 562d991. Native review approved (review-407051bfc0b53727, 2 advisories). Risk: item 2.
  1. js/util.js:12-17: sanitize() also escapes `"` and `'`. Replace the DOM-based escaping with string replace; null and undefined become "".
  2. jsmapa/index.js:660-664: RADA `uso` is escaped in the L.divIcon HTML; the raw value is used only to look up the icon.
  3. jsmapa/index.js:599, 626, 654, 688-693: PDF links. No JS-string injection in onclick: use data-attributes plus addEventListener or delegation. `archivo` must match /^[\w.-]+$/ or no link is rendered; encodeURIComponent it; `prefijo` is escaped. Every target=_blank gets rel="noopener noreferrer". window.open at :770-773 uses 'noopener,noreferrer'.
  4. Property NAMES are escaped in popups: js/archivos.js:139 and jsmapa/index.js:575.
  5. instalar.html:169: the QR comes from a local image in imagenes/ instead of api.qrserver.com (download the current one once). instalar.html:177, 241 get rel="noopener noreferrer".
  6. capacitor.config.json: remove cleartext, allowMixedContent and allowNavigation.
  7. android/app/src/main/AndroidManifest.xml: allowBackup="false".
  8. Review advisories:
     - R3-001 / A1: server.js private-file guard is bypassed by 8.3 short names (ZZ-PRO~1.PRO). Reject any path segment containing "~" and also block .jks.
     - R3-002: a test asserts that every local src/href in index.html and instalar.html returns 200.
     - R3-003: the cache-header test must not depend on which file is found first (.json has a different Cache-Control).
     - R3-005: a test for the exportar-capas-base.js PGPASSWORD guard (spawn with PGHOST=127.0.0.1 PGPORT=1; exit 1; stderr names PGPASSWORD).
     - R3-006: invalid PGPORT exits 1 with a Spanish message.
- T2 | S1, S3 | Phase 1B, app reliability | worker B | DONE, commit 2f63cd8. Native review approved (review-85653e766df11427, 5 advisories moved to T3.0). Risk: item 5 (new dependencies).
  1. js/gps.js:
     - watchPosition returns a Promise in Capacitor: store the resolved id; clearWatch gets .catch; null-guard the indicators at :203 and :253.
     - Guard against a missing map (:101, :142).
     - The "No" confirm must not loop every 2 s: counters reset only on a user tap, and a second tap while searching cancels.
     - Recognize the Capacitor string error codes OS-PLUG-GLOC-0003/-0007/-0010 as well as numeric web codes.
     - Clear the "Buscando GPS" indicator after an error; reset `reintentos` on every good fix.
  2. Downloads inside the APK do nothing (blob `<a download>`: js/descargas.js:221, 259, 292; js/gps.js:316, 354, 368, 381).
     - Add @capacitor/filesystem and @capacitor/share (Capacitor 8 compatible); `npx cap sync android`.
     - In the native app, write the file and open the share sheet; the web keeps the blob link.
     - Adjust android/app/src/main/res/xml/file_paths.xml to the minimum the share flow needs (security finding: today it covers all storage).
  3. KML export escaping in js/descargas.js (:52, 66, 69, 152, 161, 187): escape `]]>` and href values; use https for the fetched icon links at :37 and :131. The KML xmlns `http://www.opengis.net/kml/2.2` is an identifier and stays http (see L3).
  4. js/cargar-datos.js:94-114: when a primary layer fails from both GitHub and local, show a visible Spanish error with a "Reintentar" button. Let the map start with the layers that did load (for example, missing datasets become empty FeatureCollections), never a blank map. Fix it inside cargar-datos.js. If jsmapa/index.js must change, report it instead of editing.
- T3 | S1, S3, S5, S6 | Phase 2A, data loading and data size | worker 1 | DONE: commits 1737c3c (code) and 6f0594f (data).
  1. js/cargar-datos.js loading contract, used by the map and search:
     - `window.Datos.cargar(nombre)` for 'faja_poligono', 'faja_hito', 'uso_temporal' and 'rada_fuente' returns a Promise of a FeatureCollection. It is memoized; concurrent calls share one request.
     - On failure it resolves to an empty FeatureCollection and shows the existing Reintentar banner. It never rejects.
     - `window.Datos.cargado(nombre)` returns a boolean.
     - Keep filling the globals that consumers read today.
     - `datos-cargados` fires ONCE at startup without waiting for the primary layers. No primary layer is preloaded.
  2. Web: load only the same-origin visor/geojson files; no GitHub request.
  3. App (native Capacitor), S6 "Sí, abrir al instante":
     - Load the bundled local file instantly; never block on the network.
     - In the background, fetch GitHub's visor/geojson/version.json (AbortController, 10 s) and compare it with the bundled one.
     - Download each changed file one at a time (AbortController). Validate it (it parses, and the feature count is present), then store it in Cache Storage.
     - Later starts use a cached file only if its version is newer than the bundled one. A corrupt cache falls back to the bundled file.
     - Background failures show no banner.
  4. scripts/lib/actualizacion.js and scripts/actualizar-visor.js, S6 "Solo redondear a ~10 cm":
     - On --aplicar, round every coordinate to 6 decimals: no simplification, and rings stay closed.
     - Write visor/geojson/version.json with `generado` and, per file, sha256, bytes and features. www/ follows as today.
     - Document it in scripts/README.md.
  5. Apply the same rounding function once to the current visor/geojson/{faja_poligono,faja_hito,uso_temporal,rada_fuente}.json and generate version.json.
     - Assert that feature counts and properties are unchanged and that no coordinate moved more than 5e-7.
     - Report the bytes before and after.
     - Do NOT touch www/.
  6. Advisory: reintentarCarga gets a .catch that redraws the banner.
- T4 | S1, S3 | Phase 2B, map rendering and search | worker 2 | DONE: commit 30fd9d8.
  1. jsmapa/index.js layers:
     - Create the map immediately.
     - Each primary layer loads on its first checkbox activation through `Datos.cargar`, with a per-layer loading indicator. Style it inline or with existing classes: css/ and index.html belong to worker 3.
     - At most one load in flight per layer. Unchecking during a load leaves the layer undrawn.
     - Base layers follow the same rule and also check r.ok.
  2. Popups are built on open, not at layer creation.
  3. preferCanvas: true for the vector layers. Markercluster uses chunkedLoading: true. The hito name labels (zoom 15 or more) must keep working.
  4. RADA icons:
     - js/iconos-rada.js provides 11 shared icons built once: no per-marker inline SVG and no duplicate clipPath ids.
     - The `uso` text label shows only at zoom 15 or more.
     - The Phase 1 escaping is kept.
  5. js/search.js:
     - Also search nombre_faja_marginal, nombre_faja and hito.
     - Load the needed layers with Datos.cargar.
     - Turn on the first result's layer, zoom to it and open its popup.
     - Show the result count in the UI.
     - Close the mobile panel after Buscar, Ir or Medir, using the existing panel classes or functions.
- T5 | S1, S3, S5 | Phase 2C, mobile CSS, accessibility and Phase 1B advisories | worker 3 | DONE: commit 58b4ad2 (with the parent's js/medir.js palette and the ?v= bumps).
  1. css/*.css:
     - The mobile layout also applies to phones in landscape: `(max-width:480px), (max-height:500px) and (pointer:coarse)`.
     - estilos.css must not override the mobile styles; load it first.
     - Tap targets are at least 44 px: the Capas Base button, the RADA ℹ button, base-layer rows, buttons and Leaflet zoom.
     - The panel backdrop darkens the map, not the panel.
     - Contrast: #2E7D32, #1565C0, #C62828, #455A64, and black text on orange.
  2. index.html:
     - Remove user-scalable=no.
     - Add a label or aria-label to the search box, the X/Y inputs and the emoji-only buttons.
     - Panel toggles become `<button aria-expanded>`.
     - Keep every id, class and handler working. No ?v= bumps.
  3. Phase 1B review advisories:
     - descargarComoGeoJSON alerts only after the write/share promise settles (js/descargas.js:356).
     - Delete shared files after Share resolves, or clear cache/compartir before each write (js/descargas.js:265).
     - Add a test for a rejected Capacitor watchPosition promise in scripts/test/app-gps.test.js. Change js/gps.js only if that test exposes a bug.
- Dropped from Phase 2 (L5): moving the hito resolution text into a separate table.
- T6 | S1, S2 | Phase 3, Play Store and PWA | pending. Before the AAB, also update the pre-existing vulnerable dependencies (npm audit --omit=dev: 12, including critical @capacitor/android; all fixes are non-major).
  - Non-official name, package and icon (the user decides).
  - Disclaimer, privacy policy and the DNI data decision.
  - AAB with verificar-release support; Play App Signing with our key; listing assets.
  - PWA: manifest, service worker, icons, iOS meta tags and iPhone instructions. Add the PWA root files to the server.js allowlist (Phase 0 R3-002).
- T7 | S1 | Phase 4, Play Console guidance | pending. The user is already in Play Console; at the trader-status screen we recommended "no comerciante".

## Log
- L1: The user's request is S1. The review results were relayed.
- L2: Phase 0 was authorized, done and published. The user chose to add R3-002, R3-003, R3-005 and R3-006 to Phase 1 (S4).
- L3: Worker questions, answered by the parent:
  - T1.3: 611 current `archivo` names contain space, ° or º. The regex becomes /^[\p{L}\p{N}_.\- °º]+$/u; non-matching names show as escaped text with no link. A preserve test checks that every current name matches.
  - T2.3: the KML namespace stays http; only the icon hrefs move to https.
- L4: Phase 1 was integrated by the parent:
  - ?v= bumps in index.html; sync-www.ps1 now copies imagenes/qr-apk.png; `npx cap sync android` ran.
  - 141/141 tests pass and verificar-release reports OK.
  - Both native reviews approved; the independent verifier is pending (an earlier run hit a 429).
  - The user answered S5.
- L5: Phase 1 was pushed (2f63cd8) and verified live. The user answered S6. Phase 2 is split into three parallel workers with disjoint files (T3/T4/T5).
  - The parent dropped the hito resolution-table split. GitHub Pages serves gzip and repeated text compresses well, while the split would change the data format that popups, search and downloads read.
  - The doc's old T4/T5 (Phase 3/4) are now T6/T7.
- L6: Phase 2 was integrated by the parent.
  - Workers 2 and 3 hit Anthropic 429 limits once and were resumed one at a time.
  - Cross-worker fixes: downloads call Datos.cargar first; the Capas Base toggle is a button; landscape collapse uses matchMedia; sync-www.ps1 copies version.json.
  - 215/215 tests pass.
  - Data bytes: faja_poligono 11.50 MB -> 9.29 MB, faja_hito 7.66 -> 7.61, uso 0.19 -> 0.18, rada 3.32 -> 3.30.
  - Open notes: long popups in landscape can sit under the zoom buttons (autoPanPadding); htmlIconoRada is unused but kept; placeholder #999 is unchanged.
- L7: Native review of 1737c3c (T3 loader) approved (review-56cf93328ce14d12) with advisories.
  - R3-001/R4-001 must be fixed now as T3.7: the app background updater stores a downloaded layer only when the SHA-256 of its downloaded text equals version.json's sha256 for that file. Otherwise it stores nothing and retries on a later start. Reason: the GitHub raw CDN can serve a stale layer next to a fresh version.json, and that stale copy would be pinned as current.
  - R3-003 (Reintentar reloads the page) and R3-004 (test reads the real data files) are follow-ups.
  - R3-002 is satisfied: map commit 30fd9d8 lands before the loader.
- L8: T3.7 done by a worker.
  - Layers are stored only when the SHA-256 of the downloaded text matches version.json; with no crypto.subtle nothing is stored.
  - Tests: 220/220.
  - The app hash equals version.json for all 4 published layers (no BOM, no CR/LF).
  - Follow-up: a published file with a BOM would be re-downloaded on every start.
