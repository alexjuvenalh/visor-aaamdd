/**
 * gps.js — Módulo de geolocalización del Visor AAA Madre de Dios
 * 
 * Extraído de jsmapa/index.js (líneas 491-894).
 * Provee: gpsProvider (híbrido Capacitor/Web), iniciarGPS(), exportar track.
 * 
 * Depende de: util.js (AppState, sanitize), Leaflet (L) y, al exportar el
 * track, descargas.js (descargarArchivo).
 */

// === PROVEEDOR DE GEOLOCALIZACIÓN HÍBRIDO ===
// Usa el plugin nativo de Capacitor cuando está disponible,
// fallback a navigator.geolocation en web
var gpsProvider = (function() {
    var isNative = typeof window !== 'undefined' &&
        window.Capacitor &&
        window.Capacitor.isNativePlatform &&
        window.Capacitor.isNativePlatform();

    if (isNative) {
        console.log('[GPS] Usando proveedor NATIVO (Capacitor)');
    } else {
        console.log('[GPS] Usando proveedor WEB (navigator.geolocation)');
    }

    return {
        isNative: function() { return isNative; },

        getCurrentPosition: function(opts) {
            return new Promise(function(resolve, reject) {
                if (isNative) {
                    window.Capacitor.Plugins.Geolocation.getCurrentPosition({
                        enableHighAccuracy: true,
                        timeout: (opts && opts.timeout) || 30000
                    }).then(function(pos) {
                        resolve({
                            coords: {
                                latitude: pos.coords.latitude,
                                longitude: pos.coords.longitude,
                                accuracy: pos.coords.accuracy,
                                altitude: pos.coords.altitude
                            }
                        });
                    }).catch(function(err) {
                        reject(err);
                    });
                } else {
                    navigator.geolocation.getCurrentPosition(resolve, reject, opts || {
                        enableHighAccuracy: true,
                        timeout: 30000,
                        maximumAge: 0
                    });
                }
            });
        },

        // En la web devuelve el id del seguimiento; en Capacitor, una Promise con el id.
        watchPosition: function(opts, onSuccess, onError) {
            var wrappedSuccess = function(pos) {
                onSuccess({
                    coords: {
                        latitude: pos.coords.latitude,
                        longitude: pos.coords.longitude,
                        accuracy: pos.coords.accuracy,
                        altitude: pos.coords.altitude
                    }
                });
            };

            if (isNative) {
                return window.Capacitor.Plugins.Geolocation.watchPosition(
                    { enableHighAccuracy: true, timeout: (opts && opts.timeout) || 30000 },
                    function(pos, err) {
                        if (err) {
                            if (onError) onError(err);
                        } else {
                            wrappedSuccess(pos);
                        }
                    }
                );
            } else {
                return navigator.geolocation.watchPosition(wrappedSuccess, onError, opts || {
                    enableHighAccuracy: true,
                    timeout: 30000,
                    maximumAge: 0
                });
            }
        },

        // Acepta el id o la Promise con el id que entrega Capacitor. Si detener
        // falla (por ejemplo, el seguimiento ya no existe), solo se anota en consola.
        clearWatch: function(id) {
            if (id === null || id === undefined) return;
            if (isNative) {
                Promise.resolve(id).then(function(idReal) {
                    if (idReal === null || idReal === undefined) return;
                    return window.Capacitor.Plugins.Geolocation.clearWatch({ id: idReal });
                }).catch(function(err) {
                    console.warn('[GPS] No se pudo detener el seguimiento: ' + (err && err.message));
                });
            } else {
                navigator.geolocation.clearWatch(id);
            }
        }
    };
})();

// === MENSAJES DE ERROR ===
// El navegador usa códigos numéricos (1 permiso, 2 sin posición, 3 tiempo agotado);
// el plugin de Capacitor usa textos OS-PLUG-GLOC-*, que se llevan al mismo número.
var CODIGOS_GPS_CAPACITOR = {
    'OS-PLUG-GLOC-0003': 1, // permiso de ubicación denegado
    'OS-PLUG-GLOC-0007': 2, // ubicación del teléfono desactivada
    'OS-PLUG-GLOC-0010': 3  // no se obtuvo la posición a tiempo
};

