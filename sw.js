/* sw.js: service worker de la web instalable (PWA) de Visor Hídrico MDD.
 *
 * js/pwa.js lo registra solo en la web, nunca dentro de la app Android (Capacitor).
 * Está pensado para no dejar contenido viejo pegado en el navegador (ni en él, ni en
 * la caché HTTP del propio navegador):
 * - Páginas (navegación), index.html y el manifiesto: primero la red, con un límite de
 *   TIEMPO_PAGINA_MS; si vence y hay copia guardada, se usa esa mientras sigue
 *   esperando a la red de fondo; si no hay copia, sigue esperando a la red. Sin
 *   conexión, la última copia. Una respuesta 5xx también cae a la copia guardada, si
 *   hay una. Con conexión siempre llega lo publicado.
 * - css/, js/, jsmapa/, leaflet/ con ?v= (versionados): la copia guardada al instante y,
 *   de fondo, la de la red (no-cache) para la próxima vez (stale-while-revalidate).
 *   index.html los pide con ?v=N: al subir N se piden de nuevo y queda solo la copia
 *   nueva.
 * - imagenes/ (con ?v= o sin él): siempre la copia guardada al instante y, de fondo, la
 *   de la red (stale-while-revalidate). Las fotos casi nunca cambian y los íconos están
 *   versionados por su propio nombre de archivo.
 * - Los demás archivos estáticos SIN ?v= (por ejemplo leaflet/*.js, si se piden sin la
 *   versión que agrega index.html): primero la red, con un límite de TIEMPO_ESTATICO_MS
 *   y la misma caída a la copia guardada que las páginas (sin el caso 5xx).
 * - Datos (visor/geojson/*.json): primero la red (no-cache), con un límite de
 *   TIEMPO_DATOS_MS y la misma caída a la copia guardada. Una respuesta servida desde
 *   la caché lleva el encabezado X-Visor-Origen: cache, que js/cargar-datos.js usa
 *   para avisar "datos guardados" en la web. Solo se guardan las capas que se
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

const VERSION = 3;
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

// Tiempos máximos de espera a la red antes de resolver con la copia guardada (si hay)
// y, si no hay, seguir esperando a la red: nunca se entrega un error solo por tardar.
const TIEMPO_PAGINA_MS = 4000;
const TIEMPO_DATOS_MS = 8000;
const TIEMPO_ESTATICO_MS = 4000;

// 'pagina', 'estatico-version' (?v=, stale-while-revalidate), 'estatico-red' (sin ?v=,
// primero la red con límite), 'datos' o null: con null el navegador lo pide como
// siempre, sin pasar por la caché.
function estrategia(request) {
    if (request.method !== 'GET') return null;
    const url = new URL(request.url);
    const ruta = rutaEnElSitio(url);
    if (ruta === null || APK.test(ruta)) return null;
    if (request.mode === 'navigate' || PAGINAS.indexOf(ruta) !== -1) return 'pagina';
    if (DATOS.test(ruta)) return 'datos';
    if (ESTATICOS.test(ruta)) {
        // Las imágenes son siempre stale-while-revalidate, tengan o no ?v=: casi nunca
        // cambian y, si lo hacen, los íconos usan otro nombre de archivo.
        if (/^imagenes\//.test(ruta) || url.searchParams.has('v')) return 'estatico-version';
        return 'estatico-red';
    }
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

// Copia guardada, marcada (si se pide) con X-Visor-Origen: cache para que
// js/cargar-datos.js sepa que no son datos frescos.
function conRespaldo(request, error, marcar) {
    return copiaDeRespaldo(request).then(function (copia) {
        if (!copia) throw error;
        return marcar ? marcarOrigenCache(copia) : copia;
    });
}

// Agrega el encabezado X-Visor-Origen: cache a una respuesta guardada (datos servidos
// sin red o por vencimiento del límite de tiempo).
function marcarOrigenCache(respuesta) {
    return respuesta.clone().arrayBuffer().then(function (cuerpo) {
        const headers = new Headers(respuesta.headers);
        headers.set('X-Visor-Origen', 'cache');
        return new Response(cuerpo, { status: respuesta.status, statusText: respuesta.statusText, headers: headers });
    });
}

// Una respuesta 5xx de navegación cae a la copia guardada, si hay una (zonas rurales:
// mejor lo viejo conocido que una página de error del servidor).
function conFallback5xx(request, red) {
    return red.then(function (r) {
        if (r.status < 500) return r;
        return copiaDeRespaldo(request).then(function (copia) { return copia || r; });
    });
}

// Marca interna de que venció el límite de tiempo (nunca sale de este archivo).
const LIMITE = Symbol('limite');

// Primero la red, contra un límite de tiempo (conexiones rurales lentas): si la red
// tarda más de `ms`, se resuelve con la copia guardada si hay una; si no hay, se sigue
// esperando a la red (nunca se entrega un error solo por tardar). Sin conexión (o si la
// red termina fallando), la copia guardada; si tampoco hay, el error de red tal cual.
// `con5xx` hace caer una respuesta 5xx a la copia guardada (solo páginas); `marcarCache`
// agrega X-Visor-Origen: cache a lo que se sirva desde la caché (solo datos).
function redConLimite(request, ms, opciones, con5xx, marcarCache) {
    const pedido = deLaRed(request, opciones);
    const red = con5xx ? conFallback5xx(request, pedido.red) : pedido.red;
    let reloj;
    const limite = new Promise(function (resolve) {
        reloj = setTimeout(function () { resolve(LIMITE); }, ms);
    });
    const respuesta = Promise.race([red, limite])
        .finally(function () { clearTimeout(reloj); })
        .then(function (resultado) {
            if (resultado !== LIMITE) return resultado;
            return copiaDeRespaldo(request).then(function (copia) {
                if (!copia) return red; // sin copia: se sigue esperando a la red
                return marcarCache ? marcarOrigenCache(copia) : copia;
            });
        })
        .catch(function (error) { return conRespaldo(request, error, marcarCache); });
    return { respuesta: respuesta, fondo: pedido.guardado };
}

// La copia guardada al instante y, de fondo, la de la red (no-cache, sin pasar por la
// caché HTTP del navegador) para la próxima vez.
function copiaYRed(request) {
    const pedido = deLaRed(request, { cache: 'no-cache' });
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
    let manejo;
    if (tipo === 'estatico-version') {
        manejo = copiaYRed(event.request);
    } else if (tipo === 'estatico-red') {
        manejo = redConLimite(event.request, TIEMPO_ESTATICO_MS, undefined, false, false);
    } else if (tipo === 'pagina') {
        manejo = redConLimite(event.request, TIEMPO_PAGINA_MS, undefined, true, false);
    } else { // 'datos'
        manejo = redConLimite(event.request, TIEMPO_DATOS_MS, { cache: 'no-cache' }, false, true);
    }
    event.respondWith(manejo.respuesta);
    event.waitUntil(manejo.fondo);
});
