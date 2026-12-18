'use strict';

// Pruebas del GPS del visor (js/gps.js) sin navegador: cargan util.js, gps.js y
// descargas.js en un contexto vm con un DOM mínimo, un Leaflet falso y un GPS
// falso, el del navegador o el del plugin de Capacitor que usa la app Android.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const SCRIPTS = ['js/util.js', 'js/gps.js', 'js/descargas.js'];
const INICIO = posicion(-12.59331, -69.18913, 8);
const SEGUNDA = posicion(-12.6, -69.2, 5);

// --- DOM mínimo ---------------------------------------------------------------

class Elemento {
    constructor(doc, etiqueta) {
        this.ownerDocument = doc;
        this.tagName = etiqueta.toUpperCase();
        this.id = '';
        this.className = '';
        this.textContent = '';
        this.style = {};
        this.children = [];
        this.parentNode = null;
        this.onclick = null;
        this.oyentes = [];
        this.html = '';
    }

    get innerHTML() {
        return this.html;
    }

    // Guarda el HTML y crea un hijo por cada etiqueta con id (los botones que arma gps.js).
    set innerHTML(html) {
        this.html = String(html);
        this.children = [];
        for (const m of this.html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)) {
            const hijo = new Elemento(this.ownerDocument, m[1]);
            hijo.id = m[2];
            this.appendChild(hijo);
        }
    }

    appendChild(hijo) {
        hijo.remove();
        hijo.parentNode = this;
        this.children.push(hijo);
        return hijo;
    }

    removeChild(hijo) {
        this.children = this.children.filter((h) => h !== hijo);
        hijo.parentNode = null;
        return hijo;
    }

    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }

    addEventListener(tipo, fn) {
        if (tipo === 'click') this.oyentes.push(fn);
    }

    click() {
        this.ownerDocument.clics.push(this);
        const evento = { type: 'click', target: this };
        if (this.onclick) this.onclick.call(this, evento);
        for (const fn of this.oyentes) fn.call(this, evento);
    }
}

function crearDocumento() {
    const doc = { clics: [] };
    doc.body = new Elemento(doc, 'body');
    doc.createElement = (etiqueta) => new Elemento(doc, etiqueta);
    doc.getElementById = (id) => buscarPorId(doc.body, id);
    return doc;
}

function buscarPorId(el, id) {
    if (el.id === id) return el;
    for (const hijo of el.children) {
        const encontrado = buscarPorId(hijo, id);
        if (encontrado) return encontrado;
    }
    return null;
}

function agregar(padre, doc, etiqueta, id, texto = '') {
    const el = doc.createElement(etiqueta);
    el.id = id;
    el.textContent = texto;
    return padre.appendChild(el);
}

// --- Leaflet y mapa falsos ------------------------------------------------------

function crearLeaflet(doc) {
    const capa = (tipo, extra) => Object.assign({ tipo, addTo(mapa) { mapa.addLayer(this); return this; } }, extra);
    return {
        polyline: (latlngs) => capa('polyline', { latlngs, setLatLngs(ll) { this.latlngs = ll.slice(); } }),
        marker: (latlng) => capa('marker', {
            latlng,
            setLatLng(ll) { this.latlng = ll; },
            getLatLng() { return this.latlng; },
            bindPopup(html) { this.popup = html; return this; },
            openPopup() { return this; },
            setPopupContent(html) { this.popup = html; },
        }),
        divIcon: (opciones) => opciones,
        control: (opciones) => ({ opciones, addTo(mapa) { mapa.addControl(this); return this; } }),
        DomUtil: {
            create(etiqueta, clase) {
                const el = doc.createElement(etiqueta);
                el.className = clase;
                return el;
            },
        },
    };
}

function crearMapa() {
    return {
        capas: [],
        controles: [],
        addLayer(c) { this.capas.push(c); return this; },
        removeLayer(c) { this.capas = this.capas.filter((x) => x !== c); return this; },
        addControl(c) { c.onAdd(this); this.controles.push(c); return this; },
        removeControl(c) { this.controles = this.controles.filter((x) => x !== c); return this; },
        setView() { return this; },
    };
}

// --- Reloj, URL y GPS falsos -----------------------------------------------------

