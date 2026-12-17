'use strict';

// Pruebas del cargador de capas del visor (js/cargar-datos.js) sin navegador:
// cargan util.js y cargar-datos.js en un contexto vm con un DOM mínimo y un fetch
// falso. Una capa que "falla" no responde ni desde GitHub ni desde el archivo local.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { punto, coleccion } = require('./ayudantes');

const RAIZ = path.join(__dirname, '..', '..');
const GITHUB = 'https://raw.githubusercontent.com/alexjuvenalh/visor-aaamdd/master/';
const PRINCIPALES = { faja_poligono: 3, faja_hito: 5, uso_temporal: 2, rada_por_fuente: 4 };
const ARCHIVO = { faja_poligono: 'faja_poligono', faja_hito: 'faja_hito', uso_temporal: 'uso_temporal', rada_por_fuente: 'rada_fuente' };

// --- DOM mínimo ---------------------------------------------------------------

class Elemento {
    constructor(doc, etiqueta) {
        this.ownerDocument = doc;
        this.tagName = etiqueta.toUpperCase();
        this.id = '';
        this.textContent = '';
        this.innerHTML = '';
        this.disabled = false;
        this.style = {};
        this.atributos = {};
        this.children = [];
        this.parentNode = null;
        this.oyentes = [];
    }

    appendChild(hijo) {
        if (hijo.parentNode) hijo.parentNode.removeChild(hijo);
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

    setAttribute(nombre, valor) {
        this.atributos[nombre] = String(valor);
    }

    addEventListener(tipo, fn) {
        if (tipo === 'click') this.oyentes.push(fn);
    }

    click() {
        if (this.disabled) return;
        for (const fn of this.oyentes) fn.call(this, { type: 'click', target: this });
    }

    // Texto visible del elemento y de sus hijos.
    get texto() {
        return [this.textContent, ...this.children.map((h) => h.texto)].filter(Boolean).join(' ');
    }
}

function crearDocumento() {
    const doc = {};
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

function botonCon(el, texto) {
    if (el.tagName === 'BUTTON' && el.textContent === texto) return el;
    for (const hijo of el.children) {
        const encontrado = botonCon(hijo, texto);
        if (encontrado) return encontrado;
    }
    return null;
}

function datosDe(archivo) {
    const varname = Object.keys(ARCHIVO).find((k) => ARCHIVO[k] === archivo);
    const n = PRINCIPALES[varname] || 1;
    return coleccion(Array.from({ length: n }, (_, i) => punto(i + 1, -69 - i / 100, -12, { capa: archivo })));
}

// fetch falso: los archivos en red.fallan no responden (ni GitHub ni local).
function crearRed(fallan) {
    const red = { fallan: new Set(fallan), pedidos: [] };
    red.fetch = (url) => {
        red.pedidos.push(url);
        const archivo = url.split('/').pop().replace('.json', '');
        if (red.fallan.has(archivo)) return Promise.reject(new TypeError('Failed to fetch'));
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(datosDe(archivo)) });
    };
    return red;
}

function crearEntorno({ fallan = [], confirmar = () => true } = {}) {
    const doc = crearDocumento();
    const divMapa = doc.body.appendChild(doc.createElement('div'));
    divMapa.id = 'map';
    const red = crearRed(fallan);
    const eventos = new EventTarget();
    const recargas = [];
    const arranques = [];
    const preguntas = [];
    const s = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        document: doc,
        fetch: red.fetch,
        setTimeout: () => 0,
        clearTimeout() {},
        performance: { now: () => 0 },
        Event,
        addEventListener: eventos.addEventListener.bind(eventos),
        removeEventListener: eventos.removeEventListener.bind(eventos),
        dispatchEvent: eventos.dispatchEvent.bind(eventos),
        location: { reload: () => recargas.push(true) },
        confirm: (m) => { preguntas.push(String(m)); return confirmar(); },
    };
    s.window = s;
    // Igual que jsmapa/index.js: el mapa arranca solo si faja_poligono y faja_hito existen.
    s.addEventListener('datos-cargados', () => {
        const d = s.AppState.data;
        arranques.push({ listo: Boolean(d.faja_poligono && d.faja_hito) });
    });
    vm.createContext(s);
    for (const archivo of ['js/util.js', 'js/cargar-datos.js']) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), s, { filename: archivo });
    }
    return { s, doc, divMapa, red, recargas, arranques, preguntas };
}

const esperar = () => new Promise((resolver) => setImmediate(resolver));

async function hasta(condicion) {
    for (let i = 0; i < 50 && !condicion(); i++) await esperar();
}

function aviso(e) {
    return e.doc.getElementById('aviso-carga-datos');
}

// Arranca con faja_hito caída y espera el aviso.
async function arrancarConHitoCaido(opciones = {}) {
    const e = crearEntorno({ fallan: ['faja_hito'], ...opciones });
    await hasta(() => e.arranques.length > 0 && aviso(e));
    assert.ok(aviso(e), 'aparece el aviso de capas que no cargaron');
    return e;
}

