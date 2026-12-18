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

Cada versión sale en dos archivos firmados con la misma llave: la APK, que se descarga desde la web (`instalar.html`), y el AAB, que se sube a Google Play.

1. Instalá las dependencias si no están: `npm ci`.
2. En `android/app/build.gradle`, sumá 1 a `versionCode` y cambiá `versionName`. Google Play rechaza un `versionCode` que ya se subió.
3. Si cambió el visor, actualizá la copia de la app en `www/` (`sync-www.ps1`). Después sincronizá con Android: `npx cap sync android`.
4. Compilá la APK y el AAB fuera de OneDrive (ver la sección siguiente).
5. Copiá la APK a `apk/app-release.apk` y el AAB a `entregas/visor-hidrico-mdd-<versión>.aab`, por ejemplo `entregas/visor-hidrico-mdd-2.0.0.aab`. La carpeta `entregas/` está en `.gitignore`: el AAB no va a git.
6. Actualizá `instalar.html`:
   - la versión en el sello, en el botón y en el pie;
   - el SHA-256 de la APK, que sale de `Get-FileHash apk\app-release.apk`.

   Copiá la página a `www/instalar.html` con `sync-www.ps1`.
7. Verificá con `npm run verificar-release`. Tiene que terminar con "Todo en orden: se puede publicar." Como la compilación queda fuera del proyecto, avisa "no hay APK compilada para comparar": es normal y no cuenta como falla.
8. Hacé commit y push a `master`. GitHub Pages publica la APK y la página.
9. Subí el AAB a Google Play (ver "Google Play" más abajo).

La copia de `instalar.html` que viaja dentro de la APK no se usa en la app, así que puede quedar una versión atrás: el SHA-256 recién se conoce después de compilar. Lo que sí tiene que estar al día en `www/` antes de compilar es lo que se ve en la app: `index.html`, `privacidad.html`, `css/` y `js/`.

### Compilar fuera de OneDrive

El proyecto está en una carpeta de OneDrive. Mientras Gradle compila, OneDrive sincroniza y bloquea archivos de `android/app/build`, y la compilación falla o queda a medias. Por eso la carpeta de compilación va a `%TEMP%\visor-build`, con un script de inicio de Gradle.

En PowerShell, desde la carpeta del proyecto:

```powershell
# Una sola vez: el script que manda la compilación de cada módulo a %TEMP%\visor-build
$dir = "$env:TEMP\visor-build" -replace '\\', '/'
[IO.File]::WriteAllText("$env:TEMP\visor-build.gradle", "allprojects { layout.buildDirectory.set(new File(`"$dir/`" + project.name)) }")

# Cada vez: APK (para la web) y AAB (para Google Play)
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew.bat assembleRelease bundleRelease --no-daemon --init-script "$env:TEMP\visor-build.gradle"
cd ..

# Copiar los dos archivos al proyecto (cambiá 2.0.0 por la versión nueva)
Copy-Item "$env:TEMP\visor-build\app\outputs\apk\release\app-release.apk" apk\app-release.apk
New-Item -ItemType Directory -Force entregas | Out-Null
Copy-Item "$env:TEMP\visor-build\app\outputs\bundle\release\app-release.aab" entregas\visor-hidrico-mdd-2.0.0.aab
```

Gradle lee la llave y sus contraseñas de `android/keystore.properties`, así que la APK y el AAB salen firmados.

## Google Play

### Firma de apps de Google Play: subir nuestra llave

Google Play no instala el AAB tal cual: arma las APK para cada celular y las firma con la "clave de firma de apps". Al crear la primera versión hay que elegir esa clave, y después ya no se puede cambiar libremente.

La recomendación es **subir nuestra llave** (`visor-aaa-mdd`, huella `762d3b0581a6…`) en lugar de dejar que Google cree una nueva. Así la app de Google Play y la APK de la web tienen la misma firma: una puede actualizar a la otra, y nadie tiene que desinstalar para pasar de una a la otra. Si Google creara la llave, la app de Play y la APK de la web no podrían actualizarse entre sí.

Pasos en Play Console, al crear la primera versión (por ejemplo, en "Prueba interna" o en "Producción"):

1. En "Firma de apps de Google Play", elegí cambiar la clave de firma y después "Exportar y subir una clave de un almacén de claves Java".
2. Descargá desde esa misma página la herramienta PEPK (`pepk.jar`) y la clave de cifrado de Google.
3. Corré el comando que muestra Play Console, con nuestra llave y nuestro alias. Es parecido a este:

   ```powershell
   java -jar pepk.jar --keystore=android\app\visor-aaa-mdd.keystore --alias=visor-aaa-mdd --output=$env:TEMP\llave-para-play.zip --include-cert --rsa-aes-encryption --encryption-key-path=encryption_public_key.pem
   ```

   Pide las contraseñas de la llave: escribilas a mano, no las pongas en archivos ni en mensajes. El zip queda cifrado para Google; guardalo fuera del proyecto y borralo después de subirlo.
4. Subí el zip en Play Console.
5. Subí el AAB de `entregas/` a la versión.
6. Comprobá en "Integridad de la app" > "Firma de apps" que la huella SHA-256 del certificado de la clave de firma de apps sea `76:2D:3B:05:81:A6:67:CE:1D:C6:83:A1:D4:21:37:42:AB:6C:1B:E6:22:67:78:06:8C:82:E1:BB:59:95:69:95`.

Con esta opción, la misma llave es también la "clave de subida" con la que se firman los AAB. Más adelante se puede registrar en Play Console una clave de subida distinta, pero no hace falta.

La regla de siempre la misma llave sigue valiendo: si se pierde, Google Play sigue firmando con su copia, pero la APK de la web ya no podría salir con la misma firma. Guardá las copias de la llave fuera de esta PC.

### Ficha de la app

Los textos de la ficha, las respuestas de "Seguridad de los datos" y de la clasificación del contenido, y la lista de capturas están en `recursos/play/ficha.md`. La política de privacidad es `privacidad.html`, publicada en https://visoraaamdd.digital/privacidad.html.

## Qué revisa `npm run verificar-release`

1. Que `apk/app-release.apk` sea la misma APK que salió de la compilación, si la compilación quedó en `android/app/build`.
2. Que esté firmada con la llave oficial (esquema v2, con la huella de arriba).
3. Que su paquete sea el que espera `scripts/lib/release.js` (`io.github.alexjuvenalh.visormdd` desde la 2.0.0) y que su versión coincida con `build.gradle`.
4. Que el AAB para Google Play, `entregas/visor-hidrico-mdd-<versión>.aab`, exista, esté firmado solo con la llave oficial (lo lee `keytool -printcert -jarfile`, del JDK) y tenga ese paquete y la versión de `build.gradle`.
5. Que `instalar.html` y `www/instalar.html` sean iguales y muestren esa versión, el SHA-256 de la APK y la huella oficial.
6. Que la llave y sus contraseñas no estén en git.

No modifica nada. Si algo falla, lo dice y termina con código 1.
