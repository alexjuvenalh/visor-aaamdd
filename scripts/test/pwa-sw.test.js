'use strict';

// Pruebas del service worker de la web instalable (sw.js). Corre sw.js en un contexto
// de vm con fetch, caches y clients de prueba (una red falsa y una Cache Storage en
// memoria) y le manda los eventos install, activate y fetch como el navegador:
// - al instalarse guarda solo la app (index.html y lo que enlaza), no los datos;
// - al activarse borra sus cachés viejas y toma el control de las páginas abiertas;
// - páginas, index.html y el manifiesto: primero la red; sin conexión, la última copia;
// - css, js, jsmapa, leaflet e imágenes: la copia guardada y, de fondo, la de la red;
// - visor/geojson/*.json: primero la red (no-cache); sin conexión, la última copia;
// - nunca atiende otros sitios, la APK ni pedidos que no son GET, y no guarda
//   respuestas que no son 200.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const ORIGEN = 'https://visoraaamdd.digital';
const URL_SW = `${ORIGEN}/sw.js`;
const INDEX = `${ORIGEN}/index.html`;
const CACHE_SW = /^visor-pwa-v\d+$/;
const MB = 1024 * 1024;

const absoluta = (ruta) => new URL(ruta, `${ORIGEN}/`).href;
const clave = (pedido) => absoluta(typeof pedido === 'string' ? pedido : pedido.url);
function sinBusqueda(url) {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    return u.href;
}

// Respuesta como las que da fetch para el mismo sitio (type "basic").
function respuesta({ cuerpo = '', estado = 200, redirigida = false } = {}) {
    const r = new Response(cuerpo, { status: estado });
    Object.defineProperty(r, 'type', { value: 'basic' });
    if (redirigida) Object.defineProperty(r, 'redirected', { value: true });
    return r;
}

// Una caché en memoria con lo que sw.js usa de la Cache API. Como el navegador, lee el
// cuerpo al guardar; cada match devuelve una respuesta nueva.
class CacheFalsa {
    constructor() {
        this.entradas = new Map();
    }
    async put(pedido, r) {
        this.entradas.set(clave(pedido), { cuerpo: Buffer.from(await r.arrayBuffer()), estado: r.status });
    }
    async match(pedido, opciones = {}) {
        const url = clave(pedido);
        let e = this.entradas.get(url);
        if (!e && opciones.ignoreSearch) {
            const igual = [...this.entradas].find(([k]) => sinBusqueda(k) === sinBusqueda(url));
            e = igual && igual[1];
        }
        return e ? respuesta({ cuerpo: e.cuerpo, estado: e.estado }) : undefined;
    }
    async keys() {
        return [...this.entradas.keys()].map((url) => ({ url }));
    }
    async delete(pedido) {
        return this.entradas.delete(clave(pedido));
    }
}

class CachesFalsas {
    constructor() {
        this.mapa = new Map();
    }
    async open(nombre) {
        if (!this.mapa.has(nombre)) this.mapa.set(nombre, new CacheFalsa());
        return this.mapa.get(nombre);
    }
    async has(nombre) {
        return this.mapa.has(nombre);
    }
    async keys() {
        return [...this.mapa.keys()];
    }
    async delete(nombre) {
        return this.mapa.delete(nombre);
    }
    async match(pedido, opciones) {
        for (const cache of this.mapa.values()) {
            const r = await cache.match(pedido, opciones);
            if (r) return r;
        }
        return undefined;
    }
    // Para las pruebas: las URL guardadas en todas las cachés, en orden, y cuánto pesan.
    urls() {
        return [...this.mapa.values()].flatMap((c) => [...c.entradas.keys()]).sort();
    }
    bytes() {
        return [...this.mapa.values()].flatMap((c) => [...c.entradas.values()]).reduce((s, e) => s + e.cuerpo.length, 0);
    }
    async texto(ruta) {
        const r = await this.match(ruta);
        return r ? r.text() : null;
    }
}

// El archivo del repositorio para una URL del sitio, o null.
function delDisco(url) {
    const ruta = decodeURIComponent(new URL(url).pathname).slice(1) || 'index.html';
    const archivo = path.join(RAIZ, ruta);
    return fs.existsSync(archivo) && fs.statSync(archivo).isFile() ? { cuerpo: fs.readFileSync(archivo) } : null;
}

