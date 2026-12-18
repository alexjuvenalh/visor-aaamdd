/**
 * jsmapa/index.js — Mapa principal del Visor AAA Madre de Dios
 *
 * Inicializa Leaflet, define capas (4 principales + 11 base),
 * conecta checkboxes de ambos paneles, toggle y abrirPDF.
 *
 * El mapa se crea apenas carga la página, sin esperar datos. Cada capa se carga y
 * se arma la primera vez que se marca su casilla: las principales con
 * Datos.cargar (js/cargar-datos.js) y las base con su archivo de visor/geojson.
 *
 * Leyenda: bottomleft. Panel Capas Base: topright (flotante).
 *
 * Módulos extraídos: GPS → js/gps.js, Búsqueda → js/search.js,
 * Utilidades → js/util.js, Íconos RADA → js/iconos-rada.js
 *
 * El HTML de popups, íconos RADA y enlaces a PDF se arma con las funciones del
 * final (fuera del IIFE), que se prueban en node: scripts/test/web-seguridad.test.js
 * y scripts/test/mapa-visor.test.js.
 */

(function (window) {
    'use strict';

    // Capas principales: casilla del panel, nombre para Datos.cargar y clave de sus
    // datos en AppState.data.
    var CAPAS_PRINCIPALES = {
        faja: { casilla: 'chkFaja',       nombre: 'faja_poligono', varname: 'faja_poligono' },
        hito: { casilla: 'chkHito',       nombre: 'faja_hito',     varname: 'faja_hito' },
        uso:  { casilla: 'chkAut',        nombre: 'uso_temporal',  varname: 'uso_temporal' },
        rada: { casilla: 'chkRadaFuente', nombre: 'rada_fuente',   varname: 'rada_por_fuente' }
    };

    // Celular, también apaisado: la misma condición que usa css/celular.css.
    var CONSULTA_CELULAR = '(max-width: 480px), (max-height: 500px) and (pointer: coarse)';

    function esCelular() {
        if (typeof window.matchMedia === 'function') return window.matchMedia(CONSULTA_CELULAR).matches;
        return window.innerWidth <= 480;
    }

    function hayCargadorDeDatos() {
        return !!(window.Datos && typeof window.Datos.cargar === 'function');
    }

    // Datos de una capa principal, o null si no cargaron. Con window.Datos, una carga
    // fallida llega como colección vacía con Datos.cargado() en false: no cuenta como
    // cargada y la próxima vez se vuelve a pedir. Sin window.Datos (cargador viejo),
    // los datos que ya dejó en AppState.data.
    function cargarDatosPrincipales(nombre, varname) {
        if (!hayCargadorDeDatos()) return Promise.resolve(AppState.data[varname] || null);
        var Datos = window.Datos;
        return Promise.resolve()
            .then(function() { return Datos.cargar(nombre); })
            .then(function(datos) {
                var cargo = typeof Datos.cargado === 'function' ? Datos.cargado(nombre) : true;
                return cargo && datos && datos.features ? datos : null;
            });
    }

    // Datos de una capa base: los que ya trajo cargar-datos.js o, si no, su archivo
    // local. Una sola carga en curso por capa. Falla (rechaza) sin conexión, con una
    // respuesta HTTP no ok o con un archivo que no es una colección; la próxima vez
    // se vuelve a pedir.
    var cargasBase = {};

    function cargarDatosBase(clave) {
        if (AppState.data[clave]) return Promise.resolve(AppState.data[clave]);
        if (!cargasBase[clave]) {
            var url = 'visor/geojson/' + clave + '.json';
            console.log('🔄 Cargando ' + clave + ' desde ' + url + '...');
            cargasBase[clave] = fetch(url)
                .then(function(r) {
                    if (!r.ok) throw new Error('HTTP ' + r.status + ' en ' + url);
                    return r.json();
                })
                .then(function(datos) {
                    if (!datos || !Array.isArray(datos.features)) throw new Error(url + ' no es una FeatureCollection');
                    delete cargasBase[clave];
                    AppState.data[clave] = datos;
                    window[clave] = datos;
                    console.log('✅ ' + clave + ' cargado (' + datos.features.length + ' features)');
                    return datos;
                })
                .catch(function(err) {
                    delete cargasBase[clave];
                    console.error('❌ Error cargando ' + clave, err);
                    throw err;
                });
        }
        return cargasBase[clave];
    }

    function initMap() {
        // Sin window.Datos (cargador viejo), el mapa espera como antes a que
        // cargar-datos.js traiga las capas principales: ese cargador vaciaba #map al
        // terminar. Con window.Datos no espera nada.
        if (!hayCargadorDeDatos() && (!AppState.data.faja_poligono || !AppState.data.faja_hito)) {
            console.log('⏳ Esperando carga de datos...');
            window.addEventListener('datos-cargados', function alCargarDatos() {
                window.removeEventListener('datos-cargados', alCargarDatos);
                console.log('📦 Datos recibidos, inicializando mapa...');
                initMap();
            });
            return;
        }

        var L = window.L;
        var capas = {};                       // clave → control de la capa (ver registrarCapa)
        var actualizarBotonCapasBase = null;  // lo define el panel Capas Base

        // Capa base - Google Maps satélite
        var osm = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
            maxZoom: 20,
            subdomains: ['', '1', '2', '3'],
            attribution: 'Google Maps'
        });

        // preferCanvas: las capas vectoriales (polígonos, líneas y los círculos de los
        // hitos) se dibujan en un canvas, mucho más liviano que miles de SVG.
        var map = L.map('map', {
            center: [-12.5933100, -69.1891300],
            zoom: 8,
            maxZoom: 20,
            preferCanvas: true
        }).addLayer(osm);

        AppState.map = map;
        window.map = map;

        // Los nombres de los hitos y el uso de RADA se escriben solo de cerca: desde
        // este zoom, el contenedor del mapa lleva una clase que muestra sus etiquetas
        // (.hito-label, ver estilosmapa.css).
        var ZOOM_NOMBRES_HITOS = 15;
        function actualizarNombresHitos() {
            map.getContainer().classList.toggle('mostrar-nombres-hitos', map.getZoom() >= ZOOM_NOMBRES_HITOS);
        }
        map.on('zoomend', actualizarNombresHitos);
        actualizarNombresHitos();

        // ============================================
        // ESTILOS
        // ============================================
        var fajaStyle = { color: '#ff0000', fillColor: '#ff0000', fillOpacity: 0.4, weight: 2 };
        var usoTempStyle = { color: '#0000ff', fillColor: '#0000ff', fillOpacity: 0.4, weight: 2 };
        var pointStyle = { radius: 6, fillColor: '#ffff00', color: '#000', weight: 1, fillOpacity: 0.8 };

        // Estilos capas base (colores que NO chocan con faja rojo ni uso temporal azul)
        var baseStyles = {
            aaa:            { color: '#800000', weight: 2, fillOpacity: 0 },       // maroon
            ala:            { color: '#FF8C00', weight: 2, fillOpacity: 0 },       // dark orange
            departamento:   { color: '#2E8B57', weight: 2, fillOpacity: 0 },       // sea green
            provincia:      { color: '#8B008B', weight: 1.5, fillOpacity: 0 },     // dark magenta
            distrito:       { color: '#B8860B', weight: 1, fillOpacity: 0 },       // dark goldenrod
            carta:          { color: '#A0522D', weight: 1, dashArray: '5,5', fillOpacity: 0 }, // sienna dashed
            rio_principal:  { color: '#1E90FF', weight: 2 },                        // dodger blue
            rio:            { color: '#48D1CC', weight: 1, opacity: 0.7 },          // turquoise
            lago_laguna:    { color: '#008B8B', weight: 2, fillOpacity: 0.15 },     // dark cyan
            cuenca_transfronteriza: { color: '#B22222', weight: 2, fillOpacity: 0.1, dashArray: '8,4' }, // firebrick
            unidad_hidrografica:    { color: '#6B8E23', weight: 2, fillOpacity: 0.15 }  // olive drab
        };

        // Capas base del panel derecho: casilla, clave de sus datos (AppState.data y
        // visor/geojson/<clave>.json) y cómo se ven en el panel.
        var CAPAS_BASE = [
            { id: 'chkBaseAAA',      clave: 'aaa',                    label: 'AAA',              color: '#800000' },
            { id: 'chkBaseALA',      clave: 'ala',                    label: 'ALA',              color: '#FF8C00' },
            { id: 'chkBaseDepto',    clave: 'departamento',           label: 'Departamento',     color: '#2E8B57' },
            { id: 'chkBaseProv',     clave: 'provincia',              label: 'Provincia',        color: '#8B008B' },
            { id: 'chkBaseDist',     clave: 'distrito',               label: 'Distrito',         color: '#B8860B' },
            { id: 'chkBaseCarta',    clave: 'carta',                  label: 'Carta IGN',        color: '#A0522D', dash: true },
            { id: 'chkBaseRioPrin',  clave: 'rio_principal',          label: 'Río Principal',    color: '#1E90FF', line: true },
            { id: 'chkBaseRio',      clave: 'rio',                    label: 'Ríos',             color: '#48D1CC', line: true },
            { id: 'chkBaseLaguna',   clave: 'lago_laguna',            label: 'Lagos / Lagunas',  color: '#008B8B', fill: true },
            { id: 'chkBaseCuencaT',  clave: 'cuenca_transfronteriza', label: 'Cuenca Transf.',   color: '#B22222', fill: true, dash: true },
            { id: 'chkBaseUniHidro', clave: 'unidad_hidrografica',    label: 'Unidad Hidrog.',   color: '#6B8E23', fill: true }
        ];

        // ============================================
        // MODO OFFLINE — FALLBACK VECTORIAL DEL MAPA BASE
        // ============================================
        // El mapa base (Google satélite) se sirve desde internet. Sin conexión,
        // se reemplaza por capas vectoriales locales (departamento, cuenca, ríos)
        // sobre fondo neutro. Instancias propias: nunca tocan las capas de los
        // checkboxes (AppState.layers.base_*).

        var offlineState = {
            active: false,
            tileErrors: 0,
            layers: {},   // { key: L.GeoJSON } — instancias propias del fallback
            badge: null,
            retryTimer: null
        };

        var OFFLINE_RETRY_MS = 30000;

        // Panes dedicados: el basemap offline queda SIEMPRE debajo de las capas
        // del usuario (overlayPane z=400) y en orden fijo: tierra < agua < ríos < límites.
        var OFFLINE_PANES = {
            offlineLand:    351,
            offlineWater:   352,
            offlineRivers:  353,
            offlineBounds:  354
        };

        var OFFLINE_BASE = [
            { key: 'departamento', url: 'visor/geojson/departamento.json', pane: 'offlineLand',
              style: { color: '#9C8F6E', weight: 1.5, fillColor: '#EAE2CC', fillOpacity: 0.9 } },
            { key: 'provincia', url: 'visor/geojson/provincia.json', pane: 'offlineBounds',
              style: { color: '#C8BFA6', weight: 1, fill: false } },
            { key: 'lago_laguna', url: 'visor/geojson/lago_laguna.json', pane: 'offlineWater',
              style: { color: '#7FAED4', weight: 1, fillColor: '#A9C9E6', fillOpacity: 0.9 } },
            { key: 'rio', url: 'visor/geojson/rio.json', pane: 'offlineRivers',
              style: { color: '#6FA8D6', weight: 1.2, opacity: 0.85 } },
            { key: 'rio_principal', url: 'visor/geojson/rio_principal.json', pane: 'offlineRivers',
              style: { color: '#3E8BC4', weight: 2.5, opacity: 0.9 } }
        ];

        function ensureOfflinePanes() {
            for (var name in OFFLINE_PANES) {
                if (!map.getPane(name)) {
                    var pane = map.createPane(name);
                    pane.style.zIndex = OFFLINE_PANES[name];
                    pane.style.pointerEvents = 'none';
                }
            }
        }

        function isOnline() {
            return navigator.onLine !== false;
        }

        function addOfflineBadge() {
            if (offlineState.badge) return;
            var Badge = L.Control.extend({
                options: { position: 'bottomright' },
                onAdd: function() {
                    var div = L.DomUtil.create('div', 'offline-badge');
                    div.innerHTML = '📡 Modo offline — mapa base no disponible';
                    div.style.cssText = 'background:rgba(44,62,80,0.9);color:#fff;padding:5px 10px;border-radius:4px;font-size:11px;font-family:sans-serif;box-shadow:0 1px 5px rgba(0,0,0,0.3);pointer-events:none;white-space:nowrap;';
                    return div;
                }
            });
            offlineState.badge = new Badge().addTo(map);
        }

        function removeOfflineBadge() {
            if (offlineState.badge) {
                offlineState.badge.remove();
                offlineState.badge = null;
            }
        }

        // Crea (si no existe) y agrega al mapa una capa de contexto del fallback
        function addOfflineContextLayer(item) {
            var data = AppState.data[item.key];
            if (!data) return false;
            if (!offlineState.layers[item.key]) {
                offlineState.layers[item.key] = L.geoJson(data, {
                    pane: item.pane,
                    interactive: false,
                    style: item.style
                });
            }
            var layer = offlineState.layers[item.key];
            if (!map.hasLayer(layer)) layer.addTo(map);
            return true;
        }

        function activateOfflineBase() {
            if (offlineState.active) return;
            offlineState.active = true;
            offlineState.tileErrors = 0;
            if (map.hasLayer(osm)) map.removeLayer(osm);
            map.getContainer().style.background = '#EDE7D6';
            ensureOfflinePanes();
            OFFLINE_BASE.forEach(function(item) {
                if (AppState.data[item.key]) {
                    addOfflineContextLayer(item);
                } else {
                    // Capa aún no cargada: se pide su archivo local. Comparte la carga
                    // con la casilla, pero crea su propia capa. Sin aviso si falla.
                    cargarDatosBase(item.key).then(function() {
                        if (offlineState.active) addOfflineContextLayer(item);
                    }, function() {});
                }
            });
            addOfflineBadge();
            // Si el navegador sigue reportando conexión, el fallback se disparó por
            // errores de tiles: programar reintentos de recuperación automática.
            if (isOnline()) scheduleRecoveryRetry();
            console.log('📡 Modo offline: mapa base satélite reemplazado por capas vectoriales locales');
        }

        function activateOnlineBase() {
            if (!offlineState.active) return;
            offlineState.active = false;
            offlineState.tileErrors = 0;
            stopRecoveryRetry();
            OFFLINE_BASE.forEach(function(item) {
                var layer = offlineState.layers[item.key];
                if (layer && map.hasLayer(layer)) map.removeLayer(layer);
            });
            map.getContainer().style.background = '';
            if (!map.hasLayer(osm)) map.addLayer(osm);
            removeOfflineBadge();
            console.log('🌐 Conexión restaurada: mapa base satélite reactivado');
        }

        // Recuperación: si el fallback se activó por errores de tiles mientras el
        // navegador sigue reportando conexión, reintentar periódicamente montando
        // los tiles (ocultos bajo el fallback). tileload confirma la reconexión;
        // tileerror los desmonta y seguimos en fallback hasta el próximo intento.
        function stopRecoveryRetry() {
            if (offlineState.retryTimer) {
                clearInterval(offlineState.retryTimer);
                offlineState.retryTimer = null;
            }
        }

        function scheduleRecoveryRetry() {
            stopRecoveryRetry();
            offlineState.retryTimer = setInterval(function() {
                if (!offlineState.active || !isOnline()) return;
                if (!map.hasLayer(osm)) map.addLayer(osm);
            }, OFFLINE_RETRY_MS);
        }

        // Detección: eventos del navegador + errores de tiles de Google
        osm.on('tileerror', function() {
            if (offlineState.active) {
                // Error durante un reintento de recuperación: desmontar y esperar el próximo
                if (map.hasLayer(osm)) map.removeLayer(osm);
                return;
            }
            offlineState.tileErrors++;
            if (offlineState.tileErrors >= 3) activateOfflineBase();
        });
        osm.on('tileload', function() {
            offlineState.tileErrors = 0;
            if (offlineState.active && isOnline()) {
                // Los tiles volvieron: restaurar el satélite definitivamente
                activateOnlineBase();
            }
        });
        window.addEventListener('online', activateOnlineBase);
        window.addEventListener('offline', activateOfflineBase);

        // Estado inicial
        if (!isOnline()) activateOfflineBase();

        // ============================================
        // LEYENDA (bottomleft)
        // ============================================
        // Los íconos RADA van como imagen (js/iconos-rada.js), no como SVG en el HTML.
        var legend = L.control({ position: 'bottomleft' });
        legend.onAdd = function (m) {
            var div = L.DomUtil.create('div', 'info legend');

            // === VERSIÓN COMPLETA (desktop) ===
            var full = L.DomUtil.create('div', 'legend-full');
            var htmlFull = '<h4>Leyenda</h4>' +
                '<div><span style="background:#ff0000;width:12px;height:12px;display:inline-block;margin-right:5px;border-radius:2px;"></span> Faja Marginal</div>' +
                '<div><span style="background:#ffff00;width:12px;height:12px;display:inline-block;margin-right:5px;border-radius:50%;"></span> Hitos Faja</div>' +
                '<div><span style="background:#0000ff;width:12px;height:12px;display:inline-block;margin-right:5px;border-radius:2px;"></span> Uso Temporal</div>' +
                '<div style="margin-top:6px;border-top:1px solid #ccc;padding-top:4px;font-weight:bold;font-size:12px;">RADA Fuente</div>';
            USOS_RADA.forEach(function(uso) {
                htmlFull += '<div style="display:flex;align-items:center;gap:4px;line-height:1.3;">' +
                    imagenIconoRada(uso) +
                    '<span style="font-size:11px;">' + uso + '</span>' +
                    '</div>';
            });
            full.innerHTML = htmlFull;
            div.appendChild(full);

            // === VERSIÓN COMPACTA (móvil) ===
            var compact = L.DomUtil.create('div', 'legend-compact');
            compact.innerHTML =
                '<span class="legend-dot" style="display:flex;align-items:center;gap:3px;">' +
                  '<span style="background:#ff0000;width:8px;height:8px;display:inline-block;border-radius:2px;flex-shrink:0;"></span>Faja' +
                '</span>' +
                '<span class="legend-dot" style="display:flex;align-items:center;gap:3px;">' +
                  '<span style="background:#ffff00;width:8px;height:8px;display:inline-block;border-radius:50%;flex-shrink:0;"></span>Hitos' +
                '</span>' +
                '<span class="legend-dot" style="display:flex;align-items:center;gap:3px;">' +
                  '<span style="background:#0000ff;width:8px;height:8px;display:inline-block;border-radius:2px;flex-shrink:0;"></span>Uso' +
                '</span>' +
                '<button class="btn-leyenda-rada" title="Ver íconos RADA">🛈</button>';

            // Toggle: al tocar ℹ️, mostrar/esconder minileyenda RADA
            var radaMini = L.DomUtil.create('div', 'rada-mini-leyenda');
            radaMini.style.cssText = 'display:none;position:absolute;bottom:100%;left:0;margin-bottom:4px;background:white;padding:6px 8px;border-radius:4px;box-shadow:0 0 8px rgba(0,0,0,0.2);font-size:11px;max-height:40vh;overflow-y:auto;z-index:1000;';

            var radaContent = '';
            USOS_RADA.forEach(function(uso) {
                radaContent += '<div style="display:flex;align-items:center;gap:4px;line-height:1.5;white-space:nowrap;">' +
                    imagenIconoRada(uso) +
                    '<span>' + uso + '</span></div>';
            });
            radaMini.innerHTML = radaContent;

            var btnRada = compact.querySelector('.btn-leyenda-rada');
            btnRada.addEventListener('click', function(e) {
                e.stopPropagation();
                if (radaMini.style.display === 'none') {
                    radaMini.style.display = 'block';
                } else {
                    radaMini.style.display = 'none';
                }
            });

            // Cerrar radaMini al tocar fuera
            L.DomEvent.on(document, 'click', function(e) {
                if (radaMini.style.display === 'block' && !compact.contains(e.target)) {
                    radaMini.style.display = 'none';
                }
            });

            div.appendChild(compact);
            div.appendChild(radaMini);
            L.DomEvent.disableClickPropagation(div);

            return div;
        };
        legend.addTo(map);

        // ============================================
        // PANEL CAPAS BASE (topright) — flotante
        // ============================================
        var capasBaseControl = L.control({ position: 'topright' });
        capasBaseControl.onAdd = function (m) {
            var div = L.DomUtil.create('div', 'info legend capas-base-panel collapsed');

            // Botón que abre y cierra el panel (visible solo en celular)
            var toggleBtn = L.DomUtil.create('button', 'capas-base-toggle');
            toggleBtn.type = 'button';
            toggleBtn.setAttribute('aria-label', 'Capas Base');
            div.appendChild(toggleBtn);

            // Contenido del panel
            var content = L.DomUtil.create('div', 'capas-base-content');
            content.innerHTML = '<h4>🗂️ Capas Base</h4>';

            CAPAS_BASE.forEach(function(c) {
                var spanStyle = 'background:' + c.color + ';width:14px;height:14px;display:inline-block;margin-right:5px;';
                if (c.line) {
                    spanStyle += 'border-bottom:3px solid ' + c.color + ';background:transparent;height:0;vertical-align:middle;position:relative;top:-2px;';
                } else if (c.fill) {
                    spanStyle += 'opacity:0.5;border:1px solid ' + c.color + ';border-radius:2px;';
                } else if (c.dash) {
                    spanStyle += 'border:2px dashed ' + c.color + ';background:transparent;border-radius:0;';
                } else {
                    spanStyle += 'border:2px solid ' + c.color + ';background:transparent;border-radius:2px;';
                }
                content.innerHTML += '<div style="margin-bottom:2px;">' +
                    '<label style="cursor:pointer;font-size:12px;display:flex;align-items:center;">' +
                    '<input type="checkbox" id="' + c.id + '" style="margin-right:4px;">' +
                    '<span style="' + spanStyle + '"></span>' + c.label +
                    '</label></div>';
            });
            div.appendChild(content);

            // El botón dice si el panel está abierto (aria-expanded y ✕) y, con el
            // panel cerrado, muestra ⏳ mientras carga alguna capa base.
            actualizarBotonCapasBase = function() {
                var abierto = !div.classList.contains('collapsed');
                toggleBtn.setAttribute('aria-expanded', abierto ? 'true' : 'false');
                toggleBtn.textContent = abierto ? '✕' : (algunaCapaBaseCargando() ? '⏳' : '🗂️');
                toggleBtn.title = abierto ? 'Cerrar' : 'Capas Base';
            };

            function abrirPanel(abrir) {
                div.classList.toggle('collapsed', !abrir);
                actualizarBotonCapasBase();
            }
            actualizarBotonCapasBase();

            toggleBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                abrirPanel(div.classList.contains('collapsed'));
            });

            // Cerrar al tocar el mapa (solo en celular)
            map.on('click', function() {
                if (esCelular() && !div.classList.contains('collapsed')) abrirPanel(false);
            });

            // Auto-colapsar al marcar un checkbox (solo en celular)
            var checkboxes = content.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(function(cb) {
                cb.addEventListener('change', function() {
                    if (esCelular()) abrirPanel(false);
                });
            });

            // Prevent map click/drag when interacting with the panel
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);

            return div;
        };
        capasBaseControl.addTo(map);

        // ============================================
        // CASILLAS DE CAPAS: CARGA Y ARMADO AL PRIMER USO
        // ============================================
        // Ninguna capa se carga ni se arma al iniciar. Al marcar su casilla por
        // primera vez se piden sus datos, con "⏳ Cargando…" junto a la casilla, y la
        // capa se arma y se dibuja al llegar, solo si la casilla sigue marcada. Hay a
        // lo sumo una carga en curso por capa. Si la carga falla, la casilla se
        // desmarca y el próximo clic vuelve a intentar.
        //
        // Hitos y RADA van en un markercluster con chunkedLoading: agrupa los puntos de
        // a tandas después de agregarse al mapa, y quitarlo a medias lo rompe. Si la
        // casilla se desmarca mientras agrupa, la capa se quita al terminar.

        function registrarCapa(opciones) {
            var c = {
                clave: opciones.clave,
                estado: opciones.estado,       // clave en AppState.layers
                base: !!opciones.base,
                casilla: document.getElementById(opciones.casilla),
                cargar: opciones.cargar,       // () → Promise de los datos, o de null si fallan
                armar: opciones.armar,         // (datos, c) → capa de Leaflet
                capa: null,
                grupo: null,                   // L.GeoJSON con una capa por entidad
                agrupada: false,               // va en markercluster
                carga: null,                   // carga en curso
                armando: false,                // markercluster agrupando
                listo: null,
                finListo: null,
                aviso: null
            };
            capas[c.clave] = c;
            if (c.casilla) {
                c.casilla.addEventListener('click', function() {
                    if (c.casilla.checked) mostrarCapa(c);
                    else ocultarCapa(c);
                });
            }
            return c;
        }

        function casillaMarcada(c) {
            return !c.casilla || c.casilla.checked;
        }

        // Dibuja la capa (la carga y la arma si hace falta). La promesa da la capa
        // cuando está dibujada y lista, o null si no quedó dibujada.
        function mostrarCapa(c) {
            if (c.capa) return dibujarCapa(c);
            if (!c.carga) {
                c.carga = Promise.resolve()
                    .then(c.cargar)
                    .catch(function(err) {
                        console.error('❌ No se pudo cargar la capa ' + c.clave, err);
                        return null;
                    })
                    .then(function(datos) {
                        c.carga = null;
                        avisoDeCarga(c);
                        if (!datos) {
                            if (c.casilla) c.casilla.checked = false;  // el próximo clic reintenta
                        } else if (casillaMarcada(c)) {
                            armarCapa(c, datos);
                        }
                    });
                avisoDeCarga(c);
            }
            return c.carga.then(function() {
                return c.capa ? dibujarCapa(c) : null;
            });
        }

        function armarCapa(c, datos) {
            try {
                c.capa = c.armar(datos, c);
            } catch (err) {
                console.error('❌ No se pudo armar la capa ' + c.clave, err);
                c.capa = null;
                if (c.casilla) c.casilla.checked = false;
                return;
            }
            if (!c.grupo) c.grupo = c.capa;
            AppState.layers[c.estado] = c.capa;
        }

        function dibujarCapa(c) {
            if (!casillaMarcada(c)) return Promise.resolve(null);
            if (!map.hasLayer(c.capa)) {
                if (c.agrupada) {
                    c.armando = true;
                    c.listo = new Promise(function(resolver) { c.finListo = resolver; });
                }
                map.addLayer(c.capa);
            }
            var espera = c.armando ? c.listo : Promise.resolve();
            return espera.then(function() {
                return map.hasLayer(c.capa) ? c.capa : null;
            });
        }

        function ocultarCapa(c) {
            if (c.capa && !c.armando && map.hasLayer(c.capa)) map.removeLayer(c.capa);
        }

        // chunkProgress de markercluster: al terminar la última tanda. markercluster
        // sigue usando el mapa al volver de esta llamada, así que se termina después.
        function tandaAgrupada(c, hechos, total) {
            if (hechos < total) return;
            Promise.resolve().then(function() {
                if (!c.armando) return;
                c.armando = false;
                if (!casillaMarcada(c) && map.hasLayer(c.capa)) map.removeLayer(c.capa);
                var fin = c.finListo;
                c.finListo = null;
                if (fin) fin();
            });
        }

        function agrupar(c, grupo, opciones) {
            opciones.chunkedLoading = true;
            opciones.chunkProgress = function(hechos, total) { tandaAgrupada(c, hechos, total); };
            var cluster = L.markerClusterGroup(opciones);
            cluster.addLayer(grupo);
            c.grupo = grupo;
            c.agrupada = true;
            return cluster;
        }

        // "⏳ Cargando…" junto a la casilla mientras la capa carga.
        function avisoDeCarga(c) {
            if (c.carga && !c.aviso && c.casilla && c.casilla.parentNode) {
                var aviso = document.createElement('span');
                aviso.className = 'capa-cargando';
                aviso.setAttribute('role', 'status');
                aviso.textContent = ' ⏳ Cargando…';
                aviso.style.cssText = 'margin-left:4px;font-size:11px;font-style:italic;color:#555;white-space:nowrap;';
                c.casilla.parentNode.appendChild(aviso);
                c.aviso = aviso;
            } else if (!c.carga && c.aviso) {
                if (c.aviso.parentNode) c.aviso.parentNode.removeChild(c.aviso);
                c.aviso = null;
            }
            if (c.base && actualizarBotonCapasBase) actualizarBotonCapasBase();
        }

        function algunaCapaBaseCargando() {
            for (var clave in capas) {
                if (capas[clave].base && capas[clave].carga) return true;
            }
            return false;
        }

        // ============================================
        // POPUPS: se arman al abrirse
        // ============================================
        // bindPopup recibe una función: Leaflet la llama con la capa de la entidad al
        // abrir el popup. Así no se arma el HTML de miles de entidades al crear la capa.
        function popupCon(contenido) {
            return function(capa) { return contenido(capa.feature.properties); };
        }
        var popupFaja = popupCon(contenidoPopupFaja);
        var popupHito = popupCon(contenidoPopupHito);
        var popupUso = popupCon(contenidoPopupUso);
        var popupRada = popupCon(contenidoPopupRada);
        var popupGenerico = popupCon(contenidoPopupGenerico);

        // ============================================
        // CAPAS PRINCIPALES
        // ============================================

        function armarFaja(datos) {
            return L.geoJson(datos, {
                style: fajaStyle,
                onEachFeature: function(feature, layer) { layer.bindPopup(popupFaja); }
            });
        }

        function armarHitos(datos, c) {
            var hitos = L.geoJson(datos, {
                pointToLayer: function(feature, latlng) {
                    return L.circleMarker(latlng, pointStyle);
                },
                onEachFeature: function(feature, layer) {
                    layer.bindPopup(popupHito);
                    // Nombre fijo arriba del punto (campo "hito"); solo se ve de cerca.
                    var nombre = feature.properties && feature.properties.hito;
                    if (nombre) {
                        layer.bindTooltip(sanitize(String(nombre)), {
                            permanent: true,
                            direction: 'top',
                            offset: [0, -7],
                            className: 'hito-label'
                        });
                    }
                }
            });
            return agrupar(c, hitos, {
                maxClusterRadius: 50, spiderfyOnMaxZoom: true,
                showCoverageOnHover: false, zoomToBoundsOnClick: true
            });
        }

        function armarUso(datos) {
            return L.geoJson(datos, {
                style: usoTempStyle,
                onEachFeature: function(feature, layer) { layer.bindPopup(popupUso); }
            });
        }

        // Cada punto usa el ícono compartido de su uso (js/iconos-rada.js). El uso va
        // escrito debajo, con la clase de los nombres de los hitos: se ve desde el zoom 15.
        function armarRada(datos, c) {
            console.log('Creando RADA con', datos.features.length, 'puntos');
            var puntos = L.geoJson(datos, {
                pointToLayer: function(feature, latlng) {
                    return L.marker(latlng, { icon: iconoRada(feature.properties && feature.properties.uso) });
                },
                onEachFeature: function(feature, layer) {
                    layer.bindPopup(popupRada);
                    layer.bindTooltip(etiquetaUsoRada(feature.properties && feature.properties.uso), {
                        permanent: true,
                        direction: 'bottom',
                        offset: [0, 9],
                        className: 'hito-label rada-etiqueta'
                    });
                }
            });
            return agrupar(c, puntos, { maxClusterRadius: 50 });
        }

        function registrarPrincipal(clave, armar) {
            var p = CAPAS_PRINCIPALES[clave];
            registrarCapa({
                clave: clave,
                estado: clave,
                casilla: p.casilla,
                cargar: function() { return cargarDatosPrincipales(p.nombre, p.varname); },
                armar: armar
            });
        }

        // ============================================
        // CAPAS BASE
        // ============================================

        function registrarBase(b) {
            registrarCapa({
                clave: b.clave,
                estado: 'base_' + b.clave,
                base: true,
                casilla: b.id,
                cargar: function() {
                    return cargarDatosBase(b.clave).catch(function() {
                        alert('No se pudo cargar la capa ' + b.label + '. Revisa tu conexión e intenta de nuevo.');
                        return null;
                    });
                },
                armar: function(datos) {
                    return L.geoJson(datos, {
                        style: baseStyles[b.clave],
                        onEachFeature: function(feature, layer) { layer.bindPopup(popupGenerico); }
                    });
                }
            });
        }

        // ============================================
        // CHECKBOX WIRING
        // ============================================
        registrarPrincipal('faja', armarFaja);
        registrarPrincipal('hito', armarHitos);
        registrarPrincipal('uso', armarUso);
        registrarPrincipal('rada', armarRada);
        CAPAS_BASE.forEach(registrarBase);

        // ============================================
        // PARA LA BÚSQUEDA (js/search.js)
        // ============================================

        // Marca la casilla de la capa y la dibuja. La promesa da la capa, o null.
        function activarCapa(clave) {
            var c = capas[clave];
            if (!c) return Promise.resolve(null);
            if (c.casilla) c.casilla.checked = true;
            return mostrarCapa(c);
        }

        // Zoom al que la búsqueda acerca el mapa a un hito: se ve su nombre.
        var ZOOM_HITO_BUSCADO = 18;

        // Prende la capa, encuadra la entidad `feature` de sus datos y abre su popup.
        // La promesa da true si la mostró.
        function mostrarEntidad(clave, feature) {
            var c = capas[clave];
            if (!c || !feature) return Promise.resolve(false);
            return activarCapa(clave).then(function(capa) {
                var entidad = null;
                if (capa) {
                    c.grupo.eachLayer(function(l) {
                        if (!entidad && l.feature === feature) entidad = l;
                    });
                }
                if (!entidad) return false;
                if (c.agrupada && entidad.options.icon) {
                    // Marcador con ícono (RADA): markercluster lo muestra, con zoom o spiderfy.
                    capa.zoomToShowLayer(entidad, function() { entidad.openPopup(); });
                    return true;
                }
                if (c.agrupada) {
                    // Círculo (hito): zoomToShowLayer de markercluster 1.1 solo sirve con
                    // íconos. Se acerca el mapa al punto y se abre su popup ahí, aunque el
                    // punto siga dentro de un grupo.
                    var punto = entidad.getLatLng();
                    map.once('moveend', function() { map.openPopup(entidad.getPopup(), punto); });
                    map.setView(punto, Math.max(map.getZoom(), ZOOM_HITO_BUSCADO));
                    return true;
                }
                var limites = entidad.getBounds ? entidad.getBounds() : null;
                if (limites && limites.isValid()) {
                    map.once('moveend', function() { entidad.openPopup(); });
                    map.fitBounds(limites, { padding: [50, 50] });
                } else {
                    if (entidad.getLatLng) map.setView(entidad.getLatLng(), 15);
                    entidad.openPopup();
                }
                return true;
            });
        }

        window.CapasMapa = {
            activar: activarCapa,
            mostrarEntidad: mostrarEntidad,
            // Datos de una capa base para buscar, o null si no cargan (sin aviso).
            datosBase: function(clave) {
                return cargarDatosBase(clave).catch(function() { return null; });
            }
        };

        cerrarPanelTrasIrYMedir();

        // "Ir" y "Medir" (js/coordenadas.js y js/medir.js) cierran el panel de controles
        // para que se vea el mapa. "Ir" lo cierra solo si llegó al punto, es decir si
        // coordenadas.js agregó su marcador al mapa durante el clic; si mostró un error,
        // el panel queda abierto para corregir los valores. Los listeners de esos
        // archivos se registran antes (DOMContentLoaded), así que corren primero.
        function cerrarPanelTrasIrYMedir() {
            var capasAgregadas = 0;
            var antesDelClic = 0;
            map.on('layeradd', function() { capasAgregadas++; });
            document.addEventListener('click', function(e) {
                var objetivo = e.target;
                if (objetivo && objetivo.closest && objetivo.closest('#btn-ir-coordenada')) antesDelClic = capasAgregadas;
            }, true);
            var ir = document.getElementById('btn-ir-coordenada');
            if (ir) {
                ir.addEventListener('click', function() {
                    if (capasAgregadas > antesDelClic) window.cerrarPanelControles();
                });
            }
            var medir = document.getElementById('btn-medir');
            if (medir) {
                medir.addEventListener('click', function() { window.cerrarPanelControles(); });
            }
        }

        console.log('Visor ANA inicializado');
    }

    // === PANEL DE CONTROLES (MÓVIL) ===
    // En el celular el panel es una ventana sobre el mapa: estas clases lo abren y lo
    // cierran (css/celular.css); en la computadora no cambian nada. El aria-expanded
    // del botón lo sincroniza index.html al cambiar las clases.
    function ponerPanelControles(abierto) {
        var ctrl = document.getElementById('controls');
        if (!ctrl) return;
        ctrl.classList.toggle('controls-expanded', abierto);
        ctrl.classList.toggle('controls-collapsed', !abierto);
    }

    window.toggleControls = function() {
        var ctrl = document.getElementById('controls');
        if (!ctrl) return;
        ponerPanelControles(ctrl.classList.contains('controls-collapsed'));
    };

    // Cierra el panel (Buscar, Ir y Medir lo usan para dejar ver el mapa).
    window.cerrarPanelControles = function() {
        ponerPanelControles(false);
    };

    // === INICIALIZAR AL CARGAR ===
    window.addEventListener('load', function () {
        initMap();
        initSearch();
        initGPSButton();
    });

}(window));

