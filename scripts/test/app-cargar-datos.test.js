'use strict';

// Pruebas del cargador de capas del visor (js/cargar-datos.js) sin navegador:
// cargan util.js y cargar-datos.js en un contexto vm con un DOM mínimo, un fetch
// falso, relojes manuales y, para la app, Capacitor y Cache Storage falsos.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { punto, coleccion } = require('./ayudantes');

const RAIZ = path.join(__dirname, '..', '..');
const GITHUB = 'https://raw.githubusercontent.com/alexjuvenalh/visor-aaamdd/master/';
// Capas principales: nombre para Datos.cargar → variable global y elementos en el sitio o la APK.
const PRINCIPALES = {
    faja_poligono: { varname: 'faja_poligono', n: 3 },
    faja_hito: { varname: 'faja_hito', n: 5 },
    uso_temporal: { varname: 'uso_temporal', n: 2 },
    rada_fuente: { varname: 'rada_por_fuente', n: 4 },
};
// Capas base: el archivo y la variable global se llaman igual.
const BASE = ['aaa', 'ala', 'departamento', 'provincia', 'distrito', 'carta', 'lago_laguna', 'cuenca_transfronteriza', 'unidad_hidrografica'];

const local = (archivo) => `visor/geojson/${archivo}.json`;
const github = (archivo) => GITHUB + local(archivo);
const VERSION_LOCAL = local('version');
const VERSION_GITHUB = github('version');

// version.json de la APK y uno más nuevo en GitHub, donde cambiaron los hitos (7) y RADA (6).
const VERSION_APK = {
    generado: '2026-12-01T00:00:00.000Z',
    archivos: {
        'faja_poligono.json': { sha256: 'poligono-1', bytes: 100, features: 3 },
        'faja_hito.json': { sha256: 'hito-1', bytes: 100, features: 5 },
        'uso_temporal.json': { sha256: 'uso-1', bytes: 100, features: 2 },
        'rada_fuente.json': { sha256: 'rada-1', bytes: 100, features: 4 },
    },
};
const VERSION_NUEVA = {
    generado: '2027-01-05T00:00:00.000Z',
    archivos: {
        ...VERSION_APK.archivos,
        'faja_hito.json': { sha256: 'hito-2', bytes: 100, features: 7 },
        'rada_fuente.json': { sha256: 'rada-2', bytes: 100, features: 6 },
    },
};

function datos(archivo, n, origen) {
    return coleccion(Array.from({ length: n }, (_, i) => punto(i + 1, -69 - i / 100, -12, { capa: archivo, origen })));
}

// Lo que sirve el sitio (o trae la APK): cada capa y version.json.
function rutasLocales() {
    const rutas = { [VERSION_LOCAL]: VERSION_APK };
    for (const [archivo, { n }] of Object.entries(PRINCIPALES)) rutas[local(archivo)] = datos(archivo, n, 'local');
    for (const archivo of BASE) rutas[local(archivo)] = datos(archivo, 1, 'local');
    return rutas;
}

// GitHub con datos más nuevos de hitos y RADA.
const RUTAS_GITHUB = {
    [VERSION_GITHUB]: VERSION_NUEVA,
    [github('faja_hito')]: datos('faja_hito', 7, 'github'),
    [github('rada_fuente')]: datos('rada_fuente', 6, 'github'),
};

// Los objetos creados dentro del contexto vm tienen otros prototipos: se comparan en JSON.
const plano = (x) => JSON.parse(JSON.stringify(x));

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
    const doc = { readyState: 'loading' };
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

// --- Red, relojes y Cache Storage falsos -------------------------------------

function respuesta(cuerpo) {
    if (cuerpo === undefined) return new Response('No encontrado', { status: 404 });
    return new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status: 200 });
}