// Rutas absolutas de los src y href del mismo sitio en un HTML, sin anclas.
function enlazadas(html, base) {
    return [...html.matchAll(/\s(?:src|href)\s*=\s*(["'])(.*?)\1/gi)]
        .map((m) => m[2].trim())
        .filter((valor) => valor && !valor.startsWith('#'))
        .map((valor) => new URL(valor, base))
        .filter((u) => u.origin === ORIGEN)
        .map((u) => u.href);
}

// Un reloj falso para los setTimeout de los límites de tiempo: no corre solo, la
// prueba decide cuándo vence cada espera con reloj.vencer(ms).
function crearReloj() {
    const temporizadores = [];
    return {
        setTimeout(fn, ms) {
            const t = { fn, ms, activo: true };
            temporizadores.push(t);
            return t;
        },
        clearTimeout(t) {
            if (t) t.activo = false;
        },
        activos: () => temporizadores.filter((t) => t.activo).map((t) => t.ms),
        vencer(ms) {
            for (const t of temporizadores.filter((x) => x.activo && x.ms === ms)) {
                t.activo = false;
                t.fn();
            }
        },
    };
}

// Un sw.js recién cargado, con su red falsa y su Cache Storage vacía. red.archivos es
// URL -> { cuerpo, estado, redirigida }; con red.disco, lo que no está ahí se lee del
// repositorio; con red.sinConexion, todo pedido falla como sin internet. red.manuales
// (Set de URL absolutas) deja esos pedidos esperando: red.liberar/red.fallar los resuelve.
function nuevoSw({ disco = false } = {}) {
    const red = { archivos: new Map(), disco, sinConexion: false, pedidos: [], manuales: new Set(), enEspera: new Map() };
    const caches = new CachesFalsas();
    const llamadas = { skipWaiting: 0, claim: 0 };
    const oyentes = {};
    const reloj = crearReloj();

    function fetchFalso(pedido, opciones) {
        const url = clave(pedido);
        red.pedidos.push({ url, cache: opciones && opciones.cache });
        if (new URL(url).origin !== ORIGEN) return Promise.reject(new Error(`sw.js no debe pedir a otro sitio: ${url}`));
        if (red.sinConexion) return Promise.reject(new TypeError('Failed to fetch'));
        if (red.manuales.has(url)) {
            return new Promise((resolve, reject) => red.enEspera.set(url, { resolve, reject }));
        }
        return Promise.resolve(respuesta(red.archivos.get(url) || (red.disco && delDisco(url)) || { cuerpo: 'no existe', estado: 404 }));
    }
    red.liberar = (ruta, extra) => {
        const url = absoluta(ruta);
        const e = red.enEspera.get(url);
        e.resolve(respuesta(extra !== undefined ? extra : (red.archivos.get(url) || { cuerpo: 'no existe', estado: 404 })));
        red.enEspera.delete(url);
    };
    red.fallar = (ruta) => {
        const url = absoluta(ruta);
        const e = red.enEspera.get(url);
        e.reject(new TypeError('Failed to fetch'));
        red.enEspera.delete(url);
    };

    const self = {
        location: new URL(URL_SW),
        addEventListener: (tipo, fn) => {
            oyentes[tipo] = fn;
        },
        skipWaiting: async () => {
            llamadas.skipWaiting++;
        },
        clients: {
            claim: async () => {
                llamadas.claim++;
            },
        },
    };
    const contexto = vm.createContext({
        self, caches, fetch: fetchFalso, URL, console, Response, Headers,
        setTimeout: reloj.setTimeout, clearTimeout: reloj.clearTimeout,
    });
    vm.runInContext(fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8'), contexto, { filename: 'sw.js' });

    // install o activate: espera lo que sw.js pasó a waitUntil.
    async function extensible(tipo) {
        const promesas = [];
        oyentes[tipo]({ type: tipo, waitUntil: (p) => promesas.push(p) });
        await Promise.all(promesas);
    }

    // Un pedido de la página. atendido es false si sw.js no llamó a respondWith (el
    // navegador lo pide como siempre); fondo espera lo que pasó a waitUntil.
    function pedir(ruta, { method = 'GET', mode = 'cors' } = {}) {
        let resultado = null;
        const fondo = [];
        oyentes.fetch({
            type: 'fetch',
            request: { url: absoluta(ruta), method, mode },
            respondWith: (p) => {
                resultado = Promise.resolve(p);
            },
            waitUntil: (p) => fondo.push(p),
        });
        // Un rechazo esperado no debe quedar "sin manejar" antes de que la prueba lo mire.
        if (resultado) resultado.catch(() => {});
        return { atendido: resultado !== null, respuesta: resultado, fondo: Promise.all(fondo) };
    }

    // Pide, espera la respuesta y lo de fondo, y devuelve { estado, texto }.
    async function abrir(ruta, opciones) {
        const p = pedir(ruta, opciones);
        assert.ok(p.atendido, `sw.js no atendió ${ruta}`);
        const r = await p.respuesta;
        const leida = { estado: r.status, texto: await r.text() };
        await p.fondo;
        return leida;
    }

    return {
        red,
        caches,
        llamadas,
        reloj,
        pedir,
        abrir,
        instalar: () => extensible('install'),
        activar: () => extensible('activate'),
        poner: (ruta, cuerpo, extra = {}) => red.archivos.set(absoluta(ruta), { cuerpo, ...extra }),
    };
}

// --- install y activate ------------------------------------------------------------

test('al instalarse guarda solo la app: index.html, lo que enlaza (con su ?v=), el manifiesto y sus íconos', async () => {
    const sw = nuevoSw({ disco: true });
    await sw.instalar();
    const nombres = await sw.caches.keys();
    assert.equal(nombres.length, 1, nombres.join(', '));
    assert.match(nombres[0], CACHE_SW);

    const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
    // Las otras páginas que enlaza (privacidad.html) no se guardan al instalar: se guardan
    // al abrirlas, como cualquier página (ver la prueba siguiente).
    const deIndex = enlazadas(html, INDEX).filter((u) => !new URL(u).pathname.endsWith('.html'));
    assert.ok(enlazadas(html, INDEX).some((u) => u.endsWith('/privacidad.html')), 'index.html enlaza privacidad.html');
    assert.ok(deIndex.some((u) => /\/css\/estilos\.css\?v=\d+$/.test(u)), 'index.html enlaza el css con ?v=');
    const iconos = JSON.parse(fs.readFileSync(path.join(RAIZ, 'manifest.webmanifest'), 'utf8')).icons.map((i) => absoluta(i.src));
    assert.deepEqual(sw.caches.urls(), [...new Set([INDEX, ...deIndex, ...iconos])].sort());
    assert.ok(sw.caches.bytes() < 2 * MB, `la app guardada pesa ${(sw.caches.bytes() / MB).toFixed(2)} MB`);
    assert.equal(sw.llamadas.skipWaiting, 1);
});

test('al instalarse no baja datos, la APK, otras páginas ni archivos de otros sitios aunque index.html los enlace', async () => {
    const sw = nuevoSw();
    sw.poner('/index.html', [
        '<link rel="stylesheet" href="css/estilos.css?v=8">',
        '<script src="js/util.js?v=2"></script>',
        '<link rel="preload" href="visor/geojson/faja_hito.json">',
        '<a href="apk/app-release.apk">APK</a>',
        '<a href="instalar.html">Instalar</a>',
        '<script src="https://unpkg.com/leaflet/dist/leaflet.js"></script>',
        '<a href="#mapa">Mapa</a>',
    ].join('\n'));
    const app = [
        '/css/estilos.css?v=8',
        '/js/util.js?v=2',
        '/manifest.webmanifest',
        '/imagenes/icono-192.png',
        '/imagenes/icono-512.png',
        '/imagenes/icono-maskable-512.png',
    ];
    for (const ruta of [...app, '/visor/geojson/faja_hito.json', '/apk/app-release.apk', '/instalar.html']) sw.poner(ruta, 'x');
    await sw.instalar();
    const esperadas = [INDEX, ...app.map(absoluta)].sort();
    assert.deepEqual(sw.caches.urls(), esperadas);
    assert.deepEqual([...new Set(sw.red.pedidos.map((p) => p.url))].sort(), esperadas);
});

test('si no puede bajar index.html, la instalación falla (el navegador la reintenta en otra visita)', async () => {
    const sw = nuevoSw({ disco: true });
    sw.red.sinConexion = true;
    await assert.rejects(sw.instalar());
    assert.equal(sw.llamadas.skipWaiting, 0);
});

test('al activarse borra las cachés de versiones anteriores de sw.js, deja las demás y toma el control de las páginas', async () => {
    const sw = nuevoSw({ disco: true });
    await sw.instalar();
    const [actual] = await sw.caches.keys();
    // "visor-datos" es la de la app Android (js/cargar-datos.js): no es de sw.js.
    const viejas = ['visor-pwa-v0', 'visor-pwa-vieja'].filter((n) => n !== actual);
    for (const nombre of [...viejas, 'visor-datos', 'otra-app']) await sw.caches.open(nombre);
    await sw.activar();
    assert.deepEqual((await sw.caches.keys()).sort(), [actual, 'otra-app', 'visor-datos'].sort());
    assert.equal(sw.llamadas.claim, 1);
});

// --- Lo que nunca atiende ----------------------------------------------------------

test('no atiende pedidos que no son GET', () => {
    const sw = nuevoSw();
    for (const method of ['POST', 'HEAD', 'PUT', 'DELETE']) {
        for (const ruta of ['/', '/index.html', '/visor/geojson/faja_hito.json', '/css/estilos.css?v=8']) {
            assert.equal(sw.pedir(ruta, { method }).atendido, false, `${method} ${ruta}`);
        }
    }
    assert.deepEqual(sw.red.pedidos, []);
    assert.deepEqual(sw.caches.urls(), []);
});

test('no atiende ni guarda pedidos a otros sitios: mapas de Google, GitHub, ana.gob.pe', () => {
    const sw = nuevoSw();
    const ajenas = [
        'https://mt1.google.com/vt/lyrs=y&x=1&y=2&z=3',
        'https://raw.githubusercontent.com/alexjuvenalh/Visor/master/visor/geojson/version.json',
        'https://github.com/alexjuvenalh/Visor',
        'https://www.ana.gob.pe/sites/default/files/resolucion.pdf',
        'http://visoraaamdd.digital/index.html',
    ];
    for (const url of ajenas) {
        for (const mode of ['cors', 'no-cors', 'navigate']) {
            assert.equal(sw.pedir(url, { mode }).atendido, false, `${mode} ${url}`);
        }
    }
    assert.deepEqual(sw.red.pedidos, []);
    assert.deepEqual(sw.caches.urls(), []);
});

test('no atiende ni guarda la APK', () => {
    const sw = nuevoSw();
    for (const mode of ['navigate', 'cors', 'no-cors']) {
        assert.equal(sw.pedir('/apk/app-release.apk', { mode }).atendido, false, mode);
    }
    assert.deepEqual(sw.red.pedidos, []);
    assert.deepEqual(sw.caches.urls(), []);
});

// --- Páginas: primero la red -------------------------------------------------------

test('páginas, index.html y el manifiesto: con conexión siempre la versión de la red, nunca una copia vieja', async () => {
    for (const [ruta, mode] of [['/', 'navigate'], ['/instalar.html', 'navigate'], ['/index.html', 'cors'], ['/manifest.webmanifest', 'cors']]) {
        const sw = nuevoSw();
        sw.poner(ruta, 'v1');
        assert.deepEqual(await sw.abrir(ruta, { mode }), { estado: 200, texto: 'v1' }, ruta);
        sw.poner(ruta, 'v2');
        assert.deepEqual(await sw.abrir(ruta, { mode }), { estado: 200, texto: 'v2' }, ruta);
        assert.equal(await sw.caches.texto(ruta), 'v2', `${ruta}: guarda la última`);
    }
});

test('páginas: sin conexión abre la última copia guardada', async () => {
    const sw = nuevoSw();
    sw.poner('/instalar.html', 'instalar v1');
    sw.poner('/', 'raiz v1');
    await sw.abrir('/instalar.html', { mode: 'navigate' });
    await sw.abrir('/', { mode: 'navigate' });
    sw.red.sinConexion = true;
    assert.deepEqual(await sw.abrir('/instalar.html', { mode: 'navigate' }), { estado: 200, texto: 'instalar v1' });
    assert.deepEqual(await sw.abrir('/', { mode: 'navigate' }), { estado: 200, texto: 'raiz v1' });
});

test('sin conexión, la raíz del sitio abre el index.html guardado al instalar', async () => {
    const sw = nuevoSw({ disco: true });
    await sw.instalar();
    sw.red.sinConexion = true;
    const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
    assert.deepEqual(await sw.abrir('/', { mode: 'navigate' }), { estado: 200, texto: html });
});

test('sin conexión, una página que nunca se abrió falla igual que sin service worker', async () => {
    const sw = nuevoSw();
    sw.red.sinConexion = true;
    const p = sw.pedir('/instalar.html', { mode: 'navigate' });
    assert.ok(p.atendido);
    await assert.rejects(p.respuesta, TypeError);
    await p.fondo;
    assert.deepEqual(sw.caches.urls(), []);
});

test('páginas: si la red tarda más de 4 s, sirve la copia guardada mientras sigue esperando a la red de fondo', async () => {
    const sw = nuevoSw();
    sw.poner('/instalar.html', 'v1');
    await sw.abrir('/instalar.html', { mode: 'navigate' });
    sw.poner('/instalar.html', 'v2');
    sw.red.manuales.add(absoluta('/instalar.html'));
    const p = sw.pedir('/instalar.html', { mode: 'navigate' });
    assert.deepEqual(sw.reloj.activos(), [4000]);
    sw.reloj.vencer(4000);
    const r = await p.respuesta;
    assert.equal(await r.text(), 'v1', 'venció el límite: la copia guardada');
    sw.red.liberar('/instalar.html');
    await p.fondo;
    assert.equal(await sw.caches.texto('/instalar.html'), 'v2', 'la red de fondo actualiza la copia');
});

test('páginas: una respuesta 5xx cae a la copia guardada si hay una, aunque la red conteste a tiempo', async () => {
    const sw = nuevoSw();
    sw.poner('/instalar.html', 'v1');
    await sw.abrir('/instalar.html', { mode: 'navigate' });
    sw.poner('/instalar.html', 'error del servidor', { estado: 503 });
    assert.deepEqual(await sw.abrir('/instalar.html', { mode: 'navigate' }), { estado: 200, texto: 'v1' });
});

// --- css, js y jsmapa con ?v=: la copia y, de fondo, la red ---------------------------

test('css, js y jsmapa con ?v=: la copia guardada al instante y, de fondo, la de la red (no-cache) para la próxima vez', async () => {
    for (const ruta of ['/css/estilos.css?v=8', '/js/util.js?v=2', '/jsmapa/index.js?v=6']) {
        const sw = nuevoSw();
        sw.poner(ruta, 'v1');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la primera vez, de la red`);
        sw.poner(ruta, 'v2');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la copia guardada`);
        assert.equal(await sw.caches.texto(ruta), 'v2', `${ruta}: actualizada de fondo`);
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: la próxima vez, la nueva`);
        assert.equal(sw.red.pedidos.every((p) => p.cache === 'no-cache'), true, `${ruta}: siempre no-cache`);
        sw.red.sinConexion = true;
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: sin conexión`);
    }
});

test('un css o js con otro ?v= se pide a la red y reemplaza la copia de la versión anterior', async () => {
    const sw = nuevoSw();
    sw.poner('/css/estilos.css?v=8', 'v8');
    await sw.abrir('/css/estilos.css?v=8');
    sw.poner('/css/estilos.css?v=9', 'v9');
    assert.equal((await sw.abrir('/css/estilos.css?v=9')).texto, 'v9');
    assert.deepEqual(sw.caches.urls(), [absoluta('/css/estilos.css?v=9')]);
    // Sin conexión y sin esa versión exacta, la que haya del mismo archivo (mejor que nada).
    sw.red.sinConexion = true;
    assert.equal((await sw.abrir('/css/estilos.css?v=10')).texto, 'v9');
});

// --- leaflet/* e imágenes sin ?v=: primero la red, con límite de tiempo ---------------

test('leaflet/* y js sin ?v= (no cambian de nombre): con conexión siempre la red, nunca una copia vieja', async () => {
    for (const ruta of ['/leaflet/leaflet.js', '/js/coordenadas.js']) {
        const sw = nuevoSw();
        sw.poner(ruta, 'v1');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la primera vez, de la red`);
        sw.poner(ruta, 'v2');
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: con conexión, siempre la de la red`);
        assert.equal(await sw.caches.texto(ruta), 'v2', `${ruta}: se guarda igual, por si se corta la red`);
    }
});

test('leaflet/* e imágenes sin ?v=: sin conexión, la última copia guardada; nunca abiertos fallan', async () => {
    const sw = nuevoSw();
    sw.poner('/leaflet/leaflet.js', 'v1');
    await sw.abrir('/leaflet/leaflet.js');
    sw.red.sinConexion = true;
    assert.equal((await sw.abrir('/leaflet/leaflet.js')).texto, 'v1');
    const nunca = sw.pedir('/leaflet/proj4.js');
    assert.ok(nunca.atendido);
    await assert.rejects(nunca.respuesta, TypeError);
    await nunca.fondo;
});

test('leaflet/* e imágenes sin ?v=: si la red tarda más de 4 s, sirve la copia guardada y la red sigue de fondo', async () => {
    const sw = nuevoSw();
    const ruta = '/leaflet/leaflet.js';
    sw.poner(ruta, 'v1');
    await sw.abrir(ruta); // primera copia guardada
    sw.poner(ruta, 'v2');
    sw.red.manuales.add(absoluta(ruta));
    const p = sw.pedir(ruta);
    assert.deepEqual(sw.reloj.activos(), [4000]);
    sw.reloj.vencer(4000);
    assert.equal((await p.respuesta).status, 200);
    assert.equal(await (await p.respuesta).text(), 'v1', 'venció el límite: la copia guardada');
    sw.red.liberar(ruta); // la red sigue de fondo y actualiza la copia
    await p.fondo;
    assert.equal(await sw.caches.texto(ruta), 'v2');
});

test('leaflet/* e imágenes sin ?v=: si la red tarda y no hay copia guardada, sigue esperando a la red', async () => {
    const sw = nuevoSw();
    const ruta = '/leaflet/jszip.min.js';
    sw.poner(ruta, 'v1');
    sw.red.manuales.add(absoluta(ruta));
    const p = sw.pedir(ruta);
    sw.reloj.vencer(4000);
    await new Promise((r) => setImmediate(r));
    assert.ok(sw.red.enEspera.has(absoluta(ruta)), 'sin copia, sigue esperando a la red (no entrega error por el límite)');
    sw.red.liberar(ruta);
    const r = await p.respuesta;
    assert.equal(await r.text(), 'v1');
    await p.fondo;
});

// --- imagenes/*: siempre stale-while-revalidate, tenga o no ?v= -----------------------

test('imagenes/*: la copia guardada al instante y, de fondo, la de la red, tenga o no ?v= (las fotos casi no cambian; los íconos usan otro nombre)', async () => {
    for (const ruta of ['/imagenes/favicon.png', '/imagenes/icono-192.png?v=3']) {
        const sw = nuevoSw();
        sw.poner(ruta, 'v1');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la primera vez, de la red`);
        sw.poner(ruta, 'v2');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la copia guardada al instante`);
        assert.equal(await sw.caches.texto(ruta), 'v2', `${ruta}: actualizada de fondo`);
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: la próxima vez, la nueva`);
        sw.red.sinConexion = true;
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: sin conexión`);
    }
});