// ============================================
// HTML DE POPUPS E ÍCONOS, Y ENLACES A PDF
// ============================================
// Funciones globales (fuera del IIFE) para poder probarlas en node. Todo dato de
// las capas que va al HTML pasa por sanitize(), y ninguna URL va dentro de código
// JavaScript (onclick): los enlaces llevan sus URLs en atributos.

// Nombres de PDF que se enlazan: letras y números de cualquier alfabeto, "_", ".",
// "-", espacio, "°" y "º" (hay datos como "RD N° 0342-2018-ANA-AAA-MDD"). Quedan
// fuera < > " ' = ( ) & ; / \ y el resto: esos nombres se muestran como texto, sin enlace.
var ARCHIVO_PDF_VALIDO = /^[\p{L}\p{N}_.\- °º]+$/u;

var URL_PDF_ANA = 'https://www.ana.gob.pe/sites/default/files/normatividad/files/';
var URL_PDF_RADA = 'https://filedarh.ana.gob.pe/dir_rada/';
var URL_PDF_RADA_RESPALDO = 'https://snirh.ana.gob.pe/MIDARH/output/Resolucion/';

// Nombre del PDF con extensión .pdf, o null si el nombre no es válido.
function nombreArchivoPdf(archivo) {
    var nombre = String(archivo);
    if (!ARCHIVO_PDF_VALIDO.test(nombre)) return null;
    return /\.pdf$/i.test(nombre) ? nombre : nombre + '.pdf';
}