// fetch falso. Lo que no está en rutas responde 404; las urls de `fallan` no responden
// (error de red) y las de `manuales` esperan a que la prueba las libere o a que su
// AbortController las corte.
function crearRed(rutas, fallan, manuales) {
    const red = { rutas, fallan: new Set(fallan), manuales: new Set(manuales), enEspera: new Map(), pedidos: [], opciones: {} };
    red.fetch = (url, opciones = {}) => {
        red.pedidos.push(url);
        red.opciones[url] = opciones;
        if (red.fallan.has(url)) return Promise.reject(new TypeError('Failed to fetch'));
        if (!red.manuales.has(url)) return Promise.resolve(respuesta(red.rutas[url]));
        return new Promise((resolver, rechazar) => {
            red.enEspera.set(url, (cuerpo) => resolver(respuesta(cuerpo)));
            if (opciones.signal) {
                opciones.signal.addEventListener('abort', () => rechazar(new DOMException('Cortado', 'AbortError')));
            }
        });
    };
    red.liberar = (url) => {
        red.enEspera.get(url)(red.rutas[url]);
        red.enEspera.delete(url);
    };
    red.pedidosA = (prefijo) => red.pedidos.filter((u) => u.startsWith(prefijo));
    return red;
}

// Los relojes de 0 ms corren en la próxima vuelta; los demás esperan a que la prueba los venza.
function crearRelojes() {
    const relojes = [];
    return {
        setTimeout(fn, ms) {
            const reloj = { fn, ms: ms || 0, activo: true };
            if (reloj.ms) relojes.push(reloj);
            else setImmediate(() => reloj.activo && fn());
            return reloj;
        },
        clearTimeout(reloj) {
            if (reloj) reloj.activo = false;
        },
        activos: () => relojes.filter((r) => r.activo).map((r) => r.ms),
        vencer(ms) {
            for (const r of relojes.filter((x) => x.activo && x.ms === ms)) {
                r.activo = false;
                r.fn();
            }
        },
    };
}

// Cache Storage falso: `almacen` (url → { texto, encabezados }) sobrevive entre arranques.
function crearCaches(almacen) {
    const caches = { abiertas: 0 };
    caches.open = () => {
        caches.abiertas++;
        return Promise.resolve({
            match: (url) => {
                const g = almacen.get(url);
                return Promise.resolve(g ? new Response(g.texto, { headers: g.encabezados }) : undefined);
            },
            put: (url, r) =>
                r.text().then((texto) => {
                    almacen.set(url, { texto, encabezados: Object.fromEntries(r.headers) });
                }),
            delete: (url) => Promise.resolve(almacen.delete(url)),
        });
    };
    return caches;
}

// --- Entorno ------------------------------------------------------------------

function crearEntorno({
    app = false,
    rutas = {},
    fallan = [],
    manuales = [],
    almacen = new Map(),
    confirmar = () => true,
} = {}) {
    const doc = crearDocumento();
    const divMapa = doc.body.appendChild(doc.createElement('div'));
    divMapa.id = 'map';
    const red = crearRed({ ...rutasLocales(), ...rutas }, fallan, manuales);
    const relojes = crearRelojes();
    const caches = crearCaches(almacen);
    const eventos = new EventTarget();
    const recargas = [];
    const arranques = [];
    const preguntas = [];
    const s = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        document: doc,
        fetch: red.fetch,
        setTimeout: relojes.setTimeout,
        clearTimeout: relojes.clearTimeout,
        performance: { now: () => 0 },
        Event,
        AbortController,
        Response,
        caches,
        addEventListener: eventos.addEventListener.bind(eventos),
        removeEventListener: eventos.removeEventListener.bind(eventos),
        dispatchEvent: eventos.dispatchEvent.bind(eventos),
        location: { reload: () => recargas.push(true) },
        confirm: (m) => {
            preguntas.push(String(m));
            return confirmar();
        },
    };
    if (app) s.Capacitor = { isNativePlatform: () => true };
    s.window = s;
    // Cada 'datos-cargados' anota qué capas principales estaban cargadas en ese momento.
    s.addEventListener('datos-cargados', () => {
        arranques.push(s.Datos ? Object.keys(PRINCIPALES).filter((n) => s.Datos.cargado(n)) : 'sin Datos');
    });
    vm.createContext(s);
    for (const archivo of ['js/util.js', 'js/cargar-datos.js']) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), s, { filename: archivo });
    }
    const antesDeCargar = arranques.length;
    doc.readyState = 'complete';
    eventos.dispatchEvent(new Event('load'));
    return { s, doc, divMapa, red, relojes, caches, almacen, recargas, arranques, preguntas, antesDeCargar };
}

