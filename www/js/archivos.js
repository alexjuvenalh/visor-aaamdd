/**
 * archivos.js — Manejo de archivos subidos (KML, GPX, GeoJSON)
 * 
 * Permite al usuario cargar archivos locales y visualizarlos como capa temporal.
 * 
 * Depende de: util.js (AppState, sanitize), togeojson (CDN), Leaflet (L)
 * 
 * v2: Eliminado sanitize() duplicado (usa util.js).
 *     kmlLayer → AppState.fileLayer.
 */

function parsearKMLManual(text) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(text, 'text/xml');
    var features = [];
    var placemarks = doc.querySelectorAll('Placemark');
    for (var i = 0; i < placemarks.length; i++) {
        var pm = placemarks[i];
        var name = pm.querySelector('name');
        var desc = pm.querySelector('description');
        var geometry = null;
        var point = pm.querySelector('Point');
        if (point) {
            var coordText = point.querySelector('coordinates');
            if (coordText && coordText.textContent) {
                var parts = coordText.textContent.trim().split(',');
                if (parts.length >= 2) {
                    geometry = { type: 'Point', coordinates: [parseFloat(parts[0]), parseFloat(parts[1])] };
                }
            }
        }
        if (!geometry) {
            var line = pm.querySelector('LineString');
            if (line) {
                var coordText = line.querySelector('coordinates');
                if (coordText && coordText.textContent) {
                    var coordPairs = coordText.textContent.trim().split(/\s+/);
                    var coords = [];
                    for (var j = 0; j < coordPairs.length; j++) {
                        var cp = coordPairs[j].trim();
                        if (cp) {
                            var parts = cp.split(',');
                            if (parts.length >= 2) coords.push([parseFloat(parts[0]), parseFloat(parts[1])]);
                        }
                    }
                    if (coords.length > 0) geometry = { type: 'LineString', coordinates: coords };
                }
            }
        }
        if (!geometry) {
            var polygon = pm.querySelector('Polygon');
            if (polygon) {
                var ring = polygon.querySelector('LinearRing');
                if (ring) {
                    var coordText = ring.querySelector('coordinates');
                    if (coordText && coordText.textContent) {
                        var coordPairs = coordText.textContent.trim().split(/\s+/);
                        var coords = [];
                        for (var j = 0; j < coordPairs.length; j++) {
                            var cp = coordPairs[j].trim();
                            if (cp) {
                                var parts = cp.split(',');
                                if (parts.length >= 2) coords.push([parseFloat(parts[0]), parseFloat(parts[1])]);
                            }
                        }
                        if (coords.length > 0) geometry = { type: 'Polygon', coordinates: [coords] };
                    }
                }
            }
        }
        if (geometry) {
            features.push({ type: 'Feature', properties: { name: name ? name.textContent : '', description: desc ? desc.textContent : '' }, geometry: geometry });
        }
    }
    return { type: 'FeatureCollection', features: features };
}

function inicializarArchivos() {
    var fileInput = document.getElementById('file-kml');
    if (!fileInput) { setTimeout(inicializarArchivos, 300); return; }
    fileInput.onclick = function(e) { e.target.value = ''; };
    fileInput.onchange = function(e) {
        var file = e.target.files[0];
        if (!file) return;
        if (!AppState.map) return;
        procesarArchivo(file);
    };
    var btnLimpiar = document.getElementById('btn-limpiar-kml');
    if (btnLimpiar) {
        btnLimpiar.onclick = function() {
            if (AppState.fileLayer && AppState.map) {
                AppState.map.removeLayer(AppState.fileLayer);
                AppState.fileLayer = null;
                document.getElementById('file-kml').value = '';
            }
        };
    }
}

// Popup de un elemento del archivo subido: todos sus campos, con nombre y valor
// escapados (el archivo viene del usuario y puede traer HTML en cualquiera de los dos).
function contenidoPopupArchivo(props) {
    props = props || {};
    var content = '<b>Feature</b><br/>';
    for (var key in props) content += sanitize(key) + ': ' + sanitize(props[key]) + '<br/>';
    return content;
}

function procesarArchivo(file) {
    var ext = file.name.split('.').pop().toLowerCase();
    var reader = new FileReader();
    reader.onload = function(event) {
        var text = event.target.result;
        var geojson = null;
        if (ext === 'kml') {
            if (typeof toGeoJSON !== 'undefined') {
                var parser = new DOMParser();
                var doc = parser.parseFromString(text, 'text/xml');
                geojson = toGeoJSON.kml(doc);
            }
            if (!geojson || !geojson.features || geojson.features.length === 0) {
                geojson = parsearKMLManual(text);
            }
        } else if (ext === 'gpx') {
            if (typeof toGeoJSON !== 'undefined') {
                var parser = new DOMParser();
                var doc = parser.parseFromString(text, 'text/xml');
                geojson = toGeoJSON.gpx(doc);
            }
        } else if (ext === 'json' || ext === 'geojson') {
            try {
                geojson = JSON.parse(text);
            } catch(e) {
                console.error('Error parseando GeoJSON:', e);
                alert('El archivo JSON no es válido.');
                return;
            }
        }
        if (!geojson || !geojson.features || geojson.features.length === 0) return;
        var mapa = AppState.map;
        if (AppState.fileLayer) mapa.removeLayer(AppState.fileLayer);
        AppState.fileLayer = L.geoJson(geojson, {
            style: { color: '#ff0000', weight: 3 },
            pointToLayer: function(f, latlng) { return L.circleMarker(latlng, { radius: 8, fillColor: '#ff0000', fillOpacity: 1 }); },
            onEachFeature: function(feature, layer) {
                layer.bindPopup(contenidoPopupArchivo(feature.properties));
            }
        }).addTo(mapa);
        document.getElementById('file-kml').value = '';
        var bounds = AppState.fileLayer.getBounds();
        if (bounds.isValid()) mapa.fitBounds(bounds);
    };
    reader.readAsText(file);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inicializarArchivos);
else inicializarArchivos();