// Línea "Archivo:" de los popups de faja, hitos y uso temporal (PDF en ana.gob.pe).
function lineaArchivoAna(archivo) {
    if (!archivo) return '';
    var nombre = nombreArchivoPdf(archivo);
    if (!nombre) return '<b>Archivo:</b> ' + sanitize(archivo);
    var url = URL_PDF_ANA + encodeURIComponent(nombre);
    return '<b>Archivo:</b> <a target="_blank" rel="noopener noreferrer" href="' + sanitize(url) + '">📄 Ver PDF</a>';
}

// Línea "Archivo:" del popup RADA. El PDF está en filedarh, en la carpeta del
// prefijo del nombre, o si no en snirh: abrirPDF elige al tocar el enlace.
function lineaArchivoRada(archivo) {
    if (!archivo) return '';
    var nombre = nombreArchivoPdf(archivo);
    if (!nombre) return '<b>Archivo:</b> ' + sanitize(archivo) + '<br/>';
    var prefijo = String(archivo).split('-')[0];
    var url = URL_PDF_RADA + encodeURIComponent(prefijo) + '/' + encodeURIComponent(nombre);
    var respaldo = URL_PDF_RADA_RESPALDO + encodeURIComponent(nombre);
    return '<b>Archivo:</b> <a href="' + sanitize(url) + '" target="_blank" rel="noopener noreferrer"' +
        ' data-pdf-respaldo="' + sanitize(respaldo) + '" style="color:#0066cc;text-decoration:underline;">📄 Ver PDF</a><br/>';
}