const vuelta = () => new Promise((resolver) => setImmediate(resolver));

async function hasta(condicion) {
    for (let i = 0; i < 300 && !condicion(); i++) await vuelta();
    assert.ok(condicion(), 'la condición esperada no llegó a cumplirse');
}

// Deja correr lo pendiente (para comprobar que algo NO pasa).
async function calma() {
    for (let i = 0; i < 100; i++) await vuelta();
}

function aviso(e) {
    return e.doc.getElementById('aviso-carga-datos');
}

const FIN_AVISO = '. El mapa funciona con las demás capas. Revisa tu conexión y toca Reintentar.';

// Arranque web completo: las capas base ya cargaron.
async function arrancarWeb(opciones = {}) {
    const e = crearEntorno(opciones);
    await hasta(() => BASE.every((archivo) => e.s.AppState.data[archivo]));
    return e;
}

// --- Web ----------------------------------------------------------------------

test('Web: al arrancar no precarga las capas principales, dispara datos-cargados una vez y carga las capas base del sitio', async () => {
    const e = await arrancarWeb();
    await calma();
    assert.equal(e.antesDeCargar, 0, 'datos-cargados llega después de load');
    assert.deepEqual(e.arranques, [[]], 'una sola vez, sin esperar ninguna capa principal');
    assert.deepEqual(e.red.pedidos.slice().sort(), BASE.map(local).sort(), 'solo las capas base, del mismo sitio');
    for (const archivo of BASE) {
        assert.equal(e.s.AppState.data[archivo].features.length, 1, archivo);
        assert.equal(e.s[archivo], e.s.AppState.data[archivo], archivo);
    }
    for (const [nombre, { varname }] of Object.entries(PRINCIPALES)) {
        assert.equal(e.s.Datos.cargado(nombre), false, nombre);
        assert.equal(e.s.AppState.data[varname], null, varname);
    }
    assert.deepEqual(plano(e.s.rada_por_derecho), { type: 'FeatureCollection', features: [] });
    assert.equal(e.s.rada_por_derecho, e.s.AppState.data.rada_por_derecho);
    assert.equal(aviso(e), null);
    assert.equal(e.divMapa.innerHTML, '', 'no toca el div del mapa');
    assert.deepEqual(e.divMapa.style, {});
    assert.equal(e.caches.abiertas, 0, 'la web no usa Cache Storage');
});

test('Web: Datos.cargar trae cada capa del mismo sitio y llena las mismas globales que antes', async () => {
    const e = await arrancarWeb();
    for (const [nombre, { varname, n }] of Object.entries(PRINCIPALES)) {
        const capa = await e.s.Datos.cargar(nombre);
        assert.equal(capa.type, 'FeatureCollection', nombre);
        assert.equal(capa.features.length, n, nombre);
        assert.equal(e.s.AppState.data[varname], capa, varname);
        assert.equal(e.s[varname], capa, varname);
        assert.equal(e.s.Datos.cargado(nombre), true, nombre);
    }
    assert.deepEqual(e.red.pedidosA('http'), [], 'nunca pide a GitHub');
    assert.deepEqual(e.red.pedidos.slice(BASE.length), Object.keys(PRINCIPALES).map(local));
    assert.equal(aviso(e), null);
    assert.deepEqual(e.arranques, [[]]);
});

