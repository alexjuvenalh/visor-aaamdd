'use strict';

// Pruebas de la lógica de actualización mensual del visor.
// Corren con el test runner de Node: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    clasificarFaltantes,
    evaluarAplicacion,
    copiarCapas,
} = require('../lib/actualizacion');
const { punto, coleccion, carpetaTemporal, escribirShpDePuntos } = require('./ayudantes');

test('compararCapa detecta altas, bajas y cambios de campos y de geometría', () => {
    const publicada = coleccion([
        punto(1, 0, 0, { nombre: 'a' }),
        punto(2, 1, 1, { nombre: 'b' }),
        punto(3, 2, 2, { nombre: 'c' }),
    ]);
    const nueva = coleccion([
        punto(2, 1, 1, { nombre: 'B' }),
        punto(3, 2.5, 2, { nombre: 'c' }),
        punto(4, 3, 3, { nombre: 'd' }),
    ]);
    assert.deepEqual(compararCapa(publicada, nueva, 'id'), {
        altas: [4],
        bajas: [1],
        cambios: [
            { id: 2, campos: ['nombre'], geometria: false },
            { id: 3, campos: [], geometria: true },
        ],
        duplicados: { publicada: 0, nueva: 0 },
        sinCambios: false,
    });
});

test('compararCapa no cuenta como cambio el orden de los elementos', () => {
    const a = punto(1, 0, 0, { n: 'x' });
    const b = punto(2, 1, 1, { n: 'y' });
    assert.deepEqual(compararCapa(coleccion([a, b]), coleccion([b, a]), 'id'), {
        altas: [],
        bajas: [],
        cambios: [],
        duplicados: { publicada: 0, nueva: 0 },
        sinCambios: true,
    });
});

test('compararCapa cuenta los ids duplicados de cada capa', () => {
    const publicada = coleccion([punto(1, 0, 0), punto(1, 0, 0)]);
    const nueva = coleccion([punto(1, 0, 0)]);
    assert.deepEqual(compararCapa(publicada, nueva, 'id'), {
        altas: [],
        bajas: [],
        cambios: [],
        duplicados: { publicada: 1, nueva: 0 },
        sinCambios: false,
    });
});

test('resumirRangos agrupa ids consecutivos', () => {
    assert.equal(resumirRangos([5, 1, 2, 3, 7, 8]), '1-3, 5, 7-8');
    assert.equal(resumirRangos([42]), '42');
    assert.equal(resumirRangos([]), '-');
});

test('leerPuntosShp lee coordenadas y atributos UTF-8 de un SHP de puntos', () => {
    const dir = carpetaTemporal('act-shp-');
    try {
        const base = path.join(dir, 'RADA');
        escribirShpDePuntos(
            base,
            [
                { nombre: 'Archivo', largo: 30 },
                { nombre: 'Uso', largo: 20 },
            ],
            [
                { x: -69.5, y: -12.25, valores: { Archivo: '59-RA-0001-2026-01.pdf', Uso: 'Acuícola' } },
                { x: -70.1, y: -13.75, valores: { Archivo: '64-RD-0002-2026-02.pdf', Uso: 'Agrícola' } },
            ],
        );
        assert.deepEqual(leerPuntosShp(base + '.shp'), [
            {
                archivo: '59-RA-0001-2026-01.pdf',
                x: -69.5,
                y: -12.25,
                atributos: { Archivo: '59-RA-0001-2026-01.pdf', Uso: 'Acuícola' },
            },
            {
                archivo: '64-RD-0002-2026-02.pdf',
                x: -70.1,
                y: -13.75,
                atributos: { Archivo: '64-RD-0002-2026-02.pdf', Uso: 'Agrícola' },
            },
        ]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('puntosShpFaltantes lista los puntos del SHP que producción no tiene', () => {
    const rada = coleccion([
        punto(10, -69.1, -12.1, { archivo: 'A.pdf' }),
        punto(11, -69.2, -12.2, { archivo: 'B.pdf' }),
    ]);
    const shp = [
        { archivo: 'A.pdf', x: -69.1, y: -12.1, atributos: {} },
        { archivo: 'B.pdf', x: -69.3, y: -12.2, atributos: {} },
        { archivo: 'C.pdf', x: -69.4, y: -12.4, atributos: {} },
        { archivo: 'a.pdf', x: -69.1, y: -12.1, atributos: {} },
        { archivo: '', x: -69.5, y: -12.5, atributos: {} },
    ];
    assert.deepEqual(puntosShpFaltantes(shp, rada), [shp[1], shp[2], shp[3]]);
});

test('clasificarFaltantes separa los puntos nuevos de los que tienen otra coordenada', () => {
    const rada = coleccion([punto(11, -69.2, -12.2, { archivo: 'B.pdf' })]);
    const faltantes = [
        { archivo: 'B.pdf', x: -69.3, y: -12.2, atributos: {} },
        { archivo: 'C.pdf', x: -69.4, y: -12.4, atributos: {} },
    ];
    assert.deepEqual(clasificarFaltantes(faltantes, rada), {
        nuevos: [faltantes[1]],
        otraCoordenada: [faltantes[0]],
    });
});

test('evaluarAplicacion frena la copia si hay bajas sin --aceptar-bajas', () => {
    const conBajas = { faja_hito: { bajas: [] }, rada_fuente: { bajas: [5601, 5602] } };
    assert.deepEqual(evaluarAplicacion(conBajas, { aceptarBajas: false }), {
        permitido: false,
        capasConBajas: ['rada_fuente (2)'],
    });
    assert.deepEqual(evaluarAplicacion(conBajas, { aceptarBajas: true }), {
        permitido: true,
        capasConBajas: ['rada_fuente (2)'],
    });
    assert.deepEqual(evaluarAplicacion({ faja_hito: { bajas: [] } }, { aceptarBajas: false }), {
        permitido: true,
        capasConBajas: [],
    });
});

test('copiarCapas copia solo las capas pedidas a web y www', () => {
    const origen = carpetaTemporal('act-origen-');
    const destino = carpetaTemporal('act-destino-');
    const leer = (...p) => fs.readFileSync(path.join(...p), 'utf8');
    try {
        for (const sub of ['visor/geojson', 'www/visor/geojson']) {
            fs.mkdirSync(path.join(origen, sub), { recursive: true });
            fs.mkdirSync(path.join(destino, sub), { recursive: true });
            fs.writeFileSync(path.join(origen, sub, 'a.json'), sub + ' nuevo a');
            fs.writeFileSync(path.join(origen, sub, 'b.json'), sub + ' nuevo b');
            fs.writeFileSync(path.join(destino, sub, 'a.json'), 'viejo a');
            fs.writeFileSync(path.join(destino, sub, 'b.json'), 'viejo b');
            fs.writeFileSync(path.join(destino, sub, 'c.json'), 'intacto');
        }
        assert.deepEqual(copiarCapas(origen, destino, ['a.json']), [
            'visor/geojson/a.json',
            'www/visor/geojson/a.json',
        ]);
        assert.equal(leer(destino, 'visor/geojson/a.json'), 'visor/geojson nuevo a');
        assert.equal(leer(destino, 'www/visor/geojson/a.json'), 'www/visor/geojson nuevo a');
        for (const sub of ['visor/geojson', 'www/visor/geojson']) {
            assert.equal(leer(destino, sub, 'b.json'), 'viejo b');
            assert.equal(leer(destino, sub, 'c.json'), 'intacto');
        }
    } finally {
        fs.rmSync(origen, { recursive: true, force: true });
        fs.rmSync(destino, { recursive: true, force: true });
    }
});
