// Colores para categorización de RADA por Uso
var coloresRADA = {
    'ACUÍCOLA': 'ff00ffff',      // Cyan
    'MINERO': 'ffbf00ff',        // Amarillo
    'POBLACIONAL': 'ff0000ff',    // Rojo
    'OTROS USOS': 'ff808080',    // Gris
    'AGRÍCOLA': 'ff00ff00',      // Verde
    'DOMÉSTICO - POBLACIONAL': 'ff0080ff', // Naranja
    'INDUSTRIAL': 'ff8000ff',    // Púrpura
    'RECREATIVO': 'ff00bf00',    // Lima
    'PECUARIO': 'ff804000',      // Marrón
    'ENERGÉTICO': 'ff0000ff',    // Azul
    'TURÍSTICO': 'ffff00ff'      // Rosa
};

// === ESCAPADO PARA KML ===
// Texto dentro de <![CDATA[ ]]>: un "]]>" en los datos cerraría la sección antes
// de tiempo, así que se parte en dos secciones seguidas.
function cdataKML(texto) {
    return '<![CDATA[' + String(texto).replace(/\]\]>/g, ']]]]><![CDATA[>') + ']]>';
}

// Convertir GeoJSON a KML para RADA con categorización por Uso
function geojsonToKMLRADA(geojson) {
    var kml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    kml += '<kml xmlns="http://www.opengis.net/kml/2.2">\n';
    kml += '<Document>\n';
    kml += '  <name>RADA Fuente</name>\n';
    
    // Crear estilos para cada Uso - con círculos y letra pequeña
    var usos = {};
    geojson.features.forEach(function(f) {
        var uso = (f.properties.uso || 'OTRO').toUpperCase();
        if (!usos[uso]) usos[uso] = true;
    });
    
    for (var uso in usos) {
        var color = coloresRADA[uso] || 'ff808080';
        kml += '  <Style id="rada-' + uso.replace(/[^a-zA-Z0-9]/g, '_') + '">\n';
        // Usar icono de círculo
        kml += '    <IconStyle>\n';
        kml += '      <color>' + color + '</color>\n';
        kml += '      <scale>0.5</scale>\n';
        kml += '      <Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-circle.png</href></Icon>\n';
        kml += '    </IconStyle>\n';
        // Letra pequeña
        kml += '    <LabelStyle><color>' + color + '</color><scale>0.5</scale></LabelStyle>\n';
        kml += '  </Style>\n';
    }
    
    geojson.features.forEach(function(feature, i) {
        var uso = (feature.properties.uso || 'OTRO').toUpperCase();
        var nombre = feature.properties.usuario || feature.properties.lugar_de_uso || ('Punto ' + (i + 1));
        
        var styleId = 'rada-' + uso.replace(/[^a-zA-Z0-9]/g, '_');
        
        // Solo mostrar Uso como nombre
        kml += '  <Placemark>\n';
        kml += '    <name>' + cdataKML(uso) + '</name>\n';
        kml += '    <styleUrl>#' + styleId + '</styleUrl>\n';
        
        // Generar description solo con campos importantes
        var desc = '';
        var camposImportantes = ['usuario', 'documento', 'resolucion', 'fecha', 'fuente', 'lugar_de_uso', 'volumen', 'area', 'ala', 'aaa', 'departamento', 'provincia', 'distrito'];
        camposImportantes.forEach(function(key) {
            if (feature.properties[key]) desc += key + ': ' + feature.properties[key] + '\n';
        });
        
        // Agregar link PDF si existe, con la misma regla que los popups del mapa
        // (nombreArchivoPdf y URL_PDF_RADA en jsmapa/index.js; sanitize en util.js):
        // un nombre que no es válido va como texto escapado, sin enlace.
        if (feature.properties.archivo) {
            var archivo = feature.properties.archivo;
            var nombrePdf = nombreArchivoPdf(archivo);
            if (nombrePdf) {
                var pdfUrl = URL_PDF_RADA + encodeURIComponent(String(archivo).split('-')[0]) + '/' + encodeURIComponent(nombrePdf);
                desc += '\n<a href="' + sanitize(pdfUrl) + '">📄 Ver PDF</a>';
            } else {
                desc += '\nArchivo: ' + sanitize(archivo);
            }
        }
        
        kml += '    <description>' + cdataKML(desc) + '</description>\n';
        
        if (feature.geometry.type === 'Point') {
            var coords = feature.geometry.coordinates;
            kml += '    <Point><coordinates>' + coords[0] + ',' + coords[1] + ',0</coordinates></Point>\n';
        }
        
        kml += '  </Placemark>\n';
    });
    
    kml += '</Document>\n</kml>';
    return kml;
}

