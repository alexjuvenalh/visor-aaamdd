'use strict';

// Pruebas de la lógica de actualización mensual del visor.
// Corren con el test runner de Node: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    DESTINOS,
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