function crearReloj() {
    let siguiente = 0;
    const pendientes = new Map();
    return {
        pendientes,
        setTimeout(fn, ms) {
            siguiente += 1;
            pendientes.set(siguiente, { fn, ms });
            return siguiente;
        },
        clearTimeout(id) {
            pendientes.delete(id);
        },
        // Ejecuta el temporizador pendiente más antiguo y devuelve su demora.
        avanzar() {
            const [id, t] = pendientes.entries().next().value;
            pendientes.delete(id);
            t.fn();
            return t.ms;
        },
    };
}

function crearUrls() {
    const blobs = new Map();
    return {
        blobs,
        URL: {
            createObjectURL(blob) {
                const url = 'blob:prueba/' + (blobs.size + 1);
                blobs.set(url, blob);
                return url;
            },
            revokeObjectURL() {},
        },
    };
}

function posicion(lat, lng, precision) {
    return { coords: { latitude: lat, longitude: lng, accuracy: precision, altitude: null }, timestamp: 0 };
}

function gpsDelNavegador() {
    const g = { pedidos: [], seguimientos: [], detenidos: [] };
    g.getCurrentPosition = (ok, error) => { g.pedidos.push({ ok, error }); };
    g.watchPosition = (ok, error) => {
        const s = { ok, error, id: 100 + g.seguimientos.length };
        g.seguimientos.push(s);
        return s.id;
    };
    g.clearWatch = (id) => { g.detenidos.push(id); };
    return g;
}

// Capacitor tal como lo ve la app: Geolocation.watchPosition devuelve una Promise con el id.
function capacitorFalso({ clearWatchFalla = false } = {}) {
    const geo = { pedidos: [], seguimientos: [], detenidos: [] };
    geo.getCurrentPosition = () => new Promise((ok, error) => { geo.pedidos.push({ ok, error }); });
    geo.watchPosition = (opciones, callback) => {
        const s = { callback };
        s.id = new Promise((resolver, rechazar) => { s.resolver = resolver; s.rechazar = rechazar; });
        geo.seguimientos.push(s);
        return s.id;
    };
    geo.clearWatch = ({ id }) => {
        geo.detenidos.push(id);
        return clearWatchFalla ? Promise.reject(new Error('WatchId not found.')) : Promise.resolve();
    };
    const cap = { geo, escritos: [], compartidos: [] };
    cap.isNativePlatform = () => true;
    cap.Plugins = {
        Geolocation: geo,
        Filesystem: {
            rmdir() {
                return Promise.resolve();
            },
            writeFile(opciones) {
                cap.escritos.push(opciones);
                return Promise.resolve({ uri: 'file:///data/user/0/pe.ana.visor/cache/' + opciones.path });
            },
        },
        Share: {
            share(opciones) {
                cap.compartidos.push(opciones);
                return Promise.resolve({ activityType: '' });
            },
        },
    };
    return cap;
}

function errorCapacitor(code, message) {
    return Object.assign(new Error(message), { code });
}

const esperar = () => new Promise((resolver) => setImmediate(resolver));

async function hasta(condicion) {
    for (let i = 0; i < 50 && !condicion(); i++) await esperar();
}

// Carga los scripts como en index.html (util.js, gps.js, descargas.js) y conecta el botón GPS.
function crearEntorno({ capacitor = null, confirmar = () => true } = {}) {
    const doc = crearDocumento();
    agregar(doc.body, doc, 'div', 'controls');
    const caja = agregar(doc.body, doc, 'div', 'gps-box');
    agregar(caja, doc, 'button', 'btn-gps', '📍 GPS');
    agregar(caja, doc, 'button', 'btn-export-gps', '📤 Exportar Ruta');

    const reloj = crearReloj();
    const urls = crearUrls();
    const geo = capacitor ? null : gpsDelNavegador();
    const alertas = [];
    const preguntas = [];
    const s = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        document: doc,
        navigator: { userAgent: 'node', geolocation: geo || undefined },
        alert: (m) => { alertas.push(String(m)); },
        confirm: (m) => { preguntas.push(String(m)); return confirmar(); },
        setTimeout: reloj.setTimeout,
        clearTimeout: reloj.clearTimeout,
        Blob,
        btoa,
        URL: urls.URL,
    };
    s.window = s;
    if (capacitor) s.Capacitor = capacitor;
    s.L = crearLeaflet(doc);
    vm.createContext(s);
    for (const archivo of SCRIPTS) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), s, { filename: archivo });
    }
    const mapa = crearMapa();
    s.AppState.map = mapa;
    s.initGPSButton();
    return { s, doc, mapa, reloj, urls, geo, alertas, preguntas, gs: s.AppState.gps, boton: doc.getElementById('btn-gps') };
}

