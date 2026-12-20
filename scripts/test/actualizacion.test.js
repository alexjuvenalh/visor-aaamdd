'use strict';

// Pruebas de la lógica de actualización mensual del visor.
// Corren con el test runner de Node: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
    CAPAS,
    DESTINOS,
    ARCHIVO_VERSION,
    redondearCoordenadas,
    ocultarDocumentos,
    ocultarDocumentosEnTexto,
    prepararCapa,
    crearVersion,
    textoVersion,
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    clasificarFaltantes,
    evaluarAplicacion,
    copiarCapas,
    ErrorDeCopia,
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
        sinId: { publicada: 0, nueva: 0 },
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
        sinId: { publicada: 0, nueva: 0 },
        sinCambios: true,
    });
});

test('compararCapa cuenta los ids duplicados de cada capa', () => {
    const publicada = coleccion([punto(1, 0, 0), punto(1, 0, 0)]);
    const nueva = coleccion([punto(1, 0, 0)]);
    assert.deepEqual(compararCapa(publicada, nueva, 'id'), {
        altas: [],
        bajas: [],
        cambios: [{ id: 1, campos: [], geometria: false }],
        duplicados: { publicada: 1, nueva: 0 },
        sinId: { publicada: 0, nueva: 0 },
        sinCambios: false,
    });
});

test('compararCapa compara todos los elementos que comparten un id, en orden', () => {
    const a = punto(1, 0, 0, { n: 'a' });
    const b = punto(1, 0, 0, { n: 'b' });
    const c = punto(1, 0, 0, { n: 'c' });
    const otro = punto(2, 5, 5);
    const resultado = (cambios) => ({
        altas: [],
        bajas: [],
        cambios,
        duplicados: { publicada: 1, nueva: 1 },
        sinId: { publicada: 0, nueva: 0 },
        sinCambios: cambios.length === 0,
    });
    // Un cambio en el segundo elemento del id 1.
    assert.deepEqual(
        compararCapa(coleccion([a, b, otro]), coleccion([a, c, otro]), 'id'),
        resultado([{ id: 1, campos: ['n'], geometria: false }]),
    );
    // Los mismos elementos del id 1 en otro orden.
    assert.deepEqual(
        compararCapa(coleccion([a, b, otro]), coleccion([b, a, otro]), 'id'),
        resultado([{ id: 1, campos: ['n'], geometria: false }]),
    );
    // Mismo grupo en el mismo orden, aunque cambie el lugar de los otros ids: sin cambios.
    assert.deepEqual(compararCapa(coleccion([a, b, otro]), coleccion([otro, a, b]), 'id'), resultado([]));
});

