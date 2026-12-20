# Actualización mensual del visor

`npm run actualizar` trae los datos nuevos desde la base de producción y te muestra qué cambió antes de tocar el visor.

## Qué hace

1. **Exporta** `faja_poligono`, `faja_hito`, `uso_temporal` y `rada_fuente` desde la base de producción a una carpeta temporal. Usa el generador de Sisgeoalfa (`../Sisgeoalfa/scripts/generar-geojson.js`), que solo lee la base y toma las credenciales de la configuración de Sisgeoalfa; este comando solo le cambia el host.
2. **Compara** cada capa por ID con la que publica el visor: altas, bajas, cambios de campos y de geometría. Antes redondea las coordenadas exportadas a 6 decimales (ver [Coordenadas redondeadas y `version.json`](#coordenadas-redondeadas-y-versionjson)) y oculta en todas las capas los números de documento de personas naturales (ver [Datos personales](#datos-personales)).
3. **Revisa el SHP de RADA** y avisa si tiene puntos que producción todavía no tiene. Es solo un aviso: si no indicás el SHP o no se puede leer, lo omite y sigue.
4. **Copia**, solo con `--aplicar`, las capas que cambiaron a la web (`visor/geojson`) y a la app (`www/visor/geojson`), con las coordenadas redondeadas, y actualiza `version.json` en las dos carpetas. Primero muestra el reporte completo y prepara todas las copias; recién después reemplaza los archivos publicados.

Nunca toca git ni escribe en la base: el commit y el push los decidís vos.

## Uso

```bash
npm run actualizar -- --host <IP de producción>             # solo reporte
npm run actualizar -- --host <IP de producción> --aplicar   # reporte y copia
```

Si dejás la IP en la variable `VISOR_DB_HOST`, no hace falta `--host`. La IP no se guarda en el repositorio porque es público.

El SHP de RADA se indica con `--shp <ruta>` o con la variable `VISOR_SHP`; no hay ruta por defecto. Para no repetirla, guardala una vez en Windows (vale para las terminales que abras después):

```bat
setx VISOR_SHP "<ruta al RADA.shp>"
```

## Ejemplo de reporte

```text
Actualización del visor desde producción (<IP>)

faja_poligono: sin cambios (432)
faja_hito: 6829 -> 6900 | altas 71 (8653-8723) | bajas 0 | cambios 2 (archivo 2)
uso_temporal: sin cambios (133)
rada_fuente: 2858 -> 2858 | altas 0 | bajas 0 | cambios 1 (usuario 1)

SHP de RADA (2828 puntos): 4 no están en producción.
  Mismo archivo con otra coordenada, el importador no los toca (4):
    - 59-RA-0232-2004-02 (-69.185608, -12.591879)
    ...

Hay cambios en: faja_hito, rada_fuente. Para copiarlos a web y www, repetí con --aplicar.
```

Cómo leer la línea de cada capa:

- `altas`, `bajas` y `cambios` cuentan IDs. Entre paréntesis van los IDs, agrupados en rangos, o cuántos IDs cambiaron cada campo.
- Si varios elementos comparten un ID, se comparan todos, en orden: un campo distinto, otro orden o un duplicado de más o de menos cuentan como un cambio de ese ID.
- `duplicados A -> N`: cuántos elementos repiten un ID ya visto, en el visor y en producción. Aparece solo si la cantidad cambió.
- `sin id N`: elementos de producción sin el campo de ID (o sin `properties`). No se pueden comparar, así que esa capa nunca queda "sin cambios". Si el visor tenía otra cantidad, aparece `sin id A -> N`.
- `Aviso: en el visor, web y www de <capa> no coinciden`: las dos copias publicadas son distintas, o falta una. `--aplicar` copia esa capa aunque no haya cambiado.

## Opciones

| Opción | Qué hace |
|---|---|
| `--host <IP>` | Servidor PostgreSQL de producción (o la variable `VISOR_DB_HOST`). |
| `--aplicar` | Después del reporte, copia a web y www las capas que cambiaron (con las coordenadas redondeadas) y `version.json`. |
| `--aceptar-bajas` | Con `--aplicar`, permite copiar aunque se eliminen registros. |
| `--shp <ruta>` | SHP de RADA a revisar (o la variable `VISOR_SHP`). Sin ruta, el control se omite con un aviso. |
| `--sisgeoalfa <dir>` | Carpeta de Sisgeoalfa. Por defecto, `../Sisgeoalfa`. |
| `--visor <dir>` | Raíz del visor donde copiar. Por defecto, este repositorio. |
| `-h`, `--help` | Muestra la ayuda. |

## Coordenadas redondeadas y `version.json`

Cada coordenada se redondea a 6 decimales: 0,000001 grados, unos 10 cm. Es lo único que cambia:

- no se simplifica la geometría: no se quita ningún punto, aunque dos seguidos queden iguales;
- los anillos de los polígonos siguen cerrados (el primer y el último punto quedan iguales);
- las properties, el orden de las claves y el formato del JSON no cambian.

El reporte ya compara con las coordenadas redondeadas, así que una diferencia después del sexto decimal no aparece como cambio de geometría. El control del SHP de RADA sigue usando las coordenadas exactas de producción.

Con `--aplicar`, además de las capas, se escribe `version.json` en `visor/geojson` y en `www/visor/geojson`. Describe las cuatro capas tal como quedan publicadas, también las que no cambiaron:

```json
{
  "generado": "2026-12-17T22:57:48.755Z",
  "archivos": {
    "faja_poligono.json": {
      "sha256": "22cc562c…",
      "bytes": 9292917,
      "features": 432
    },
    "faja_hito.json": { "...": "..." }
  }
}
```

`generado` es la fecha y hora (UTC) del `--aplicar`; por archivo van el SHA-256, el tamaño en bytes y la cantidad de elementos. `version.json` se reemplaza al final, después de las capas.

La app Android lo usa para tener los datos al día sin una APK nueva: abre con los datos que trae la APK y, en segundo plano, compara su `version.json` con el publicado en GitHub. Si el de GitHub es más nuevo, baja de a una las capas que cambiaron y solo guarda las que tienen exactamente el SHA-256 de `version.json`, se pueden leer y tienen su cantidad de elementos. Si GitHub todavía entrega una copia vieja, no la guarda y lo vuelve a intentar en el arranque siguiente. Desde ahí las usa en lugar de las de la APK (una capa que ya estaba abierta cambia en el arranque siguiente), siempre que sean más nuevas que las de la APK. Por eso, después de `--aplicar`, el commit y el push publican los datos nuevos para la web y para la app.

## Datos personales

El visor no publica el número de documento de una persona natural: el DNI (también escrito como "documento de identidad"), la libreta electoral, el RUC de 11 dígitos que empieza con 10, que lleva el DNI adentro, el RUC 15 y el 17, el carné de extranjería y el pasaporte. Al preparar cada capa, antes de comparar y de copiar:

- en `uso_temporal`, `numero_documento` queda en `null` si es un DNI (8 dígitos, o `tipo_documento` dice DNI o "documento nacional de identidad") o un RUC 10, 15 o 17, y también, tenga el largo y las letras que tenga, si `tipo_documento` es un carné de extranjería ("CE", "C.E.", "carnet" o "carné de extranjería"), un pasaporte o una libreta electoral ("L.E." o "libreta electoral"), con o sin tildes, puntos y espacios;
- en `resumen` (`uso_temporal`, `faja_hito` y `faja_poligono`), los dígitos del número que sigue a "DNI", a "identificado con" o "identificada con" (sin que haga falta nombrar el tipo de documento), a "documento de identidad" (o "documento nacional de identidad") y a la libreta electoral ("L.E.", "LE" o "libreta electoral"), con "N°", "Nº", ":", un "-" o un "#" opcionales ("DNI-n", "DNI #n") y aunque estén escritos en grupos ("12 345 678" o "12.345.678"), y los de todo número de 11 dígitos que empieza con 10, 15 o 17, seguido o con guiones en cualquiera de sus posiciones habituales ("10-12345678-9", "1712345678-9"), se cambian por `********`;
- si después de una sola etiqueta viene una lista, separada por ",", "/" o "y" y con "N°" opcional delante de cada número, se ocultan todos sus números: "DNI N° n1 y n2", "DNIs N° n1, n2 y N° n3" y "DNI n1 / n2" quedan "DNI N° ******** y ********", etc. No son parte de la lista una cantidad con su unidad ("DNI N° ******** 123 M2", "DNI N° ********, 2 HA"), el RUC de una empresa ("DNI N° ******** y 20…") ni lo que sigue a otra palabra ("DNI N° ********, CUT 12345-2021");
- en `resumen` también, el número que sigue a "carné de extranjería" (o "carnet", con o sin "de"), a "CE" o "C.E." y a "pasaporte", en mayúsculas o minúsculas y con o sin tilde, se cambia por `********`, aunque tenga letras (el pasaporte de otro país). Un número con la sigla "CE" o "C.E." se oculta aunque la sigla sea otra cosa (por ejemplo, un centro educativo);
- en `documento` (`rada_fuente`, con la forma "DNI: número", "RUC: número", "Carnet extranjería: número" o "Pasaporte: número"), lo mismo y, además, todo número de 7 u 8 dígitos, que es un DNI aunque diga "RUC" (con 7, perdió el cero inicial; un RUC tiene 11): queda, por ejemplo, "DNI: ********" o "Pasaporte: ********". El RUC 20 queda, también con un dígito de menos o de más, y con guiones ("RUC: 20-12345678-9");
- el RUC de las empresas (20…, con guiones o sin ellos), los otros números de un resumen (por ejemplo, el de una partida registral), el resto del texto y las demás properties no cambian, y las claves quedan en el mismo orden.

Aplicarlo dos veces da lo mismo, así que el reporte no muestra esos números como un cambio cada mes. `scripts/test/privacidad-datos.test.js` revisa las capas publicadas (web y app) con reglas propias, más amplias que las de `scripts/lib/actualizacion.js`; si una falla, dice la capa, el campo, la regla y cuántos hay, nunca el número. En `uso_temporal` el popup muestra solo el tipo ("Documento: DNI"); en las demás capas, el popup y las descargas KML y SHP muestran el texto con `********`. La búsqueda ya no encuentra esos números.

## Bajas

Si producción tiene registros de menos respecto del visor, `--aplicar` se frena con código 2 y no copia nada. Fue el caso de los 16 puntos de RADA en noviembre de 2026. Los elementos sin ID que desaparecen también cuentan como bajas. Revisá el reporte; si las bajas son correctas, repetí con `--aceptar-bajas`.

## SHP de RADA

El aviso separa dos casos:

- **Nuevos:** archivos que producción no tiene. El importador de Sisgeoalfa (`migrar-rada.js`) los cargaría.
- **Mismo archivo con otra coordenada:** el importador los salta, así que hay que corregirlos a mano.

El control nunca frena la actualización:

- Sin `--shp` ni `VISOR_SHP`, avisa `SHP de RADA: sin ruta; indicá --shp <ruta> o la variable VISOR_SHP para revisarlo.`
- Si el `.shp` o el `.dbf` faltan, están cortados o bloqueados (por ejemplo, una copia a medias o un archivo de OneDrive que todavía no bajó), avisa `SHP de RADA: no pude leer <ruta> (<motivo>); se omite el control.`

En los dos casos el reporte de las capas y la copia con `--aplicar` siguen igual.

Cargar el SHP en la base es una decisión aparte. Si lo hacés, respaldá antes `geo.rada`.

## Datos inválidos

Si una capa exportada o un archivo publicado no es un GeoJSON válido, termina con código 1 y no copia nada:

```text
La exportación de <capa> no es un GeoJSON válido (<motivo>).
El archivo publicado visor/geojson/<archivo> no es un GeoJSON válido (<motivo>).
```

El motivo es `JSON mal formado: ...` o `se esperaba una FeatureCollection`. Una marca BOM de UTF-8 al principio del archivo se acepta.

## Si la copia falla

`--aplicar` primero copia cada archivo a `<archivo>.actualizando`, junto al publicado, y verifica que quedó idéntico al export. Solo cuando todas las copias están listas reemplaza los archivos publicados, uno por uno.

- Si falla al preparar las copias, borra las provisionales y no reemplaza nada: `No pude preparar la copia de <archivo> (<motivo>); no se reemplazó ningún archivo del visor.`
- Si falla al reemplazar, por ejemplo por un archivo bloqueado, se detiene, borra las provisionales que quedan y lista los archivos que ya reemplazó. Para dejar el visor parejo, repetí el comando o restaurá esos archivos con `git checkout -- <archivos>`, como indica el mensaje. Como `version.json` va al final, solo se reemplaza si antes se reemplazaron todas las capas.

En los dos casos el reporte ya quedó impreso y el comando termina con código 1.

## Códigos de salida

| Código | Significado |
|---|---|
| 0 | Terminó bien, con o sin cambios. |
| 1 | Error de uso, del generador, de datos exportados o publicados inválidos, o copia que falló. |
| 2 | Copia frenada por bajas; no se copió nada. |

## Pruebas

`npm test` corre las pruebas con un generador falso, así que no necesita la base.

## Verificar una publicación de la app (`npm run verificar-release`)

Antes de subir una APK nueva, `npm run verificar-release` comprueba:

- que `apk/app-release.apk` sea la APK compilada;
- que esté firmada con la llave oficial;
- que su versión coincida con `android/app/build.gradle`;
- que `instalar.html` (web y www) muestre esa versión, el SHA-256 de la APK y la huella oficial;
- que la llave no esté en git.

No modifica nada. Necesita Java y el SDK de Android. El paso a paso para publicar y la regla de la llave de firma están en `android/README.md`.

## Exportar capas base (`scripts/exportar-capas-base.js`)

Toma la conexión de `PGHOST`, `PGPORT`, `PGDATABASE` y `PGUSER` (por defecto `localhost`, `5432`, `aaamadrededios` y `postgres`) y exige `PGPASSWORD`, que nunca se guarda en el repositorio. En PowerShell: `$env:PGPASSWORD = '<contraseña>'; node scripts/exportar-capas-base.js`.