// Convertir GeoJSON a KML con estilos
function geojsonToKML(geojson, nombreCapa, tipoCapa) {
    // Definir estilos según tipo de capa
    var estilos = {
        faja: { color: 'ff0000ff', colorName: 'red', fill: 0, outline: 1 },      // Rojo, solo contorno
        hito: { color: 'ff800080', colorName: 'purple', fill: 1, outline: 1 },   // Morado
        uso: { color: 'ffff0000', colorName: 'blue', fill: 0, outline: 1 }       // Azul, solo contorno
    };
    
    var estilo = estilos[tipoCapa] || estilos.faja;
    
    var kml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    kml += '<kml xmlns="http://www.opengis.net/kml/2.2">\n';
    kml += '<Document>\n';
    kml += '  <name>' + nombreCapa + '</name>\n';
    
    // Definir estilo
    kml += '  <Style id="' + tipoCapa + '">\n';
    if (geojson.features[0] && geojson.features[0].geometry.type === 'Point') {
        // Para puntos (hitos), usar icono circular
        kml += '    <IconStyle><color>' + estilo.color + '</color><scale>0.8</scale><heading>0</heading></IconStyle>\n';
        kml += '    <LabelStyle><color>' + estilo.color + '</color><scale>0.8</scale></LabelStyle>\n';
        kml += '    <BalloonStyle><text>$[name]</text></BalloonStyle>\n';
    } else {
        kml += '    <LineStyle><color>' + estilo.color + '</color><width>3</width></LineStyle>\n';
        kml += '    <PolyStyle><color>' + (estilo.fill ? estilo.color : '00000000') + '</color><outline>' + estilo.outline + '</outline></PolyStyle>\n';
    }
    kml += '  </Style>\n';
    
    // Estilo para etiqueta de resolución en uso temporal
    if (tipoCapa === 'uso') {
        kml += '  <Style id="uso-resolucion">\n';
        kml += '    <LabelStyle>\n';
        kml += '      <color>ffff0000</color>\n';
        kml += '      <scale>0.8</scale>\n';
        kml += '    </LabelStyle>\n';
        kml += '    <IconStyle>\n';
        kml += '      <color>00000000</color>\n';
        kml += '    </IconStyle>\n';
        kml += '  </Style>\n';
    }
    
    // Agregar estilo de icono para puntos
    if (geojson.features[0] && geojson.features[0].geometry.type === 'Point') {
        kml += '  <Style id="hito-icon">\n';
        kml += '    <IconStyle>\n';
        kml += '      <color>ff800080</color>\n';
        kml += '      <scale>0.6</scale>\n';
        kml += '      <Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-circle.png</href></Icon>\n';
        kml += '    </IconStyle>\n';
        kml += '    <LabelStyle>\n';
        kml += '      <color>ff800080</color>\n';
        kml += '      <scale>0.8</scale>\n';
        kml += '    </LabelStyle>\n';
        kml += '  </Style>\n';
    }
    
    geojson.features.forEach(function(feature, i) {
        // Nombre según tipo de capa
        var nombre;
        if (tipoCapa === 'hito') {
            nombre = feature.properties.hito || ('Hito ' + (i + 1));
        } else if (tipoCapa === 'faja') {
            nombre = feature.properties.nombre_faja_marginal || feature.properties.nombre_faja || ('Polígono ' + (i + 1));
        } else {
            nombre = feature.properties.nombre_o_razon_social || ('Autorización ' + (i + 1));
        }
        
        kml += '  <Placemark>\n';
        kml += '    <name>' + cdataKML(nombre) + '</name>\n';
        // Para hitos (puntos), usar estilo de círculo
        var styleRef = (tipoCapa === 'hito' && feature.geometry.type === 'Point') ? '#hito-icon' : '#' + tipoCapa;
        kml += '    <styleUrl>' + styleRef + '</styleUrl>\n';
        
        var desc = '';
        for (var key in feature.properties) {
            if (feature.properties[key]) desc += key + ': ' + feature.properties[key] + '\n';
        }
        kml += '    <description>' + cdataKML(desc) + '</description>\n';
        
        if (feature.geometry.type === 'Point') {
            var coords = feature.geometry.coordinates;
            kml += '    <Point><coordinates>' + coords[0] + ',' + coords[1] + ',0</coordinates></Point>\n';
        } else if (feature.geometry.type === 'LineString') {
            kml += '    <LineString><coordinates>';
            feature.geometry.coordinates.forEach(function(c) { kml += c[0] + ',' + c[1] + ',0 '; });
            kml += '</coordinates></LineString>\n';
        } else if (feature.geometry.type === 'Polygon') {
            kml += '    <Polygon><outerBoundaryIs><LinearRing><coordinates>';
            feature.geometry.coordinates[0].forEach(function(c) { kml += c[0] + ',' + c[1] + ',0 '; });
            kml += '</coordinates></LinearRing></outerBoundaryIs></Polygon>\n';
        }
        
        kml += '  </Placemark>\n';
        
        // Para uso temporal, agregar etiqueta con número de resolución en el centro (como Placemark separado)
        if (tipoCapa === 'uso' && feature.geometry.type === 'Polygon' && feature.properties.numero_resolucion) {
            var ring = feature.geometry.coordinates[0];
            var sumLng = 0, sumLat = 0;
            ring.forEach(function(c) { sumLng += c[0]; sumLat += c[1]; });
            var centroLng = sumLng / ring.length;
            var centroLat = sumLat / ring.length;
            
            kml += '  <Placemark>\n';
            kml += '    <name>' + cdataKML(feature.properties.numero_resolucion) + '</name>\n';
            kml += '    <styleUrl>#uso-resolucion</styleUrl>\n';
            kml += '    <Point><coordinates>' + centroLng + ',' + centroLat + ',0</coordinates></Point>\n';
            kml += '  </Placemark>\n';
        }
    });
    
    kml += '</Document>\n</kml>';
    return kml;
}