function indicador(e) {
    return e.mapa.controles.map((c) => c._div.innerHTML).join(' | ');
}

// Toca GPS y acepta la posición inicial en el navegador.
async function iniciarWeb(e) {
    e.boton.click();
    e.geo.pedidos[e.geo.pedidos.length - 1].ok(INICIO);
    await esperar();
}

// --- Pruebas ------------------------------------------------------------------------

test('GPS web: un toque inicia el seguimiento y otro lo detiene (como antes)', async () => {
    const e = crearEntorno();
    e.boton.click();
    assert.equal(e.boton.textContent, '⏳ Buscando...');
    assert.match(indicador(e), /Buscando GPS/);
    assert.equal(e.geo.pedidos.length, 1);

    e.geo.pedidos[0].ok(INICIO);
    await esperar();
    assert.equal(e.preguntas.length, 1);
    assert.match(e.preguntas[0], /¿Estás en esta posición\?/);
    assert.equal(e.boton.textContent, '📍 GPS ACTIVO');
    assert.match(indicador(e), /GPS ACTIVO/);
    assert.equal(e.geo.seguimientos.length, 1);
    assert.equal(e.gs.watchId, 100);
    assert.equal(e.gs.active, true);

    e.geo.seguimientos[0].ok(SEGUNDA);
    assert.equal(e.gs.trackCoords.length, 2);
    assert.match(indicador(e), /Puntos: 2/);

    e.boton.click();
    assert.deepEqual(e.geo.detenidos, [100]);
    assert.equal(e.gs.watchId, null);
    assert.equal(e.gs.active, false);
    assert.equal(e.mapa.controles.length, 0);
    assert.equal(e.boton.textContent, '📍 GPS');
    assert.ok(e.doc.getElementById('gps-export-btns'), 'aparecen los botones para exportar el recorrido');
    assert.deepEqual(e.alertas, []);
});

test('GPS en la app: detener usa el id que entrega la Promise de watchPosition', async () => {
    const cap = capacitorFalso();
    const e = crearEntorno({ capacitor: cap });
    e.boton.click();
    cap.geo.pedidos[0].ok(INICIO);
    await esperar();
    assert.equal(cap.geo.seguimientos.length, 1);

    cap.geo.seguimientos[0].resolver('cb-7');
    await esperar();
    assert.equal(e.gs.watchId, 'cb-7', 'se guarda el id resuelto, no la Promise');

    e.boton.click();
    await esperar();
    assert.deepEqual(cap.geo.detenidos, ['cb-7']);
    assert.equal(e.gs.watchId, null);
    assert.equal(e.boton.textContent, '📍 GPS');
    assert.equal(e.mapa.controles.length, 0);
});

test('GPS en la app: detener antes de que llegue el id igual corta el seguimiento, aunque clearWatch falle', async () => {
    const rechazos = [];
    const anotar = (motivo) => rechazos.push(motivo);
    process.on('unhandledRejection', anotar);
    try {
        const cap = capacitorFalso({ clearWatchFalla: true });
        const e = crearEntorno({ capacitor: cap });
        e.boton.click();
        cap.geo.pedidos[0].ok(INICIO);
        await esperar();

        e.boton.click();
        assert.equal(e.boton.textContent, '📍 GPS');
        assert.equal(e.gs.active, false);

        cap.geo.seguimientos[0].resolver('cb-9');
        await hasta(() => cap.geo.detenidos.length > 0);
        await esperar();
        assert.deepEqual(cap.geo.detenidos, ['cb-9']);

        // Una posición que llega tarde no se suma al recorrido ya detenido.
        cap.geo.seguimientos[0].callback(SEGUNDA, null);
        assert.equal(e.gs.trackCoords.length, 1);
    } finally {
        process.off('unhandledRejection', anotar);
    }
    assert.deepEqual(rechazos, [], 'el fallo de clearWatch queda atrapado');
});