test('Web: Datos.cargar es memoizada: las llamadas simultáneas comparten un pedido y después devuelve lo mismo', async () => {
    const e = await arrancarWeb();
    const antes = e.red.pedidos.length;
    const primera = e.s.Datos.cargar('faja_hito');
    const segunda = e.s.Datos.cargar('faja_hito');
    assert.equal(segunda, primera, 'la misma promesa');
    assert.equal(e.s.Datos.cargado('faja_hito'), false, 'todavía no cargó');
    const capa = await primera;
    assert.equal(await segunda, capa);
    assert.equal(e.s.Datos.cargar('faja_hito'), primera, 'ya cargada, sigue siendo la misma promesa');
    assert.equal(await e.s.Datos.cargar('faja_hito'), capa);
    assert.deepEqual(e.red.pedidos.slice(antes), [local('faja_hito')], 'un solo pedido');
});

test('Web: si una capa no carga, Datos.cargar resuelve vacía, avisa con Reintentar y la próxima llamada vuelve a intentar', async () => {
    const e = await arrancarWeb({ fallan: [local('faja_hito')], rutas: { [local('faja_poligono')]: '<html>no es JSON' } });
    const pedido = e.s.Datos.cargar('faja_hito');
    assert.equal(e.s.Datos.cargar('faja_hito'), pedido, 'comparte el pedido mientras está en curso');
    const vacia = await pedido;
    assert.deepEqual(plano(vacia), { type: 'FeatureCollection', features: [] });
    assert.equal(e.s.Datos.cargado('faja_hito'), false);
    assert.equal(e.s.AppState.data.faja_hito, null, 'las globales no se llenan con la colección vacía');
    assert.equal(e.s.faja_hito, undefined);
    const caja = aviso(e);
    assert.ok(caja, 'se muestra el aviso');
    assert.equal(caja.children[0].textContent, '⚠️ No se pudieron cargar: Hitos Faja' + FIN_AVISO);
    assert.equal(caja.atributos.role, 'alert');
    assert.ok(botonCon(caja, 'Reintentar'), 'el aviso tiene el botón Reintentar');
    assert.ok(botonCon(caja, 'Cerrar'));

    // Otra capa que falla (aquí, la respuesta no es JSON) se suma al aviso, en el orden del panel.
    assert.deepEqual(plano(await e.s.Datos.cargar('faja_poligono')), { type: 'FeatureCollection', features: [] });
    assert.equal(aviso(e).children[0].textContent, '⚠️ No se pudieron cargar: Faja Marginal, Hitos Faja' + FIN_AVISO);

    // La próxima llamada vuelve a pedir; si carga, la capa sale del aviso.
    e.red.fallan.clear();
    const capa = await e.s.Datos.cargar('faja_hito');
    assert.equal(capa.features.length, 5);
    assert.equal(e.s.Datos.cargado('faja_hito'), true);
    assert.equal(e.s.faja_hito, capa);
    assert.equal(e.red.pedidos.filter((u) => u === local('faja_hito')).length, 2);
    assert.equal(aviso(e).children[0].textContent, '⚠️ No se pudieron cargar: Faja Marginal' + FIN_AVISO);
    e.red.rutas[local('faja_poligono')] = datos('faja_poligono', 3, 'local');
    assert.equal((await e.s.Datos.cargar('faja_poligono')).features.length, 3);
    assert.equal(aviso(e), null, 'sin capas pendientes, el aviso se va');
    assert.deepEqual(e.arranques, [[]], 'datos-cargados no se vuelve a disparar');
});

test('Web: Datos.cargar con un nombre desconocido resuelve vacía sin pedir nada ni avisar', async () => {
    const e = await arrancarWeb();
    const antes = e.red.pedidos.length;
    assert.deepEqual(plano(await e.s.Datos.cargar('rada_por_fuente')), { type: 'FeatureCollection', features: [] });
    assert.equal(e.s.Datos.cargado('rada_por_fuente'), false);
    assert.equal(e.red.pedidos.length, antes);
    assert.equal(aviso(e), null);
});

// --- Reintentar (como antes) ---------------------------------------------------

