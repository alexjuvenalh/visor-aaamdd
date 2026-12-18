/* sw.js: service worker de la web instalable (PWA) de Visor Hídrico MDD.
 *
 * js/pwa.js lo registra solo en la web, nunca dentro de la app Android (Capacitor).
 * Está pensado para no dejar contenido viejo pegado en el navegador:
 * - Páginas (navegación), index.html y el manifiesto: primero la red; sin conexión,
 *   la última copia. Con conexión siempre llega lo publicado.
 * - css/, js/, jsmapa/, leaflet/ e imagenes/: la copia guardada al instante y, de
 *   fondo, la de la red para la próxima vez (stale-while-revalidate). index.html los
 *   pide con ?v=N: al subir N se piden de nuevo y queda solo la copia nueva.
 * - Datos (visor/geojson/*.json): primero la red, revalidando con el servidor
 *   (no-cache); sin conexión, la última copia. Solo se guardan las capas que se
 *   abrieron: los datos no se bajan por adelantado.
 * - Nunca atiende pedidos a otros sitios (mapas de Google, GitHub, ana.gob.pe), la
 *   APK (apk/) ni pedidos que no son GET, y no guarda respuestas que no son 200.
 * Al instalarse guarda solo la app: index.html, lo que enlaza (css, js, leaflet,
 * íconos) y el manifiesto con sus íconos.
 * Para cambiar esta estrategia, subir VERSION: al activarse, el service worker nuevo
 * borra las cachés de las versiones anteriores (nunca las de otros, como "visor-datos"
 * de la app Android).
 */
'use strict';

const VERSION = 1;
const PREFIJO = 'visor-pwa-';
const CACHE = PREFIJO + 'v' + VERSION;

// Carpeta del sitio (el alcance de sw.js) e index.html.
const BASE = new URL('./', self.location);
const INDEX = new URL('index.html', BASE).href;
// Además de lo que enlaza index.html: el manifiesto y sus íconos.
const EXTRAS = [
    'manifest.webmanifest',
    'imagenes/icono-192.png',
    'imagenes/icono-512.png',
    'imagenes/icono-maskable-512.png',
];
const PAGINAS = ['', 'index.html', 'manifest.webmanifest'];
const ESTATICOS = /^(?:css|js|jsmapa|leaflet|imagenes)\//;
const DATOS = /^visor\/geojson\/[^/]+\.json$/;
const APK = /^apk\//i;

// Ruta dentro del sitio ("css/estilos.css"), o null si es de otro sitio o de afuera.
function rutaEnElSitio(url) {
    if (url.origin !== BASE.origin || url.pathname.indexOf(BASE.pathname) !== 0) return null;
    return url.pathname.slice(BASE.pathname.length);
}

// 'pagina', 'estatico', 'datos' o null: con null el navegador lo pide como siempre,
// sin pasar por la caché.
function estrategia(request) {
    if (request.method !== 'GET') return null;
    const ruta = rutaEnElSitio(new URL(request.url));
    if (ruta === null || APK.test(ruta)) return null;
    if (request.mode === 'navigate' || PAGINAS.indexOf(ruta) !== -1) return 'pagina';
    if (DATOS.test(ruta)) return 'datos';
    if (ESTATICOS.test(ruta)) return 'estatico';
    return null;
}

// Solo respuestas 200 del mismo sitio y sin redirección (una redirigida no sirve
// después para abrir una página).
function guardable(respuesta) {
    return !!respuesta && respuesta.status === 200 && respuesta.type === 'basic' && !respuesta.redirected;
}

// Guarda la respuesta y borra las copias del mismo archivo con otro ?v=.
async function guardar(pedido, respuesta) {
    const url = new URL(typeof pedido === 'string' ? pedido : pedido.url);
    const cache = await caches.open(CACHE);
    await cache.put(pedido, respuesta);
    const otras = (await cache.keys()).filter(function (k) {
        const otra = new URL(k.url);
        return otra.pathname === url.pathname && otra.href !== url.href;
    });
    await Promise.all(otras.map(function (k) { return cache.delete(k); }));
}