test('GPS en la app: si la Promise de watchPosition falla, se detiene, avisa y se puede volver a empezar', async () => {
    const rechazos = [];
    const anotar = (motivo) => rechazos.push(motivo);
    process.on('unhandledRejection', anotar);
    try {
        const cap = capacitorFalso();
        const e = crearEntorno({ capacitor: cap });
        e.boton.click();
        cap.geo.pedidos[0].ok(INICIO);
        await esperar();
        assert.equal(e.gs.active, true);

        cap.geo.seguimientos[0].rechazar(errorCapacitor('OS-PLUG-GLOC-0003', 'Location permission request was denied.'));
        await hasta(() => e.alertas.length > 0);
        await esperar();
        assert.deepEqual(e.alertas, ['❌ Error GPS: Permiso denegado. Activa en: Ajustes → Permisos → Ubicación']);
        assert.equal(e.gs.watchId, null);
        assert.equal(e.gs.active, false);
        assert.equal(e.boton.textContent, '📍 GPS');
        assert.equal(e.mapa.controles.length, 0, 'se quita el indicador de precisión');
        assert.deepEqual(cap.geo.detenidos, [], 'no hay un id que detener');

        // Una posición que llega tarde no se suma al recorrido.
        cap.geo.seguimientos[0].callback(SEGUNDA, null);
        assert.equal(e.gs.trackCoords.length, 1);

        // El siguiente toque vuelve a buscar.
        e.boton.click();
        assert.equal(cap.geo.pedidos.length, 2);
        assert.equal(e.boton.textContent, '⏳ Buscando...');

        // Si el usuario ya lo había detenido, el fallo no muestra nada.
        const cap2 = capacitorFalso();
        const e2 = crearEntorno({ capacitor: cap2 });
        e2.boton.click();
        cap2.geo.pedidos[0].ok(INICIO);
        await esperar();
        e2.boton.click();
        cap2.geo.seguimientos[0].rechazar(errorCapacitor('OS-PLUG-GLOC-0010', 'Could not obtain location in time.'));
        await esperar();
        await esperar();
        assert.deepEqual(e2.alertas, []);
        assert.equal(e2.boton.textContent, '📍 GPS');
    } finally {
        process.off('unhandledRejection', anotar);
    }
    assert.deepEqual(rechazos, [], 'el fallo de watchPosition queda atrapado');
});

test('GPS en la app: reconoce los códigos de error de Capacitor y quita el aviso "Buscando GPS"', async () => {
    const casos = [
        ['OS-PLUG-GLOC-0003', 'Location permission request was denied.', '❌ Error GPS: Permiso denegado. Activa en: Ajustes → Permisos → Ubicación'],
        ['OS-PLUG-GLOC-0007', 'Location services are not enabled.', '❌ Error GPS: GPS desactivado. Actívalo en ajustes.'],
        ['OS-PLUG-GLOC-0010', 'Could not obtain location in time. Try with a higher timeout.', '❌ Error GPS: Timeout. Intenta afuera y espera.'],
    ];
    for (const [codigo, mensaje, alerta] of casos) {
        const cap = capacitorFalso();
        const e = crearEntorno({ capacitor: cap });
        e.boton.click();
        cap.geo.pedidos[0].error(errorCapacitor(codigo, mensaje));
        await esperar();
        assert.deepEqual(e.alertas, [alerta], codigo);
        assert.equal(e.mapa.controles.length, 0, codigo + ': se quita el aviso "Buscando GPS"');
        assert.equal(e.boton.textContent, '📍 GPS', codigo);

        // El siguiente toque vuelve a buscar (no queda trabado en "buscando").
        e.boton.click();
        assert.equal(cap.geo.pedidos.length, 2, codigo);
    }
});

test('GPS web: los códigos numéricos del navegador dan los mismos mensajes (como antes)', async () => {
    const casos = [
        [1, '❌ Error GPS: Permiso denegado. Activa en: Ajustes → Permisos → Ubicación'],
        [2, '❌ Error GPS: GPS desactivado. Actívalo en ajustes.'],
        [3, '❌ Error GPS: Timeout. Intenta afuera y espera.'],
    ];
    for (const [codigo, alerta] of casos) {
        const e = crearEntorno();
        e.boton.click();
        e.geo.pedidos[0].error({ code: codigo, message: 'error ' + codigo });
        await esperar();
        assert.deepEqual(e.alertas, [alerta]);
        assert.equal(e.boton.textContent, '📍 GPS');
    }
});

