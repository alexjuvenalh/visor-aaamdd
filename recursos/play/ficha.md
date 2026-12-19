# Ficha de Google Play: Visor Hídrico MDD

Todo lo que hay que copiar en Play Console para publicar la app. Los textos de los bloques se pegan tal cual. `scripts/test/play-ficha.test.js` comprueba los límites de caracteres de Google Play.

Si cambia lo que hace la app (por ejemplo, si se suma analítica, publicidad o un inicio de sesión), hay que revisar antes la política de privacidad (`privacidad.html`), la sección "Seguridad de los datos" de Play Console y esta ficha.

## Datos de la app

| Campo de Play Console | Valor |
| --- | --- |
| Paquete (no se puede cambiar después de subir el primer AAB) | `io.github.alexjuvenalh.visormdd` |
| Archivo para subir | `entregas/visor-hidrico-mdd-2.0.0.aab` (versión 2.0.0, versionCode 9) |
| Idioma predeterminado | Español (Latinoamérica) – es-419 |
| App o juego | App |
| Gratis o pagada | Gratis |
| Categoría | Mapas y navegación |
| Correo electrónico de contacto | alexjuvenalh@gmail.com |
| Sitio web (opcional) | https://visoraaamdd.digital |
| Teléfono (opcional) | Dejarlo vacío |
| Política de privacidad | https://visoraaamdd.digital/privacidad.html |
| Países | Perú (se pueden sumar otros después) |

## Textos de la ficha

### Nombre de la app (máximo 30 caracteres)

```text
Visor Hídrico MDD
```

### Descripción breve (máximo 80 caracteres)

```text
Mapa no oficial de fajas marginales, hitos y fuentes de agua de Madre de Dios.
```

### Descripción completa (máximo 4000 caracteres)

Google Play pide que una app con información del Estado que no es oficial lo diga en la descripción y dé la fuente de esa información: por eso el aviso va primero.

```text
Aviso: Visor Hídrico MDD es un proyecto personal de apoyo. No es una aplicación oficial de la Autoridad Nacional del Agua (ANA) ni de ninguna entidad del Estado, y no la representa.

Fuente de los datos: información pública de la Autoridad Nacional del Agua (ANA) del Perú, https://www.ana.gob.pe. Los PDF de las resoluciones se abren desde los sitios de la ANA.

Visor Hídrico MDD muestra en un mapa información sobre el agua en Madre de Dios (Perú):
• Fajas marginales y sus hitos.
• Usos temporales.
• Fuentes de agua del RADA.
• Capas base: departamentos, provincias y distritos, ríos, lagos y lagunas, cuencas y unidades hidrográficas, entre otras.

Qué puede hacer:
• Buscar por número de resolución, CUT o nombre.
• Ver la ficha de cada elemento y abrir el PDF de su resolución.
• Ir a una coordenada UTM (zona 19 sur).
• Medir distancias sobre el mapa.
• Ver su ubicación con el GPS y exportar el recorrido.
• Abrir sus propios archivos KML, KMZ, GPX o GeoJSON.
• Descargar las capas en KML o SHP.

Las capas vienen incluidas en la app y se ven sin conexión. Cuando hay internet, la app revisa si hay datos más nuevos. El mapa satelital de fondo necesita conexión.

Privacidad: la app no pide cuentas, no tiene publicidad ni analítica y no recopila datos personales. La ubicación se usa solo en el dispositivo, cuando usted toca el botón GPS. Los números de documento de personas naturales (DNI, libreta electoral, RUC 10, 15 y 17, carné de extranjería y pasaporte) se muestran ocultos.
Política de privacidad: https://visoraaamdd.digital/privacidad.html

Contacto: alexjuvenalh@gmail.com
```

### Notas de la versión 2.0.0 (máximo 500 caracteres)

```text
Primera versión en Google Play, con nuevo nombre: Visor Hídrico MDD.
• Proyecto personal de apoyo, no oficial.
• Los números de documento de personas naturales (DNI, libreta electoral, RUC 10, 15 y 17, carné de extranjería y pasaporte) se muestran ocultos.
• Abre al instante con los datos incluidos y funciona sin conexión.
• Mejoras en el GPS, las descargas y la búsqueda.
```

