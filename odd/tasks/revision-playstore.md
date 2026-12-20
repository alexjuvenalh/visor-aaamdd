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
- S7: Phase 3 decisions:
  - app name: "Visor Hídrico MDD";
  - package: "io.github.alexjuvenalh.visormdd (Recomendado)";
  - icon: "si tu lo creas ahora despues lo puedo reemplazar con otro??" (the parent designs one now; it can be replaced in any later version);
  - personal data: "Ocultar solo los DNI; mantener RUC (Recomendado)".
  - Public contact e-mail for the privacy policy and the Play listing: "el correo es alexjuvenalh@gmail.com".
- S8: After seeing the icon contact sheet:
  - icon: "Quiero cambios" (details pending from the user);
  - RUC 10: "Ocultar también los RUC 10 (Recomendado)". RUC 10 numbers belong to natural persons and embed their DNI; company RUC 20 numbers stay visible.
- S9: DNI found in other layers: "En todas las capas (Recomendado)". Mask DNI and RUC 10 as "********" everywhere: uso_temporal numero_documento and resumen, rada_fuente.documento, and the faja_hito and faja_poligono resumen. RUC 20 stays.
  - Icon: "No, esperá el mío". The user will supply the icon. The parent's provisional design is backed up in %LOCALAPPDATA%\Temp\visor-icono-provisorio and was NOT committed; the original assets were restored.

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
- T6 | S1, S2, S7 | Phase 3, Play Store and PWA | umbrella for T8-T13 | pending.
- T8 | S2, S7 | Phase 3A: rebrand to a non-official app | worker R | DONE except the versionCode 9 / "2.0.0" bump and the release.js package id, which moved to T13: they must ship together with the rebuilt APK, or verificar-release fails against the published 1.3.0. Do NOT push instalar.html before T13. Risk: item 3 (package id and app name change).
  1. Android:
     - android/app/build.gradle: namespace and applicationId become `io.github.alexjuvenalh.visormdd`; versionCode 9, versionName "2.0.0".
     - Move MainActivity to java/io/github/alexjuvenalh/visormdd/ and update its package line.
     - res/values/strings.xml: app_name and title_activity_main become "Visor Hídrico MDD"; package_name and custom_url_scheme become the new id.
     - capacitor.config.json: appId and appName.
     - Check AndroidManifest.xml for hardcoded ids (provider authorities must use ${applicationId}).
  2. scripts/lib/release.js and its tests (release.test.js, verificar-release.test.js): the expected package becomes the new id. Leave the version that instalar.html shows (v1.3.0) and the APK checks alone; T13 rebuilds the APK.
  3. Non-official identity:
     - index.html <title> and meta description use "Visor Hídrico MDD".
     - A visible "Acerca de" note in the controls panel says: "Proyecto personal de apoyo. No es una aplicación oficial de la Autoridad Nacional del Agua (ANA) ni de ninguna entidad del Estado. Los datos provienen de información pública de la ANA."
     - instalar.html:
       - use the new name and the same disclaimer;
       - replace "Visor GIS ANA" and "la APK es la oficial" with neutral wording, e.g. "Comprobar que la APK es auténtica";
       - add: if the old app "Visor AAA - Madre de Dios" is installed, uninstall it, because the new one is a different app;
       - the statement that the app is not on the Play Store stays for now.
     - package.json name and description; server.js startup text; android/README.md.
