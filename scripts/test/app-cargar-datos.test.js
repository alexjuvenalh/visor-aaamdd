'use strict';

// Pruebas del cargador de capas del visor (js/cargar-datos.js) sin navegador:
// cargan util.js y cargar-datos.js en un contexto vm con un DOM mínimo, un fetch
// falso, relojes manuales y, para la app, Capacitor y Cache Storage falsos. La app
// calcula el sha256 de lo que baja con el crypto.subtle de Node.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
// El de GitHub trae el sha256 del texto que sirve GitHub, como lo escribe crearVersion.
const HITO_GITHUB = datos('faja_hito', 7, 'github');
const RADA_GITHUB = datos('rada_fuente', 6, 'github');
const VERSION_NUEVA = {
    generado: '2027-01-05T00:00:00.000Z',
    archivos: {
        ...VERSION_APK.archivos,
        'faja_hito.json': { sha256: sha256(HITO_GITHUB), bytes: 100, features: 7 },
        'rada_fuente.json': { sha256: sha256(RADA_GITHUB), bytes: 100, features: 6 },
    },
};

// SHA-256 en hexadecimal (minúsculas) del texto que sirve el fetch falso para ese cuerpo.
function sha256(cuerpo) {
    return crypto.createHash('sha256').update(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)).digest('hex');
}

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
    [github('faja_hito')]: HITO_GITHUB,
    [github('rada_fuente')]: RADA_GITHUB,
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

// Un texto o unos bytes (Buffer) se sirven tal cual; un objeto, en JSON.
function respuesta(cuerpo, headers) {
    if (cuerpo === undefined) return new Response('No encontrado', { status: 404, headers });
    const tal = typeof cuerpo === 'string' || cuerpo instanceof Uint8Array;
    return new Response(tal ? cuerpo : JSON.stringify(cuerpo), { status: 200, headers });
}