function mensajeErrorGPS(err) {
    var codigo = err && err.code;
    if (Object.prototype.hasOwnProperty.call(CODIGOS_GPS_CAPACITOR, codigo)) {
        codigo = CODIGOS_GPS_CAPACITOR[codigo];
    }
    if (codigo === 1) return 'Permiso denegado. Activa en: Ajustes → Permisos → Ubicación';
    if (codigo === 2) return 'GPS desactivado. Actívalo en ajustes.';
    return 'Timeout. Intenta afuera y espera.';
}

// === AYUDANTES DE PANTALLA ===
// Colores del botón GPS, con contraste de 4,5:1 o más con su texto: verde #2E7D32
// listo, naranja #FF9800 con texto negro buscando y azul #1565C0 activo. El texto
// blanco viene del CSS (color '' quita el negro).
function restaurarBotonGPS() {
    var btnGps = document.getElementById('btn-gps');
    if (btnGps) {
        btnGps.textContent = '📍 GPS';
        btnGps.style.background = '#2E7D32';
        btnGps.style.color = '';
    }
}

// Cambia el texto del indicador de precisión, si sigue en pantalla.
function actualizarIndicadorGPS(html, color) {
    var indicador = AppState.gps.precisionIndicator;
    if (!indicador || !indicador._div) return;
    indicador._div.innerHTML = html;
    if (color) indicador._div.style.color = color;
}

function quitarIndicadorGPS() {
    var gs = AppState.gps;
    if (gs.precisionIndicator) {
        if (AppState.map) AppState.map.removeControl(gs.precisionIndicator);
        gs.precisionIndicator = null;
    }
}

// Termina la búsqueda de la posición inicial sin iniciar el seguimiento (error,
// cancelación o demasiados "No"): quita el aviso "Buscando GPS" y repone el botón.
function terminarBusquedaGPS() {
    var gs = AppState.gps;
    gs.buscando = false;
    gs.busqueda = null;
    if (gs.temporizadorBusqueda) {
        clearTimeout(gs.temporizadorBusqueda);
        gs.temporizadorBusqueda = null;
    }
    quitarIndicadorGPS();
    if (gs.pathLayer && AppState.map) {
        AppState.map.removeLayer(gs.pathLayer);
        gs.pathLayer = null;
    }
    restaurarBotonGPS();
}

// Detiene el seguimiento (toque del usuario o señal perdida) y ofrece exportar el track.
function detenerGPS() {
    var gs = AppState.gps;
    gpsProvider.clearWatch(gs.watchId);
    gs.watchId = null;
    gs.sesion = null;
    gs.active = false;
    quitarIndicadorGPS();
    agregarBotonesExportarGPS();
    restaurarBotonGPS();
}

// === FUNCIÓN PRINCIPAL — INICIAR GPS ===
// Cada toque del botón GPS: inicia la búsqueda, la cancela si ya estaba
// buscando, o detiene el seguimiento si ya estaba activo.
function iniciarGPS() {
    var gs = AppState.gps;
    console.log('[GPS] ===== BOTÓN GPS TOCADO =====');

    if (!navigator.geolocation && !gpsProvider.isNative()) {
        alert('Tu dispositivo no soporta GPS');
        return;
    }

    // Si ya está activo, detener
    if (gs.watchId !== null) {
        console.log('[GPS] Deteniendo seguimiento...');
        detenerGPS();
        return;
    }

    // Un segundo toque mientras busca cancela la búsqueda
    if (gs.buscando) {
        console.log('[GPS] Búsqueda cancelada por el usuario');
        terminarBusquedaGPS();
        return;
    }

    var map = AppState.map;
    if (!map) {
        alert('El mapa todavía se está cargando. Espera unos segundos y vuelve a tocar GPS.');
        return;
    }

    console.log('[GPS] Limpiando capas anteriores...');

    // Limpiar todo
    if (gs.marker) { map.removeLayer(gs.marker); gs.marker = null; }
    if (gs.pathLayer) { map.removeLayer(gs.pathLayer); gs.pathLayer = null; }
    if (gs.botonMiUbicacion) { gs.botonMiUbicacion.remove(); gs.botonMiUbicacion = null; }
    quitarIndicadorGPS();

    // Los contadores se reinician solo aquí, con un toque del usuario
    gs.trackCoords = [];
    gs.reintentos = 0;
    gs.intentosInicial = 0;
    gs.ultimaPosicionBuena = null;
    gs.buscando = true;

    // Crear polyline para el track
    gs.pathLayer = L.polyline([], {
        color: '#2196F3',
        weight: 5,
        opacity: 0.9
    }).addTo(map);

    // Actualizar botón
    var btnGps = document.getElementById('btn-gps');
    if (btnGps) {
        btnGps.textContent = '⏳ Buscando...';
        btnGps.style.background = '#FF9800';
        btnGps.style.color = '#000';
    }

    // Indicador en el mapa
    gs.precisionIndicator = L.control({ position: 'topright' });
    gs.precisionIndicator.onAdd = function(m) {
        this._div = L.DomUtil.create('div', 'gps-precision-indicator');
        this._div.style.cssText = 'background:white;padding:8px;border-radius:4px;box-shadow:0 2px 5px rgba(0,0,0,0.3);font-size:12px;font-family:sans-serif;';
        this._div.innerHTML = '⏳ Buscando GPS...<br><small>Toca el botón otra vez para cancelar</small>';
        return this._div;
    };
    gs.precisionIndicator.addTo(map);

    buscarPosicionInicial();
}