// Texto del uso de RADA (en mayúsculas, escapado). Debajo del ícono en el mapa.
function etiquetaUsoRada(uso) {
    return sanitize(String(uso || 'OTROS USOS').toUpperCase());
}

// HTML del ícono RADA con su uso debajo, como lo armaba el visor antes de los íconos
// compartidos. El uso solo sirve para elegir el ícono; en el texto va escapado.
function htmlIconoRada(uso) {
    var clave = String(uso || 'OTROS USOS').toUpperCase();
    var svg = iconosRADA[clave] || iconosRADA['OTROS USOS'];
    return '<div style="text-align:center;line-height:1;">' +
        '<div style="width:28px;height:28px;">' + svg + '</div>' +
        '<div style="font-size:9px;font-weight:bold;color:#333;text-shadow:0 0 2px #fff,0 0 2px #fff;margin-top:1px;max-width:70px;word-wrap:break-word;line-height:1.1;">' + etiquetaUsoRada(uso) + '</div></div>';
}

// Ícono RADA chico de la leyenda: la imagen del uso, sin SVG en el HTML.
function imagenIconoRada(uso) {
    return '<span style="width:14px;height:14px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;">' +
        '<img src="' + sanitize(urlIconoRada(uso)) + '" alt="" style="width:14px;height:14px;"></span>';
}