test('GPS: responder "No" reintenta cada 2 s hasta 5 veces y luego se detiene, sin bucle', async () => {
    const e = crearEntorno({ confirmar: () => false });
    e.boton.click();
    for (let i = 0; i < 6; i++) {
        assert.equal(e.geo.pedidos.length, i + 1);
        e.geo.pedidos[i].ok(INICIO);
        await esperar();
        if (i < 5) {
            assert.equal(e.reloj.pendientes.size, 1, 'reintento ' + (i + 1));
            assert.equal(e.reloj.avanzar(), 2000);
        }
    }
    assert.equal(e.preguntas.length, 6);
    assert.equal(e.reloj.pendientes.size, 0, 'no queda otro reintento programado');
    assert.deepEqual(e.alertas, ['No se pudo obtener tu ubicación. Intenta de nuevo.']);
    assert.equal(e.boton.textContent, '📍 GPS');
    assert.equal(e.mapa.controles.length, 0);

    // Solo un toque del usuario reinicia los contadores.
    e.boton.click();
    assert.equal(e.geo.pedidos.length, 7);
    e.geo.pedidos[6].ok(INICIO);
    await esperar();
    assert.equal(e.reloj.pendientes.size, 1, 'el toque nuevo vuelve a permitir reintentos');
});

test('GPS: un segundo toque mientras busca cancela la búsqueda', async () => {
    const e = crearEntorno({ confirmar: () => false });

    // Mientras espera la posición: la que llega después se ignora.
    e.boton.click();
    e.boton.click();
    assert.equal(e.boton.textContent, '📍 GPS');
    assert.equal(e.mapa.controles.length, 0);
    e.geo.pedidos[0].ok(INICIO);
    await esperar();
    assert.equal(e.preguntas.length, 0);
    assert.equal(e.geo.pedidos.length, 1);

    // Durante la espera de 2 s después de un "No": se cancela el reintento.
    e.boton.click();
    e.geo.pedidos[1].ok(INICIO);
    await esperar();
    assert.equal(e.reloj.pendientes.size, 1);
    e.boton.click();
    assert.equal(e.reloj.pendientes.size, 0, 'se cancela el reintento programado');
    assert.equal(e.boton.textContent, '📍 GPS');
    assert.equal(e.mapa.controles.length, 0);
    assert.equal(e.geo.pedidos.length, 2);
    assert.deepEqual(e.alertas, []);
});

test('GPS: cada posición buena reinicia la cuenta de errores; 10 errores seguidos lo detienen', async () => {
    const e = crearEntorno();
    await iniciarWeb(e);
    const seguimiento = e.geo.seguimientos[0];
    const fallar = () => seguimiento.error({ code: 3, message: 'Timeout expired' });

    for (let i = 0; i < 9; i++) fallar();
    seguimiento.ok(SEGUNDA);
    assert.equal(e.gs.reintentos, 0);
    for (let i = 0; i < 9; i++) fallar();
    assert.deepEqual(e.alertas, []);
    assert.equal(e.gs.active, true);

    fallar();
    assert.deepEqual(e.alertas, ['⚠️ GPS perdió señal']);
    assert.deepEqual(e.geo.detenidos, [seguimiento.id]);
    assert.equal(e.gs.watchId, null);
    assert.equal(e.gs.active, false);
    assert.equal(e.mapa.controles.length, 0);
    assert.equal(e.boton.textContent, '📍 GPS');
});

test('GPS: el botón usa colores con buen contraste: naranja con texto negro, azul y verde', async () => {
    const colores = (e) => [e.boton.style.background, e.boton.style.color];
    const e = crearEntorno();
    e.boton.click();
    assert.deepEqual(colores(e), ['#FF9800', '#000'], 'buscando');
    e.geo.pedidos[0].ok(INICIO);
    await esperar();
    assert.deepEqual(colores(e), ['#1565C0', ''], 'activo (texto blanco del CSS)');
    e.boton.click();
    assert.deepEqual(colores(e), ['#2E7D32', ''], 'detenido');

    // Cancelar la búsqueda también vuelve al verde con texto blanco.
    e.boton.click();
    assert.deepEqual(colores(e), ['#FF9800', '#000']);
    e.boton.click();
    assert.deepEqual(colores(e), ['#2E7D32', '']);
});