// Pide la posición inicial y la confirma con el usuario. Si responde "No",
// reintenta cada 2 s, como máximo maxIntentosInicial veces por toque.
function buscarPosicionInicial() {
    var gs = AppState.gps;
    var busqueda = {};
    gs.busqueda = busqueda;

    console.log('[GPS] Solicitando posición inicial...');
    gpsProvider.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 30000,
        maximumAge: 0
    }).then(function(pos) {
            if (gs.busqueda !== busqueda) return; // el usuario canceló la búsqueda

            var lat = pos.coords.latitude;
            var lng = pos.coords.longitude;
            var prec = pos.coords.accuracy;
            var alt = pos.coords.altitude;

            console.log('[GPS] POSICIÓN OBTENIDA: lat=' + lat + ', lng=' + lng + ', prec=' + prec + 'm, alt=' + alt);

            // Confirmar con usuario
            var confirmar = confirm('📍 Ubicación encontrada:\n\nLat: ' + lat.toFixed(6) + '\nLng: ' + lng.toFixed(6) + '\nPrecisión: ±' + Math.round(prec) + 'm\n\n¿Estás en esta posición?');

            if (confirmar) {
                iniciarSeguimientoGPS(lat, lng, prec);
            } else if (gs.intentosInicial < gs.maxIntentosInicial) {
                // Usuario rechaza - reintentar
                gs.intentosInicial++;
                console.log('[GPS] Usuario rechaza posición, reintento ' + gs.intentosInicial + ' de ' + gs.maxIntentosInicial + ' en 2 s');
                gs.temporizadorBusqueda = setTimeout(function() {
                    gs.temporizadorBusqueda = null;
                    if (gs.busqueda === busqueda) buscarPosicionInicial();
                }, 2000);
            } else {
                console.log('[GPS] Usuario rechaza posición, sin más reintentos');
                terminarBusquedaGPS();
                alert('No se pudo obtener tu ubicación. Intenta de nuevo.');
            }
        }).catch(function(err) {
            if (gs.busqueda !== busqueda) {
                console.warn('[GPS] Resultado descartado: ' + (err && err.message));
                return;
            }
            console.log('[GPS] Error inicial: ' + (err && err.message) + ' código: ' + (err && err.code));
            terminarBusquedaGPS();
            alert('❌ Error GPS: ' + mensajeErrorGPS(err));
        });
}