- T9 | S7 | Phase 3B: icon, splash and store graphics, without the ANA logo | worker I | pending.
  - Source recursos/icono.svg: a water drop over a simple map or grid, in the viewer palette (#1565C0, #2E7D32, white). No text, no ANA logo.
  - Generate Android legacy and round icons (mipmap 48/72/96/144/192), adaptive foregrounds (108 dp: 108/162/216/324/432) and the background color, plus splash.png for every drawable* folder (icon on a plain background, no old text).
  - Web: imagenes/favicon.png, imagenes/apple-touch-icon.png (180), imagenes/icono-192.png, imagenes/icono-512.png, imagenes/icono-maskable-512.png.
  - Play: recursos/play/icono-512.png and recursos/play/grafico-1024x500.png, with the name "Visor Hídrico MDD" and a short tagline.
  - Use a temporary sharp install in TMP, not a project dependency.
- T10 | S7, S8, S9 | Phase 3C: hide DNI numbers and RUC starting with 10, keep RUC 20 | uso_temporal DONE (numero_documento nulled, resumen masked, prepararCapa in actualizar; 240/240). rada_fuente.documento and the faja_hito/faja_poligono resumen are pending (S9) as T10b. Risk: item 2 (personal data).
- T10b | S9 | Phase 3C bis: apply the same masking (ocultarDocumentosEnTexto) to rada_fuente.documento and to the faja_hito and faja_poligono resumen, in actualizar and in the current data. Report unclassified 8-digit numbers without printing them | DONE in 63d583d (245/245).
  - Masked: RADA 1344 DNI, 212 RUC 10 and 11 bare 8-digit numbers; faja_hito 113 DNI; faja_poligono 2 DNI.
  - Kept: 24 property-registry numbers ("PARTIDA REGISTRAL"), RUC 20 (682) and RUC 17 (2).
  - Open question for the user: 4 Carnet de extranjería and 1 Pasaporte in RADA are still visible.
- T9 (redo) | S9 | The user supplied the icon; the parent redrew it as vector recursos/icono.svg (full) and recursos/gota.svg (drop only), and the user approved it: "Sí, usalo". Generate every asset from these SVGs with a committed generator script.
  - The actualizar pipeline blanks the document number of natural persons (DNI) and keeps companies' RUC, in the current data too.
  - version.json is regenerated.
  - Popups, search and downloads never show a DNI.
- T11 | S1 | Phase 3D: update the 12 vulnerable production dependencies (non-major fixes), including critical @capacitor/android; run `npx cap sync`; compile-check | DONE.
  - Capacitor android, core and cli are now 8.7.1; compression 1.8.2; express 4.22.3; tar, cross-spawn, @xmldom and qs are patched. 245/245 tests; the debug build passes; the local server works.
  - Two moderate advisories remain: glob 13.0.7 and minimatch 10.2.6, under @capacitor/cli > rimraf 6.1.3. They are build-time only, not shipped in the app or the web, and their fixes need majors that rimraf does not allow.
  - Risk: item 5.
- T12 | S2 | Phase 3E: iPhone PWA | pending.
  - Web manifest with display standalone and the new icons; a service worker with a safe update strategy (no stale pinning; data stays on demand); apple-touch-icon and iOS meta tags; viewport-fit=cover plus safe areas.
  - iPhone install steps in instalar.html.
  - Add the new root files to the server.js allowlist (Phase 0 R3-002).
- T12 | DONE in f4aca13: manifest, sw.js and js/pwa.js (web only), iOS meta tags, safe areas, iPhone steps in instalar.html. 286/286; offline smoke passes.
- T13 | S1, S2, S7 | Phase 3F: release 2.0.0 | DONE (323/323, verificar-release OK).
  - APK 2.0.0 sha256 9c614a76…; AAB at entregas/visor-hidrico-mdd-2.0.0.aab; both signed with cert 762d3b0581a6…
  - Open decision: the signing certificate subject says "OU=ANA, O=Autoridad Nacional del Agua". The new package has no installs yet, so this is the only free moment to switch to a new key with a neutral subject.
  - Risk: item 5 (release).
  1. privacidad.html (Spanish, root, allowlisted in server.js, mirrored by sync-www.ps1), linked from the "Acerca de" note in index.html and from instalar.html. It states:
     - who: personal non-official project; contact alexjuvenalh@gmail.com;
     - no accounts, analytics, ads or tracking SDKs;
     - GPS is used only on the device when the user taps it and is never sent to any server;
     - files the user opens are processed locally;
     - network: public data from the website and GitHub, map tiles from Google, PDFs from ana.gob.pe and snirh; those services have their own policies;
     - layer data is public ANA information, with natural persons' document numbers hidden;
     - not aimed at children;
     - changes and contact; effective date.
  2. Version 2.0.0 (versionCode 9). scripts/lib/release.js expects the new package id. Build the signed release APK and AAB outside OneDrive (init-script build dir). Replace apk/app-release.apk with the 2.0.0 APK. Update instalar.html (and www/) to v2.0.0 with the new SHA-256; the certificate fingerprint stays 762d3b0581a6….
  3. Copy the AAB to entregas/visor-hidrico-mdd-2.0.0.aab, with entregas/ gitignored.
  4. verificar-release: check the AAB (signature certificate = the expected fingerprint, through `keytool -printcert -jarfile`) plus the package id. `npm run verificar-release` passes.
  5. android/README.md: the release steps for the APK and AAB, the OneDrive build workaround, and Play App Signing (upload our key).
  6. recursos/play/ficha.md: everything to paste into Play Console. App name; short description (80 characters max); full description (4000 characters max), with the disclaimer, data source and privacy URL https://visoraaamdd.digital/privacidad.html; category; contact e-mail; suggested data-safety answers (no data collected or shared); content rating answers; target audience 18+; the screenshots list.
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
- L11: Phase 3 was reviewed and published.
  - Six native reviews approved: rename, privacy code as a synthetic candidate without the data files (the data commits exceeded the lens budget), deps, PWA, release 2.0.0 and re-sign. A browser probe passed for install, offline use and the update (v1→v2, old cache deleted).
  - The user said "Sí, publicá"; pushed a0218da..06b1cde.
  - Follow-ups from the review advisories:
    - T15 privacy: null CE/pasaporte/LE numero_documento in uso_temporal; mask every number in a DNI list ("DNI N° n1 y n2"); fix the privacidad-datos half-hidden rule conflict and the RUC 20 data-dependent assertion; make the regression predicate independent of the library.
    - T16 PWA: unversioned same-origin assets network-first or revalidated with no-cache; a timeout race for navigations and data (rural connections); cache fallback on 5xx navigations; mark cached data and show a "datos guardados" notice offline.
    - T17 release: verificar-release can compare against the TMP build (option or env); its key-leak guard covers keystore*.properties* and *-ANTERIOR.keystore; crear-llave-nueva.ps1 rejects non-ASCII, backslash or edge-space passwords and verifies the written properties with keytool; docs note tar 8 needs Node >= 22 and the glob deprecation warning.
- L10: Phase 3 work up to 9c114e2 was independently verified with no blockers.
  - The user created the new neutral signing key (cert SHA-256 5123971d54e4a35f5c4da3070284e3e9ab4841a4bde1a11314c10bd464f54411, DN "CN=Alex Juvenal H, O=Proyecto personal, L=Madre de Dios, ST=Madre de Dios, C=PE", file android/app/visor-hidrico-mdd.keystore, alias visor-hidrico-mdd) and backed it up.
  - T14, pending: re-sign the 2.0.0 APK/AAB with the new key and update the fingerprint everywhere.
  - Privacy hardening, applying the user's S9 principle (natural persons' document numbers):
    - mask RUC starting with 15 or 17, which belong to natural persons;
    - also catch "DOCUMENTO DE IDENTIDAD N° n", "L.E. N° n" and DNI digits written in groups;
    - add the verifier's permanent regression test scripts/test/privacidad-datos.test.js.
- L9: Phase 2 was pushed (a0218da) and verified live, with the version.json hashes matching all 4 published layers.
  - The user answered S7.
  - Phase 3 is split into T8-T13, run in waves of two workers to stay under the Anthropic rate limit.