// Copia guardada justo de ese pedido (con su ?v=).
async function copiaExacta(request) {
    const cache = await caches.open(CACHE);
    return cache.match(request);
}

// Sin red: la copia de ese pedido, si no la del mismo archivo con otro ?v= y, para
// la raíz del sitio, el index.html guardado al instalar.
async function copiaDeRespaldo(request) {
    const cache = await caches.open(CACHE);
    return (await cache.match(request)) ||
        (await cache.match(request, { ignoreSearch: true })) ||
        (rutaEnElSitio(new URL(request.url)) === '' ? await cache.match(INDEX) : undefined);
}

// Pide a la red y guarda una copia de lo que llega. La copia se saca antes de que la
// página lea la respuesta: después su cuerpo ya no se puede leer.
function deLaRed(request, opciones) {
    const red = fetch(request, opciones);
    const guardado = red
        .then(function (respuesta) {
            return guardable(respuesta) ? guardar(request, respuesta.clone()) : undefined;
        })
        .catch(function () {});
    return { red: red, guardado: guardado };
}

function conRespaldo(request, error) {
    return copiaDeRespaldo(request).then(function (copia) {
        if (copia) return copia;
        throw error;
    });
}

// Primero la red; si no hay conexión, la copia guardada.
function redPrimero(request, opciones) {
    const pedido = deLaRed(request, opciones);
    const respuesta = pedido.red.catch(function (error) { return conRespaldo(request, error); });
    return { respuesta: respuesta, fondo: pedido.guardado };
}

// La copia guardada al instante y, de fondo, la de la red para la próxima vez.
function copiaYRed(request) {
    const pedido = deLaRed(request);
    const respuesta = copiaExacta(request).then(function (copia) {
        return copia || pedido.red.catch(function (error) { return conRespaldo(request, error); });
    });
    return { respuesta: respuesta, fondo: pedido.guardado };
}

// Guarda index.html, lo que enlaza de la app (css, js, jsmapa, leaflet, imagenes y el
// manifiesto) con su ?v= exacto, y los íconos del manifiesto. Nunca datos ni la APK.
async function precargar() {
    const pagina = await fetch(INDEX, { cache: 'no-cache' });
    if (!guardable(pagina)) throw new Error('sw.js: no se pudo bajar index.html (' + pagina.status + ')');
    const html = await pagina.clone().text();
    await guardar(INDEX, pagina);

    const urls = new Set(EXTRAS.map(function (ruta) { return new URL(ruta, BASE).href; }));
    const enlaces = /\s(?:src|href)\s*=\s*(["'])(.*?)\1/gi;
    let m;
    while ((m = enlaces.exec(html)) !== null) {
        let url;
        try {
            url = new URL(m[2].trim(), INDEX);
        } catch (e) {
            continue;
        }
        url.hash = '';
        const ruta = rutaEnElSitio(url);
        if (ruta !== null && (ESTATICOS.test(ruta) || ruta === 'manifest.webmanifest')) urls.add(url.href);
    }
    // Lo que falle no frena la instalación: se guarda la primera vez que se use.
    await Promise.all(Array.from(urls).map(function (url) {
        return fetch(url)
            .then(function (respuesta) { return guardable(respuesta) ? guardar(url, respuesta) : undefined; })
            .catch(function () {});
    }));
}

self.addEventListener('install', function (event) {
    event.waitUntil(precargar().then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
    event.waitUntil(caches.keys()
        .then(function (nombres) {
            return Promise.all(nombres
                .filter(function (nombre) { return nombre.indexOf(PREFIJO) === 0 && nombre !== CACHE; })
                .map(function (nombre) { return caches.delete(nombre); }));
        })
        .then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
    const tipo = estrategia(event.request);
    if (!tipo) return;
    const manejo = tipo === 'estatico'
        ? copiaYRed(event.request)
        : redPrimero(event.request, tipo === 'datos' ? { cache: 'no-cache' } : undefined);
    event.respondWith(manejo.respuesta);
    event.waitUntil(manejo.fondo);
});