// Inicia el seguimiento continuo desde la posición que confirmó el usuario.
function iniciarSeguimientoGPS(lat, lng, prec) {
    var gs = AppState.gps;
    var map = AppState.map;
    gs.buscando = false;
    gs.busqueda = null;

    gs.trackCoords.push([lat, lng]);
    if (gs.pathLayer) gs.pathLayer.setLatLngs(gs.trackCoords);

    gs.marker = L.marker([lat, lng], {
        icon: L.divIcon({
            className: 'gps-marker',
            html: '<div style="background:#4CAF50;width:20px;height:20px;border-radius:50%;border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></div>',
            iconSize: [20, 20],
            iconAnchor: [10, 10]
        }),
        zIndexOffset: 1000
    }).addTo(map);

    gs.marker.bindPopup('<b>📍 Mi ubicación</b><br>Lat: ' + lat.toFixed(6) + '<br>Lng: ' + lng.toFixed(6) + '<br>Precisión: ±' + Math.round(prec) + 'm').openPopup();
    gs.ultimaPosicionBuena = [lat, lng];
    gs.active = true;

    // Actualizar indicador
    actualizarIndicadorGPS('📍 GPS ACTIVO<br>Precisión: ±' + Math.round(prec) + 'm<br>Lat: ' + lat.toFixed(4) + '<br>Lng: ' + lng.toFixed(4), 'green');

    // Actualizar botón
    var btnGps = document.getElementById('btn-gps');
    if (btnGps) {
        btnGps.textContent = '📍 GPS ACTIVO';
        btnGps.style.background = '#1565C0';
        btnGps.style.color = '';
    }

    // Agregar botón Mi Ubicación
    if (!gs.botonMiUbicacion) {
        var btn = document.createElement('button');
        btn.id = 'btn-mi-ubicacion';
        btn.innerHTML = '🎯 Mi Ubicación';
        btn.className = 'btn-mi-ubicacion';
        btn.onclick = function() {
            if (gs.marker) {
                map.setView(gs.marker.getLatLng(), 17);
                gs.marker.openPopup();
            }
        };
        var gpsBox = document.getElementById('gps-box');
        if (gpsBox) gpsBox.appendChild(btn);
        gs.botonMiUbicacion = btn;
    }

    // Centrar mapa
    map.setView([lat, lng], 17);

    // Iniciar seguimiento continuo
    console.log('[GPS] Iniciando watchPosition...');

    // Las respuestas de un seguimiento ya detenido se ignoran.
    var sesion = {};
    gs.sesion = sesion;
    var seguimiento = gpsProvider.watchPosition(
        { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 },
        function(pos) {
            if (gs.sesion !== sesion) return;
            var lat = pos.coords.latitude;
            var lng = pos.coords.longitude;
            var prec = pos.coords.accuracy;

            console.log('[GPS] ACTUALIZACION: ' + lat + ', ' + lng + ' (±' + prec + 'm)');

            // Posición buena: la cuenta de errores vuelve a cero
            gs.reintentos = 0;
            gs.ultimaPosicionBuena = [lat, lng];
            gs.trackCoords.push([lat, lng]);
            if (gs.pathLayer) gs.pathLayer.setLatLngs(gs.trackCoords);

            if (gs.marker) {
                gs.marker.setLatLng([lat, lng]);
                gs.marker.setPopupContent('<b>📍 Mi ubicación</b><br>Lat: ' + lat.toFixed(6) + '<br>Lng: ' + lng.toFixed(6) + '<br>Precisión: ±' + Math.round(prec) + 'm<br>Puntos: ' + gs.trackCoords.length);
            }

            actualizarIndicadorGPS('📍 GPS ACTIVO<br>Precisión: ±' + Math.round(prec) + 'm<br>Puntos: ' + gs.trackCoords.length);
            // NOTA: ya no hacemos setView() en cada update para permitir que el usuario panee libremente
        },
        function(err) {
            if (gs.sesion !== sesion) return;
            console.log('[GPS] Error watch: ' + (err && err.message));
            gs.reintentos++;
            if (gs.reintentos >= gs.maxReintentos) {
                detenerGPS();
                alert('⚠️ GPS perdió señal');
            }
        }
    );
    gs.watchId = seguimiento;

    // En Capacitor, watchPosition entrega una Promise con el id: se guarda el id
    // real. Si el usuario detuvo antes, clearWatch ya espera esa misma Promise.
    if (seguimiento && typeof seguimiento.then === 'function') {
        seguimiento.then(function(id) {
            if (gs.watchId === seguimiento && id !== null && id !== undefined) gs.watchId = id;
        }, function(err) {
            console.log('[GPS] No se pudo iniciar el seguimiento: ' + (err && err.message));
            if (gs.watchId === seguimiento) {
                detenerGPS();
                alert('❌ Error GPS: ' + mensajeErrorGPS(err));
            }
        });
    }
}

// GeoJSON del track (GeoJSON pide [lng, lat]).
function geojsonDelTrack(coords) {
    return JSON.stringify({ type: 'FeatureCollection', features: [{
        type: 'Feature',
        properties: { name: 'Track GPS', puntos: coords.length },
        geometry: { type: 'LineString', coordinates: coords.map(function(c) { return [c[1], c[0]]; }) }
    }]}, null, 2);
}