// Arranca en la web, pide los hitos con la red caída y espera el aviso.
async function arrancarConHitoCaido(opciones = {}) {
    const e = await arrancarWeb({ fallan: [local('faja_hito')], ...opciones });
    await e.s.Datos.cargar('faja_hito');
    assert.ok(aviso(e), 'aparece el aviso de capas que no cargaron');
    return e;
}

test('Reintentar pide de nuevo solo la capa que faltaba y, si carga, recarga el visor una vez', async () => {
    const e = await arrancarConHitoCaido();
    const pedidosAntes = e.red.pedidos.length;
    e.red.fallan.clear();
    const boton = botonCon(aviso(e), 'Reintentar');
    boton.click();
    assert.equal(boton.disabled, true, 'desactivado mientras reintenta');
    assert.equal(boton.textContent, 'Reintentando...');
    boton.click(); // un segundo toque no suma otro intento
    await hasta(() => e.recargas.length > 0);
    await calma();

    assert.deepEqual(e.red.pedidos.slice(pedidosAntes), [local('faja_hito')]);
    assert.deepEqual(e.recargas, [true]);
    assert.deepEqual(e.arranques, [[]], 'no se vuelve a disparar datos-cargados');
    assert.deepEqual(e.preguntas, [], 'sin recorrido GPS no pregunta');
});

test('Si Reintentar vuelve a fallar, el aviso lo dice y no recarga ni vuelve a disparar el mapa', async () => {
    const e = await arrancarConHitoCaido();
    const antes = aviso(e);
    botonCon(antes, 'Reintentar').click();
    await hasta(() => aviso(e) && aviso(e) !== antes);

    const caja = aviso(e);
    assert.equal(caja.children[0].textContent, '⚠️ Todavía no se pudieron cargar: Hitos Faja' + FIN_AVISO);
    assert.equal(botonCon(caja, 'Reintentar').disabled, false);
    assert.equal(e.s.Datos.cargado('faja_hito'), false);
    assert.deepEqual(e.recargas, []);
    assert.deepEqual(e.arranques, [[]]);
});

test('Con un recorrido GPS, Reintentar pregunta antes de recargar', async () => {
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
    assert.equal(
        aviso(e).children[0].textContent,
        '✅ Ya se pueden cargar: Hitos Faja. Toca Reintentar para recargar el visor y verlas.',
    );

    acepta = true;
    botonCon(aviso(e), 'Reintentar').click();
    await hasta(() => e.recargas.length > 0);
    assert.deepEqual(e.recargas, [true]);
    assert.deepEqual(e.arranques, [[]]);
});

test('Si Reintentar se corta por un error, vuelve a dibujar el aviso con Reintentar activo', async () => {
    const e = await arrancarConHitoCaido({
        confirmar: () => {
            throw new Error('confirm bloqueado');
        },
    });
    e.s.AppState.gps.trackCoords = [[-12.5, -69.1]];
    e.red.fallan.clear();
    const antes = aviso(e);
    botonCon(antes, 'Reintentar').click();
    await hasta(() => aviso(e) && aviso(e) !== antes);

    const caja = aviso(e);
    assert.equal(caja.children[0].textContent, '⚠️ No se pudieron cargar: Hitos Faja' + FIN_AVISO);
    const boton = botonCon(caja, 'Reintentar');
    assert.equal(boton.disabled, false);
    assert.deepEqual(e.recargas, []);

    // El aviso nuevo sigue funcionando: sin el error, recarga.
    e.s.AppState.gps.trackCoords = [];
    boton.click();
    await hasta(() => e.recargas.length > 0);
    assert.deepEqual(e.recargas, [true]);
    assert.deepEqual(e.arranques, [[]]);
});

// --- App (Capacitor) ----------------------------------------------------------

// Primer arranque de la app con GitHub más nuevo: espera a que bajen hitos y RADA.
async function bajarActualizacion(almacen = new Map()) {
    crearEntorno({ app: true, rutas: RUTAS_GITHUB, almacen });
    await hasta(() => almacen.size === 2);
    return almacen;
}