// fetch falso. Lo que no está en rutas responde 404; las urls de `fallan` no responden
// (error de red) y las de `manuales` esperan a que la prueba las libere o a que su
// AbortController las corte. `encabezados` (url -> objeto de cabeceras) simula lo que
// sw.js agrega, como X-Visor-Origen: cache.
function crearRed(rutas, fallan, manuales, encabezados = {}) {
    const red = { rutas, fallan: new Set(fallan), manuales: new Set(manuales), encabezados, enEspera: new Map(), pedidos: [], opciones: {} };
    red.fetch = (url, opciones = {}) => {
        red.pedidos.push(url);
        red.opciones[url] = opciones;
        if (red.fallan.has(url)) return Promise.reject(new TypeError('Failed to fetch'));
        if (!red.manuales.has(url)) return Promise.resolve(respuesta(red.rutas[url], red.encabezados[url]));
        return new Promise((resolver, rechazar) => {
            red.enEspera.set(url, (cuerpo) => resolver(respuesta(cuerpo, red.encabezados[url])));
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
    encabezados = {},
    almacen = new Map(),
    confirmar = () => true,
    cripto = crypto.webcrypto, // null: sin crypto; {}: crypto sin subtle
} = {}) {
    const doc = crearDocumento();
    const divMapa = doc.body.appendChild(doc.createElement('div'));
    divMapa.id = 'map';
    const red = crearRed({ ...rutasLocales(), ...rutas }, fallan, manuales, encabezados);
    const relojes = crearRelojes();
    const caches = crearCaches(almacen);
    const eventos = new EventTarget();
    const recargas = [];
    const arranques = [];
    const preguntas = [];
    const consola = { warn: [] }; // el primer argumento de cada console.warn
    const s = {
        console: { log() {}, info() {}, warn: (mensaje) => consola.warn.push(String(mensaje)), error() {} },
        document: doc,
        fetch: red.fetch,
        setTimeout: relojes.setTimeout,
        clearTimeout: relojes.clearTimeout,
        performance: { now: () => 0 },
        Event,
        AbortController,
        Response,
        TextEncoder,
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
    if (cripto) s.crypto = cripto;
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
    return { s, doc, divMapa, red, relojes, caches, almacen, recargas, arranques, preguntas, consola, antesDeCargar };
}

const vuelta = () => new Promise((resolver) => setImmediate(resolver));

// crypto.subtle calcula el sha256 en otro hilo: además de 300 vueltas del bucle, se espera
// hasta `ms` de tiempo real.
async function hasta(condicion, ms = 5000) {
    const limite = Date.now() + ms;
    for (let i = 0; !condicion() && (i < 300 || Date.now() < limite); i++) await vuelta();
    assert.ok(condicion(), 'la condición esperada no llegó a cumplirse');
}

// Deja correr lo pendiente (para comprobar que algo NO pasa).
async function calma() {
    for (let i = 0; i < 100; i++) await vuelta();
}

function aviso(e) {
    return e.doc.getElementById('aviso-carga-datos');
}

function avisoCache(e) {
    return e.doc.getElementById('aviso-datos-cache');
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

// --- Web: aviso "Sin conexión" cuando sw.js sirve una capa desde su caché --------------

test('Web: una capa principal servida desde la caché de sw.js (X-Visor-Origen: cache) muestra el aviso "Sin conexión" y se cierra con Cerrar', async () => {
    const e = await arrancarWeb({ encabezados: { [local('faja_hito')]: { 'X-Visor-Origen': 'cache' } } });
    const capa = await e.s.Datos.cargar('faja_hito');
    assert.equal(capa.features.length, 5, 'la capa igual carga: son datos viejos, no una falla');
    assert.equal(e.s.Datos.cargado('faja_hito'), true);
    const caja = avisoCache(e);
    assert.ok(caja, 'se muestra el aviso de datos guardados');
    assert.equal(caja.children[0].textContent, 'Sin conexión: se muestran los datos guardados de Hitos Faja');
    assert.equal(aviso(e), null, 'no es el aviso de falla: no hay botón Reintentar');
    assert.ok(!botonCon(caja, 'Reintentar'));
    const cerrar = botonCon(caja, 'Cerrar');
    assert.ok(cerrar);
    cerrar.click();
    assert.equal(avisoCache(e), null);
});

test('Web: una respuesta de la red sin X-Visor-Origen (datos frescos) no muestra el aviso de datos guardados', async () => {
    const e = await arrancarWeb();
    await e.s.Datos.cargar('faja_hito');
    assert.equal(avisoCache(e), null);
});

test('Web: dos capas principales desde la caché se nombran juntas en un solo aviso', async () => {
    const e = await arrancarWeb({
        encabezados: {
            [local('faja_hito')]: { 'X-Visor-Origen': 'cache' },
            [local('faja_poligono')]: { 'X-Visor-Origen': 'cache' },
        },
    });
    await e.s.Datos.cargar('faja_hito');
    await e.s.Datos.cargar('faja_poligono');
    assert.equal(avisoCache(e).children[0].textContent, 'Sin conexión: se muestran los datos guardados de Faja Marginal, Hitos Faja');
});

test('App: el encabezado X-Visor-Origen: cache no muestra ningún aviso (el aviso de datos guardados es solo web)', async () => {
    const e = crearEntorno({ app: true, encabezados: { [local('faja_hito')]: { 'X-Visor-Origen': 'cache' } } });
    const capa = await e.s.Datos.cargar('faja_hito');
    assert.equal(capa.features.length, 5);
    assert.equal(avisoCache(e), null);
    assert.equal(aviso(e), null);
});

const ESPERA_REVALIDAR_MS = 30000;

test('Web: cerrado el aviso de datos guardados, no se recrea si una capa sale de la lista sin que entre una NUEVA', async () => {
    const e = await arrancarWeb({
        encabezados: {
            [local('faja_hito')]: { 'X-Visor-Origen': 'cache' },
            [local('faja_poligono')]: { 'X-Visor-Origen': 'cache' },
        },
    });
    await e.s.Datos.cargar('faja_hito');
    await e.s.Datos.cargar('faja_poligono');
    const caja = avisoCache(e);
    assert.ok(caja, 'se muestra con las dos capas');
    botonCon(caja, 'Cerrar').click();
    assert.equal(avisoCache(e), null, 'cerrado por el usuario');

    // La red vuelve para los hitos (ya no sirve la copia guardada), pero ninguna capa
    // NUEVA se sirvió desde la caché: solo una de las dos que ya estaban deja de estarlo.
    delete e.red.encabezados[local('faja_hito')];
    e.relojes.vencer(ESPERA_REVALIDAR_MS);
    await hasta(() => e.red.pedidosA(local('faja_hito')).length > 1);
    await calma();

    assert.equal(avisoCache(e), null, 'no se recrea: ninguna capa nueva se sirvió desde la caché');
});

test('Web: una capa servida desde la caché que luego llega fresca sale del aviso; si era la única, el aviso desaparece', async () => {
    const e = await arrancarWeb({ encabezados: { [local('faja_hito')]: { 'X-Visor-Origen': 'cache' } } });
    await e.s.Datos.cargar('faja_hito');
    assert.ok(avisoCache(e), 'primero se sirve desde la caché y se avisa');

    delete e.red.encabezados[local('faja_hito')];
    e.red.rutas[local('faja_hito')] = datos('faja_hito', 9, 'fresco'); // ya hay datos nuevos en la red
    e.relojes.vencer(ESPERA_REVALIDAR_MS);
    await hasta(() => avisoCache(e) === null);

    assert.equal(e.s.AppState.data.faja_hito.features.length, 9, 'los datos ya cargados se actualizan con lo que llegó fresco');
    assert.equal(e.s.Datos.cargado('faja_hito'), true);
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
    const hitoCortado = '{"type":"FeatureCollection","features":['; // cortado
    const radaCorta = datos('rada_fuente', 5, 'github'); // version.json dice 6
    // version.json trae el sha256 de lo que sirve GitHub: solo fallan la lectura y la cantidad.
    const version = {
        ...VERSION_NUEVA,
        archivos: {
            ...VERSION_NUEVA.archivos,
            'faja_hito.json': { ...VERSION_NUEVA.archivos['faja_hito.json'], sha256: sha256(hitoCortado) },
            'rada_fuente.json': { ...VERSION_NUEVA.archivos['rada_fuente.json'], sha256: sha256(radaCorta) },
        },
    };
    const rutas = {
        ...RUTAS_GITHUB,
        [VERSION_GITHUB]: version,
        [github('faja_hito')]: hitoCortado,
        [github('rada_fuente')]: radaCorta,
    };
    const primera = crearEntorno({ app: true, almacen, rutas });
    await hasta(() => primera.consola.warn.length === 2);
    assert.deepEqual(primera.consola.warn, [
        '[Datos] No se pudo bajar faja_hito de GitHub',
        '[Datos] No se pudo bajar rada_fuente de GitHub',
    ]);
    assert.equal(almacen.size, 0);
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

// --- App: solo se guarda lo que tiene el sha256 de version.json ----------------

const NO_COINCIDE = (nombre) =>
    `[Datos] ${nombre} de GitHub no coincide con el sha256 de version.json; no se guarda y se reintenta en el próximo arranque`;
const SIN_SUBTLE = '[Datos] Sin crypto.subtle no se puede comprobar lo que se baje de GitHub; no se buscan datos nuevos';

test('App: una copia vieja de GitHub con los mismos elementos pero otro sha256 no se guarda: sigue la de la APK y el próximo arranque la vuelve a bajar', async () => {
    const almacen = new Map();
    const hitoViejo = datos('faja_hito', 7, 'github-viejo'); // los 7 elementos de version.json, con otro texto
    const primera = crearEntorno({ app: true, almacen, rutas: { ...RUTAS_GITHUB, [github('faja_hito')]: hitoViejo } });
    await hasta(() => almacen.has(local('rada_fuente'))); // RADA se baja después de los hitos
    const hito = await primera.s.Datos.cargar('faja_hito');
    assert.equal(hito.features[0].properties.origen, 'local', 'la capa sale de la APK');
    assert.equal(hito.features.length, 5);
    assert.deepEqual([...almacen.keys()], [local('rada_fuente')], 'la copia vieja no se guarda');
    assert.deepEqual(primera.consola.warn, [NO_COINCIDE('faja_hito')]);
    assert.equal(aviso(primera), null);

    // En el próximo arranque GitHub ya sirve los hitos nuevos: los vuelve a bajar y los guarda.
    const segunda = crearEntorno({ app: true, almacen, rutas: RUTAS_GITHUB });
    await hasta(() => almacen.has(local('faja_hito')));
    assert.deepEqual(segunda.red.pedidosA(GITHUB), [VERSION_GITHUB, github('faja_hito')], 'reintenta solo lo que no guardó');
    const nuevo = await segunda.s.Datos.cargar('faja_hito');
    assert.equal(nuevo.features[0].properties.origen, 'github');
    assert.equal(nuevo.features.length, 7);
    assert.deepEqual(segunda.consola.warn, []);
});

test('App: una copia vieja de GitHub para datos aún más nuevos no toca la que ya se había bajado, que sigue en uso, y el próximo arranque reintenta', async () => {
    const almacen = await bajarActualizacion(); // enero: hitos (7) y RADA (6)
    const hitoDeEnero = { ...almacen.get(local('faja_hito')) };
    // Febrero: cambian los hitos (siguen siendo 7) y RADA, pero GitHub todavía sirve los hitos de enero.
    const hitoFebrero = datos('faja_hito', 7, 'github-febrero');
    const radaFebrero = datos('rada_fuente', 6, 'github-febrero');
    const versionFebrero = {
        generado: '2027-02-05T00:00:00.000Z',
        archivos: {
            ...VERSION_NUEVA.archivos,
            'faja_hito.json': { sha256: sha256(hitoFebrero), bytes: 100, features: 7 },
            'rada_fuente.json': { sha256: sha256(radaFebrero), bytes: 100, features: 6 },
        },
    };
    const febrero = { ...RUTAS_GITHUB, [VERSION_GITHUB]: versionFebrero, [github('rada_fuente')]: radaFebrero };
    const segunda = crearEntorno({ app: true, almacen, rutas: febrero });
    await hasta(() => almacen.get(local('rada_fuente')).texto === JSON.stringify(radaFebrero)); // RADA va después
    assert.deepEqual(almacen.get(local('faja_hito')), hitoDeEnero, 'la copia de enero queda como estaba');
    assert.deepEqual(segunda.consola.warn, [NO_COINCIDE('faja_hito')]);
    const hito = await segunda.s.Datos.cargar('faja_hito');
    assert.equal(hito.features[0].properties.origen, 'github', 'se sigue usando la copia de enero');
    assert.equal(hito.features.length, 7);
    assert.equal(aviso(segunda), null);

    // Próximo arranque: GitHub ya sirve los hitos de febrero; los vuelve a bajar y los guarda.
    const tercera = crearEntorno({ app: true, almacen, rutas: { ...febrero, [github('faja_hito')]: hitoFebrero } });
    await hasta(() => almacen.get(local('faja_hito')).texto === JSON.stringify(hitoFebrero));
    assert.deepEqual(tercera.red.pedidosA(GITHUB), [VERSION_GITHUB, github('faja_hito')], 'reintenta solo lo que no guardó');
    assert.equal((await tercera.s.Datos.cargar('faja_hito')).features[0].properties.origen, 'github-febrero');
    assert.deepEqual(tercera.consola.warn, []);
});

test('App: lo bajado con el sha256 de version.json se guarda, también con ñ, ° y º, y se usa desde ahí', async () => {
    const hitoConTildes = coleccion(
        Array.from({ length: 7 }, (_, i) =>
            punto(i + 1, -69.2, -12.6, { nombre: `Hito ${i + 1}° Nº ${i + 1}, río Piñi Piñi`, origen: 'github' }),
        ),
    );
    const version = {
        ...VERSION_NUEVA,
        archivos: { ...VERSION_NUEVA.archivos, 'faja_hito.json': { sha256: sha256(hitoConTildes), bytes: 100, features: 7 } },
    };
    const almacen = new Map();
    const rutas = { ...RUTAS_GITHUB, [VERSION_GITHUB]: version, [github('faja_hito')]: hitoConTildes };
    const e = crearEntorno({ app: true, almacen, rutas });
    await hasta(() => almacen.size === 2);
    assert.deepEqual(e.consola.warn, []);
    assert.deepEqual(plano(await e.s.Datos.cargar('faja_hito')), hitoConTildes, 'una capa todavía no abierta sale de lo guardado');

    const segunda = crearEntorno({ app: true, almacen, manuales: [VERSION_GITHUB] });
    assert.deepEqual(plano(await segunda.s.Datos.cargar('faja_hito')), hitoConTildes);
    assert.deepEqual(plano(await segunda.s.Datos.cargar('rada_fuente')), RADA_GITHUB);
});

test('App: sin crypto.subtle no puede comprobar el sha256: no consulta GitHub, no guarda nada y usa los datos de la APK, sin aviso', async () => {
    for (const [caso, cripto] of [['crypto sin subtle', {}], ['sin crypto', null]]) {
        const e = crearEntorno({ app: true, rutas: RUTAS_GITHUB, cripto });
        await hasta(() => e.consola.warn.length > 0 || e.almacen.size === 2);
        await calma();
        assert.equal(e.almacen.size, 0, `${caso}: no guarda nada`);
        assert.deepEqual(e.red.pedidosA(GITHUB), [], `${caso}: no baja lo que no puede comprobar`);
        assert.deepEqual(e.consola.warn, [SIN_SUBTLE], caso);
        const hito = await e.s.Datos.cargar('faja_hito');
        assert.equal(hito.features[0].properties.origen, 'local', caso);
        assert.equal(hito.features.length, 5, caso);
        assert.equal(aviso(e), null, caso);
        assert.deepEqual(e.arranques, [[]], caso);
    }
});

// GitHub sirve los bytes de visor/geojson tal cual. La app lee su texto (sin BOM ni otra
// codificación) y le calcula el sha256: tiene que dar el de version.json (crearVersion).
test('App: el sha256 que la app calcula sobre el texto de cada capa publicada es el de version.json, así que la guarda', async () => {
    const dir = path.join(RAIZ, 'visor', 'geojson');
    const bytes = (archivo) => fs.readFileSync(path.join(dir, `${archivo}.json`));
    const version = JSON.parse(bytes('version').toString('utf8'));
    const apkVieja = { generado: '2000-01-01T00:00:00.000Z', archivos: VERSION_APK.archivos };
    const rutas = { [VERSION_LOCAL]: apkVieja, [VERSION_GITHUB]: bytes('version') };
    for (const nombre of Object.keys(PRINCIPALES)) rutas[github(nombre)] = bytes(nombre);
    const almacen = new Map();
    const e = crearEntorno({ app: true, almacen, rutas });
    await hasta(() => almacen.size === 4 || e.consola.warn.length > 0, 60000);
    assert.deepEqual(e.consola.warn, [], 'ninguna capa publicada queda sin guardar');

    const segunda = crearEntorno({ app: true, almacen, rutas: { [VERSION_LOCAL]: apkVieja }, manuales: [VERSION_GITHUB] });
    for (const nombre of Object.keys(PRINCIPALES)) {
        const capa = await segunda.s.Datos.cargar(nombre);
        assert.equal(capa.features.length, version.archivos[`${nombre}.json`].features, `${nombre}: sale de lo guardado`);
    }
});

test('App: lo guardado con la misma fecha que la APK, o sin fecha, no se usa y se borra', async () => {
    for (const generado of [VERSION_APK.generado, null]) {
        const encabezados = { 'x-visor-features': '7' };
        if (generado) encabezados['x-visor-generado'] = generado;
        const almacen = new Map([[local('faja_hito'), { texto: JSON.stringify(datos('faja_hito', 7, 'guardado')), encabezados }]]);
        const e = crearEntorno({ app: true, almacen, manuales: [VERSION_GITHUB] });
        assert.equal((await e.s.Datos.cargar('faja_hito')).features[0].properties.origen, 'local');
        await calma();
        assert.equal(almacen.has(local('faja_hito')), false);
    }
});