// === BOTÓN "EXPORTAR RUTA" DEL HTML ===
function initExportarGPS() {
    var btnExportGps = document.getElementById('btn-export-gps');
    if (btnExportGps) {
        btnExportGps.addEventListener('click', function() {
            var coords = AppState.gps.trackCoords;
            if (!coords || coords.length === 0) {
                alert('No hay track GPS para exportar. Inicia el GPS primero.');
                return;
            }
            descargarArchivo('track_gps_' + Date.now() + '.geojson', geojsonDelTrack(coords), 'application/json');
        });
    }
}

// === AGREGAR BOTONES DE EXPORTAR TRACK GPS (aparecen al detener) ===
function agregarBotonesExportarGPS() {
    var gs = AppState.gps;
    if (gs.trackCoords.length === 0) return;

    var infoDiv = document.getElementById('controls');
    if (!infoDiv) return;

    // Verificar si ya existen los botones
    if (document.getElementById('gps-export-btns')) return;

    var exportDiv = document.createElement('div');
    exportDiv.id = 'gps-export-btns';
    exportDiv.innerHTML = '<b>📍 Track GPS (' + gs.trackCoords.length + ' puntos)</b><br>' +
        '<button id="btn-gps-gpx" class="btn-gps-export gpx">📥 GPX</button>' +
        '<button id="btn-gps-geojson" class="btn-gps-export geojson">📥 GeoJSON</button>' +
        '<button id="btn-gps-txt" class="btn-gps-export txt">📥 TXT</button>' +
        '<button id="btn-gps-limpiar" class="btn-gps-export limpiar">🗑️ Limpiar</button>';
    infoDiv.appendChild(exportDiv);

    var map = AppState.map;

    // GPX
    document.getElementById('btn-gps-gpx').onclick = function() {
        var gpx = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1"><trk><name>Track GPS</name><trkseg>\n';
        gs.trackCoords.forEach(function(c) {
            gpx += '  <trkpt lat="' + c[0] + '" lon="' + c[1] + '"></trkpt>\n';
        });
        gpx += '</trkseg></trk></gpx>';
        descargarArchivo('track_gps_' + Date.now() + '.gpx', gpx, 'application/gpx+xml');
    };

    // GeoJSON
    document.getElementById('btn-gps-geojson').onclick = function() {
        descargarArchivo('track_gps_' + Date.now() + '.geojson', geojsonDelTrack(gs.trackCoords), 'application/json');
    };

    // TXT
    document.getElementById('btn-gps-txt').onclick = function() {
        var txt = 'Latitud,Longitud\n';
        gs.trackCoords.forEach(function(c) {
            txt += c[0].toFixed(6) + ',' + c[1].toFixed(6) + '\n';
        });
        descargarArchivo('track_gps_' + Date.now() + '.csv', txt, 'text/plain');
    };

    // Limpiar
    document.getElementById('btn-gps-limpiar').onclick = function() {
        if (gs.marker) { map.removeLayer(gs.marker); gs.marker = null; }
        if (gs.pathLayer) { map.removeLayer(gs.pathLayer); gs.pathLayer = null; }
        gs.trackCoords = [];
        gs.active = false;
        var expDiv = document.getElementById('gps-export-btns');
        if (expDiv) expDiv.remove();
    };
}

// === DETECCIÓN CHROME MÓVIL (advertencia GPS) ===
(function() {
    var isChromeMobile = /Chrome/.test(navigator.userAgent) && /Mobile/.test(navigator.userAgent);
    var isEdgeMobile = /Edg/.test(navigator.userAgent) && /Mobile/.test(navigator.userAgent);

    if (isChromeMobile && !isEdgeMobile) {
        console.log('[GPS] Detectado Chrome móvil - puede haber problemas de ubicación');
        console.log('%c⚠️ CHROME MÓVIL: Si el GPS no funciona bien, probá en Edge o desactivá "Vista de escritorio"', 'background: yellow; color: black; padding: 4px;');
    }
})();

// === INICIALIZAR BOTÓN GPS ===
function initGPSButton() {
    var btnGps = document.getElementById('btn-gps');
    if (btnGps) {
        btnGps.addEventListener('click', iniciarGPS);
    }
    initExportarGPS();
}
