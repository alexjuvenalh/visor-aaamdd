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

// Un sw.js recién cargado, con su red falsa y su Cache Storage vacía. red.archivos es
// URL -> { cuerpo, estado, redirigida }; con red.disco, lo que no está ahí se lee del
// repositorio; con red.sinConexion, todo pedido falla como sin internet.
function nuevoSw({ disco = false } = {}) {
    const red = { archivos: new Map(), disco, sinConexion: false, pedidos: [] };
    const caches = new CachesFalsas();
    const llamadas = { skipWaiting: 0, claim: 0 };
    const oyentes = {};

    async function fetchFalso(pedido, opciones) {
        const url = clave(pedido);
        red.pedidos.push({ url, cache: opciones && opciones.cache });
        if (new URL(url).origin !== ORIGEN) throw new Error(`sw.js no debe pedir a otro sitio: ${url}`);
        if (red.sinConexion) throw new TypeError('Failed to fetch');
        return respuesta(red.archivos.get(url) || (red.disco && delDisco(url)) || { cuerpo: 'no existe', estado: 404 });
    }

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
    const contexto = vm.createContext({ self, caches, fetch: fetchFalso, URL, console });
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

// --- css, js, jsmapa, leaflet e imágenes: la copia y, de fondo, la red ----------------

test('css, js, jsmapa, leaflet e imágenes: la copia guardada al instante y, de fondo, la de la red para la próxima vez', async () => {
    for (const ruta of ['/css/estilos.css?v=8', '/js/util.js?v=2', '/jsmapa/index.js?v=6', '/leaflet/leaflet.js', '/imagenes/favicon.png']) {
        const sw = nuevoSw();
        sw.poner(ruta, 'v1');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la primera vez, de la red`);
        sw.poner(ruta, 'v2');
        assert.equal((await sw.abrir(ruta)).texto, 'v1', `${ruta}: la copia guardada`);
        assert.equal(await sw.caches.texto(ruta), 'v2', `${ruta}: actualizada de fondo`);
        assert.equal((await sw.abrir(ruta)).texto, 'v2', `${ruta}: la próxima vez, la nueva`);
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
