'use strict';

// Pruebas de punta a punta del comando actualizar-visor con un generador falso:
// no usan la base de datos ni tocan los archivos reales del visor.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { coleccion, carpetaTemporal, escribirShpDePuntos } = require('./ayudantes');

const CLI = path.join(__dirname, '..', 'actualizar-visor.js');
const SUBS = ['visor/geojson', 'www/visor/geojson'];
const HOST = '10.0.0.67';

// Generador falso: deja registro de cómo lo llamaron y escribe las capas de
// nuevas.json donde indica VISOR_GEOJSON_DIR, en web y www.
const GENERADOR_FALSO = `
const fs = require('fs');
const path = require('path');
const aqui = path.join(__dirname, '..');
fs.writeFileSync(path.join(aqui, 'llamada.json'), JSON.stringify({
    host: process.env.DB_HOST,
    salida: process.env.VISOR_GEOJSON_DIR,
    cwd: process.cwd(),
}));
if (fs.existsSync(path.join(aqui, 'fallar'))) {
    console.error('Error de conexión: timeout');
    process.exit(1);
}
const nuevas = JSON.parse(fs.readFileSync(path.join(aqui, 'nuevas.json'), 'utf8'));
for (const sub of ['visor/geojson', 'www/visor/geojson']) {
    const dir = path.join(process.env.VISOR_GEOJSON_DIR, sub);
    fs.mkdirSync(dir, { recursive: true });
    for (const [archivo, datos] of Object.entries(nuevas)) {
        fs.writeFileSync(path.join(dir, archivo), JSON.stringify(datos));
    }
}
`;

function elemento(campoId, id, x, y, extra = {}) {
    return {
        type: 'Feature',
        properties: { [campoId]: id, ...extra },
        geometry: { type: 'Point', coordinates: [x, y] },
    };
}

function capasBase() {
    return {
        'faja_poligono.json': coleccion([
            elemento('id_poligono_faja_marginal', 1, 0, 0),
            elemento('id_poligono_faja_marginal', 2, 1, 1),
        ]),
        'faja_hito.json': coleccion([
            elemento('id_punto_hito', 10, 0, 0, { archivo: 'X.PDF' }),
            elemento('id_punto_hito', 11, 1, 1),
        ]),
        'uso_temporal.json': coleccion([elemento('id_poligono_aut', 20, 0, 0)]),
        'rada_fuente.json': coleccion([
            elemento('id_rada', 30, -69.1, -12.1, { archivo: 'A.pdf' }),
            elemento('id_rada', 31, -69.2, -12.2, { archivo: 'B.pdf' }),
        ]),
    };
}

// Producción con altas y un cambio de campo, sin bajas.
function nuevasSinBajas() {
    const capas = capasBase();
    capas['faja_hito.json'] = coleccion([
        elemento('id_punto_hito', 10, 0, 0, { archivo: 'X.pdf' }),
        elemento('id_punto_hito', 11, 1, 1),
        elemento('id_punto_hito', 12, 2, 2),
    ]);
    capas['rada_fuente.json'].features.push(elemento('id_rada', 32, -69.3, -12.3, { archivo: 'C.pdf' }));
    return capas;
}

// Producción donde desapareció un punto RADA.
function nuevasConBajas() {
    const capas = capasBase();
    capas['rada_fuente.json'].features.pop();
    return capas;
}