## Gráficos

| Recurso | Archivo |
| --- | --- |
| Ícono de la app (512 × 512, PNG) | `recursos/play/icono-512.png` |
| Gráfico de funciones (1024 × 500, PNG sin transparencia) | `recursos/play/grafico-1024x500.png` |

Los dos salen de `recursos/generar-iconos.js` (ver `recursos/README.md`).

## Capturas de pantalla

Google Play pide de 2 a 8 capturas de teléfono, en PNG o JPEG, sin transparencia, con lados de 320 a 3840 px y el lado largo hasta el doble del corto. Para que Google pueda recomendar la app, conviene subir al menos 4 de 1080 px o más; por ejemplo, 1080 × 1920 en vertical.

Capturas sugeridas, tomadas en un celular con la app instalada:

1. El mapa de la región con las fajas marginales activadas.
2. Los hitos con sus nombres (acercando el mapa hasta que aparezcan).
3. La ficha de una fuente RADA, con el enlace al PDF de la resolución.
4. Una búsqueda por número de resolución o CUT, con el resultado en el mapa.
5. El GPS activo y una medición de distancia.
6. El panel de controles abierto, con la nota "Acerca de" (aviso de que no es oficial y enlace a la política de privacidad).

Antes de subirlas, revisar que:

- no se vea ningún número de documento de una persona;
- no aparezca el logo de la ANA ni nada que haga parecer oficial la app;
- la barra de estado no muestre notificaciones personales.

## Seguridad de los datos (respuestas sugeridas)

Para Google Play, "recopilar" datos es enviarlos fuera del dispositivo. Lo que se procesa solo en el dispositivo no se declara.

| Pregunta | Respuesta | Por qué |
| --- | --- | --- |
| ¿Tu app recopila o comparte alguno de los tipos de datos del usuario obligatorios? | **No** | No hay cuentas, analítica, publicidad ni SDK de seguimiento. La ubicación del GPS se usa solo en el dispositivo y no se envía a ningún servidor. Los archivos que se abren se procesan en el dispositivo. |

Con esa respuesta, la ficha de Play muestra "No se recopilan datos" y "No se comparten datos con terceros". El mapa de fondo de Google y los sitios de la ANA y GitHub reciben los datos técnicos de cualquier conexión (por ejemplo, la dirección IP), como dice la política de privacidad.

## Clasificación del contenido (cuestionario IARC)

- Correo electrónico: alexjuvenalh@gmail.com
- Categoría: la de apps que no son juegos (referencia, utilidad u otra).
- Violencia, sangre o miedo: No.
- Contenido sexual o desnudos: No.
- Lenguaje soez u ofensivo: No.
- Drogas, alcohol o tabaco: No.
- Apuestas o juegos de azar: No.
- ¿Los usuarios pueden interactuar o intercambiar contenido entre sí? No.
- ¿La app comparte la ubicación del usuario con otros usuarios? No.
- ¿Se pueden comprar productos digitales? No.
- ¿Es un navegador web o un buscador? No.

Resultado esperado: apta para todo público.

## Otras declaraciones de "Contenido de la app"

| Sección | Respuesta |
| --- | --- |
| Público objetivo | Solo 18 años o más. ¿Podría atraer a niños sin querer? No: es una herramienta técnica de mapas. |
| Anuncios | No, la app no contiene anuncios. |
| Acceso a la app | Toda la funcionalidad está disponible sin acceso especial (no hay inicio de sesión). |
| ID de publicidad | La app no usa el ID de publicidad (no pide el permiso `AD_ID`). |
| Apps gubernamentales | No: la app no la desarrolla ni la publica una entidad del Estado, ni en su nombre. |
| Funciones financieras | La app no ofrece funciones financieras. |
| Apps de salud | La app no tiene funciones de salud. |
| Apps de noticias | No es una app de noticias. |
| Permisos | Ubicación precisa y aproximada, solo con la app abierta y cuando se toca el botón GPS. No usa la ubicación en segundo plano. |