// === GUARDAR ARCHIVOS: WEB Y APP ===
// En la web se descarga con un enlace <a download> a un blob. Dentro de la app
// Android ese enlace no hace nada: el archivo se escribe en la caché de la app
// (carpeta compartir/, la única que expone file_paths.xml) y se abre el menú
// Compartir para guardarlo o enviarlo. Los plugins se usan desde el objeto
// global Capacitor, como el GPS en gps.js.
var CARPETA_COMPARTIR = 'compartir';

// Plugins Filesystem y Share de la app, o null en la web.
function pluginsDeArchivos() {
    var cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    var plugins = cap.Plugins || {};
    return plugins.Filesystem && plugins.Share ? plugins : null;
}

// contenido: texto (KML, GeoJSON, GPX, CSV) o Blob (el .zip del SHP).
// Devuelve una Promise que se cumple al terminar: true si el archivo se descargó, o se
// guardó y se abrió Compartir; false si no se pudo guardar (ya se le avisó al usuario).
function descargarArchivo(nombre, contenido, tipo) {
    var plugins = pluginsDeArchivos();
    if (plugins) return compartirArchivo(plugins, nombre, contenido);
    var blob = typeof contenido === 'string' ? new Blob([contenido], { type: tipo }) : contenido;
    descargarConEnlace(nombre, blob);
    return Promise.resolve(true);
}