test('compararCapa trata properties null o ausentes como vacías y cuenta aparte los elementos sin id', () => {
    const geometria = { type: 'Point', coordinates: [9, 9] };
    const conPropertiesNull = { type: 'Feature', properties: null, geometry: geometria };
    const sinProperties = { type: 'Feature', geometry: geometria };
    const sinCampoId = { type: 'Feature', properties: { nombre: 'x' }, geometry: geometria };
    const conIdNulo = { type: 'Feature', properties: { id: null }, geometry: geometria };
    const uno = punto(1, 0, 0);
    const resultado = (publicada, nueva) => ({
        altas: [],
        bajas: [],
        cambios: [],
        duplicados: { publicada: 0, nueva: 0 },
        sinId: { publicada, nueva },
        sinCambios: false,
    });
    assert.deepEqual(
        compararCapa(coleccion([uno, conPropertiesNull]), coleccion([uno, sinProperties, sinCampoId, conIdNulo]), 'id'),
        resultado(1, 3),
    );
    assert.deepEqual(compararCapa(coleccion([uno, conPropertiesNull]), coleccion([uno]), 'id'), resultado(1, 0));
    // Aunque sean iguales, los elementos sin id no se pueden comparar: la capa no queda "sin cambios".
    assert.deepEqual(
        compararCapa(coleccion([uno, conPropertiesNull]), coleccion([uno, conPropertiesNull]), 'id'),
        resultado(1, 1),
    );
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

// Escribe un SHP válido de dos puntos (cabecera del .dbf de 65 bytes y registros de 31)
// y devuelve la ruta sin extensión.
function shpDeDosPuntos(dir) {
    const base = path.join(dir, 'RADA');
    escribirShpDePuntos(
        base,
        [{ nombre: 'Archivo', largo: 30 }],
        [
            { x: -69.5, y: -12.25, valores: { Archivo: 'A.pdf' } },
            { x: -70.1, y: -13.75, valores: { Archivo: 'B.pdf' } },
        ],
    );
    return base;
}

// Cada caso arma un SHP nuevo, lo estropea y espera el motivo exacto.
function probarShpEstropeado(casos) {
    const dir = carpetaTemporal('act-shp-');
    try {
        for (const [motivo, estropear] of casos) {
            const base = shpDeDosPuntos(dir);
            estropear(base);
            assert.throws(() => leerPuntosShp(base + '.shp'), { message: motivo }, motivo);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('leerPuntosShp explica el motivo si falta el .dbf', () => {
    probarShpEstropeado([['falta el .dbf', (base) => fs.unlinkSync(base + '.dbf')]]);
});

test('leerPuntosShp explica el motivo si una cabecera está incompleta', () => {
    probarShpEstropeado([
        ['la cabecera del .shp está incompleta', (base) => fs.truncateSync(base + '.shp', 50)],
        ['la cabecera del .dbf está incompleta', (base) => fs.truncateSync(base + '.dbf', 20)],
        ['la cabecera del .dbf está incompleta', (base) => fs.truncateSync(base + '.dbf', 50)],
    ]);
});

test('leerPuntosShp explica el motivo si un registro queda fuera del archivo', () => {
    probarShpEstropeado([
        ['el .shp está cortado', (base) => fs.truncateSync(base + '.shp', 140)],
        ['el .shp está cortado', (base) => fs.truncateSync(base + '.shp', 128)],
        ['el .dbf está cortado', (base) => fs.truncateSync(base + '.dbf', 106)],
        [
            'el registro 1 del .shp está dañado',
            (base) => {
                const shp = fs.readFileSync(base + '.shp');
                shp.writeInt32BE(0, 104);
                fs.writeFileSync(base + '.shp', shp);
            },
        ],
    ]);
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

test('evaluarAplicacion cuenta como bajas los elementos sin id que desaparecen', () => {
    const comparaciones = {
        uso_temporal: { bajas: [], sinId: { publicada: 2, nueva: 0 } },
        faja_hito: { bajas: [7], sinId: { publicada: 1, nueva: 3 } },
        faja_poligono: { bajas: [], sinId: { publicada: 1, nueva: 1 } },
    };
    assert.deepEqual(evaluarAplicacion(comparaciones, { aceptarBajas: false }), {
        permitido: false,
        capasConBajas: ['uso_temporal (2)', 'faja_hito (1)'],
    });
    assert.deepEqual(evaluarAplicacion(comparaciones, { aceptarBajas: true }), {
        permitido: true,
        capasConBajas: ['uso_temporal (2)', 'faja_hito (1)'],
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

// Origen con a.json y b.json nuevos en web y www; el destino tiene la versión vieja.
function prepararCopia(t) {
    const origen = carpetaTemporal('act-origen-');
    const destino = carpetaTemporal('act-destino-');
    t.after(() => {
        fs.rmSync(origen, { recursive: true, force: true });
        fs.rmSync(destino, { recursive: true, force: true });
    });
    for (const sub of DESTINOS) {
        fs.mkdirSync(path.join(origen, sub), { recursive: true });
        fs.mkdirSync(path.join(destino, sub), { recursive: true });
        for (const archivo of ['a.json', 'b.json']) {
            fs.writeFileSync(path.join(origen, sub, archivo), `${sub} nuevo ${archivo}`);
            fs.writeFileSync(path.join(destino, sub, archivo), `viejo ${archivo}`);
        }
    }
    return { origen, destino };
}

// Todos los archivos del destino: muestra qué se reemplazó y si quedó alguna copia provisional.
function contenidoDe(destino) {
    const foto = {};
    for (const sub of DESTINOS) {
        for (const nombre of fs.readdirSync(path.join(destino, sub)).sort()) {
            foto[`${sub}/${nombre}`] = fs.readFileSync(path.join(destino, sub, nombre), 'utf8');
        }
    }
    return foto;
}

const DESTINO_VIEJO = {
    'visor/geojson/a.json': 'viejo a.json',
    'visor/geojson/b.json': 'viejo b.json',
    'www/visor/geojson/a.json': 'viejo a.json',
    'www/visor/geojson/b.json': 'viejo b.json',
};

// Un fs como el real, salvo que `operacion` falla con EBUSY cuando su destino es `ruta`.
function fsQueFalla(operacion, ruta) {
    return {
        ...fs,
        [operacion](desde, hacia, ...resto) {
            if (hacia === ruta) throw Object.assign(new Error('EBUSY: recurso ocupado (simulado)'), { code: 'EBUSY' });
            return fs[operacion](desde, hacia, ...resto);
        },
    };
}

function esperarErrorDeCopia(fn, mensaje, reemplazados) {
    assert.throws(fn, (e) => {
        assert.ok(e instanceof ErrorDeCopia, `se esperaba un ErrorDeCopia: ${e.stack}`);
        assert.equal(e.message, mensaje);
        assert.deepEqual(e.reemplazados, reemplazados);
        return true;
    });
}

test('copiarCapas prepara todas las copias antes de reemplazar un archivo publicado', (t) => {
    const { origen, destino } = prepararCopia(t);
    const relativa = (ruta) => path.relative(destino, ruta).split(path.sep).join('/');
    const pasos = [];
    const sistema = {
        ...fs,
        copyFileSync(desde, hacia) {
            pasos.push(`copia ${relativa(hacia)}`);
            return fs.copyFileSync(desde, hacia);
        },
        renameSync(desde, hacia) {
            pasos.push(`renombra ${relativa(desde)} -> ${relativa(hacia)}`);
            return fs.renameSync(desde, hacia);
        },
    };
    assert.deepEqual(copiarCapas(origen, destino, ['a.json', 'b.json'], sistema), [
        'visor/geojson/a.json',
        'www/visor/geojson/a.json',
        'visor/geojson/b.json',
        'www/visor/geojson/b.json',
    ]);
    assert.deepEqual(pasos, [
        'copia visor/geojson/a.json.actualizando',
        'copia www/visor/geojson/a.json.actualizando',
        'copia visor/geojson/b.json.actualizando',
        'copia www/visor/geojson/b.json.actualizando',
        'renombra visor/geojson/a.json.actualizando -> visor/geojson/a.json',
        'renombra www/visor/geojson/a.json.actualizando -> www/visor/geojson/a.json',
        'renombra visor/geojson/b.json.actualizando -> visor/geojson/b.json',
        'renombra www/visor/geojson/b.json.actualizando -> www/visor/geojson/b.json',
    ]);
    assert.deepEqual(contenidoDe(destino), {
        'visor/geojson/a.json': 'visor/geojson nuevo a.json',
        'visor/geojson/b.json': 'visor/geojson nuevo b.json',
        'www/visor/geojson/a.json': 'www/visor/geojson nuevo a.json',
        'www/visor/geojson/b.json': 'www/visor/geojson nuevo b.json',
    });
});

test('copiarCapas no reemplaza nada si falla al preparar una copia', (t) => {
    const { origen, destino } = prepararCopia(t);
    const sistema = fsQueFalla('copyFileSync', path.join(destino, 'www/visor/geojson/b.json.actualizando'));
    esperarErrorDeCopia(
        () => copiarCapas(origen, destino, ['a.json', 'b.json'], sistema),
        'No pude preparar la copia de www/visor/geojson/b.json (EBUSY); no se reemplazó ningún archivo del visor.',
        [],
    );
    assert.deepEqual(contenidoDe(destino), DESTINO_VIEJO);
});

test('copiarCapas no reemplaza nada si una copia preparada no queda idéntica', (t) => {
    const { origen, destino } = prepararCopia(t);
    const provisional = path.join(destino, 'visor/geojson/b.json.actualizando');
    const sistema = {
        ...fs,
        copyFileSync(desde, hacia) {
            fs.copyFileSync(desde, hacia);
            if (hacia === provisional) fs.appendFileSync(hacia, ' (incompleto)');
        },
    };
    esperarErrorDeCopia(
        () => copiarCapas(origen, destino, ['a.json', 'b.json'], sistema),
        'No pude preparar la copia de visor/geojson/b.json (la copia no quedó idéntica al export); ' +
            'no se reemplazó ningún archivo del visor.',
        [],
    );
    assert.deepEqual(contenidoDe(destino), DESTINO_VIEJO);
});

test('copiarCapas dice qué reemplazó y cómo recuperarlo si falla un renombrado', (t) => {
    const { origen, destino } = prepararCopia(t);
    const sistema = fsQueFalla('renameSync', path.join(destino, 'www/visor/geojson/b.json'));
    esperarErrorDeCopia(
        () => copiarCapas(origen, destino, ['a.json', 'b.json'], sistema),
        'La copia se cortó al reemplazar www/visor/geojson/b.json (EBUSY).\n' +
            'Ya reemplazados: visor/geojson/a.json, www/visor/geojson/a.json, visor/geojson/b.json.\n' +
            'Para recuperar el visor, repetí el comando o restaurá con: ' +
            'git checkout -- visor/geojson/a.json www/visor/geojson/a.json visor/geojson/b.json',
        ['visor/geojson/a.json', 'www/visor/geojson/a.json', 'visor/geojson/b.json'],
    );
    assert.deepEqual(contenidoDe(destino), {
        'visor/geojson/a.json': 'visor/geojson nuevo a.json',
        'visor/geojson/b.json': 'visor/geojson nuevo b.json',
        'www/visor/geojson/a.json': 'www/visor/geojson nuevo a.json',
        'www/visor/geojson/b.json': 'viejo b.json',
    });
});

test('redondearCoordenadas deja 6 decimales en toda geometría, sin simplificar y con los anillos cerrados', () => {
    // Primero y último punto iguales (anillo cerrado); el 2.º y el 3.º quedan iguales al redondear.
    const anillo = [
        [-69.1234564999, -12.0000004],
        [-69.1, -12.0000004],
        [-69.1000004, -12],
        [-69.1, -12.0000006],
        [-69.1234564999, -12.0000004],
    ];
    const coleccion = {
        type: 'FeatureCollection',
        features: [
            {
                type: 'Feature',
                properties: { id: 1, nombre: 'Río', este: '482680.235540', area: 0.123456789 },
                geometry: { type: 'Polygon', coordinates: [anillo] },
            },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [-69.72441420149, -13.98064847851] }, properties: { id: 2 } },
            { type: 'Feature', properties: { id: 3 }, geometry: { type: 'MultiPolygon', coordinates: [[anillo]] } },
            { type: 'Feature', properties: { id: 4 }, geometry: { type: 'LineString', coordinates: [[1.00000049, 2.00000051, 150.1234567]] } },
            {
                type: 'Feature',
                properties: { id: 5 },
                geometry: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1.1234567, 2] }] },
            },
            { type: 'Feature', properties: { id: 6 }, geometry: null },
        ],
    };
    const original = JSON.stringify(coleccion);
    const redondeada = redondearCoordenadas(coleccion);

    assert.equal(JSON.stringify(coleccion), original, 'no modifica la colección recibida');
    const anilloRedondeado = '[[-69.123456,-12],[-69.1,-12],[-69.1,-12],[-69.1,-12.000001],[-69.123456,-12]]';
    assert.equal(
        JSON.stringify(redondeada),
        '{"type":"FeatureCollection","features":[' +
            '{"type":"Feature","properties":{"id":1,"nombre":"Río","este":"482680.235540","area":0.123456789},' +
            `"geometry":{"type":"Polygon","coordinates":[${anilloRedondeado}]}},` +
            '{"type":"Feature","geometry":{"type":"Point","coordinates":[-69.724414,-13.980648]},"properties":{"id":2}},' +
            `{"type":"Feature","properties":{"id":3},"geometry":{"type":"MultiPolygon","coordinates":[[${anilloRedondeado}]]}},` +
            '{"type":"Feature","properties":{"id":4},"geometry":{"type":"LineString","coordinates":[[1,2.000001,150.123457]]}},' +
            '{"type":"Feature","properties":{"id":5},' +
            '"geometry":{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[1.123457,2]}]}},' +
            '{"type":"Feature","properties":{"id":6},"geometry":null}]}',
    );
    const [primero, ...resto] = redondeada.features[0].geometry.coordinates[0];
    assert.deepEqual(resto.pop(), primero, 'el anillo sigue cerrado');
});

test('redondearCoordenadas no cambia lo que ya tiene 6 decimales o menos', () => {
    const coleccion = {
        type: 'FeatureCollection',
        features: [punto(1, -69.123456, -12.000001), punto(2, 0, 1.5), punto(3, -69.9999995, 12.4999995)],
    };
    const una = redondearCoordenadas(coleccion);
    assert.deepEqual(una.features.slice(0, 2), coleccion.features.slice(0, 2));
    assert.deepEqual(redondearCoordenadas(una), una, 'redondear dos veces da lo mismo');
});

test('crearVersion describe cada archivo con sha256, bytes y cantidad de elementos', () => {
    const a = Buffer.from('{"type":"FeatureCollection","features":[]}');
    const b = Buffer.from('{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"n":"ñ"},"geometry":null}]}');
    const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
    const version = crearVersion(
        [
            { archivo: 'b.json', bytes: b, features: 1 },
            { archivo: 'a.json', bytes: a, features: 0 },
        ],
        '2026-12-14T15:00:00.000Z',
    );
    assert.deepEqual(version, {
        generado: '2026-12-14T15:00:00.000Z',
        archivos: {
            'b.json': { sha256: sha256(b), bytes: b.length, features: 1 },
            'a.json': { sha256: sha256(a), bytes: a.length, features: 0 },
        },
    });
    assert.deepEqual(Object.keys(version.archivos), ['b.json', 'a.json'], 'en el orden recibido');
    assert.equal(version.archivos['b.json'].bytes, 100, 'bytes en UTF-8 (la ñ ocupa 2), no caracteres');
    assert.equal(textoVersion(version), JSON.stringify(version, null, 2) + '\n');
    assert.equal(ARCHIVO_VERSION, 'version.json');
    const ahora = Date.now();
    const sinFecha = crearVersion([]);
    assert.match(sinFecha.generado, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.ok(Math.abs(Date.parse(sinFecha.generado) - ahora) < 60000, 'por defecto, la fecha de ahora');
});

test('las capas publicadas tienen las coordenadas redondeadas a 6 decimales y version.json las describe', () => {
    const dir = path.join(__dirname, '..', '..', 'visor', 'geojson');
    const version = JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_VERSION), 'utf8'));
    assert.match(version.generado, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.deepEqual(Object.keys(version.archivos), CAPAS.map((c) => c.archivo));
    for (const capa of CAPAS) {
        const bytes = fs.readFileSync(path.join(dir, capa.archivo));
        const texto = bytes.toString('utf8');
        const datos = JSON.parse(texto);
        assert.deepEqual(
            version.archivos[capa.archivo],
            { sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, features: datos.features.length },
            capa.archivo,
        );
        // Redondear de nuevo no cambia ni un byte: ya está redondeado y con el formato de siempre.
        assert.ok(JSON.stringify(redondearCoordenadas(datos)) === texto, `${capa.archivo} está redondeado`);
    }
});

test('copiarCapas avisa que no reemplazó nada si falla el primer renombrado', (t) => {
    const { origen, destino } = prepararCopia(t);
    const sistema = fsQueFalla('renameSync', path.join(destino, 'visor/geojson/a.json'));
    esperarErrorDeCopia(
        () => copiarCapas(origen, destino, ['a.json', 'b.json'], sistema),
        'La copia se cortó al reemplazar visor/geojson/a.json (EBUSY).\nNo se reemplazó ningún archivo del visor.',
        [],
    );
    assert.deepEqual(contenidoDe(destino), DESTINO_VIEJO);
});

// --- Datos personales en uso_temporal ------------------------------------------------

// Un elemento de uso_temporal, con las properties en el orden del export.
function uso(id, tipo, numero, resumen) {
    return punto(id, -69.1, -12.1, {
        nombre_o_razon_social: 'TITULAR DE PRUEBA',
        tipo_documento: tipo,
        numero_documento: numero,
        resumen,
        sector: 'SECTOR 1',
    });
}

test('ocultarDocumentos deja en null el número de DNI y de RUC 10; el RUC 20 y todo lo demás quedan igual', () => {
    const entrada = coleccion([
        uso(1, 'DNI', '12345678', 'OTORGAR A JUAN PEREZ, CON DNI N° 12345678, EL USO TEMPORAL'),
        uso(2, 'DNI', '1234567', 'OTORGAR A ANA ROJAS, IDENTIFICADA CON DNI Nº 1234567'),
        uso(3, null, 87654321, 'OTORGAR A LUIS DIAZ'),
        uso(4, 'RUC', '10123456789', 'OTORGAR A LUIS DIAZ, CON RUC N° 10123456789'),
        uso(5, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789 (RD N° 0112-2021, CUT 12345-2021)'),
        uso(6, 'DNI', null, null),
        { type: 'Feature', properties: null, geometry: null },
    ]);
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    const esperada = coleccion([
        uso(1, 'DNI', null, 'OTORGAR A JUAN PEREZ, CON DNI N° ********, EL USO TEMPORAL'),
        uso(2, 'DNI', null, 'OTORGAR A ANA ROJAS, IDENTIFICADA CON DNI Nº ********'),
        uso(3, null, null, 'OTORGAR A LUIS DIAZ'),
        uso(4, 'RUC', null, 'OTORGAR A LUIS DIAZ, CON RUC N° ********'),
        uso(5, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789 (RD N° 0112-2021, CUT 12345-2021)'),
        uso(6, 'DNI', null, null),
        { type: 'Feature', properties: null, geometry: null },
    ]);
    // Como texto, para comparar también el orden de las claves.
    assert.equal(JSON.stringify(oculta), JSON.stringify(esperada));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

test('ocultarDocumentosEnTexto cambia por ******** los dígitos del número que sigue a "DNI" y de todo RUC 10', () => {
    const casos = [
        ['CON DNI N° 12345678, EL USO', 'CON DNI N° ********, EL USO'],
        ['CON DNI Nº 1234567.', 'CON DNI Nº ********.'],
        ['IDENTIFICADO CON DNI 12345678 Y', 'IDENTIFICADO CON DNI ******** Y'],
        ['DNI N°12345678', 'DNI N°********'],
        ['DNI N °  12345678', 'DNI N °  ********'],
        ['DNI: 12345678/DNI: N° 87654321', 'DNI: ********/DNI: N° ********'],
        ['con dni nº 12345678', 'con dni nº ********'],
        ['D.N.I. N° 12.345.678', 'D.N.I. N° ********'],
        ['CON RUC N° 10123456789 Y', 'CON RUC N° ******** Y'],
        ['RUC: 10123456789, 10987654321', 'RUC: ********, ********'],
        // Quedan igual: el RUC de una empresa y los números que no son un documento.
        ['CON RUC N° 20123456789', 'CON RUC N° 20123456789'],
        ['RD N° 0112-2021-ANA-AAA.MDD, CUT 12345-2021, 101234567890 M2', 'RD N° 0112-2021-ANA-AAA.MDD, CUT 12345-2021, 101234567890 M2'],
        ['', ''],
    ];
    for (const [texto, esperado] of casos) {
        assert.equal(ocultarDocumentosEnTexto(texto), esperado, texto);
        assert.equal(ocultarDocumentosEnTexto(esperado), esperado, `${texto}: aplicarla dos veces da lo mismo`);
    }
    assert.equal(ocultarDocumentosEnTexto(null), null);
});

test('ocultarDocumentosEnTexto cambia por ******** el número de carné de extranjería y de pasaporte, en mayúsculas o minúsculas y con o sin tilde', () => {
    const casos = [
        ['CON CARNET DE EXTRANJERIA N° 001234567, EL USO', 'CON CARNET DE EXTRANJERIA N° ********, EL USO'],
        ['con carné de extranjería nº 001234567', 'con carné de extranjería nº ********'],
        ['CARNÉ DE EXTRANJERÍA: 001234567.', 'CARNÉ DE EXTRANJERÍA: ********.'],
        ['Carne de Extranjeria Nro. 001.234.567', 'Carne de Extranjeria Nro. ********'],
        ['Carnet extranjería: 123456789', 'Carnet extranjería: ********'],
        // La tilde también puede venir como un carácter aparte (la letra y después el acento).
        ['Carne\u0301 de extranjeri\u0301a: 001234567', 'Carne\u0301 de extranjeri\u0301a: ********'],
        ['IDENTIFICADO CON CE N° 001234567 Y', 'IDENTIFICADO CON CE N° ******** Y'],
        ['C.E. Nº 001234567', 'C.E. Nº ********'],
        ['c.e.: 001234567', 'c.e.: ********'],
        ['C. E. N°001234567', 'C. E. N°********'],
        ['CON PASAPORTE N° 123456789, EL USO', 'CON PASAPORTE N° ********, EL USO'],
        ['pasaporte nro. 123456789', 'pasaporte nro. ********'],
        // El pasaporte de otro país puede tener letras.
        ['Pasaporte: FP123456', 'Pasaporte: ********'],
        ['PASAPORTE Nº C01X00T47-2', 'PASAPORTE Nº ********'],
        [
            'Pasaporte: 123456789/Carnet extranjería: 001234567/DNI: 12345678',
            'Pasaporte: ********/Carnet extranjería: ********/DNI: ********',
        ],
        // Quedan igual: el RUC de una empresa, otras siglas, las palabras con "CE" y lo que no tiene número.
        ['CON PASAPORTE N° 123456789 Y RUC N° 20123456789', 'CON PASAPORTE N° ******** Y RUC N° 20123456789'],
        ['CERCA DEL KM 12, A ONCE 15 M', 'CERCA DEL KM 12, A ONCE 15 M'],
        ['C.E.I. N° 123', 'C.E.I. N° 123'],
        ['PASAPORTE VIGENTE', 'PASAPORTE VIGENTE'],
        ['CARNET DE EXTRANJERIA EN TRAMITE', 'CARNET DE EXTRANJERIA EN TRAMITE'],
    ];
    for (const [texto, esperado] of casos) {
        assert.equal(ocultarDocumentosEnTexto(texto), esperado, texto);
        assert.equal(ocultarDocumentosEnTexto(esperado), esperado, `${texto}: aplicarla dos veces da lo mismo`);
    }
});

test('ocultarDocumentosEnTexto cambia por ******** el RUC 15 y 17, el número que sigue a "DOCUMENTO DE IDENTIDAD" y a "L.E." o "LE", y el DNI escrito en grupos', () => {
    const casos = [
        // El RUC 15 y el 17, como el 10, son de personas naturales.
        ['CON RUC N° 15123456789 Y', 'CON RUC N° ******** Y'],
        ['RUC: 17123456789/RUC: 15987654321', 'RUC: ********/RUC: ********'],
        // El número que sigue a "documento de identidad" (también "documento nacional de identidad").
        ['IDENTIFICADO CON DOCUMENTO DE IDENTIDAD N° 12345678, EL USO', 'IDENTIFICADO CON DOCUMENTO DE IDENTIDAD N° ********, EL USO'],
        ['documento de identidad nº 12345678', 'documento de identidad nº ********'],
        ['DOCUMENTO DE IDENTIDAD 12345678', 'DOCUMENTO DE IDENTIDAD ********'],
        ['DOCUMENTO NACIONAL DE IDENTIDAD (DNI) N° 12345678', 'DOCUMENTO NACIONAL DE IDENTIDAD (DNI) N° ********'],
        // La libreta electoral: "L.E.", "LE" o "libreta electoral".
        ['CON L.E. N° 12345678 Y', 'CON L.E. N° ******** Y'],
        ['CON LE N° 1234567.', 'CON LE N° ********.'],
        ['LE 12345678', 'LE ********'],
        ['l.e.: 12345678', 'l.e.: ********'],
        ['L. E. Nº 12.345.678', 'L. E. Nº ********'],
        ['LIBRETA ELECTORAL N° 12345678', 'LIBRETA ELECTORAL N° ********'],
        // Los dígitos del DNI escritos en grupos, con espacios o puntos.
        ['CON DNI N° 12 345 678, EL USO', 'CON DNI N° ********, EL USO'],
        ['DNI 1 234 567 Y', 'DNI ******** Y'],
        ['DNI: 12.345.678', 'DNI: ********'],
        ['DOCUMENTO DE IDENTIDAD N° 12 345 678', 'DOCUMENTO DE IDENTIDAD N° ********'],
        ['L.E. 12 345 678', 'L.E. ********'],
        // Quedan igual: el RUC de una empresa, los demás números y las palabras con "LE".
        ['CON DNI N° 12345678 123 M2', 'CON DNI N° ******** 123 M2'],
        ['CON RUC N° 20123456789', 'CON RUC N° 20123456789'],
        ['CUT 151234567890, 171234567890 M2, 16123456789', 'CUT 151234567890, 171234567890 M2, 16123456789'],
        ['LEY N° 29338, CALLE 12, VALLE 3, SE LE OTORGA 2 HA', 'LEY N° 29338, CALLE 12, VALLE 3, SE LE OTORGA 2 HA'],
        ['S.R.L. E. 12', 'S.R.L. E. 12'],
        ['DOCUMENTO DE IDENTIDAD VIGENTE', 'DOCUMENTO DE IDENTIDAD VIGENTE'],
        ['PREDIO CON PARTIDA REGISTRAL Nº 11223344', 'PREDIO CON PARTIDA REGISTRAL Nº 11223344'],
    ];
    for (const [texto, esperado] of casos) {
        assert.equal(ocultarDocumentosEnTexto(texto), esperado, texto);
        assert.equal(ocultarDocumentosEnTexto(esperado), esperado, `${texto}: aplicarla dos veces da lo mismo`);
    }
});

test('las capas publicadas no tienen números de DNI, RUC 10, carné de extranjería ni pasaporte', () => {
    const dir = path.join(__dirname, '..', '..', 'visor', 'geojson');
    for (const capa of CAPAS) {
        const texto = fs.readFileSync(path.join(dir, capa.archivo), 'utf8');
        // Sin assert.equal: si falla, el mensaje no muestra ningún número de documento.
        assert.ok(JSON.stringify(prepararCapa(JSON.parse(texto))) === texto, `${capa.archivo}: prepararla de nuevo no cambia ni un byte`);
    }
});

// --- Datos personales en todas las capas ----------------------------------------------

// Un punto de rada_fuente, con las properties en el orden del export.
function rada(id, documento) {
    return punto(id, -69.123456, -12.654321, { usuario: 'USUARIO DE PRUEBA', documento, uso: 'Minero', archivo: '59-RA-0232-2004-02' });
}

test('ocultarDocumentos cambia por ******** los números de DNI y de RUC 10, 15 y 17 del documento de RADA; el RUC 20 y lo demás quedan igual', () => {
    const documentos = [
        ['DNI: 12345678', 'DNI: ********'],
        ['RUC: 10123456789', 'RUC: ********'],
        ['DNI: 12345678/DNI: 87654321/DN', 'DNI: ********/DNI: ********/DN'],
        ['DNI: 1234567', 'DNI: ********'],
        ['RUC: 10987654321,', 'RUC: ********,'],
        // En el documento, un número de 8 dígitos es un DNI aunque la etiqueta diga otra cosa.
        ['RUC: 12345678', 'RUC: ********'],
        [': 12345678', ': ********'],
        // El RUC 15 y el 17 también son de personas naturales.
        ['RUC: 17123456789', 'RUC: ********'],
        ['RUC: 15123456789', 'RUC: ********'],
        // Quedan igual: el RUC de una empresa y lo que no tiene número.
        ['RUC: 20123456789', 'RUC: 20123456789'],
        ['RUC: Organización Comunal', 'RUC: Organización Comunal'],
        [null, null],
    ];
    const entrada = coleccion(documentos.map(([documento], i) => rada(i + 1, documento)));
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    const esperada = coleccion(documentos.map(([, documento], i) => rada(i + 1, documento)));
    // Como texto, para comparar también el orden de las claves y la geometría.
    assert.equal(JSON.stringify(oculta), JSON.stringify(esperada));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

// Un hito y un polígono de faja tal como los exporta producción: con más de 6 decimales.
function hito(id, resumen) {
    return punto(id, -69.72441420149, -13.98064847851, { hito: 'H-1', resumen, archivo: '59-RD-0111-2021-07.pdf' });
}

function faja(id, resumen) {
    return {
        type: 'Feature',
        properties: { id_poligono_faja_marginal: id, nombre_faja: 'TRAMO 1', resumen, sector: 'A' },
        geometry: {
            type: 'Polygon',
            coordinates: [[[-69.1234564999, -12.0000004], [-69.1, -12.1], [-69.2, -12.1], [-69.1234564999, -12.0000004]]],
        },
    };
}

test('prepararCapa redondea y oculta en el resumen de faja_hito y faja_poligono los números de DNI y de RUC 10, como en uso_temporal', () => {
    const resumenes = [
        [
            'SOLICITADO POR JUAN PEREZ, IDENTIFICADO CON DNI N° 12345678, LA DELIMITACION',
            'SOLICITADO POR JUAN PEREZ, IDENTIFICADO CON DNI N° ********, LA DELIMITACION',
        ],
        ['A FAVOR DE LUIS DIAZ, CON RUC N° 10123456789', 'A FAVOR DE LUIS DIAZ, CON RUC N° ********'],
        // Quedan igual: el RUC de una empresa y los números que no son un documento de identidad.
        [
            'A FAVOR DE MINERA S.A.C., CON RUC N° 20123456789 (CUT 12345-2021)',
            'A FAVOR DE MINERA S.A.C., CON RUC N° 20123456789 (CUT 12345-2021)',
        ],
        ['PREDIO CON PARTIDA REGISTRAL Nº 11223344. UBICADO EN EL SECTOR', 'PREDIO CON PARTIDA REGISTRAL Nº 11223344. UBICADO EN EL SECTOR'],
        [null, null],
    ];
    for (const crear of [hito, faja]) {
        const entrada = coleccion(resumenes.map(([resumen], i) => crear(i + 1, resumen)));
        const original = JSON.stringify(entrada);
        const preparada = prepararCapa(entrada);
        assert.equal(JSON.stringify(entrada), original, `${crear.name}: no modifica la colección recibida`);
        // Solo cambian el resumen y el redondeo: las demás properties, el orden de las claves y la geometría quedan.
        const esperada = redondearCoordenadas(coleccion(resumenes.map(([, resumen], i) => crear(i + 1, resumen))));
        assert.equal(JSON.stringify(preparada), JSON.stringify(esperada), crear.name);
        assert.equal(JSON.stringify(prepararCapa(preparada)), JSON.stringify(preparada), `${crear.name}: prepararla dos veces da lo mismo`);
    }
});

test('ocultarDocumentos oculta el carné de extranjería y el pasaporte en el documento de RADA y en todo resumen; el RUC 20 y lo demás quedan', () => {
    // Las capas como las exporta producción o (ocultos) como se publican.
    const capa = (ocultos) => {
        const n = (numero) => (ocultos ? '********' : numero);
        return coleccion([
            rada(1, `Carnet extranjería: ${n('123456789')}`),
            rada(2, `Pasaporte: ${n('123456789')}`),
            rada(3, `CARNÉ DE EXTRANJERÍA: ${n('001234567')}/RUC: 20123456789`),
            uso(4, null, null, `OTORGAR A JOHN SMITH, CON CARNET DE EXTRANJERIA N° ${n('001234567')}, EL USO TEMPORAL`),
            hito(5, `SOLICITADO POR ANA SILVA, CON PASAPORTE N° ${n('FP123456')}, LA DELIMITACION`),
            faja(6, `A FAVOR DE LUIS DIAZ, CON C.E. N° ${n('001234567')}, Y DE MINERA S.A.C., CON RUC N° 20123456789`),
        ]);
    };
    const entrada = capa(false);
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    // Como texto, para comparar también el orden de las claves y la geometría.
    assert.equal(JSON.stringify(oculta), JSON.stringify(capa(true)));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

test('prepararCapa publica uso_temporal como antes: redondeado, numero_documento en null y resumen oculto; el RUC 20 queda', () => {
    const conDecimales = (f) => ({ ...f, geometry: { type: 'Point', coordinates: [-69.12345649, -12.00000051] } });
    const redondeado = (f) => ({ ...f, geometry: { type: 'Point', coordinates: [-69.123456, -12.000001] } });
    const entrada = coleccion(
        [
            uso(1, 'DNI', '12345678', 'OTORGAR A JUAN PEREZ, CON DNI N° 12345678, EL USO TEMPORAL'),
            uso(2, 'RUC', '10123456789', 'OTORGAR A LUIS DIAZ, CON RUC N° 10123456789'),
            uso(3, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789'),
        ].map(conDecimales),
    );
    const esperada = coleccion(
        [
            uso(1, 'DNI', null, 'OTORGAR A JUAN PEREZ, CON DNI N° ********, EL USO TEMPORAL'),
            uso(2, 'RUC', null, 'OTORGAR A LUIS DIAZ, CON RUC N° ********'),
            uso(3, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789'),
        ].map(redondeado),
    );
    assert.equal(JSON.stringify(prepararCapa(entrada)), JSON.stringify(esperada));
});

test('ocultarDocumentos oculta el RUC 15 y 17, la libreta electoral, el documento de identidad y el DNI en grupos en numero_documento, documento y todo resumen; el RUC 20 queda', () => {
    // Las capas como las exporta producción o (ocultos) como se publican.
    const capa = (ocultos) => {
        const n = (numero) => (ocultos ? '********' : numero);
        return coleccion([
            uso(1, 'RUC', ocultos ? null : '15123456789', `OTORGAR A JUAN PEREZ, CON RUC N° ${n('15123456789')}, EL USO TEMPORAL`),
            uso(2, 'RUC', ocultos ? null : '17123456789', `OTORGAR A LUIS DIAZ, CON L.E. N° ${n('12345678')}`),
            uso(3, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789'),
            rada(4, `RUC: ${n('17123456789')}`),
            rada(5, `RUC: ${n('15123456789')}/RUC: 20123456789`),
            hito(6, `SOLICITADO POR ANA SILVA, CON DOCUMENTO DE IDENTIDAD N° ${n('12345678')}, LA DELIMITACION`),
            faja(7, `A FAVOR DE LUIS DIAZ, CON DNI N° ${n('12 345 678')}, Y DE MINERA S.A.C., CON RUC N° 20123456789`),
        ]);
    };
    const entrada = capa(false);
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    // Como texto, para comparar también el orden de las claves y la geometría.
    assert.equal(JSON.stringify(oculta), JSON.stringify(capa(true)));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

test('ocultarDocumentos deja en null el número del carné de extranjería, el pasaporte y la libreta electoral, tenga el largo y las letras que tenga; el RUC 20 queda', () => {
    // tipo_documento y numero_documento como los exporta producción.
    const documentos = [
        ['CE', '001234567'],
        ['C.E.', '1234567890123'],
        ['c. e.', 'X12345'],
        ['CARNET DE EXTRANJERIA', '000123456'],
        ['Carné de Extranjería', '123456'],
        // La tilde también puede venir como un carácter aparte (la letra y después el acento).
        ['CARNE\u0301 DE EXTRANJERI\u0301A', 'AB-1234'],
        ['CARNET EXTRANJERÍA', 123456789],
        ['PASAPORTE', 'FP123456'],
        ['Pasaporte', 'C01X00T47-2'],
        ['LIBRETA ELECTORAL', '1234567'],
        ['L.E.', '123456789'],
        ['LE', '12345'],
        ['DOCUMENTO NACIONAL DE IDENTIDAD', '1234567'],
    ];
    const empresa = uso(20, 'RUC', '20123456789', 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789');
    const entrada = coleccion([...documentos.map(([tipo, numero], i) => uso(i + 1, tipo, numero, null)), empresa]);
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    const esperada = coleccion([...documentos.map(([tipo], i) => uso(i + 1, tipo, null, null)), empresa]);
    // Como texto, para comparar también el orden de las claves.
    assert.equal(JSON.stringify(oculta), JSON.stringify(esperada));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

test('ocultarDocumentosEnTexto cambia por ******** todos los números de una lista que sigue a una sola etiqueta; una cantidad con su unidad, el RUC 20 y lo que sigue a otra palabra quedan', () => {
    const casos = [
        // Una lista separada por "y", "," o "/", con "N°" opcional delante de cada número.
        ['CON DNI N° 12345678 Y 87654321, EL USO', 'CON DNI N° ******** Y ********, EL USO'],
        ['con dni nº 12345678 y 87654321', 'con dni nº ******** y ********'],
        ['CON DNIS N° 12345678, 87654321 Y N° 11223344, EL USO', 'CON DNIS N° ********, ******** Y N° ********, EL USO'],
        ['DNI 12345678 / 87654321', 'DNI ******** / ********'],
        ['DNI: 12345678/87654321,11223344', 'DNI: ********/********,********'],
        ['D.N.I. N° 12.345.678, 8 765 432 Y Nº 1234567.', 'D.N.I. N° ********, ******** Y Nº ********.'],
        // Si el primero ya estaba oculto, los que siguen también se ocultan.
        ['DNI N° ******** Y 87654321', 'DNI N° ******** Y ********'],
        // Lo mismo después de las demás etiquetas.
        ['CON DOCUMENTO DE IDENTIDAD N° 12345678 Y 87654321', 'CON DOCUMENTO DE IDENTIDAD N° ******** Y ********'],
        ['L.E. N° 12345678, 87654321', 'L.E. N° ********, ********'],
        ['CON CARNET DE EXTRANJERIA N° 001234567 Y 007654321', 'CON CARNET DE EXTRANJERIA N° ******** Y ********'],
        ['PASAPORTE N° FP123456 / C01X00T47-2', 'PASAPORTE N° ******** / ********'],
        // Quedan igual: una cantidad con su unidad, el RUC de una empresa y lo que sigue a otra palabra.
        ['CON DNI N° 12345678 123 M2', 'CON DNI N° ******** 123 M2'],
        ['CON DNI N° 12345678, 2 HA', 'CON DNI N° ********, 2 HA'],
        ['CON DNI N° 12345678 Y 2,5 HA', 'CON DNI N° ******** Y 2,5 HA'],
        ['CON DNI N° 12345678, 12 345 678 M2', 'CON DNI N° ********, 12 345 678 M2'],
        ['CON DNI N° 12345678 Y 87654321, 1500.50 M2 Y 3 HAS', 'CON DNI N° ******** Y ********, 1500.50 M2 Y 3 HAS'],
        ['CON DNI N° 12345678 Y 20123456789', 'CON DNI N° ******** Y 20123456789'],
        ['CON DNI N° 12345678 Y RUC N° 20123456789', 'CON DNI N° ******** Y RUC N° 20123456789'],
        ['CON DNI N° 12345678, CUT 12345-2021', 'CON DNI N° ********, CUT 12345-2021'],
        ['CON DNI N° 12345678, PARTIDA REGISTRAL Nº 11223344', 'CON DNI N° ********, PARTIDA REGISTRAL Nº 11223344'],
        ['CON DNI N° 12345678. 2. OTORGAR', 'CON DNI N° ********. 2. OTORGAR'],
        ['CON PASAPORTE N° FP123456 Y 2 HA', 'CON PASAPORTE N° ******** Y 2 HA'],
    ];
    for (const [texto, esperado] of casos) {
        assert.equal(ocultarDocumentosEnTexto(texto), esperado, texto);
        assert.equal(ocultarDocumentosEnTexto(esperado), esperado, `${texto}: aplicarla dos veces da lo mismo`);
    }
});

test('ocultarDocumentos oculta en el documento de RADA todo número de 7 u 8 dígitos, diga lo que diga la etiqueta; el RUC 20 queda, también con un dígito de menos o de más', () => {
    const documentos = [
        // Un DNI que perdió el cero inicial: no puede ser un RUC, que tiene 11 dígitos.
        ['RUC: 1234567', 'RUC: ********'],
        [': 1234567/RUC: 20123456789', ': ********/RUC: 20123456789'],
        ['RUC: 12345678', 'RUC: ********'],
        // Quedan igual: el RUC de una empresa, aunque le falte o le sobre un dígito.
        ['RUC: 20123456789', 'RUC: 20123456789'],
        ['RUC: 2012345678', 'RUC: 2012345678'],
        ['RUC: 220123456789', 'RUC: 220123456789'],
    ];
    const entrada = coleccion(documentos.map(([documento], i) => rada(i + 1, documento)));
    const original = JSON.stringify(entrada);
    const oculta = ocultarDocumentos(entrada);
    assert.equal(JSON.stringify(entrada), original, 'no modifica la colección recibida');
    const esperada = coleccion(documentos.map(([, documento], i) => rada(i + 1, documento)));
    // Como texto, para comparar también el orden de las claves y la geometría.
    assert.equal(JSON.stringify(oculta), JSON.stringify(esperada));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});

function comprobarTextos(casos) {
    for (const [texto, esperado] of casos) {
        assert.equal(ocultarDocumentosEnTexto(texto), esperado, texto);
        assert.equal(ocultarDocumentosEnTexto(esperado), esperado, `${texto}: aplicarla dos veces da lo mismo`);
    }
}

test('ocultarDocumentosEnTexto cambia por ******** el número que sigue a "identificado con" o "identificada con", con "N°" o sin él; una cantidad con su unidad, el RUC 20 y lo que no es un número quedan', () => {
    comprobarTextos([
        [
            'SOLICITADO POR JUAN PEREZ, IDENTIFICADO CON N° 12345678, LA DELIMITACION',
            'SOLICITADO POR JUAN PEREZ, IDENTIFICADO CON N° ********, LA DELIMITACION',
        ],
        ['OTORGAR A ANA ROJAS, IDENTIFICADA CON Nº 1234567.', 'OTORGAR A ANA ROJAS, IDENTIFICADA CON Nº ********.'],
        ['identificada con 12.345.678', 'identificada con ********'],
        ['IDENTIFICADOS CON N° 12345678 Y 87654321', 'IDENTIFICADOS CON N° ******** Y ********'],
        ['IDENTIFICADAS CON NRO.: 12 345 678', 'IDENTIFICADAS CON NRO.: ********'],
        // Si dice el documento, lo oculta su etiqueta.
        ['IDENTIFICADA CON DNI 12345678', 'IDENTIFICADA CON DNI ********'],
        // Quedan igual: una cantidad con su unidad, el RUC de una empresa y lo que no es un número.
        ['IDENTIFICADO CON N° 12345678 123 M2', 'IDENTIFICADO CON N° ******** 123 M2'],
        ['MINERA S.A.C., IDENTIFICADA CON RUC N° 20123456789', 'MINERA S.A.C., IDENTIFICADA CON RUC N° 20123456789'],
        ['MINERA S.A.C., IDENTIFICADA CON N° 20123456789', 'MINERA S.A.C., IDENTIFICADA CON N° 20123456789'],
        ['MINERA S.A.C., IDENTIFICADA CON N° 20-12345678-9', 'MINERA S.A.C., IDENTIFICADA CON N° 20-12345678-9'],
        ['PREDIO IDENTIFICADO CON PARTIDA REGISTRAL Nº 11223344', 'PREDIO IDENTIFICADO CON PARTIDA REGISTRAL Nº 11223344'],
    ]);
});

test('ocultarDocumentosEnTexto cambia por ******** el número que sigue a "DNI" con un guion ("DNI-12345678"); una cantidad con su unidad y el RUC 20 quedan', () => {
    comprobarTextos([
        ['CON DNI-12345678, EL USO', 'CON DNI-********, EL USO'],
        ['con dni - 1234567.', 'con dni - ********.'],
        ['D.N.I.-12.345.678', 'D.N.I.-********'],
        ['DNI N°-12345678', 'DNI N°-********'],
        ['CON DNI-12345678 Y 87654321', 'CON DNI-******** Y ********'],
        // Quedan igual: una cantidad con su unidad, el RUC de una empresa y lo que no tiene número.
        ['CON DNI-12345678 123 M2', 'CON DNI-******** 123 M2'],
        ['CON DNI-12345678 Y RUC N° 20123456789', 'CON DNI-******** Y RUC N° 20123456789'],
        ['DNI-RENIEC', 'DNI-RENIEC'],
    ]);
});

test('ocultarDocumentosEnTexto cambia por ******** el número que sigue a "DNI #"; una cantidad con su unidad y el RUC 20 quedan', () => {
    comprobarTextos([
        ['CON DNI #12345678, EL USO', 'CON DNI #********, EL USO'],
        ['dni#1234567.', 'dni#********.'],
        ['D.N.I. # 12 345 678', 'D.N.I. # ********'],
        ['DNI N° #12345678', 'DNI N° #********'],
        ['CON DNI #12345678 Y 87654321', 'CON DNI #******** Y ********'],
        // Quedan igual: una cantidad con su unidad, el RUC de una empresa y un "#" sin "DNI".
        ['CON DNI #12345678 123 M2', 'CON DNI #******** 123 M2'],
        ['CON DNI #12345678 Y RUC N° 20123456789', 'CON DNI #******** Y RUC N° 20123456789'],
        ['LOTE #12, CALLE #5', 'LOTE #12, CALLE #5'],
    ]);
});

test('ocultarDocumentos cambia por ******** el RUC 10, 15 y 17 escrito con guiones ("10-12345678-9") en todo resumen y en el documento de RADA; el RUC 20 queda en cualquier forma', () => {
    comprobarTextos([
        ['A FAVOR DE LUIS DIAZ, CON RUC N° 10-12345678-9, EL USO', 'A FAVOR DE LUIS DIAZ, CON RUC N° ********, EL USO'],
        ['RUC: 15-12345678-9/RUC: 17-12345678-9', 'RUC: ********/RUC: ********'],
        ['CON RUC N° 10-123456789 Y RUC N° 1712345678-9.', 'CON RUC N° ******** Y RUC N° ********.'],
        // Quedan igual: el RUC de una empresa, con guiones o sin ellos, y los códigos con guiones que no son un RUC.
        ['A FAVOR DE MINERA S.A.C., CON RUC N° 20-12345678-9', 'A FAVOR DE MINERA S.A.C., CON RUC N° 20-12345678-9'],
        ['CON DNI N° 12345678 Y 20-12345678-9', 'CON DNI N° ******** Y 20-12345678-9'],
        ['RD N° 10-2021-ANA-AAA.MDD DEL 15-03-2019', 'RD N° 10-2021-ANA-AAA.MDD DEL 15-03-2019'],
    ]);
    const documentos = [
        ['RUC: 10-12345678-9', 'RUC: ********'],
        ['RUC: 15-12345678-9/RUC: 17-12345678-9', 'RUC: ********/RUC: ********'],
        // El RUC de una empresa queda entero: sus 8 dígitos del medio no son un DNI.
        ['RUC: 20-12345678-9', 'RUC: 20-12345678-9'],
        ['DNI: 12345678/RUC: 20-12345678-9', 'DNI: ********/RUC: 20-12345678-9'],
    ];
    const entrada = coleccion(documentos.map(([documento], i) => rada(i + 1, documento)));
    const oculta = ocultarDocumentos(entrada);
    const esperada = coleccion(documentos.map(([, documento], i) => rada(i + 1, documento)));
    // Como texto, para comparar también el orden de las claves y la geometría.
    assert.equal(JSON.stringify(oculta), JSON.stringify(esperada));
    assert.equal(JSON.stringify(ocultarDocumentos(oculta)), JSON.stringify(oculta), 'aplicarla dos veces da lo mismo');
});