// --- El temporizador del límite de tiempo se limpia en todos los casos ----------------

test('si la red falla antes de vencer el límite de tiempo (y no hay copia guardada), el temporizador se limpia igual', async () => {
    const sw = nuevoSw();
    const ruta = '/leaflet/jszip.min.js'; // nunca se abrió: sin copia guardada
    sw.red.manuales.add(absoluta(ruta));
    const p = sw.pedir(ruta);
    assert.deepEqual(sw.reloj.activos(), [4000], 'el límite arranca con el pedido');
    sw.red.fallar(ruta);
    await assert.rejects(p.respuesta, TypeError);
    await p.fondo;
    assert.deepEqual(sw.reloj.activos(), [], 'el temporizador se limpió al rechazar la red, no solo al vencer el límite');
});

// --- Datos: primero la red -----------------------------------------------------------

test('datos (visor/geojson/*.json): con conexión siempre los de la red, revalidados con el servidor (no-cache)', async () => {
    const sw = nuevoSw();
    const ruta = '/visor/geojson/faja_hito.json';
    sw.poner(ruta, '{"v":1}');
    assert.deepEqual(await sw.abrir(ruta), { estado: 200, texto: '{"v":1}' });
    sw.poner(ruta, '{"v":2}');
    assert.deepEqual(await sw.abrir(ruta), { estado: 200, texto: '{"v":2}' }, 'nunca la copia vieja');
    assert.deepEqual(sw.red.pedidos.map((p) => [p.url, p.cache]), [[absoluta(ruta), 'no-cache'], [absoluta(ruta), 'no-cache']]);
    assert.equal(await sw.caches.texto(ruta), '{"v":2}');
});

