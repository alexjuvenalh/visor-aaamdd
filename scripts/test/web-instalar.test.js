'use strict';

// Pruebas de las páginas publicadas (index.html e instalar.html): instalar.html no
// carga nada de otros sitios (el QR es una imagen local) y los enlaces que abren
// otra pestaña no le dan acceso a la página que los abrió.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const PAGINAS = ['index.html', 'instalar.html'];

function leer(pagina) {
    return fs.readFileSync(path.join(RAIZ, pagina), 'utf8');
}

// Etiquetas <a ...> de un HTML, con sus atributos.
function enlaces(html) {
    return [...html.matchAll(/<a\s[^>]*>/gi)].map((m) => m[0]);
}

function atributo(etiqueta, nombre) {
    const m = new RegExp(`\\s${nombre}\\s*=\\s*"([^"]*)"`, 'i').exec(etiqueta);
    return m ? m[1] : null;
}

test('instalar.html no carga imágenes ni scripts de otros sitios', () => {
    const externos = [...leer('instalar.html').matchAll(/\ssrc\s*=\s*"([^"]*)"/gi)]
        .map((m) => m[1])
        .filter((src) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src));
    assert.deepEqual(externos, []);
});

test('el QR de instalar.html es una imagen PNG local de 250x250', () => {
    const qr = /<img\s[^>]*alt="QR para descargar APK"[^>]*>/i.exec(leer('instalar.html'));
    assert.ok(qr, 'falta la imagen del QR');
    assert.equal(atributo(qr[0], 'src'), 'imagenes/qr-apk.png');
    const png = fs.readFileSync(path.join(RAIZ, 'imagenes', 'qr-apk.png'));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'no es un PNG');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [250, 250]);
});

test('los enlaces que abren otra pestaña llevan rel="noopener noreferrer"', () => {
    const sinRel = [];
    for (const pagina of PAGINAS) {
        for (const a of enlaces(leer(pagina))) {
            const target = atributo(a, 'target');
            if (target && target.toLowerCase() === '_blank' && atributo(a, 'rel') !== 'noopener noreferrer') {
                sinRel.push(`${pagina}: ${a}`);
            }
        }
    }
    assert.deepEqual(sinRel, []);
});

// Lo que hay adentro del <div id="..."> de `html`, contando los <div> anidados.
function adentroDelDiv(html, id) {
    const apertura = new RegExp(`<div\\b[^>]*\\sid="${id}"[^>]*>`).exec(html);
    assert.ok(apertura, `falta <div id="${id}">`);
    const inicio = apertura.index + apertura[0].length;
    const divs = /<\/?div\b[^>]*>/g;
    divs.lastIndex = inicio;
    let abiertos = 1;
    for (let m = divs.exec(html); m; m = divs.exec(html)) {
        abiertos += m[0].startsWith('</') ? -1 : 1;
        if (abiertos === 0) return html.slice(inicio, m.index);
    }
    return assert.fail(`<div id="${id}"> no se cierra`);
}

// Texto de un pedazo de HTML, sin etiquetas y con los espacios juntados.
function texto(html) {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

test('instalar.html explica cómo instalar el visor en iPhone y iPad desde Safari, y que funciona sin conexión', () => {
    const seccion = texto(adentroDelDiv(leer('instalar.html'), 'iphone'));
    for (const parte of [
        'iPhone / iPad',
        'visoraaamdd.digital',
        'Safari',
        'Compartir',
        '"Agregar a pantalla de inicio"',
        '"Agregar"',
        'iOS 16.4',
        'otros navegadores',
        'sin conexión',
        'capas que ya abriste',
    ]) {
        assert.ok(seccion.includes(parte), `falta ${parte} en: ${seccion}`);
    }
    // Los pasos en orden: Safari, Compartir, "Agregar a pantalla de inicio" y "Agregar".
    const pasos = ['Safari', 'Compartir', '"Agregar a pantalla de inicio"', '"Agregar"'].map((p) => seccion.indexOf(p));
    assert.deepEqual(pasos, [...pasos].sort((a, b) => a - b), seccion);
});

test('instalar.html ofrece instalar desde Chrome en Android ("Instalar app") como alternativa a la APK', () => {
    const seccion = texto(adentroDelDiv(leer('instalar.html'), 'android-chrome'));
    for (const parte of ['Android', 'Chrome', 'visoraaamdd.digital', '"Instalar app"', 'APK']) {
        assert.ok(seccion.includes(parte), `falta ${parte} en: ${seccion}`);
    }
});

test('instalar.html sigue mostrando la APK: la misma versión en la insignia, el botón y el pie, y sus dos huellas SHA-256', () => {
    const html = leer('instalar.html');
    const version = (patron) => (patron.exec(html) || [])[1];
    const insignia = version(/APK Firmado - (v\d+\.\d+\.\d+)/);
    assert.ok(insignia, 'falta la versión en la insignia');
    assert.deepEqual(
        [version(/Descargar APK (v\d+\.\d+\.\d+)/), version(/Madre de Dios (v\d+\.\d+\.\d+)/)],
        [insignia, insignia],
    );
    for (const id of ['sha256-apk', 'huella-certificado']) {
        assert.match(version(new RegExp(`<code id="${id}">([^<]*)</code>`)) || '', /^[0-9a-f]{64}$/, id);
    }
});

test('los enlaces de descarga de la APK siguen siendo los mismos', () => {
    // Solo los que bajan la APK: instalar.html también enlaza la política de privacidad.
    const descargas = enlaces(leer('instalar.html'))
        .map((a) => [atributo(a, 'href'), atributo(a, 'target')])
        .filter(([href]) => /\.apk$/i.test(href || ''));
    assert.deepEqual(descargas, [
        ['apk/app-release.apk', '_blank'],
        ['https://visoraaamdd.digital/apk/app-release.apk', '_blank'],
    ]);
});
