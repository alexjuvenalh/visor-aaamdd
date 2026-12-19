'use strict';

// Pruebas de recursos/play/ficha.md, los textos que se pegan en Play Console: entran en
// los límites de Google Play, la descripción empieza con el aviso de que la app no es
// oficial y da la fuente de los datos, y la ficha tiene la política de privacidad, el
// correo de contacto y el público de 18 años o más.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FICHA = fs.readFileSync(path.join(__dirname, '..', '..', 'recursos', 'play', 'ficha.md'), 'utf8');
const PRIVACIDAD = 'https://visoraaamdd.digital/privacidad.html';
const CORREO = 'alexjuvenalh@gmail.com';
const AVISO = 'Aviso: Visor Hídrico MDD es un proyecto personal de apoyo. No es una aplicación oficial ' +
    'de la Autoridad Nacional del Agua (ANA) ni de ninguna entidad del Estado';

// El primer bloque ```text que sigue al título "### <titulo>...".
function bloque(titulo) {
    const inicio = FICHA.indexOf(`\n### ${titulo}`);
    assert.ok(inicio >= 0, `falta el título "### ${titulo}"`);
    const m = /```text\r?\n([\s\S]*?)\r?\n```/.exec(FICHA.slice(inicio));
    assert.ok(m, `falta el bloque de texto de "${titulo}"`);
    return m[1];
}

// Caracteres como los cuenta una persona (una letra con tilde es uno).
const largo = (texto) => [...texto].length;

test('ficha.md: el nombre de la app es "Visor Hídrico MDD" (Play admite hasta 30 caracteres)', () => {
    assert.equal(bloque('Nombre de la app'), 'Visor Hídrico MDD');
});

test('ficha.md: la descripción breve tiene hasta 80 caracteres y dice que es no oficial', () => {
    const breve = bloque('Descripción breve');
    assert.ok(largo(breve) <= 80, `${largo(breve)} caracteres`);
    assert.ok(!breve.includes('\n'), 'una sola línea');
    assert.ok(breve.includes('no oficial'), breve);
});

test('ficha.md: la descripción completa tiene hasta 4000 caracteres, empieza con el aviso y da la fuente de los datos y la privacidad', () => {
    const completa = bloque('Descripción completa');
    assert.ok(largo(completa) <= 4000, `${largo(completa)} caracteres`);
    assert.ok(completa.startsWith(AVISO), completa.slice(0, 200));
    for (const parte of ['Fuente de los datos:', 'https://www.ana.gob.pe', PRIVACIDAD, CORREO]) {
        assert.ok(completa.includes(parte), `falta ${parte}`);
    }
});

test('ficha.md: la descripción completa y las notas dicen qué números de documento se muestran ocultos', () => {
    const frase =
        'Los números de documento de personas naturales (DNI, libreta electoral, RUC 10, 15 y 17, carné de extranjería y pasaporte) se muestran ocultos.';
    for (const titulo of ['Descripción completa', 'Notas de la versión 2.0.0']) {
        assert.ok(bloque(titulo).includes(frase), `falta en "${titulo}": ${frase}`);
    }
});

test('ficha.md: las notas de la versión 2.0.0 tienen hasta 500 caracteres', () => {
    const notas = bloque('Notas de la versión 2.0.0');
    assert.ok(largo(notas) <= 500, `${largo(notas)} caracteres`);
});

test('ficha.md tiene la política de privacidad, el correo, la categoría, el público de 18 años o más y la seguridad de los datos', () => {
    for (const parte of [
        PRIVACIDAD,
        CORREO,
        'Mapas y navegación',
        '18 años o más',
        '## Seguridad de los datos',
        '## Clasificación del contenido',
        '## Capturas de pantalla',
    ]) {
        assert.ok(FICHA.includes(parte), `falta ${parte}`);
    }
});