// Popup de las capas base: un renglón por campo con valor; nombre y valor escapados.
function contenidoPopupGenerico(p) {
    var content = '';
    for (var key in p) {
        if (p[key] !== null && p[key] !== undefined && p[key] !== '') {
            content += '<b>' + sanitize(key) + ':</b> ' + sanitize(String(p[key])) + '<br/>';
        }
    }
    return content;
}

// Popups de las capas principales, a partir de las propiedades de la entidad. El
// mapa los arma recién al abrirse (bindPopup con función).
function contenidoPopupFaja(p) {
    p = p || {};
    var content = '';
    content += '<b>Clase:</b> ' + sanitize(p.clase_resolucion) + '<br/>';
    content += '<b>Nombre:</b> ' + sanitize(p.nombre_faja_marginal) + '<br/>';
    content += '<b>Nombre Faja:</b> ' + sanitize(p.nombre_faja) + '<br/>';
    content += '<b>Resolución:</b> ' + sanitize(p.numero_resolucion) + '<br/>';
    content += '<b>Fecha:</b> ' + sanitize(p.fecha_resolucion) + '<br/>';
    content += '<b>CUT:</b> ' + sanitize(p.cut) + '<br/>';
    content += '<b>AAA:</b> ' + sanitize(p.aaa) + '<br/>';
    content += '<b>ALA:</b> ' + sanitize(p.ala) + '<br/>';
    content += '<b>Margen:</b> ' + sanitize(p.margen) + '<br/>';
    content += '<b>Departamento:</b> ' + sanitize(p.departamento) + '<br/>';
    content += '<b>Provincia:</b> ' + sanitize(p.provincia) + '<br/>';
    content += '<b>Distrito:</b> ' + sanitize(p.distrito) + '<br/>';
    content += '<b>Sector:</b> ' + sanitize(p.sector) + '<br/>';
    content += '<b>Resumen:</b> ' + sanitize(p.resumen) + '<br/>';
    content += lineaArchivoAna(p.archivo);
    return content;
}