test('datos: sin conexión, la última copia de las capas que se abrieron; las que nunca se abrieron fallan', async () => {
    const sw = nuevoSw();
    sw.poner('/visor/geojson/uso_temporal.json', '{"uso":1}');
    sw.poner('/visor/geojson/version.json', '{"generado":"x"}');
    await sw.abrir('/visor/geojson/uso_temporal.json');
    await sw.abrir('/visor/geojson/version.json');
    sw.red.sinConexion = true;
    assert.deepEqual(await sw.abrir('/visor/geojson/uso_temporal.json'), { estado: 200, texto: '{"uso":1}' });
    assert.deepEqual(await sw.abrir('/visor/geojson/version.json'), { estado: 200, texto: '{"generado":"x"}' });
    const nunca = sw.pedir('/visor/geojson/rada_fuente.json');
    assert.ok(nunca.atendido);
    await assert.rejects(nunca.respuesta, TypeError);
    await nunca.fondo;
});

test('datos servidos desde la caché (sin conexión) llevan X-Visor-Origen: cache; los de la red, no', async () => {
    const sw = nuevoSw();
    const ruta = '/visor/geojson/uso_temporal.json';
    sw.poner(ruta, '{"uso":1}');
    const p1 = sw.pedir(ruta);
    const r1 = await p1.respuesta;
    await p1.fondo;
    assert.equal(r1.headers.get('X-Visor-Origen'), null, 'de la red: sin el encabezado');

    sw.red.sinConexion = true;
    const p2 = sw.pedir(ruta);
    const r2 = await p2.respuesta;
    await p2.fondo;
    assert.equal(r2.headers.get('X-Visor-Origen'), 'cache');
    assert.equal(await r2.text(), '{"uso":1}');
});

