/**
 * cargador-datos.js — Cargador dinámico de datos GeoJSON
 * 
 * FASE 1: 4 capas principales (eager) → dispara el mapa enseguida.
 * FASE 2: 9 capas base (background) → cargan sin bloquear.
 * 
 * GitHub primero (timeout 3s), local como fallback.
 *   • Con internet: GitHub responde → datos frescos sin recompilar APK.
 *   • Sin internet: timeout 3s → carga datos del APK (offline).
 *   • Web: GitHub CDN responde rápido (distribuido).
 * 
 * Si una capa principal no carga ni de GitHub ni local, queda vacía, el mapa
 * arranca igual con las demás y aparece un aviso con el botón "Reintentar".
 * 
 * Río Principal y Río → lazy load al activar checkbox (jsmapa/index.js).
 */

// titulo: nombre de la casilla en index.html, para el aviso si la capa no carga.
var PRIMARY_FILES = [
    { name: 'faja_poligono',  varname: 'faja_poligono',    titulo: 'Faja Marginal', url: 'visor/geojson/faja_poligono.json' },
    { name: 'faja_hito',      varname: 'faja_hito',        titulo: 'Hitos Faja',    url: 'visor/geojson/faja_hito.json' },
    { name: 'uso_temporal',   varname: 'uso_temporal',     titulo: 'Uso Temporal',  url: 'visor/geojson/uso_temporal.json' },
    { name: 'rada_fuente',    varname: 'rada_por_fuente',  titulo: 'RADA Fuente',   url: 'visor/geojson/rada_fuente.json' }
];

var BASE_FILES = [
    { name: 'aaa',            varname: 'aaa',              url: 'visor/geojson/aaa.json' },
    { name: 'ala',            varname: 'ala',              url: 'visor/geojson/ala.json' },
    { name: 'departamento',   varname: 'departamento',     url: 'visor/geojson/departamento.json' },
    { name: 'provincia',      varname: 'provincia',        url: 'visor/geojson/provincia.json' },
    { name: 'distrito',       varname: 'distrito',         url: 'visor/geojson/distrito.json' },
    { name: 'carta',          varname: 'carta',            url: 'visor/geojson/carta.json' },
    { name: 'lago_laguna',    varname: 'lago_laguna',      url: 'visor/geojson/lago_laguna.json' },
    { name: 'cuenca_transf',  varname: 'cuenca_transfronteriza', url: 'visor/geojson/cuenca_transfronteriza.json' },
    { name: 'unidad_hidro',   varname: 'unidad_hidrografica', url: 'visor/geojson/unidad_hidrografica.json' }
];

var GITHUB_BASE = 'https://raw.githubusercontent.com/alexjuvenalh/visor-aaamdd/master/';

/**
 * Carga un archivo: GitHub primero (timeout 3s), local como fallback.
 */
function cargarArchivo(file) {
    var localUrl = file.url;
    var githubUrl = GITHUB_BASE + file.url;

    function fetchJson(url, origen) {
        return fetch(url).then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json().then(function(data) {
                return { data: data, origen: origen };
            });
        });
    }

    // GitHub primero con timeout de 3s, local como fallback
    var githubWithTimeout = new Promise(function(resolve, reject) {
        var timeout = setTimeout(function() {
            reject(new Error('timeout'));
        }, 3000);
        
        fetchJson(githubUrl, 'GitHub').then(function(result) {
            clearTimeout(timeout);
            resolve(result);
        }).catch(function(err) {
            clearTimeout(timeout);
            reject(err);
        });
    });

    return githubWithTimeout.catch(function() {
        return fetchJson(localUrl, 'local');
    })
    .then(function(result) {
        AppState.data[file.varname] = result.data;
        window[file.varname] = result.data;
        console.log('✅ ' + file.name + ' desde ' + result.origen + ' (' + (result.data.features ? result.data.features.length : 0) + ' features)');
        return { name: file.name, ok: true };
    })
    .catch(function(err) {
        console.error('❌ No se pudo cargar ' + file.name, err);
        return { name: file.name, ok: false };
    });
}

// === AVISO DE CAPAS PRINCIPALES QUE NO CARGARON ===
var AVISO_CARGA_ID = 'aviso-carga-datos';
var FIN_AVISO_FALLA = '. El mapa funciona con las demás capas. Revisa tu conexión y toca Reintentar.';

function nombresDeCapas(archivos) {
    return archivos.map(function(f) { return f.titulo; }).join(', ');
}

function quitarAvisoCarga() {
    var aviso = document.getElementById(AVISO_CARGA_ID);
    if (aviso && aviso.parentNode) aviso.parentNode.removeChild(aviso);
}