function contenidoPopupHito(p) {
    p = p || {};
    var content = '';
    content += '<b>Clase:</b> ' + sanitize(p.clase_resolucion) + '<br/>';
    content += '<b>Hito:</b> ' + sanitize(p.hito) + '<br/>';
    content += '<b>Resolución:</b> ' + sanitize(p.numero_resolucion) + '<br/>';
    content += '<b>Fecha:</b> ' + sanitize(p.fecha_resolucion) + '<br/>';
    content += '<b>CUT:</b> ' + sanitize(p.cut) + '<br/>';
    content += '<b>AAA:</b> ' + sanitize(p.aaa) + '<br/>';
    content += '<b>ALA:</b> ' + sanitize(p.ala) + '<br/>';
    content += '<b>Margen:</b> ' + sanitize(p.margen) + '<br/>';
    content += '<b>Ancho Faja:</b> ' + sanitize(p.ancho_faja) + '<br/>';
    content += '<b>Tipo:</b> ' + sanitize(p.tipo) + '<br/>';
    content += '<b>Fuente:</b> ' + sanitize(p.nombre_fuente) + '<br/>';
    content += '<b>Este:</b> ' + sanitize(p.este) + '<br/>';
    content += '<b>Norte:</b> ' + sanitize(p.norte) + '<br/>';
    content += '<b>Departamento:</b> ' + sanitize(p.departamento) + '<br/>';
    content += '<b>Provincia:</b> ' + sanitize(p.provincia) + '<br/>';
    content += '<b>Distrito:</b> ' + sanitize(p.distrito) + '<br/>';
    content += '<b>Sector:</b> ' + sanitize(p.sector) + '<br/>';
    content += '<b>Resumen:</b> ' + sanitize(p.resumen) + '<br/>';
    content += lineaArchivoAna(p.archivo);
    return content;
}

