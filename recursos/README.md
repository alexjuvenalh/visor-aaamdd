# Ícono y gráficos de Visor Hídrico MDD

Fuentes vectoriales aprobadas:

- `icono.svg`: ícono completo (cuadrado redondeado verde azulado con la gota y el río).
- `gota.svg`: solo la gota, con fondo transparente. Su `viewBox` debe ajustarse a la gota, porque el generador la centra con él.

`generar-iconos.js` crea todo a partir de esas dos fuentes:

| Salida | Contenido |
| --- | --- |
| `android/app/src/main/res/mipmap-*/ic_launcher.png` | ícono completo, 48 a 192 px |
| `android/app/src/main/res/mipmap-*/ic_launcher_round.png` | el mismo, recortado en círculo |
| `android/app/src/main/res/mipmap-*/ic_launcher_foreground.png` | solo la gota, 108 a 432 px, dentro del círculo seguro de 66 dp |
| `android/app/src/main/res/values/ic_launcher_background.xml` | fondo del ícono adaptativo: `#10303A` |
| `android/app/src/main/res/drawable*/splash.png` | mismo tamaño que el archivo existente; fondo `#10303A` y la gota al ~27 % del lado corto |
| `imagenes/favicon.png`, `icono-192.png`, `icono-512.png` | ícono completo con esquinas transparentes |
| `imagenes/apple-touch-icon.png` | 180 px, opaco y a sangre (iOS redondea las esquinas) |
| `imagenes/icono-maskable-512.png` | a sangre, con la gota dentro del 60 % central |
| `play/icono-512.png` | ícono de Google Play, a sangre (Google aplica la máscara) |
| `play/grafico-1024x500.svg` y `.png` | gráfico destacado de Google Play (PNG de 24 bits, sin alfa) |

Al final comprueba tamaños, canal alfa y zonas seguras; si algo falla, termina con código 1.

## Volver a generarlos (por ejemplo, si cambia el ícono)

1. Reemplaza `icono.svg` y `gota.svg` conservando sus nombres. El color de fondo (`FONDO`), las proporciones y los textos del gráfico de Play están al inicio de `generar-iconos.js`; no edites a mano `play/grafico-1024x500.svg`.
2. Instala `sharp` en una carpeta temporal, **nunca** en el `package.json` del proyecto. En PowerShell:

   ```powershell
   New-Item -ItemType Directory -Force "$env:TEMP\sharp" | Out-Null
   Set-Content "$env:TEMP\sharp\package.json" '{"private":true}'
   npm i --prefix "$env:TEMP\sharp" sharp
   ```

   npm 12 exige un `package.json` en esa carpeta; por eso se crea uno vacío.
3. Desde la raíz del repositorio:

   ```powershell
   $env:NODE_PATH = "$env:TEMP\sharp\node_modules"
   node recursos\generar-iconos.js --hoja "$env:TEMP\visor-icono\hoja.png"
   ```

   En `cmd`, usa `set NODE_PATH=%TEMP%\sharp\node_modules`. `--hoja` es opcional: crea una hoja de contacto para revisar todo de un vistazo.
4. Revisa la hoja, ejecuta `.\sync-www.ps1` para copiar el favicon a `www/` y publica una nueva versión de la app para que el cambio llegue a Android.