test('datos: si la red tarda más de 8 s, sirve la copia guardada marcada X-Visor-Origen: cache y sigue de fondo', async () => {
    const sw = nuevoSw();
    const ruta = '/visor/geojson/uso_temporal.json';
    sw.poner(ruta, '{"uso":1}');
    await sw.abrir(ruta);
    sw.poner(ruta, '{"uso":2}');
    sw.red.manuales.add(absoluta(ruta));
    const p = sw.pedir(ruta);
    assert.deepEqual(sw.reloj.activos(), [8000]);
    sw.reloj.vencer(8000);
    const r = await p.respuesta;
    assert.equal(r.headers.get('X-Visor-Origen'), 'cache');
    assert.equal(await r.text(), '{"uso":1}');
    sw.red.liberar(ruta);
    await p.fondo;
    assert.equal(await sw.caches.texto(ruta), '{"uso":2}', 'la red de fondo igual actualiza la copia');
});

test('datos: si la red tarda y la capa nunca se abrió (sin copia), sigue esperando a la red', async () => {
    const sw = nuevoSw();
    const ruta = '/visor/geojson/rada_fuente.json';
    sw.poner(ruta, '{"rada":1}');
    sw.red.manuales.add(absoluta(ruta));
    const p = sw.pedir(ruta);
    sw.reloj.vencer(8000);
    await new Promise((r) => setImmediate(r));
    assert.ok(sw.red.enEspera.has(absoluta(ruta)));
    sw.red.liberar(ruta);
    const r = await p.respuesta;
    assert.equal(await r.text(), '{"rada":1}');
    assert.equal(r.headers.get('X-Visor-Origen'), null, 'llegó de la red, no de la caché');
});

// --- Respuestas que no se guardan --------------------------------------------------------

test('no guarda respuestas que no son 200 ni las redirigidas: las entrega como llegan', async () => {
    const sw = nuevoSw();
    sw.poner('/css/no-existe.css', 'no existe', { estado: 404 });
    sw.poner('/visor/geojson/faja_hito.json', 'error', { estado: 500 });
    sw.poner('/', 'caido', { estado: 503 });
    sw.poner('/js/movido.js', 'movido', { redirigida: true });
    assert.deepEqual(await sw.abrir('/css/no-existe.css'), { estado: 404, texto: 'no existe' });
    assert.deepEqual(await sw.abrir('/visor/geojson/faja_hito.json'), { estado: 500, texto: 'error' });
    assert.deepEqual(await sw.abrir('/', { mode: 'navigate' }), { estado: 503, texto: 'caido' });
    assert.deepEqual(await sw.abrir('/js/movido.js'), { estado: 200, texto: 'movido' });
    assert.deepEqual(sw.caches.urls(), []);
});