// "Documento: DNI 12345678". El número de una persona natural (DNI o RUC 10) se publica
// en null (scripts/lib/actualizacion.js): entonces va solo el tipo, y si tampoco hay tipo,
// el renglón no se muestra.
function lineaDocumentoUso(p) {
    var partes = [p.tipo_documento, p.numero_documento].filter(function(v) {
        return v !== null && v !== undefined && String(v).trim() !== '';
    });
    if (!partes.length) return '';
    return '<b>Documento:</b> ' + partes.map(function(v) { return sanitize(v); }).join(' ') + '<br/>';
}

function contenidoPopupUso(p) {
    p = p || {};
    var content = '';
    content += '<b>Clase:</b> ' + sanitize(p.clase_resolucion) + '<br/>';
    content += '<b>Usuario:</b> ' + sanitize(p.nombre_o_razon_social) + '<br/>';
    content += lineaDocumentoUso(p);
    content += '<b>Resolución:</b> ' + sanitize(p.numero_resolucion) + '<br/>';
    content += '<b>Fecha:</b> ' + sanitize(p.fecha_resolucion) + '<br/>';
    content += '<b>CUT:</b> ' + sanitize(p.cut) + '<br/>';
    content += '<b>AAA:</b> ' + sanitize(p.aaa) + '<br/>';
    content += '<b>ALA:</b> ' + sanitize(p.ala) + '<br/>';
    content += '<b>Tipo:</b> ' + sanitize(p.tipo_aut) + '<br/>';
    content += '<b>Área Total:</b> ' + sanitize(p.area_total) + '<br/>';
    content += '<b>Área Otorgada:</b> ' + sanitize(p.area_otorgada) + '<br/>';
    content += '<b>Bien Asociado:</b> ' + sanitize(p.bien_asociado) + '<br/>';
    content += '<b>Período:</b> ' + sanitize(p.periodo_autorizacion) + '<br/>';
    content += '<b>Fecha Aut:</b> ' + sanitize(p.fecha_autorizacion) + '<br/>';
    content += '<b>Departamento:</b> ' + sanitize(p.departamento) + '<br/>';
    content += '<b>Provincia:</b> ' + sanitize(p.provincia) + '<br/>';
    content += '<b>Distrito:</b> ' + sanitize(p.distrito) + '<br/>';
    content += '<b>Sector:</b> ' + sanitize(p.sector) + '<br/>';
    content += '<b>Resumen:</b> ' + sanitize(p.resumen) + '<br/>';
    content += lineaArchivoAna(p.archivo);
    return content;
}