function descargarConEnlace(nombre, blob) {
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = nombre;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function() { URL.revokeObjectURL(link.href); }, 10000);
}

// Filesystem.writeFile recibe los binarios en base64.
function blobABase64(blob) {
    return blob.arrayBuffer().then(function(buffer) {
        var bytes = new Uint8Array(buffer);
        var binario = '';
        for (var i = 0; i < bytes.length; i += 0x8000) {
            binario += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(binario);
    });
}

// Los archivos se guardan y se comparten de a uno: cada uno espera a que se cierre el
// menú Compartir del anterior. Así, vaciar compartir/ nunca borra un archivo que el
// menú abierto todavía ofrece, y Share no rechaza un segundo menú ("sharing is in progress").
var colaCompartir = Promise.resolve();

function compartirArchivo(plugins, nombre, contenido) {
    var tarea = colaCompartir.then(function() {
        return guardarYCompartir(plugins, nombre, contenido);
    });
    colaCompartir = tarea.then(null, function() {}); // la cola sigue aunque algo falle
    return tarea;
}

// Borra lo que quedó en compartir/ de descargas anteriores, para que la caché no crezca
// con cada archivo. La primera vez la carpeta no existe y rmdir falla: no importa.
function vaciarCarpetaCompartir(plugins) {
    return Promise.resolve().then(function() {
        return plugins.Filesystem.rmdir({ path: CARPETA_COMPARTIR, directory: 'CACHE', recursive: true });
    }).catch(function() {});
}

function guardarYCompartir(plugins, nombre, contenido) {
    return vaciarCarpetaCompartir(plugins).then(function() {
        return typeof contenido === 'string'
            ? { data: contenido, encoding: 'utf8' }
            : blobABase64(contenido).then(function(base64) { return { data: base64 }; });
    }).then(function(d) {
        var opciones = { path: CARPETA_COMPARTIR + '/' + nombre, data: d.data, directory: 'CACHE', recursive: true };
        if (d.encoding) opciones.encoding = d.encoding;
        return plugins.Filesystem.writeFile(opciones);
    }).then(function(resultado) {
        return plugins.Share.share({ title: nombre, dialogTitle: 'Guardar o compartir', files: [resultado.uri] })
            .catch(function(err) {
                // Cerrar el menú Compartir sin elegir nada no es un error.
                if (err && /cancel/i.test(err.message || '')) return;
                throw err;
            });
    }).then(function() {
        return true;
    }).catch(function(err) {
        console.error('[Descargas] No se pudo guardar ' + nombre, err);
        alert('No se pudo guardar el archivo ' + nombre + '.\n' + ((err && err.message) || ''));
        return false;
    });
}

// === CAPAS QUE TODAVÍA NO SE CARGARON ===
// Las capas principales se cargan recién al encenderlas (window.Datos, en
// js/cargar-datos.js). Antes de descargar una se pide a Datos.cargar, que nunca
// rechaza y, si no la consigue, deja la global como estaba; después se lee la global
// como siempre. Sin window.Datos se descarga en el acto, como antes.
var NOMBRE_EN_DATOS = { faja: 'faja_poligono', hito: 'faja_hito', uso: 'uso_temporal', rada: 'rada_fuente' };

function conCapaCargada(capa, descargar) {
    var datos = window.Datos;
    var nombre = NOMBRE_EN_DATOS[capa];
    if (!nombre || !datos || typeof datos.cargar !== 'function') return descargar();
    return Promise.resolve().then(function() {
        return datos.cargar(nombre);
    }).catch(function(err) {
        console.warn('[Descargas] No se pudo cargar ' + nombre, err);
    }).then(function() {
        return descargar();
    });
}

// Descargar como KML
function descargarCapa(capa) {
    return conCapaCargada(capa, function() { return descargarKml(capa); });
}

function descargarKml(capa) {
    var geojson, nombre, tipo;
    if (capa === 'faja') { geojson = window.faja_poligono; nombre = 'Faja_Marginal'; tipo = 'faja'; }
    else if (capa === 'hito') { geojson = window.faja_hito; nombre = 'Hitos_Faja'; tipo = 'hito'; }
    else if (capa === 'uso') { geojson = window.uso_temporal; nombre = 'Uso_Temporal'; tipo = 'uso'; }
    else if (capa === 'rada') { geojson = window.rada_por_fuente; nombre = 'RADA_Fuente'; tipo = 'rada'; }
    
    if (!geojson || !geojson.features || geojson.features.length === 0) {
        alert('No hay datos para descargar');
        return;
    }
    
    // Si es RADA, usar función especial con categorización por Uso
    var kml = capa === 'rada' ? geojsonToKMLRADA(geojson) : geojsonToKML(geojson, nombre, tipo);
    descargarArchivo(nombre + '_' + Date.now() + '.kml', kml, 'application/vnd.google-earth.kml+xml');
}

// Descargar como SHP real (usa @mapbox/shp-write + JSZip)
function descargarCapaShp(capa) {
    return conCapaCargada(capa, function() { return descargarShp(capa); });
}

function descargarShp(capa) {
    var geojson, nombre, tipoGeo;
    if (capa === 'faja') { geojson = window.faja_poligono; nombre = 'PoligonoFajaMarginal'; tipoGeo = 'polygon'; }
    else if (capa === 'hito') { geojson = window.faja_hito; nombre = 'HitosFajaMarginal'; tipoGeo = 'point'; }
    else if (capa === 'uso') { geojson = window.uso_temporal; nombre = 'AUT'; tipoGeo = 'polygon'; }
    else if (capa === 'rada') { geojson = window.rada_por_fuente; nombre = 'RADA'; tipoGeo = 'point'; }
    
    if (!geojson || !geojson.features || geojson.features.length === 0) {
        alert('No hay datos para descargar');
        return;
    }
    
    // Intentar generar SHP real con shp-write
    if (typeof shpwrite !== 'undefined' && typeof shpwrite.zip === 'function') {
        try {
            // Los .shp, .shx, .dbf, .prj internos usan el nombre de la capa
            var tipos = {};
            tipos[tipoGeo] = nombre;
            
            var opciones = {
                folder: nombre,
                filename: nombre + '_' + Date.now(),
                outputType: 'blob',
                compression: 'STORE',
                types: tipos
            };
            
            var resultado = shpwrite.zip(geojson, opciones);
            
            var descargarZip = function(blob) {
                return descargarArchivo(nombre + '_' + Date.now() + '.zip', blob, 'application/zip');
            };
            
            // shpwrite.zip puede devolver blob directo o Promise
            if (resultado && typeof resultado.then === 'function') {
                resultado.then(descargarZip).catch(function(err) {
                    console.error('Error generando SHP:', err);
                    descargarComoGeoJSON(geojson, nombre);
                });
            } else if (resultado) {
                descargarZip(resultado);
            } else {
                descargarComoGeoJSON(geojson, nombre);
            }
            return;
        } catch(e) {
            console.error('Error generando SHP:', e);
        }
    }
    
    // Fallback: descargar como GeoJSON
    descargarComoGeoJSON(geojson, nombre);
}

// El aviso sale cuando termina la descarga: en la app, un alert mientras se guarda o con
// el menú Compartir abierto queda tapado. Si no se pudo guardar, ya se avisó eso.
function descargarComoGeoJSON(geojson, nombre) {
    var jsonStr = JSON.stringify(geojson, null, 2);
    return descargarArchivo(nombre + '_' + Date.now() + '.geojson', jsonStr, 'application/json').then(function(guardado) {
        if (guardado === false) return;
        alert('No se pudo generar el SHP. Se descargó como GeoJSON.\n\nPara convertir a SHP, usa QGIS: Capa → Importar → Guardar como → Shapefile');
    });
}