test('GPS: el botón sigue cambiando de estado: buscando, activo y listo (como antes)', async () => {
    const estado = (e) => [e.boton.textContent, e.boton.style.background];
    const e = crearEntorno();
    e.boton.click();
    const buscando = estado(e);
    e.geo.pedidos[0].ok(INICIO);
    await esperar();
    const activo = estado(e);
    e.boton.click();
    const listo = estado(e);
    assert.deepEqual([buscando[0], activo[0], listo[0]], ['⏳ Buscando...', '📍 GPS ACTIVO', '📍 GPS']);
    assert.equal(new Set([buscando[1], activo[1], listo[1]]).size, 3, 'cada estado tiene su color');
});

test('GPS: si el mapa todavía no existe, avisa y no se rompe', () => {
    const e = crearEntorno();
    e.s.AppState.map = null;
    e.boton.click();
    assert.deepEqual(e.alertas, ['El mapa todavía se está cargando. Espera unos segundos y vuelve a tocar GPS.']);
    assert.equal(e.geo.pedidos.length, 0);
    assert.equal(e.boton.textContent, '📍 GPS');
});

test('GPS: sin el indicador de precisión en pantalla, el seguimiento sigue sin errores', async () => {
    const e = crearEntorno();
    e.boton.click();
    e.mapa.removeControl(e.gs.precisionIndicator);
    e.gs.precisionIndicator = null;
    e.geo.pedidos[0].ok(INICIO);
    await esperar();
    assert.deepEqual(e.alertas, []);
    assert.equal(e.gs.active, true);

    e.geo.seguimientos[0].ok(SEGUNDA);
    assert.equal(e.gs.trackCoords.length, 2);
});

test('GPS web: exportar la ruta sigue descargando con el enlace blob (como antes)', async () => {
    const e = crearEntorno();
    await iniciarWeb(e);
    e.geo.seguimientos[0].ok(SEGUNDA);

    e.doc.getElementById('btn-export-gps').click();
    const enlace = e.doc.clics.find((el) => el.tagName === 'A');
    assert.ok(enlace, 'se hace clic en un enlace de descarga');
    assert.match(enlace.download, /^track_gps_\d+\.geojson$/);
    const blob = e.urls.blobs.get(enlace.href);
    assert.equal(blob.type, 'application/json');
    const geojson = JSON.parse(await blob.text());
    assert.deepEqual(geojson.features[0].geometry.coordinates, [[-69.18913, -12.59331], [-69.2, -12.6]]);
});

test('GPS en la app: exportar la ruta guarda el archivo y abre Compartir', async () => {
    const cap = capacitorFalso();
    const e = crearEntorno({ capacitor: cap });
    e.boton.click();
    cap.geo.pedidos[0].ok(INICIO);
    await esperar();
    cap.geo.seguimientos[0].resolver('cb-1');
    cap.geo.seguimientos[0].callback(SEGUNDA, null);
    await esperar();

    e.doc.getElementById('btn-export-gps').click();
    await hasta(() => cap.compartidos.length === 1);
    assert.equal(cap.escritos.length, 1);
    const escrito = cap.escritos[0];
    assert.match(escrito.path, /^compartir\/track_gps_\d+\.geojson$/);
    assert.equal(escrito.directory, 'CACHE');
    assert.equal(escrito.encoding, 'utf8');
    assert.deepEqual(JSON.parse(escrito.data).features[0].geometry.coordinates, [[-69.18913, -12.59331], [-69.2, -12.6]]);
    assert.deepEqual(Array.from(cap.compartidos[0].files), ['file:///data/user/0/pe.ana.visor/cache/' + escrito.path]);
    assert.equal(e.urls.blobs.size, 0, 'en la app no se usa el enlace blob');

    // Al detener aparecen GPX, GeoJSON y TXT: también guardan y comparten.
    e.boton.click();
    for (const id of ['btn-gps-gpx', 'btn-gps-geojson', 'btn-gps-txt']) e.doc.getElementById(id).click();
    await hasta(() => cap.compartidos.length === 4);
    assert.deepEqual(cap.escritos.slice(1).map((w) => w.path.split('.').pop()), ['gpx', 'geojson', 'csv']);
    assert.match(cap.escritos[1].data, /<trkpt lat="-12\.6" lon="-69\.2"><\/trkpt>/);
    assert.equal(cap.compartidos.length, 4);
    assert.equal(e.urls.blobs.size, 0);
    assert.deepEqual(e.alertas, []);
});
