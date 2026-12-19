'use strict';

// Pruebas de la política de privacidad (privacidad.html, en la raíz): dice quién está
// detrás del visor, qué hace con los datos y con qué servicios se conecta, da el
// correo de contacto y no carga nada de otros sitios. La enlazan la nota "Acerca de"
// de index.html (dentro de la app también) e instalar.html, y sync-www.ps1 la copia a
// la app. Que server.js la sirva se prueba en servidor.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const CORREO = 'alexjuvenalh@gmail.com';
const HTML = leer('privacidad.html');

function leer(relativa) {
    return fs.readFileSync(path.join(RAIZ, relativa), 'utf8');
}

// Texto de un pedazo de HTML, sin comentarios ni etiquetas y con los espacios juntados.
function texto(html) {
    return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

// El elemento con ese id, { html, contenido }, si adentro no tiene otro de su mismo tipo.
function elemento(html, id) {
    const m = new RegExp(`<(\\w+)\\b[^>]*\\sid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    assert.ok(m, `falta el elemento #${id}`);
    return { html: m[0], contenido: m[2] };
}

// Enlaces <a ...>texto</a> de un HTML: { href, texto }.
function enlaces(html) {
    return [...html.matchAll(/<a\s([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({
        href: (/\shref\s*=\s*"([^"]*)"/i.exec(` ${m[1]}`) || [])[1] || null,
        texto: texto(m[2]),
    }));
}

test('privacidad.html es una página en español, con título y encabezado de política de privacidad', () => {
    assert.match(HTML, /^<!DOCTYPE html>/i);
    assert.match(HTML, /<html lang="es">/);
    assert.match(HTML, /<meta charset="UTF-8">/i);
    assert.match(HTML, /<meta name="viewport" content="width=device-width, initial-scale=1\.0">/);
    assert.equal(/<title>([^<]*)<\/title>/.exec(HTML)?.[1], 'Política de privacidad - Visor Hídrico MDD');
    assert.equal(texto(/<h1>([\s\S]*?)<\/h1>/.exec(HTML)?.[1] || ''), 'Política de privacidad');
    assert.equal(texto(elemento(HTML, 'vigencia').contenido), 'Vigente desde el 18 de diciembre de 2026.');
});

// Cada parte de la política, con lo que tiene que decir.
const SECCIONES = {
    responsable: [
        'proyecto personal de apoyo',
        'No es una aplicación oficial de la Autoridad Nacional del Agua (ANA) ni de ninguna entidad del Estado',
        CORREO,
    ],
    datos: ['cuenta', 'analítica', 'publicidad', 'SDK de seguimiento'],
    ubicacion: ['GPS', 'solo cuando usted toca', 'solo en el dispositivo', 'nunca se envía a ningún servidor'],
    archivos: ['KML', 'GeoJSON', 'solo en su dispositivo', 'no se suben a ningún servidor'],
    conexiones: [
        'visoraaamdd.digital',
        'GitHub',
        'Google',
        'www.ana.gob.pe',
        'snirh.ana.gob.pe',
        'sus propias políticas de privacidad',
    ],
    capas: [
        'información pública de la ANA',
        'Los números de documento de personas naturales (DNI, libreta electoral, RUC 10, 15 y 17, carné de extranjería y pasaporte) se ocultan y se ven como "********"',
        'Los RUC de empresas se muestran',
    ],
    menores: ['no está dirigido a niños'],
    cambios: ['esta misma página', CORREO],
};

for (const [id, partes] of Object.entries(SECCIONES)) {
    test(`privacidad.html, sección #${id}: dice ${partes.map((p) => `"${p}"`).join(', ')}`, () => {
        const dice = texto(elemento(HTML, id).contenido);
        for (const parte of partes) assert.ok(dice.includes(parte), `falta "${parte}" en: ${dice}`);
    });
}

test('privacidad.html da el correo de contacto como enlace mailto:', () => {
    assert.ok(
        enlaces(HTML).some((a) => a.href === `mailto:${CORREO}` && a.texto === CORREO),
        `falta <a href="mailto:${CORREO}">${CORREO}</a>`,
    );
});

test('privacidad.html nombra cada sitio con el que el visor se conecta (js/ y jsmapa/)', () => {
    // Fuera de la lista: localhost (la app Android se sirve a sí misma) y maps.google.com,
    // que solo aparece dentro de los KML que se descargan (el ícono de los puntos).
    const propios = ['localhost', 'maps.google.com'];
    const sitios = new Set();
    for (const carpeta of ['js', 'jsmapa']) {
        for (const archivo of fs.readdirSync(path.join(RAIZ, carpeta)).filter((n) => n.endsWith('.js'))) {
            for (const m of leer(path.join(carpeta, archivo)).matchAll(/https:\/\/([a-z0-9.-]+)/gi)) {
                if (!propios.includes(m[1].toLowerCase())) sitios.add(m[1].toLowerCase());
            }
        }
    }
    assert.ok(sitios.size > 0, 'no encontré sitios en js/ ni jsmapa/');
    const conexiones = texto(elemento(HTML, 'conexiones').contenido);
    assert.deepEqual([...sitios].filter((s) => !conexiones.includes(s)), []);
});

test('privacidad.html no carga scripts ni nada de otros sitios', () => {
    assert.doesNotMatch(HTML, /<script\b/i);
    const externos = [...HTML.matchAll(/\ssrc\s*=\s*"([^"]*)"/gi), ...HTML.matchAll(/<link\s[^>]*href\s*=\s*"([^"]*)"/gi)]
        .map((m) => m[1])
        .filter((ruta) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ruta));
    assert.deepEqual(externos, []);
});

test('privacidad.html tiene un enlace para volver al visor (en la app no hay botón Atrás)', () => {
    assert.ok(enlaces(HTML).some((a) => a.href === 'index.html' && a.texto.includes('Volver al visor')));
});

test('la nota "Acerca de" de index.html enlaza la política de privacidad', () => {
    const nota = elemento(leer('index.html'), 'acerca-de');
    assert.deepEqual(
        enlaces(nota.contenido).filter((a) => a.href === 'privacidad.html'),
        [{ href: 'privacidad.html', texto: 'Política de privacidad' }],
    );
});

test('instalar.html enlaza la política de privacidad', () => {
    assert.deepEqual(
        enlaces(leer('instalar.html')).filter((a) => a.href === 'privacidad.html'),
        [{ href: 'privacidad.html', texto: 'Política de privacidad' }],
    );
});

test('sync-www.ps1 copia privacidad.html a la app (www/)', () => {
    const bloque = /\$files\s*=\s*@\(([\s\S]*?)\)/.exec(leer('sync-www.ps1'));
    assert.ok(bloque, 'falta $files = @(...) en sync-www.ps1');
    assert.ok([...bloque[1].matchAll(/"([^"]+)"/g)].some((m) => m[1] === 'privacidad.html'));
});
