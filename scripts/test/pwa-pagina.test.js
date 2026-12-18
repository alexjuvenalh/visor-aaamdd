'use strict';

// Pruebas de lo que index.html necesita para instalarse como app (PWA) en iPhone, iPad
// y Android: el manifiesto, el ícono de Apple, las etiquetas meta de la app instalada,
// el color de la app y el registro del service worker (js/pwa.js, al final). Además,
// sync-www.ps1 copia a www/ (la app Android) todo lo que index.html enlaza, el
// manifiesto con sus íconos y sw.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');

function leer(relativa) {
    return fs.readFileSync(path.join(RAIZ, relativa), 'utf8');
}

const HTML = leer('index.html');
const HEAD = /<head>([\s\S]*?)<\/head>/i.exec(HTML)[1];

// Etiquetas <nombre ...> de un pedazo de HTML, sin los comentarios.
function etiquetas(html, nombre) {
    const sinComentarios = html.replace(/<!--[\s\S]*?-->/g, ' ');
    return [...sinComentarios.matchAll(new RegExp(`<${nombre}\\s[^>]*>`, 'gi'))].map((m) => m[0]);
}

function atributo(etiqueta, nombre) {
    const m = new RegExp(`\\s${nombre}\\s*=\\s*"([^"]*)"`, 'i').exec(etiqueta);
    return m ? m[1] : null;
}

// Los href de los <link rel="..."> del <head>.
function enlacesRel(rel) {
    return etiquetas(HEAD, 'link').filter((l) => atributo(l, 'rel') === rel).map((l) => atributo(l, 'href'));
}

// Los content de los <meta name="..."> del <head>.
function metas(nombre) {
    return etiquetas(HEAD, 'meta').filter((m) => atributo(m, 'name') === nombre).map((m) => atributo(m, 'content'));
}

// Rutas de los src y href locales de index.html, sin ?v= ni las de otros sitios.
function referenciasLocales(html) {
    const base = new URL('http://visor.local/');
    const rutas = [];
    for (const m of html.matchAll(/\s(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) {
        const valor = m[2].trim();
        if (!valor || valor.startsWith('#')) continue;
        const destino = new URL(valor, base);
        if (destino.origin === base.origin) rutas.push(decodeURIComponent(destino.pathname.slice(1)));
    }
    return rutas;
}

// Archivos de la lista $files de sync-www.ps1, con "/".
function archivosDeSyncWww() {
    const bloque = /\$files\s*=\s*@\(([\s\S]*?)\)/.exec(leer('sync-www.ps1'));
    assert.ok(bloque, 'falta $files = @(...) en sync-www.ps1');
    return [...bloque[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].replace(/\\/g, '/'));
}

test('index.html enlaza el manifiesto y el ícono de Apple (PNG de 180x180)', () => {
    assert.deepEqual(enlacesRel('manifest'), ['manifest.webmanifest']);
    assert.deepEqual(enlacesRel('apple-touch-icon'), ['imagenes/apple-touch-icon.png']);
    const png = fs.readFileSync(path.join(RAIZ, 'imagenes', 'apple-touch-icon.png'));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'no es un PNG');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [180, 180]);
});

test('index.html tiene las etiquetas meta de la app instalada en iPhone, iPad y Android', () => {
    const nombres = [
        'apple-mobile-web-app-capable',
        'mobile-web-app-capable',
        'apple-mobile-web-app-title',
        'apple-mobile-web-app-status-bar-style',
    ];
    assert.deepEqual(nombres.map((n) => [n, metas(n)]), [
        ['apple-mobile-web-app-capable', ['yes']],
        ['mobile-web-app-capable', ['yes']],
        ['apple-mobile-web-app-title', ['Visor Hídrico']],
        // La barra de estado deja ver la app debajo: css/ la tiñe del color de la app y
        // aparta los controles con env(safe-area-inset-*).
        ['apple-mobile-web-app-status-bar-style', ['black-translucent']],
    ]);
});

test('index.html usa el color de la app (#10303A) como theme-color, una sola vez', () => {
    assert.deepEqual(metas('theme-color'), ['#10303A']);
});

test('index.html registra el service worker con js/pwa.js, el último script de la página', () => {
    const scripts = etiquetas(HTML, 'script').map((s) => atributo(s, 'src')).filter(Boolean);
    assert.equal(scripts.at(-1).split('?')[0], 'js/pwa.js');
    assert.ok(fs.existsSync(path.join(RAIZ, 'js', 'pwa.js')), 'falta js/pwa.js');
});

test('sync-www.ps1 copia a www/ el manifiesto, sw.js, js/pwa.js, los íconos y todo lo que index.html enlaza', () => {
    const copiados = new Set(archivosDeSyncWww());
    const iconos = JSON.parse(leer('manifest.webmanifest')).icons.map((i) => i.src);
    const necesarios = new Set([
        ...referenciasLocales(HTML),
        'manifest.webmanifest',
        'sw.js',
        'js/pwa.js',
        'imagenes/apple-touch-icon.png',
        ...iconos,
    ]);
    assert.deepEqual([...necesarios].filter((archivo) => !copiados.has(archivo)), []);
    for (const archivo of necesarios) assert.ok(fs.existsSync(path.join(RAIZ, archivo)), `no existe ${archivo}`);
});