function prepararEscenario({ nuevas, fallar = false, shp = null }) {
    const raiz = carpetaTemporal('act-cli-');
    const visor = path.join(raiz, 'visor-repo');
    const sisgeoalfa = path.join(raiz, 'Sisgeoalfa');
    for (const sub of SUBS) {
        fs.mkdirSync(path.join(visor, sub), { recursive: true });
        for (const [archivo, datos] of Object.entries(capasBase())) {
            fs.writeFileSync(path.join(visor, sub, archivo), JSON.stringify(datos));
        }
    }
    fs.mkdirSync(path.join(sisgeoalfa, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(sisgeoalfa, 'scripts', 'generar-geojson.js'), GENERADOR_FALSO);
    fs.writeFileSync(path.join(sisgeoalfa, 'nuevas.json'), JSON.stringify(nuevas));
    if (fallar) fs.writeFileSync(path.join(sisgeoalfa, 'fallar'), '');
    const rutaShp = path.join(raiz, 'RADA.shp');
    if (shp) {
        escribirShpDePuntos(
            rutaShp.replace(/\.shp$/, ''),
            [{ nombre: 'Archivo', largo: 30 }],
            shp.map((p) => ({ x: p.x, y: p.y, valores: { Archivo: p.archivo } })),
        );
    }
    return { raiz, visor, sisgeoalfa, rutaShp };
}

function correr(esc, args, envExtra = {}) {
    const env = { ...process.env, ...envExtra };
    if (!('VISOR_DB_HOST' in envExtra)) delete env.VISOR_DB_HOST;
    return spawnSync(
        process.execPath,
        [CLI, '--visor', esc.visor, '--sisgeoalfa', esc.sisgeoalfa, '--shp', esc.rutaShp, ...args],
        { encoding: 'utf8', env },
    );
}

function fotografiar(visor) {
    const foto = {};
    for (const sub of SUBS) {
        for (const archivo of fs.readdirSync(path.join(visor, sub))) {
            foto[`${sub}/${archivo}`] = fs.readFileSync(path.join(visor, sub, archivo), 'utf8');
        }
    }
    return foto;
}

function leerLlamada(esc) {
    const ruta = path.join(esc.sisgeoalfa, 'llamada.json');
    return fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null;
}

function limpiar(esc) {
    fs.rmSync(esc.raiz, { recursive: true, force: true });
}

const ENCABEZADO = `Actualización del visor desde producción (${HOST})\n\n`;

test('sin host termina con error y no exporta nada', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase() });
    t.after(() => limpiar(esc));
    const r = correr(esc, []);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Falta el host de producción: usá --host <IP> o la variable VISOR_DB_HOST.\n');
    assert.equal(leerLlamada(esc), null);
});

test('por defecto solo muestra el reporte y no copia nada', (t) => {
    const esc = prepararEscenario({
        nuevas: nuevasSinBajas(),
        shp: [
            { archivo: 'A.pdf', x: -69.1, y: -12.1 },
            { archivo: 'C.pdf', x: -69.3, y: -12.3 },
            { archivo: 'D.pdf', x: -69.4, y: -12.4 },
            { archivo: 'B.pdf', x: -69.25, y: -12.2 },
        ],
    });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: 2 -> 3 | altas 1 (12) | bajas 0 | cambios 1 (archivo 1)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 3 | altas 1 (32) | bajas 0 | cambios 0\n' +
            '\n' +
            'SHP de RADA (4 puntos): 2 no están en producción.\n' +
            '  Nuevos, el importador los cargaría (1):\n' +
            '    - D.pdf (-69.400000, -12.400000)\n' +
            '  Mismo archivo con otra coordenada, el importador no los toca (1):\n' +
            '    - B.pdf (-69.250000, -12.200000)\n' +
            '\n' +
            'Hay cambios en: faja_hito, rada_fuente. Para copiarlos a web y www, repetí con --aplicar.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
    const llamada = leerLlamada(esc);
    assert.equal(llamada.host, HOST);
    assert.ok(llamada.salida.startsWith(os.tmpdir()), 'exporta a una carpeta temporal');
    assert.equal(path.relative(llamada.cwd, esc.sisgeoalfa), '');
    assert.equal(fs.existsSync(llamada.salida), false, 'borra la carpeta temporal al terminar');
});

