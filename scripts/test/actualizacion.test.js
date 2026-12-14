'use strict';

// Pruebas de la lógica de actualización mensual del visor.
// Corren con el test runner de Node: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    evaluarAplicacion,
    copiarCapas,
} = require('../lib/actualizacion');

function punto(id, x, y, extra = {}) {
    return {
        type: 'Feature',
        properties: { id, ...extra },
        geometry: { type: 'Point', coordinates: [x, y] },
    };
}

function coleccion(features) {
    return { type: 'FeatureCollection', features };
}

function carpetaTemporal(prefijo) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
}

// Escribe un shapefile de puntos mínimo (.shp, .dbf y .cpg) para las pruebas.
function escribirShpDePuntos(rutaBase, campos, registros) {
    const n = registros.length;
    const shp = Buffer.alloc(100 + n * 28);
    shp.writeInt32BE(9994, 0);
    shp.writeInt32BE(shp.length / 2, 24);
    shp.writeInt32LE(1000, 28);
    shp.writeInt32LE(1, 32);
    registros.forEach((r, i) => {
        const o = 100 + i * 28;
        shp.writeInt32BE(i + 1, o);
        shp.writeInt32BE(10, o + 4);
        shp.writeInt32LE(1, o + 8);
        shp.writeDoubleLE(r.x, o + 12);
        shp.writeDoubleLE(r.y, o + 20);
    });
    fs.writeFileSync(rutaBase + '.shp', shp);

    const largoRegistro = 1 + campos.reduce((s, c) => s + c.largo, 0);
    const largoCabecera = 32 + 32 * campos.length + 1;
    const dbf = Buffer.alloc(largoCabecera + n * largoRegistro + 1, 0x20);
    dbf.fill(0, 0, largoCabecera);
    dbf[0] = 0x03;
    dbf.writeUInt32LE(n, 4);
    dbf.writeUInt16LE(largoCabecera, 8);
    dbf.writeUInt16LE(largoRegistro, 10);
    campos.forEach((c, k) => {
        const o = 32 + k * 32;
        dbf.write(c.nombre, o, 'latin1');
        dbf[o + 11] = 'C'.charCodeAt(0);
        dbf[o + 16] = c.largo;
    });
    dbf[largoCabecera - 1] = 0x0d;
    registros.forEach((r, i) => {
        let o = largoCabecera + i * largoRegistro + 1;
        for (const c of campos) {
            Buffer.from(r.valores[c.nombre] || '', 'utf8').copy(dbf, o);
            o += c.largo;
        }
    });
    dbf[dbf.length - 1] = 0x1a;
    fs.writeFileSync(rutaBase + '.dbf', dbf);
    fs.writeFileSync(rutaBase + '.cpg', 'UTF-8');
}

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
