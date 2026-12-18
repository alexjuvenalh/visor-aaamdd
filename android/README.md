# App Android Visor Hídrico MDD: firma y publicación

## Nombre y paquete

- La app se llama **Visor Hídrico MDD** y su paquete (`namespace` y `applicationId` en `android/app/build.gradle`) es `io.github.alexjuvenalh.visormdd`. `MainActivity` está en `android/app/src/main/java/io/github/alexjuvenalh/visormdd/`.
- Es un proyecto personal de apoyo, no una app oficial de la ANA: el visor (`index.html`) e `instalar.html` lo avisan.
- Hasta la 1.3.0 se llamaba "Visor AAA - Madre de Dios" y su paquete era `pe.ana.visor`. Para Android la 2.0.0 es otra app y no se instala encima de la vieja: por eso `instalar.html` pide desinstalar la app vieja, sea cual sea su versión.
- La llave de firma sigue siendo la misma (ver abajo): cambiar el paquete no la cambia.

## La llave de firma

- Desde la versión **1.3.0** (15/12/2026) la app se firma con la llave `android/app/visor-aaa-mdd.keystore`, alias `visor-aaa-mdd`.
- Huella SHA-256 del certificado: `762d3b0581a667ce1dc683a1d4213742ab6c1be6226778068c82e1bb59956995`.
- Las contraseñas van en `android/keystore.properties`, con `storeFile`, `storePassword`, `keyAlias` y `keyPassword`.
- La llave y ese archivo **nunca se suben a git**: están en `.gitignore`.

### Regla: siempre la misma llave

**Todas las versiones futuras se firman con esta llave.** Android solo deja actualizar una app si la versión nueva está firmada con la misma llave que la instalada. Si la llave cambia, quien tenga la app tiene que desinstalarla, y al desinstalar pierde sus datos locales.

- Guardá una copia de la llave y de su contraseña **fuera de esta PC**: un pendrive y un gestor de contraseñas.
- Si armás el proyecto en otra carpeta o en otra PC, copiá a mano la llave y `keystore.properties`. Git no los trae.

### Por qué cambió en la 1.3.0

- Hasta la 1.2.1 la app se firmaba con otra llave (huella `a702d9d3e30a…`). Se había creado en mayo de 2026 y estaba guardada solo dentro de la carpeta del proyecto.
- El 12/10/2026 la carpeta del proyecto se rearmó desde git. Como la llave estaba excluida de git, se perdió: no apareció en esta PC, ni en la .67, ni en ningún respaldo.
- Por eso la 1.3.0 se firmó con una llave nueva, y `instalar.html` avisaba que quien tuviera la 1.2.1 o una anterior la desinstalara una vez.
- Ese aviso ya no está: con el paquete nuevo de la 2.0.0, `instalar.html` pide desinstalar la app vieja, de cualquier versión.

## Cómo publicar una versión nueva

1. Instalá las dependencias si no están: `npm ci`.
2. En `android/app/build.gradle`, sumá 1 a `versionCode` y cambiá `versionName`.
3. Si cambió el visor, actualizá la copia de la app en `www/` (`sync-www.ps1`). Después sincronizá con Android: `npx cap sync android`.
4. Compilá en `android/` con `ANDROID_HOME` apuntando al SDK (por ejemplo `%LOCALAPPDATA%\Android\Sdk`): `gradlew assembleRelease`.
5. Copiá `android/app/build/outputs/apk/release/app-release.apk` a `apk/app-release.apk`.
6. Actualizá `instalar.html`:
   - la versión en el sello, en el botón y en el pie;
   - el SHA-256 de la APK, que sale de `Get-FileHash apk\app-release.apk`.

   Copiá la página a `www/instalar.html`.
7. Verificá con `npm run verificar-release`. Tiene que terminar con "Todo en orden: se puede publicar."
8. Hacé commit y push a `master`. GitHub Pages publica la APK y la página.

La copia de `instalar.html` que viaja dentro de la APK no se usa en la app, así que puede quedar una versión atrás: el SHA-256 recién se conoce después de compilar.

## Qué revisa `npm run verificar-release`

1. Que `apk/app-release.apk` sea la misma APK que salió de la compilación.
2. Que esté firmada con la llave oficial (esquema v2, con la huella de arriba).
3. Que su paquete sea el que espera `scripts/lib/release.js` (hoy `pe.ana.visor`, el de la 1.3.0 publicada) y que su versión coincida con `build.gradle`.
4. Que `instalar.html` y `www/instalar.html` sean iguales y muestren esa versión, el SHA-256 de la APK y la huella oficial.
5. Que la llave y sus contraseñas no estén en git.

No modifica nada. Si algo falla, lo dice y termina con código 1.