test('con --aplicar copia a web y www solo las capas que cambiaron', (t) => {
    const nuevas = nuevasSinBajas();
    const esc = prepararEscenario({
        nuevas,
        shp: [
            { archivo: 'A.pdf', x: -69.1, y: -12.1 },
            { archivo: 'B.pdf', x: -69.2, y: -12.2 },
            { archivo: 'C.pdf', x: -69.3, y: -12.3 },
        ],
    });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: 2 -> 3 | altas 1 (12) | bajas 0 | cambios 1 (archivo 1)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 3 | altas 1 (32) | bajas 0 | cambios 0\n' +
            '\n' +
            'SHP de RADA (3 puntos): todos están en producción.\n' +
            '\n' +
            'Copiado a web y www: faja_hito.json, rada_fuente.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    const despues = fotografiar(esc.visor);
    for (const sub of SUBS) {
        assert.equal(despues[`${sub}/faja_hito.json`], JSON.stringify(nuevas['faja_hito.json']));
        assert.equal(despues[`${sub}/rada_fuente.json`], JSON.stringify(nuevas['rada_fuente.json']));
        assert.equal(despues[`${sub}/faja_poligono.json`], antes[`${sub}/faja_poligono.json`]);
        assert.equal(despues[`${sub}/uso_temporal.json`], antes[`${sub}/uso_temporal.json`]);
    }
});

test('con --aplicar se frena si hay bajas y no copia nada', (t) => {
    const esc = prepararEscenario({ nuevas: nuevasConBajas(), shp: [{ archivo: 'A.pdf', x: -69.1, y: -12.1 }] });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 2);
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 1 | altas 0 | bajas 1 (31) | cambios 0\n' +
            '\n' +
            'SHP de RADA (1 punto): todos están en producción.\n',
    );
    assert.equal(
        r.stderr,
        'Hay bajas en: rada_fuente (1). No copié nada; si son correctas, repetí con --aceptar-bajas.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
});

test('con --aplicar --aceptar-bajas copia aunque haya bajas', (t) => {
    const nuevas = nuevasConBajas();
    const esc = prepararEscenario({ nuevas, shp: [{ archivo: 'A.pdf', x: -69.1, y: -12.1 }] });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST, '--aplicar', '--aceptar-bajas']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 1 | altas 0 | bajas 1 (31) | cambios 0\n' +
            '\n' +
            'SHP de RADA (1 punto): todos están en producción.\n' +
            '\n' +
            'Copiado a web y www: rada_fuente.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    const despues = fotografiar(esc.visor);
    for (const sub of SUBS) {
        assert.equal(despues[`${sub}/rada_fuente.json`], JSON.stringify(nuevas['rada_fuente.json']));
    }
});

test('si la exportación falla termina con error y no copia nada', (t) => {
    const esc = prepararEscenario({ nuevas: nuevasSinBajas(), fallar: true });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'La exportación desde producción falló (código 1).\n  Error de conexión: timeout\n');
    assert.deepEqual(fotografiar(esc.visor), antes);
    assert.equal(fs.existsSync(leerLlamada(esc).salida), false, 'borra la carpeta temporal aunque falle');
});

test('toma el host de la variable VISOR_DB_HOST', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase(), shp: [{ archivo: 'A.pdf', x: -69.1, y: -12.1 }] });
    t.after(() => limpiar(esc));
    const r = correr(esc, [], { VISOR_DB_HOST: '10.0.0.99' });
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.ok(r.stdout.startsWith('Actualización del visor desde producción (10.0.0.99)\n'));
    assert.equal(leerLlamada(esc).host, '10.0.0.99');
});

test('sin cambios informa que el visor está al día', (t) => {
    const esc = prepararEscenario({
        nuevas: capasBase(),
        shp: [
            { archivo: 'A.pdf', x: -69.1, y: -12.1 },
            { archivo: 'B.pdf', x: -69.2, y: -12.2 },
        ],
    });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'El visor ya está al día.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
});

test('avisa si no encuentra el SHP y sigue con el reporte', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase() });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            `SHP de RADA: no encontré ${esc.rutaShp}; usá --shp <ruta> para revisarlo.\n` +
            '\n' +
            'El visor ya está al día.\n',
    );
});

test('--help muestra la ayuda y no exporta nada', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase() });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--help']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, require(CLI).AYUDA);
    assert.ok(r.stdout.startsWith('Uso: npm run actualizar -- --host <IP de producción> [opciones]\n'));
    assert.equal(leerLlamada(esc), null);
});

test('una opción desconocida termina con error', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase() });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST, '--xyz']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Opción desconocida: --xyz. Usá --help para ver las opciones.\n');
    assert.equal(leerLlamada(esc), null);
});
