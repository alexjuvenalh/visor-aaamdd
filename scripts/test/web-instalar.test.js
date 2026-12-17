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

test('los enlaces de descarga de la APK siguen siendo los mismos', () => {
    const descargas = enlaces(leer('instalar.html')).map((a) => [atributo(a, 'href'), atributo(a, 'target')]);
    assert.deepEqual(descargas, [
        ['apk/app-release.apk', '_blank'],
        ['https://visoraaamdd.digital/apk/app-release.apk', '_blank'],
    ]);
});