function contenidoPopupRada(p) {
    p = p || {};
    var content = '<div style="max-width:250px;max-height:200px;overflow:auto;">';
    var campos = [
        ['uso', 'Uso'], ['usuario', 'Usuario'], ['documento', 'Documento'],
        ['resolucion', 'Resolución'], ['fecha', 'Fecha'], ['fuente', 'Fuente'],
        ['lugar_de_uso', 'Lugar de Uso'], ['volumen', 'Volumen (m³)'],
        ['area', 'Área (ha)'], ['ala', 'ALA'], ['aaa', 'AAA'],
        ['departamento', 'Departamento'], ['provincia', 'Provincia'],
        ['distrito', 'Distrito'], ['cur', 'CUR'], ['zona', 'Zona'],
        ['este', 'Este'], ['norte', 'Norte'], ['datum', 'DATUM']
    ];
    campos.forEach(function(item) {
        if (p[item[0]] !== null && p[item[0]] !== undefined && p[item[0]] !== '') {
            content += '<b>' + item[1] + ':</b> ' + sanitize(String(p[item[0]])) + '<br/>';
        }
    });
    content += lineaArchivoRada(p.archivo);
    content += '</div>';
    return content;
}

// Abre el PDF de RADA: el de filedarh si responde, si no el de snirh. Con noopener y
// noreferrer la página abierta no puede tocar el visor ni sabe desde dónde se abrió.
function abrirPDF(e, urlPrimaria, urlFallback) {
    e.preventDefault();
    fetch(urlPrimaria, { method: 'HEAD' })
        .then(function(r) {
            if (r.ok) { window.open(urlPrimaria, '_blank', 'noopener,noreferrer'); }
            else { window.open(urlFallback, '_blank', 'noopener,noreferrer'); }
        })
        .catch(function() { window.open(urlFallback, '_blank', 'noopener,noreferrer'); });
}

// Un solo listener para los enlaces "Ver PDF" de RADA de todos los popups
// (delegación): las URLs se leen de los atributos del enlace tocado.
function clicEnlacePdf(e) {
    var enlace = e.target && e.target.closest ? e.target.closest('a[data-pdf-respaldo]') : null;
    if (!enlace) return;
    abrirPDF(e, enlace.getAttribute('href'), enlace.getAttribute('data-pdf-respaldo'));
}
document.addEventListener('click', clicEnlacePdf);