test('App: abre al instante con los datos de la APK, sin esperar a GitHub', async () => {
    const e = crearEntorno({ app: true, rutas: RUTAS_GITHUB, manuales: [VERSION_GITHUB] });
    await hasta(() => e.red.enEspera.has(VERSION_GITHUB));
    const capa = await e.s.Datos.cargar('faja_hito');
    assert.equal(capa.features.length, 5);
    assert.equal(capa.features[0].properties.origen, 'local', 'el archivo que trae la APK');
    assert.equal(e.s.faja_hito, capa);
    assert.ok(e.red.enEspera.has(VERSION_GITHUB), 'GitHub todavía no contestó');
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB], 'las capas nunca se piden a GitHub al cargar');
    assert.deepEqual(e.arranques, [[]]);
    assert.equal(aviso(e), null);
});

test('App: en segundo plano compara version.json con GitHub y baja de a uno los archivos que cambiaron', async () => {
    const e = crearEntorno({ app: true, rutas: RUTAS_GITHUB, manuales: [github('faja_hito'), github('rada_fuente')] });
    await hasta(() => e.red.enEspera.has(github('faja_hito')));
    await calma();
    assert.ok(e.red.opciones[VERSION_GITHUB].signal, 'version.json se pide con AbortController');
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB, github('faja_hito')], 'solo lo que cambió, de a uno');
    assert.ok(e.red.opciones[github('faja_hito')].signal, 'cada archivo se pide con AbortController');

    e.red.liberar(github('faja_hito'));
    await hasta(() => e.red.enEspera.has(github('rada_fuente')));
    e.red.liberar(github('rada_fuente'));
    await hasta(() => e.almacen.size === 2);
    await calma();
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB, github('faja_hito'), github('rada_fuente')]);
    assert.equal(aviso(e), null);
    assert.deepEqual(e.relojes.activos(), [], 'no quedan esperas pendientes');
});

test('App: el próximo arranque usa lo bajado solo si es más nuevo que lo que trae la APK', async () => {
    const almacen = await bajarActualizacion();

    const segunda = crearEntorno({ app: true, almacen, rutas: { [VERSION_GITHUB]: VERSION_NUEVA } });
    const hito = await segunda.s.Datos.cargar('faja_hito');
    assert.equal(hito.features.length, 7);
    assert.equal(hito.features[0].properties.origen, 'github');
    assert.equal(segunda.s.faja_hito, hito);
    assert.equal(segunda.s.Datos.cargado('faja_hito'), true);
    const rada = await segunda.s.Datos.cargar('rada_fuente');
    assert.equal(rada.features[0].properties.origen, 'github');
    assert.equal(segunda.s.rada_por_fuente, rada);
    const uso = await segunda.s.Datos.cargar('uso_temporal');
    assert.equal(uso.features[0].properties.origen, 'local', 'lo que no cambió sale de la APK');
    assert.ok(!segunda.red.pedidos.includes(local('faja_hito')), 'no lee el archivo de la APK');
    await calma();
    assert.deepEqual(segunda.red.pedidosA(GITHUB), [VERSION_GITHUB], 'lo ya bajado no se vuelve a bajar');

    // Una APK nueva con datos más recientes que los bajados: se usan los de la APK.
    const apkNueva = { generado: '2027-02-01T00:00:00.000Z', archivos: VERSION_APK.archivos };
    const tercera = crearEntorno({ app: true, almacen, rutas: { [VERSION_LOCAL]: apkNueva } });
    const hitoApk = await tercera.s.Datos.cargar('faja_hito');
    assert.equal(hitoApk.features[0].properties.origen, 'local');
    assert.equal(hitoApk.features.length, 5);
    assert.equal(aviso(tercera), null);
});

test('App: si lo guardado está dañado, usa los datos de la APK sin aviso', async () => {
    const almacen = await bajarActualizacion();
    for (const guardado of almacen.values()) guardado.texto = guardado.texto.slice(0, 40); // copia cortada

    const e = crearEntorno({ app: true, almacen, rutas: RUTAS_GITHUB, manuales: [github('faja_hito'), github('rada_fuente')] });
    const hito = await e.s.Datos.cargar('faja_hito');
    assert.equal(hito.features.length, 5);
    assert.equal(hito.features[0].properties.origen, 'local');
    assert.equal(e.s.Datos.cargado('faja_hito'), true);
    assert.equal(aviso(e), null);
});

