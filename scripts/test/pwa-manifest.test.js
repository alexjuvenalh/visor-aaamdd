'use strict';

// Pruebas del manifiesto de la web instalable (PWA), manifest.webmanifest en la raíz:
// la app se llama "Visor Hídrico MDD", se describe como proyecto personal y no oficial,
// abre index.html como app (standalone) dentro del sitio, usa el color de la app
// (#10303A) y trae los íconos de 192 y 512 px, más el de 512 "maskable" de Android.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const COLOR = '#10303A';

function manifiesto() {
    return JSON.parse(fs.readFileSync(path.join(RAIZ, 'manifest.webmanifest'), 'utf8'));
}

// [ancho, alto] de un PNG del sitio, o null si el archivo no es un PNG.
function medidasPng(relativa) {
    const png = fs.readFileSync(path.join(RAIZ, relativa));
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

test('el manifiesto llama a la app "Visor Hídrico MDD" ("Visor Hídrico" en corto) y está en español', () => {
    const m = manifiesto();
    assert.deepEqual([m.name, m.short_name, m.lang], ['Visor Hídrico MDD', 'Visor Hídrico', 'es']);
});

test('la descripción del manifiesto dice que es un proyecto personal y no oficial', () => {
    const { description } = manifiesto();
    assert.equal(typeof description, 'string');
    assert.ok(description.includes('Proyecto personal de apoyo'), description);
    assert.match(description, /no es una aplicación oficial/i);
});

test('el manifiesto abre index.html como app (standalone), dentro del sitio', () => {
    const m = manifiesto();
    assert.deepEqual([m.start_url, m.scope, m.display], ['./index.html', './', 'standalone']);
});

test('el manifiesto usa el color de la app (#10303A) de fondo y de tema', () => {
    const m = manifiesto();
    assert.deepEqual([m.background_color, m.theme_color], [COLOR, COLOR]);
});

test('el manifiesto trae los íconos de 192 y 512 px ("any") y el de 512 "maskable", con esas medidas', () => {
    const { icons } = manifiesto();
    assert.deepEqual(icons.map((i) => [i.src, i.sizes, i.type, i.purpose]), [
        ['imagenes/icono-192.png', '192x192', 'image/png', 'any'],
        ['imagenes/icono-512.png', '512x512', 'image/png', 'any'],
        ['imagenes/icono-maskable-512.png', '512x512', 'image/png', 'maskable'],
    ]);
    for (const icono of icons) {
        assert.deepEqual(medidasPng(icono.src), icono.sizes.split('x').map(Number), icono.src);
    }
});