test('Carga: con todas las capas disponibles no hay aviso y el mapa arranca (como antes)', async () => {
    const e = crearEntorno();
    await hasta(() => e.arranques.length > 0 && e.s.AppState.data.unidad_hidrografica);
    assert.deepEqual(e.arranques, [{ listo: true }]);
    for (const [varname, n] of Object.entries(PRINCIPALES)) {
        assert.equal(e.s.AppState.data[varname].features.length, n, varname);
        assert.equal(e.s[varname], e.s.AppState.data[varname], varname);
    }
    assert.ok(e.s.AppState.data.aaa, 'después cargan las capas base');
    assert.equal(aviso(e), null);
    assert.equal(e.divMapa.innerHTML, '', 'se quita el "Cargando datos..."');
});

test('Carga: si una capa principal falla de GitHub y local, el mapa arranca con las demás y avisa con Reintentar', async () => {
    const e = await arrancarConHitoCaido();
    assert.deepEqual(e.arranques, [{ listo: true }], 'el mapa arranca una sola vez y sin quedar en blanco');
    const d = e.s.AppState.data;
    assert.deepEqual(JSON.parse(JSON.stringify(d.faja_hito)), { type: 'FeatureCollection', features: [] });
    assert.equal(e.s.faja_hito, d.faja_hito);
    assert.equal(d.faja_poligono.features.length, 3);
    assert.equal(d.uso_temporal.features.length, 2);
    assert.equal(d.rada_por_fuente.features.length, 4);
    assert.deepEqual(e.red.pedidos.filter((u) => u.endsWith('/faja_hito.json')), [GITHUB + 'visor/geojson/faja_hito.json', 'visor/geojson/faja_hito.json']);

    const caja = aviso(e);
    assert.ok(caja, 'se muestra un aviso visible');
    assert.match(caja.texto, /No se pudieron cargar: Hitos Faja\./);
    assert.ok(botonCon(caja, 'Reintentar'), 'el aviso tiene el botón Reintentar');
    assert.equal(e.divMapa.innerHTML, '');
});

test('Carga: Reintentar pide de nuevo solo la capa que faltaba y, si carga, recarga el visor una vez', async () => {
    const e = await arrancarConHitoCaido();
    const pedidosAntes = e.red.pedidos.length;
    e.red.fallan.clear();
    const boton = botonCon(aviso(e), 'Reintentar');
    boton.click();
    assert.equal(boton.disabled, true, 'desactivado mientras reintenta');
    boton.click(); // un segundo toque no suma otro intento
    await hasta(() => e.recargas.length > 0);
    await esperar();

    assert.deepEqual(e.red.pedidos.slice(pedidosAntes), [GITHUB + 'visor/geojson/faja_hito.json']);
    assert.deepEqual(e.recargas, [true]);
    assert.deepEqual(e.arranques, [{ listo: true }], 'no se vuelve a disparar datos-cargados');
    assert.deepEqual(e.preguntas, [], 'sin recorrido GPS no pregunta');
});

test('Carga: si Reintentar vuelve a fallar, el aviso lo dice y no recarga ni vuelve a disparar el mapa', async () => {
    const e = await arrancarConHitoCaido();
    const antes = aviso(e);
    botonCon(antes, 'Reintentar').click();
    await hasta(() => aviso(e) && aviso(e) !== antes);

    const caja = aviso(e);
    assert.match(caja.texto, /^⚠️ Todavía no se pudieron cargar: Hitos Faja\. El mapa funciona con las demás capas\./);
    assert.equal(botonCon(caja, 'Reintentar').disabled, false);
    assert.equal(e.s.AppState.data.faja_hito.features.length, 0);
    assert.deepEqual(e.recargas, []);
    assert.deepEqual(e.arranques, [{ listo: true }]);
});

test('Carga: con un recorrido GPS, Reintentar pregunta antes de recargar', async () => {
    let acepta = false;
    const e = await arrancarConHitoCaido({ confirmar: () => acepta });
    e.s.AppState.gps.trackCoords = [[-12.5, -69.1]];
    e.red.fallan.clear();
    const antes = aviso(e);
    botonCon(antes, 'Reintentar').click();
    await hasta(() => aviso(e) && aviso(e) !== antes);

    assert.equal(e.preguntas.length, 1);
    assert.match(e.preguntas[0], /se perderá el recorrido GPS/);
    assert.deepEqual(e.recargas, [], 'si dice que no, no recarga');
    assert.match(aviso(e).texto, /Ya se pueden cargar: Hitos Faja\. Toca Reintentar para recargar el visor/);

    acepta = true;
    botonCon(aviso(e), 'Reintentar').click();
    await hasta(() => e.recargas.length > 0);
    assert.deepEqual(e.recargas, [true]);
    assert.deepEqual(e.arranques, [{ listo: true }]);
});