test('App: lo bajado que no se puede leer o no coincide con version.json no se guarda, sin aviso', async () => {
    const almacen = new Map();
    const rutas = {
        ...RUTAS_GITHUB,
        [github('faja_hito')]: '{"type":"FeatureCollection","features":[', // cortado
        [github('rada_fuente')]: datos('rada_fuente', 5, 'github'), // version.json dice 6
    };
    const primera = crearEntorno({ app: true, almacen, rutas });
    await hasta(() => primera.red.pedidos.includes(github('rada_fuente')));
    await calma();
    assert.equal(aviso(primera), null);

    const segunda = crearEntorno({ app: true, almacen, manuales: [VERSION_GITHUB] });
    assert.equal((await segunda.s.Datos.cargar('faja_hito')).features[0].properties.origen, 'local');
    assert.equal((await segunda.s.Datos.cargar('rada_fuente')).features[0].properties.origen, 'local');
});

test('App: si GitHub no contesta version.json en 10 s, corta el pedido sin aviso y no baja nada', async () => {
    const e = crearEntorno({ app: true, rutas: RUTAS_GITHUB, manuales: [VERSION_GITHUB] });
    await hasta(() => e.red.enEspera.has(VERSION_GITHUB));
    assert.deepEqual(e.relojes.activos(), [10000]);
    e.relojes.vencer(10000);
    assert.equal(e.red.opciones[VERSION_GITHUB].signal.aborted, true);
    await calma();
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB]);
    assert.equal(e.almacen.size, 0);
    assert.equal(aviso(e), null);
});

test('App: si un archivo no termina de bajar, se corta y sigue con el siguiente, sin aviso', async () => {
    const e = crearEntorno({ app: true, rutas: RUTAS_GITHUB, manuales: [github('faja_hito')] });
    await hasta(() => e.red.enEspera.has(github('faja_hito')));
    const [espera] = e.relojes.activos();
    assert.ok(espera >= 60000, `cada archivo tiene su límite de tiempo (${espera} ms)`);
    e.relojes.vencer(espera);
    assert.equal(e.red.opciones[github('faja_hito')].signal.aborted, true);
    await hasta(() => e.almacen.size === 1);
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB, github('faja_hito'), github('rada_fuente')]);
    assert.equal(aviso(e), null);

    const segunda = crearEntorno({ app: true, almacen: e.almacen, manuales: [VERSION_GITHUB] });
    assert.equal((await segunda.s.Datos.cargar('faja_hito')).features[0].properties.origen, 'local');
    assert.equal((await segunda.s.Datos.cargar('rada_fuente')).features[0].properties.origen, 'github');
});

test('App: si GitHub no tiene datos más nuevos que la APK, no baja nada', async () => {
    const e = crearEntorno({ app: true, rutas: { ...RUTAS_GITHUB, [VERSION_GITHUB]: { ...VERSION_NUEVA, generado: VERSION_APK.generado } } });
    await hasta(() => e.red.pedidos.includes(VERSION_GITHUB));
    await calma();
    assert.deepEqual(e.red.pedidosA(GITHUB), [VERSION_GITHUB]);
    assert.equal(e.almacen.size, 0);
});

test('App: sin version.json en la APK no consulta GitHub y usa sus propios archivos', async () => {
    const e = crearEntorno({ app: true, rutas: { ...RUTAS_GITHUB, [VERSION_LOCAL]: undefined } });
    const capa = await e.s.Datos.cargar('faja_hito');
    assert.equal(capa.features[0].properties.origen, 'local');
    await calma();
    assert.deepEqual(e.red.pedidosA(GITHUB), []);
    assert.equal(aviso(e), null);
    assert.equal(e.arranques.length, 1, 'datos-cargados una sola vez');
});