// Aviso fijo arriba del mapa con el texto dado, "Reintentar" (vuelve a pedir las
// capas pendientes) y "Cerrar".
function mostrarAvisoCarga(pendientes, texto) {
    quitarAvisoCarga();

    var aviso = document.createElement('div');
    aviso.id = AVISO_CARGA_ID;
    aviso.setAttribute('role', 'alert');
    aviso.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:10000;' +
        'width:max-content;max-width:90%;box-sizing:border-box;padding:10px 14px;border-radius:6px;' +
        'background:#fff3cd;color:#664d03;border:1px solid #ffc107;box-shadow:0 2px 8px rgba(0,0,0,0.3);' +
        'font-family:sans-serif;font-size:14px;text-align:center;';

    var mensaje = document.createElement('div');
    mensaje.style.cssText = 'margin-bottom:8px;';
    mensaje.textContent = texto;

    var reintentar = document.createElement('button');
    reintentar.type = 'button';
    reintentar.textContent = 'Reintentar';
    reintentar.style.cssText = 'padding:6px 14px;border:none;border-radius:4px;background:#ffc107;color:#000;font-weight:bold;cursor:pointer;';
    reintentar.addEventListener('click', function() { reintentarCarga(pendientes, reintentar); });

    var cerrar = document.createElement('button');
    cerrar.type = 'button';
    cerrar.textContent = 'Cerrar';
    cerrar.style.cssText = 'margin-left:8px;padding:6px 10px;border:1px solid #664d03;border-radius:4px;background:transparent;color:#664d03;cursor:pointer;';
    cerrar.addEventListener('click', quitarAvisoCarga);

    aviso.appendChild(mensaje);
    aviso.appendChild(reintentar);
    aviso.appendChild(cerrar);
    document.body.appendChild(aviso);
}

// Vuelve a pedir solo las capas que fallaron (GitHub y luego local). Si cargan,
// recarga el visor para que el mapa las arme completas. Si siguen fallando, el
// aviso queda y no se recarga: en la web, recargar sin conexión dejaría al usuario
// sin visor. Nunca vuelve a disparar 'datos-cargados'.
function reintentarCarga(pendientes, boton) {
    boton.disabled = true; // los toques mientras reintenta no se suman
    boton.textContent = 'Reintentando...';
    Promise.all(pendientes.map(cargarArchivo)).then(function(resultados) {
        var siguen = pendientes.filter(function(f, i) { return !resultados[i].ok; });
        if (siguen.length > 0) {
            mostrarAvisoCarga(siguen, '⚠️ Todavía no se pudieron cargar: ' + nombresDeCapas(siguen) + FIN_AVISO_FALLA);
            return;
        }
        console.log('✅ Capas recuperadas: ' + nombresDeCapas(pendientes) + '. Recargando el visor...');
        if (confirmarRecarga()) {
            window.location.reload();
        } else {
            mostrarAvisoCarga(pendientes, '✅ Ya se pueden cargar: ' + nombresDeCapas(pendientes) + '. Toca Reintentar para recargar el visor y verlas.');
        }
    });
}

// Recargar borra el recorrido GPS: si hay uno, se pregunta antes.
function confirmarRecarga() {
    var gps = AppState.gps;
    var hayRecorrido = gps && gps.trackCoords && gps.trackCoords.length > 0;
    return !hayRecorrido || confirm('Las capas ya cargaron. Para verlas se recargará el visor y se perderá el recorrido GPS actual. ¿Recargar ahora?');
}

function cargarDatos() {
    var mapDiv = document.getElementById('map');
    if (mapDiv) {
        mapDiv.style.background = '#f5f5f5';
        mapDiv.innerHTML = '<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);text-align:center;color:#666;font-family:sans-serif;">' +
            '<div style="font-size:40px;margin-bottom:10px;">🗺️</div>' +
            '<div style="font-size:16px;">Cargando datos...</div></div>';
    }

    var t0 = performance.now();

    // FASE 1: capas principales → mostrar mapa enseguida
    Promise.all(PRIMARY_FILES.map(cargarArchivo))
        .then(function(resultados) {
            var fallidas = PRIMARY_FILES.filter(function(f, i) { return !resultados[i].ok; });

            // Una capa principal que no cargó queda vacía: el mapa arranca igual con las
            // demás (jsmapa/index.js espera a que existan faja_poligono y faja_hito).
            fallidas.forEach(function(f) {
                AppState.data[f.varname] = { type: 'FeatureCollection', features: [] };
                window[f.varname] = AppState.data[f.varname];
            });

            AppState.data.rada_por_derecho = AppState.data.rada_por_derecho || { type: 'FeatureCollection', features: [] };
            window.rada_por_derecho = AppState.data.rada_por_derecho;

            var t1 = performance.now();
            var tiempo = ((t1 - t0) / 1000).toFixed(1);

            console.log('📊 Capas principales (' + tiempo + 's):');
            PRIMARY_FILES.forEach(function(f) {
                var d = AppState.data[f.varname];
                if (d && d.features) console.log('   ' + f.name + ': ' + d.features.length);
            });

            if (mapDiv) { mapDiv.style.background = ''; mapDiv.innerHTML = ''; }

            // Disparar el mapa — YA, sin esperar capas base
            window.dispatchEvent(new Event('datos-cargados'));

            if (fallidas.length > 0) {
                mostrarAvisoCarga(fallidas, '⚠️ No se pudieron cargar: ' + nombresDeCapas(fallidas) + FIN_AVISO_FALLA);
            }

            // FASE 2: capas base en segundo plano (no bloquean)
            Promise.all(BASE_FILES.map(cargarArchivo))
                .then(function(resBase) {
                    var t2 = performance.now();
                    console.log('📊 Capas base (' + ((t2 - t1) / 1000).toFixed(1) + 's):');
                    BASE_FILES.forEach(function(f) {
                        var d = AppState.data[f.varname];
                        if (d && d.features) console.log('   ' + f.name + ': ' + d.features.length);
                    });
                    console.log('   Río Principal + Ríos → carga bajo demanda');
                    console.log('✅ Todas las capas listas (' + ((t2 - t0) / 1000).toFixed(1) + 's total)');
                });
        });
}

cargarDatos();
