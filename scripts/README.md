# Actualización mensual del visor

`npm run actualizar` trae los datos nuevos desde la base de producción y te muestra qué cambió antes de tocar el visor.

## Qué hace

1. **Exporta** `faja_poligono`, `faja_hito`, `uso_temporal` y `rada_fuente` desde la base de producción a una carpeta temporal. Usa el generador de Sisgeoalfa (`../Sisgeoalfa/scripts/generar-geojson.js`), que solo lee la base y toma las credenciales de la configuración de Sisgeoalfa; este comando solo le cambia el host.
2. **Compara** cada capa por ID con la que publica el visor: altas, bajas, cambios de campos y de geometría.
3. **Revisa el SHP de RADA** y avisa si tiene puntos que producción todavía no tiene.
4. **Copia**, solo con `--aplicar`, las capas que cambiaron a la web (`visor/geojson`) y a la app (`www/visor/geojson`).

Nunca toca git ni escribe en la base: el commit y el push los decidís vos.

## Uso

```bash
npm run actualizar -- --host <IP de producción>             # solo reporte
npm run actualizar -- --host <IP de producción> --aplicar   # reporte y copia
```

Si dejás la IP en la variable `VISOR_DB_HOST`, no hace falta `--host`. La IP no se guarda en el repositorio porque es público.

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

## Opciones

| Opción | Qué hace |
|---|---|
| `--host <IP>` | Servidor PostgreSQL de producción (o la variable `VISOR_DB_HOST`). |
| `--aplicar` | Copia a web y www las capas que cambiaron. |
| `--aceptar-bajas` | Con `--aplicar`, permite copiar aunque se eliminen registros. |
| `--shp <ruta>` | SHP de RADA a revisar. Por defecto, `MDD 2026/AAA/SHP/New folder/RADA.shp`. |
| `--sisgeoalfa <dir>` | Carpeta de Sisgeoalfa. Por defecto, `../Sisgeoalfa`. |
| `--visor <dir>` | Raíz del visor donde copiar. Por defecto, este repositorio. |
| `-h`, `--help` | Muestra la ayuda. |

## Bajas

Si producción tiene registros de menos respecto del visor, `--aplicar` se frena con código 2 y no copia nada. Fue el caso de los 16 puntos de RADA en noviembre de 2026. Revisá el reporte; si las bajas son correctas, repetí con `--aceptar-bajas`.

## SHP de RADA

El aviso separa dos casos:

- **Nuevos:** archivos que producción no tiene. El importador de Sisgeoalfa (`migrar-rada.js`) los cargaría.
- **Mismo archivo con otra coordenada:** el importador los salta, así que hay que corregirlos a mano.

Cargar el SHP en la base es una decisión aparte. Si lo hacés, respaldá antes `geo.rada`.

## Códigos de salida

| Código | Significado |
|---|---|
| 0 | Terminó bien, con o sin cambios. |
| 1 | Error de uso, del generador o de los datos exportados. |
| 2 | Copia frenada por bajas; no se copió nada. |

## Pruebas

`npm test` corre las pruebas con un generador falso, así que no necesita la base.
