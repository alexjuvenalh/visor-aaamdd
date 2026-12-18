'use strict';

// Pruebas de punta a punta del comando actualizar-visor con un generador falso:
// no usan la base de datos ni tocan los archivos reales del visor.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { coleccion, carpetaTemporal, escribirShpDePuntos } = require('./ayudantes');

const CLI = path.join(__dirname, '..', 'actualizar-visor.js');
const SUBS = ['visor/geojson', 'www/visor/geojson'];
const HOST = '10.0.0.67';

// Generador falso: deja registro de cómo lo llamaron y escribe las capas de
// nuevas.json donde indica VISOR_GEOJSON_DIR, en web y www. Un texto se escribe
// tal cual; retoques.json cambia o saca (null) el archivo de una sola copia.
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
const rutaRetoques = path.join(aqui, 'retoques.json');
const retoques = fs.existsSync(rutaRetoques) ? JSON.parse(fs.readFileSync(rutaRetoques, 'utf8')) : {};
for (const sub of ['visor/geojson', 'www/visor/geojson']) {
    const dir = path.join(process.env.VISOR_GEOJSON_DIR, sub);
    fs.mkdirSync(dir, { recursive: true });
    for (const [archivo, datos] of Object.entries(nuevas)) {
        const relativo = sub + '/' + archivo;
        const contenido = relativo in retoques ? retoques[relativo] : datos;
        if (contenido === null) continue;
        fs.writeFileSync(path.join(dir, archivo), typeof contenido === 'string' ? contenido : JSON.stringify(contenido));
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

function prepararEscenario({ nuevas, fallar = false, shp = null, retoques = null }) {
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
    if (retoques) fs.writeFileSync(path.join(sisgeoalfa, 'retoques.json'), JSON.stringify(retoques));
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

// Corre el comando sobre el escenario. Las variables del entorno real que cambian
// el resultado se quitan, salvo que la prueba las pase en envExtra.
function correr(esc, args, envExtra = {}, { conShp = true } = {}) {
    const env = { ...process.env, ...envExtra };
    for (const variable of ['VISOR_DB_HOST', 'VISOR_SHP']) {
        if (!(variable in envExtra)) delete env[variable];
    }
    const base = ['--visor', esc.visor, '--sisgeoalfa', esc.sisgeoalfa];
    if (conShp) base.push('--shp', esc.rutaShp);
    return spawnSync(process.execPath, [CLI, ...base, ...args], { encoding: 'utf8', env });
}

// Contenido de cada archivo publicado (las carpetas se saltean).
function fotografiar(visor) {
    const foto = {};
    for (const sub of SUBS) {
        for (const entrada of fs.readdirSync(path.join(visor, sub), { withFileTypes: true })) {
            if (!entrada.isFile()) continue;
            foto[`${sub}/${entrada.name}`] = fs.readFileSync(path.join(visor, sub, entrada.name), 'utf8');
        }
    }
    return foto;
}

const VERSIONES = SUBS.map((sub) => `${sub}/version.json`);

// La foto del visor sin version.json, para comparar solo las capas.
function sinVersion(foto) {
    const capas = { ...foto };
    for (const ruta of VERSIONES) delete capas[ruta];
    return capas;
}

function leerLlamada(esc) {
    const ruta = path.join(esc.sisgeoalfa, 'llamada.json');
    return fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null;
}

function limpiar(esc) {
    fs.rmSync(esc.raiz, { recursive: true, force: true });
}

const ENCABEZADO = `Actualización del visor desde producción (${HOST})\n\n`;
const SIN_CAMBIOS =
    'faja_poligono: sin cambios (2)\n' +
    'faja_hito: sin cambios (2)\n' +
    'uso_temporal: sin cambios (1)\n' +
    'rada_fuente: sin cambios (2)\n';
const CON_ALTAS =
    'faja_poligono: sin cambios (2)\n' +
    'faja_hito: 2 -> 3 | altas 1 (12) | bajas 0 | cambios 1 (archivo 1)\n' +
    'uso_temporal: sin cambios (1)\n' +
    'rada_fuente: 2 -> 3 | altas 1 (32) | bajas 0 | cambios 0\n';
const COPIADAS_CON_ALTAS =
    'Copiado a web y www: faja_hito.json, rada_fuente.json.\n' +
    'Git queda en tus manos: revisá con git status y decidí el commit.\n';
const SHP_AB = [
    { archivo: 'A.pdf', x: -69.1, y: -12.1 },
    { archivo: 'B.pdf', x: -69.2, y: -12.2 },
];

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

test('--help explica cómo indicar el SHP, sin rutas personales', () => {
    const { AYUDA } = require(CLI);
    assert.ok(AYUDA.includes('\n  --shp <ruta>         SHP de RADA a revisar (o la variable VISOR_SHP).\n'), AYUDA);
    assert.ok(AYUDA.includes('\n  setx VISOR_SHP "<ruta al RADA.shp>"\n'), AYUDA);
    assert.ok(!AYUDA.includes('MDD 2026'), 'sin la ruta personal que se usaba por defecto');
});

test('sin --shp ni VISOR_SHP avisa que omite el control del SHP y sigue', (t) => {
    const nuevas = nuevasSinBajas();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST, '--aplicar'], {}, { conShp: false });
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            CON_ALTAS +
            '\n' +
            'SHP de RADA: sin ruta; indicá --shp <ruta> o la variable VISOR_SHP para revisarlo.\n' +
            '\n' +
            COPIADAS_CON_ALTAS,
    );
    for (const sub of SUBS) {
        assert.equal(fs.readFileSync(path.join(esc.visor, sub, 'faja_hito.json'), 'utf8'), JSON.stringify(nuevas['faja_hito.json']));
    }
});

test('toma el SHP de la variable VISOR_SHP; --shp tiene prioridad', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase(), shp: SHP_AB });
    t.after(() => limpiar(esc));
    const esperado =
        ENCABEZADO +
        SIN_CAMBIOS +
        '\n' +
        'SHP de RADA (2 puntos): todos están en producción.\n' +
        '\n' +
        'El visor ya está al día.\n';
    const conVariable = correr(esc, ['--host', HOST], { VISOR_SHP: esc.rutaShp }, { conShp: false });
    assert.equal(conVariable.status, 0);
    assert.equal(conVariable.stderr, '');
    assert.equal(conVariable.stdout, esperado);
    const conAmbas = correr(esc, ['--host', HOST], { VISOR_SHP: path.join(esc.raiz, 'otro', 'RADA.shp') });
    assert.equal(conAmbas.status, 0);
    assert.equal(conAmbas.stderr, '');
    assert.equal(conAmbas.stdout, esperado);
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

test('si el SHP no tiene .dbf avisa, omite el control y la copia sigue', (t) => {
    const nuevas = nuevasSinBajas();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    fs.unlinkSync(esc.rutaShp.replace(/\.shp$/, '.dbf'));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            CON_ALTAS +
            '\n' +
            `SHP de RADA: no pude leer ${esc.rutaShp} (falta el .dbf); se omite el control.\n` +
            '\n' +
            COPIADAS_CON_ALTAS,
    );
    assert.deepEqual(sinVersion(fotografiar(esc.visor)), {
        ...antes,
        'visor/geojson/faja_hito.json': JSON.stringify(nuevas['faja_hito.json']),
        'www/visor/geojson/faja_hito.json': JSON.stringify(nuevas['faja_hito.json']),
        'visor/geojson/rada_fuente.json': JSON.stringify(nuevas['rada_fuente.json']),
        'www/visor/geojson/rada_fuente.json': JSON.stringify(nuevas['rada_fuente.json']),
    });
});

test('si el SHP está cortado avisa, omite el control y sigue con el reporte', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase(), shp: SHP_AB });
    t.after(() => limpiar(esc));
    fs.truncateSync(esc.rutaShp, 140);
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            SIN_CAMBIOS +
            '\n' +
            `SHP de RADA: no pude leer ${esc.rutaShp} (el .shp está cortado); se omite el control.\n` +
            '\n' +
            'El visor ya está al día.\n',
    );
});

const JSON_CORTADO = '{"type":"FeatureCollection","features":[';

// Corre con --aplicar y comprueba que termina con el error indicado sin tocar el visor.
function esperarErrorSinCopia(esc, stderr) {
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, stderr);
    assert.deepEqual(fotografiar(esc.visor), antes);
}

test('si la exportación no es JSON válido termina con error y no copia nada', (t) => {
    const nuevas = nuevasSinBajas();
    nuevas['uso_temporal.json'] = JSON_CORTADO;
    const esc = prepararEscenario({ nuevas });
    t.after(() => limpiar(esc));
    esperarErrorSinCopia(
        esc,
        'La exportación de uso_temporal no es un GeoJSON válido (JSON mal formado: Unexpected end of JSON input).\n',
    );
});

test('si la exportación no es una FeatureCollection termina con error y no copia nada', (t) => {
    const nuevas = nuevasSinBajas();
    nuevas['uso_temporal.json'] = { type: 'Feature', properties: {}, geometry: null };
    const esc = prepararEscenario({ nuevas });
    t.after(() => limpiar(esc));
    esperarErrorSinCopia(
        esc,
        'La exportación de uso_temporal no es un GeoJSON válido (se esperaba una FeatureCollection).\n',
    );
});

test('si un archivo publicado no es JSON válido termina con error y no copia nada', (t) => {
    const esc = prepararEscenario({ nuevas: nuevasSinBajas() });
    t.after(() => limpiar(esc));
    fs.writeFileSync(path.join(esc.visor, 'visor/geojson/rada_fuente.json'), JSON_CORTADO);
    esperarErrorSinCopia(
        esc,
        'El archivo publicado visor/geojson/rada_fuente.json no es un GeoJSON válido ' +
            '(JSON mal formado: Unexpected end of JSON input).\n',
    );
});

test('si un archivo publicado no es una FeatureCollection termina con error y no copia nada', (t) => {
    const esc = prepararEscenario({ nuevas: nuevasSinBajas() });
    t.after(() => limpiar(esc));
    fs.writeFileSync(path.join(esc.visor, 'visor/geojson/uso_temporal.json'), JSON.stringify([]));
    esperarErrorSinCopia(
        esc,
        'El archivo publicado visor/geojson/uso_temporal.json no es un GeoJSON válido ' +
            '(se esperaba una FeatureCollection).\n',
    );
});

test('acepta la marca BOM de UTF-8 en la exportación y en el visor', (t) => {
    const nuevas = capasBase();
    nuevas['uso_temporal.json'] = '\ufeff' + JSON.stringify(nuevas['uso_temporal.json']);
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    for (const sub of SUBS) {
        fs.writeFileSync(path.join(esc.visor, sub, 'faja_hito.json'), '\ufeff' + JSON.stringify(capasBase()['faja_hito.json']));
    }
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            SIN_CAMBIOS +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'El visor ya está al día.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
});

test('si la exportación no generó una capa termina con error y no copia nada', (t) => {
    const esc = prepararEscenario({
        nuevas: nuevasSinBajas(),
        retoques: { 'www/visor/geojson/uso_temporal.json': null },
    });
    t.after(() => limpiar(esc));
    esperarErrorSinCopia(esc, 'La exportación no generó www/visor/geojson/uso_temporal.json.\n');
});

test('si la exportación dejó distintas web y www termina con error y no copia nada', (t) => {
    const esc = prepararEscenario({
        nuevas: nuevasSinBajas(),
        retoques: { 'www/visor/geojson/faja_hito.json': capasBase()['faja_hito.json'] },
    });
    t.after(() => limpiar(esc));
    esperarErrorSinCopia(esc, 'La exportación dejó distintas las copias web y www de faja_hito.\n');
});

test('si en el visor no coinciden web y www avisa, y --aplicar copia esa capa aunque no cambió', (t) => {
    const nuevas = capasBase();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    fs.writeFileSync(path.join(esc.visor, 'www/visor/geojson/uso_temporal.json'), JSON.stringify(coleccion([])));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            SIN_CAMBIOS +
            'Aviso: en el visor, web y www de uso_temporal no coinciden; --aplicar las deja iguales.\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'Copiado a web y www: uso_temporal.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    assert.deepEqual(sinVersion(fotografiar(esc.visor)), {
        ...antes,
        'www/visor/geojson/uso_temporal.json': JSON.stringify(nuevas['uso_temporal.json']),
    });
});

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

function poligono(id, anillo) {
    return {
        type: 'Feature',
        properties: { id_poligono_faja_marginal: id },
        geometry: { type: 'Polygon', coordinates: [anillo] },
    };
}

test('con --aplicar copia las capas con las coordenadas redondeadas a 6 decimales y escribe version.json en web y www', (t) => {
    const nuevas = nuevasSinBajas();
    nuevas['faja_poligono.json'].features[1] = poligono(2, [
        [-69.1234564999, -12.0000004],
        [-69.1, -12.0000006],
        [-69.1000004, -12],
        [-69.1234564999, -12.0000004],
    ]);
    nuevas['faja_hito.json'].features[2] = elemento('id_punto_hito', 12, -69.72441420149, -13.98064847851);
    const esperadas = nuevasSinBajas();
    esperadas['faja_poligono.json'].features[1] = poligono(2, [
        [-69.123456, -12],
        [-69.1, -12.000001],
        [-69.1, -12],
        [-69.123456, -12],
    ]);
    esperadas['faja_hito.json'].features[2] = elemento('id_punto_hito', 12, -69.724414, -13.980648);
    const esc = prepararEscenario({ nuevas, shp: [...SHP_AB, { archivo: 'C.pdf', x: -69.3, y: -12.3 }] });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const desde = Date.now();
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    const hasta = Date.now();
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: 2 -> 2 | altas 0 | bajas 0 | cambios 1 (geometría 1)\n' +
            'faja_hito: 2 -> 3 | altas 1 (12) | bajas 0 | cambios 1 (archivo 1)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 3 | altas 1 (32) | bajas 0 | cambios 0\n' +
            '\n' +
            'SHP de RADA (3 puntos): todos están en producción.\n' +
            '\n' +
            'Copiado a web y www: faja_poligono.json, faja_hito.json, rada_fuente.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    const despues = fotografiar(esc.visor);
    const copiadas = {};
    for (const sub of SUBS) {
        for (const archivo of ['faja_poligono.json', 'faja_hito.json', 'rada_fuente.json']) {
            copiadas[`${sub}/${archivo}`] = JSON.stringify(esperadas[archivo]);
        }
    }
    assert.deepEqual(sinVersion(despues), { ...antes, ...copiadas });

    // version.json: el mismo en web y www; describe las cuatro capas tal como quedaron publicadas.
    const texto = despues['visor/geojson/version.json'];
    assert.equal(despues['www/visor/geojson/version.json'], texto);
    const version = JSON.parse(texto);
    assert.equal(texto, JSON.stringify(version, null, 2) + '\n');
    assert.deepEqual(Object.keys(version), ['generado', 'archivos']);
    assert.match(version.generado, ISO);
    assert.ok(desde <= Date.parse(version.generado) && Date.parse(version.generado) <= hasta, version.generado);
    const archivos = {};
    for (const archivo of ['faja_poligono.json', 'faja_hito.json', 'uso_temporal.json', 'rada_fuente.json']) {
        const bytes = fs.readFileSync(path.join(esc.visor, 'visor/geojson', archivo));
        archivos[archivo] = {
            sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
            bytes: bytes.length,
            features: JSON.parse(bytes.toString('utf8')).features.length,
        };
    }
    assert.deepEqual(version.archivos, archivos);
    assert.deepEqual(Object.keys(version.archivos), Object.keys(archivos), 'en el orden de las capas');
});

test('el reporte compara con las coordenadas redondeadas: lo que cambia después del sexto decimal no cuenta', (t) => {
    const nuevas = capasBase();
    // 0,0000004 grados son unos 4 cm: redondeado, el hito queda donde ya está publicado.
    nuevas['faja_hito.json'].features[1].geometry.coordinates = [1.0000004, 0.9999996];
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            SIN_CAMBIOS +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'El visor ya está al día.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes, 'no copia nada ni escribe version.json');
});

test('con coordenadas de hasta 6 decimales, el reporte, la salida de --aplicar y lo copiado quedan como antes', (t) => {
    const nuevas = nuevasSinBajas();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const shp = 'SHP de RADA (2 puntos): todos están en producción.\n';
    const reporte = correr(esc, ['--host', HOST]);
    assert.equal(reporte.status, 0);
    assert.equal(reporte.stderr, '');
    assert.equal(
        reporte.stdout,
        ENCABEZADO +
            CON_ALTAS +
            '\n' +
            shp +
            '\n' +
            'Hay cambios en: faja_hito, rada_fuente. Para copiarlos a web y www, repetí con --aplicar.\n',
    );
    const aplicar = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(aplicar.status, 0);
    assert.equal(aplicar.stderr, '');
    assert.equal(aplicar.stdout, ENCABEZADO + CON_ALTAS + '\n' + shp + '\n' + COPIADAS_CON_ALTAS);
    for (const sub of SUBS) {
        for (const archivo of ['faja_hito.json', 'rada_fuente.json']) {
            assert.equal(
                fs.readFileSync(path.join(esc.visor, sub, archivo), 'utf8'),
                JSON.stringify(nuevas[archivo]),
                `${sub}/${archivo}: los mismos bytes que exportó producción`,
            );
        }
    }
});

// uso_temporal tal como lo exporta producción: con los números de documento.
function usoConDocumentos() {
    return coleccion([
        elemento('id_poligono_aut', 20, 0, 0, {
            nombre_o_razon_social: 'JUAN PEREZ',
            tipo_documento: 'DNI',
            numero_documento: '12345678',
            resumen: 'OTORGAR A JUAN PEREZ, CON DNI N° 12345678, EL USO TEMPORAL',
            sector: 'A',
        }),
        elemento('id_poligono_aut', 21, 1, 1, {
            nombre_o_razon_social: 'LUIS DIAZ',
            tipo_documento: 'RUC',
            numero_documento: '10123456789',
            resumen: 'OTORGAR A LUIS DIAZ, CON RUC N° 10123456789',
            sector: 'B',
        }),
        elemento('id_poligono_aut', 22, 2, 2, {
            nombre_o_razon_social: 'MINERA S.A.C.',
            tipo_documento: 'RUC',
            numero_documento: '20123456789',
            resumen: 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789',
            sector: 'C',
        }),
    ]);
}

// Lo que se publica: sin el DNI ni el RUC 10, ni en su campo ni en el resumen.
function usoOculto() {
    const uso = usoConDocumentos();
    Object.assign(uso.features[0].properties, {
        numero_documento: null,
        resumen: 'OTORGAR A JUAN PEREZ, CON DNI N° ********, EL USO TEMPORAL',
    });
    Object.assign(uso.features[1].properties, { numero_documento: null, resumen: 'OTORGAR A LUIS DIAZ, CON RUC N° ********' });
    return uso;
}

const sha256De = (texto) => crypto.createHash('sha256').update(texto).digest('hex');

test('con --aplicar, uso_temporal se publica sin los números de DNI ni de RUC 10; el RUC 20 y lo demás quedan', (t) => {
    const nuevas = capasBase();
    nuevas['uso_temporal.json'] = usoConDocumentos();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    // El visor publicaba los números, como antes de ocultarlos.
    for (const sub of SUBS) {
        fs.writeFileSync(path.join(esc.visor, sub, 'uso_temporal.json'), JSON.stringify(usoConDocumentos()));
    }
    const antes = fotografiar(esc.visor);
    const shp = 'SHP de RADA (2 puntos): todos están en producción.\n';
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: 3 -> 3 | altas 0 | bajas 0 | cambios 2 (numero_documento 2, resumen 2)\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            shp +
            '\n' +
            'Copiado a web y www: uso_temporal.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    const despues = fotografiar(esc.visor);
    const oculto = JSON.stringify(usoOculto());
    assert.deepEqual(sinVersion(despues), {
        ...antes,
        'visor/geojson/uso_temporal.json': oculto,
        'www/visor/geojson/uso_temporal.json': oculto,
    });
    assert.deepEqual(JSON.parse(despues['visor/geojson/version.json']).archivos['uso_temporal.json'], {
        sha256: sha256De(oculto),
        bytes: Buffer.byteLength(oculto),
        features: 3,
    });

    // El mes siguiente, la misma exportación ya no cuenta como cambio.
    const otraVez = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(otraVez.status, 0);
    assert.equal(otraVez.stderr, '');
    assert.equal(
        otraVez.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (3)\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            shp +
            '\n' +
            'El visor ya está al día.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), despues, 'no copia nada');
});

test('sin DNI ni RUC 10, las capas se copian con los mismos bytes que exportó producción, como antes', (t) => {
    const nuevas = nuevasSinBajas();
    // Una empresa (RUC 20) y otros números en el resumen: no hay nada que ocultar.
    nuevas['uso_temporal.json'] = coleccion([
        elemento('id_poligono_aut', 20, 0, 0, {
            tipo_documento: 'RUC',
            numero_documento: '20123456789',
            resumen: 'OTORGAR A MINERA S.A.C., CON RUC N° 20123456789 (RD N° 0112-2021, CUT 12345-2021)',
        }),
    ]);
    // En las otras capas tampoco: un RUC 20 y una partida registral quedan como los exportó producción.
    nuevas['faja_hito.json'].features[2].properties.resumen =
        'PREDIO CON PARTIDA REGISTRAL Nº 11223344, A FAVOR DE MINERA S.A.C., CON RUC N° 20123456789';
    nuevas['rada_fuente.json'].features[2].properties.documento = 'RUC: 20123456789';
    const esc = prepararEscenario({ nuevas, shp: [...SHP_AB, { archivo: 'C.pdf', x: -69.3, y: -12.3 }] });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: 2 -> 3 | altas 1 (12) | bajas 0 | cambios 1 (archivo 1)\n' +
            'uso_temporal: 1 -> 1 | altas 0 | bajas 0 | cambios 1 (numero_documento 1, resumen 1, tipo_documento 1)\n' +
            'rada_fuente: 2 -> 3 | altas 1 (32) | bajas 0 | cambios 0\n' +
            '\n' +
            'SHP de RADA (3 puntos): todos están en producción.\n' +
            '\n' +
            'Copiado a web y www: faja_hito.json, uso_temporal.json, rada_fuente.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    for (const sub of SUBS) {
        for (const archivo of ['faja_hito.json', 'uso_temporal.json', 'rada_fuente.json']) {
            assert.equal(
                fs.readFileSync(path.join(esc.visor, sub, archivo), 'utf8'),
                JSON.stringify(nuevas[archivo]),
                `${sub}/${archivo}: los mismos bytes que exportó producción`,
            );
        }
    }
});

// Las fajas y RADA tal como las exporta producción, con números de DNI, RUC 10, carné de
// extranjería y pasaporte, o (ocultos) como se publican: con esos números cambiados por ********.
function capasConDocumentos(ocultos = false) {
    const capas = capasBase();
    const dni = ocultos ? '********' : '12345678';
    const ruc10 = ocultos ? '********' : '10123456789';
    const ce = ocultos ? '********' : '001234567';
    const pasaporte = ocultos ? '********' : '123456789';
    capas['faja_poligono.json'].features[0].properties.resumen =
        `A FAVOR DE LUIS DIAZ, CON RUC N° ${ruc10}, Y DE JOHN SMITH, CON PASAPORTE N° ${pasaporte}`;
    capas['faja_poligono.json'].features[1].properties.resumen = 'A FAVOR DE MINERA S.A.C., CON RUC N° 20123456789';
    capas['faja_hito.json'].features[0].properties.resumen =
        `SOLICITADO POR JUAN PEREZ, CON DNI N° ${dni}, Y ANA SILVA, CON CARNÉ DE EXTRANJERÍA N° ${ce}`;
    capas['faja_hito.json'].features[1].properties.resumen = 'PREDIO CON PARTIDA REGISTRAL Nº 11223344. UBICADO EN EL SECTOR';
    capas['rada_fuente.json'].features[0].properties.documento = `DNI: ${dni}/Carnet extranjería: ${ce}/Pasaporte: ${pasaporte}`;
    capas['rada_fuente.json'].features[1].properties.documento = 'RUC: 20123456789';
    return capas;
}

test('con --aplicar, RADA y las fajas se publican sin los números de DNI, RUC 10, carné de extranjería ni pasaporte; el RUC 20 y lo demás quedan', (t) => {
    const esc = prepararEscenario({ nuevas: capasConDocumentos(), shp: SHP_AB });
    t.after(() => limpiar(esc));
    // El visor publicaba los números, como antes de ocultarlos en todas las capas.
    for (const sub of SUBS) {
        for (const [archivo, datos] of Object.entries(capasConDocumentos())) {
            fs.writeFileSync(path.join(esc.visor, sub, archivo), JSON.stringify(datos));
        }
    }
    const antes = fotografiar(esc.visor);
    const shp = 'SHP de RADA (2 puntos): todos están en producción.\n';
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: 2 -> 2 | altas 0 | bajas 0 | cambios 1 (resumen 1)\n' +
            'faja_hito: 2 -> 2 | altas 0 | bajas 0 | cambios 1 (resumen 1)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: 2 -> 2 | altas 0 | bajas 0 | cambios 1 (documento 1)\n' +
            '\n' +
            shp +
            '\n' +
            'Copiado a web y www: faja_poligono.json, faja_hito.json, rada_fuente.json.\n' +
            'Git queda en tus manos: revisá con git status y decidí el commit.\n',
    );
    const despues = fotografiar(esc.visor);
    const ocultas = capasConDocumentos(true);
    const copiadas = {};
    for (const archivo of ['faja_poligono.json', 'faja_hito.json', 'rada_fuente.json']) {
        const texto = JSON.stringify(ocultas[archivo]);
        for (const sub of SUBS) copiadas[`${sub}/${archivo}`] = texto;
        assert.deepEqual(JSON.parse(despues['visor/geojson/version.json']).archivos[archivo], {
            sha256: sha256De(texto),
            bytes: Buffer.byteLength(texto),
            features: 2,
        });
    }
    assert.deepEqual(sinVersion(despues), { ...antes, ...copiadas });

    // El mes siguiente, la misma exportación ya no cuenta como cambio.
    const otraVez = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(otraVez.status, 0);
    assert.equal(otraVez.stderr, '');
    assert.equal(otraVez.stdout, ENCABEZADO + SIN_CAMBIOS + '\n' + shp + '\n' + 'El visor ya está al día.\n');
    assert.deepEqual(fotografiar(esc.visor), despues, 'no copia nada');
});

test('la línea de una capa muestra los duplicados', (t) => {
    const nuevas = capasBase();
    nuevas['faja_poligono.json'].features.push(elemento('id_poligono_faja_marginal', 2, 1, 1));
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: 2 -> 3 | altas 0 | bajas 0 | cambios 1 | duplicados 0 -> 1\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: sin cambios (1)\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'Hay cambios en: faja_poligono. Para copiarlos a web y www, repetí con --aplicar.\n',
    );
});

test('la lista del SHP muestra hasta 50 puntos y resume el resto', (t) => {
    const puntos = Array.from({ length: 53 }, (_, i) => ({
        archivo: `N${String(i + 1).padStart(2, '0')}.pdf`,
        x: -70 - i,
        y: -13,
    }));
    const esc = prepararEscenario({ nuevas: capasBase(), shp: puntos });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    let lista = '';
    for (let i = 0; i < 50; i++) lista += `    - ${puntos[i].archivo} (${-70 - i}.000000, -13.000000)\n`;
    assert.equal(
        r.stdout,
        ENCABEZADO +
            SIN_CAMBIOS +
            '\n' +
            'SHP de RADA (53 puntos): 53 no están en producción.\n' +
            '  Nuevos, el importador los cargaría (53):\n' +
            lista +
            '    ... y 3 más.\n' +
            '\n' +
            'El visor ya está al día.\n',
    );
    assert.ok(lista.startsWith('    - N01.pdf (-70.000000, -13.000000)\n'));
    assert.ok(lista.endsWith('    - N50.pdf (-119.000000, -13.000000)\n'));
});

test('si falta el valor de --host termina con error y no exporta nada', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase() });
    t.after(() => limpiar(esc));
    for (const args of [['--host'], ['--host', '--aplicar']]) {
        const r = correr(esc, args);
        assert.equal(r.status, 1);
        assert.equal(r.stdout, '');
        assert.equal(r.stderr, 'Falta el valor de --host.\n');
    }
    assert.equal(leerLlamada(esc), null);
});

const SIN_ID = { type: 'Feature', properties: null, geometry: { type: 'Point', coordinates: [5, 5] } };

test('la línea de una capa cuenta los elementos sin id', (t) => {
    const nuevas = capasBase();
    nuevas['uso_temporal.json'].features.push(SIN_ID);
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const r = correr(esc, ['--host', HOST]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: 1 -> 2 | altas 0 | bajas 0 | cambios 0 | sin id 1\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n' +
            '\n' +
            'Hay cambios en: uso_temporal. Para copiarlos a web y www, repetí con --aplicar.\n',
    );
});

test('con --aplicar, los elementos sin id que desaparecen cuentan como bajas', (t) => {
    const esc = prepararEscenario({ nuevas: capasBase(), shp: SHP_AB });
    t.after(() => limpiar(esc));
    const publicada = capasBase()['uso_temporal.json'];
    publicada.features.push(SIN_ID);
    for (const sub of SUBS) {
        fs.writeFileSync(path.join(esc.visor, sub, 'uso_temporal.json'), JSON.stringify(publicada));
    }
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 2);
    assert.equal(
        r.stdout,
        ENCABEZADO +
            'faja_poligono: sin cambios (2)\n' +
            'faja_hito: sin cambios (2)\n' +
            'uso_temporal: 2 -> 1 | altas 0 | bajas 0 | cambios 0 | sin id 1 -> 0\n' +
            'rada_fuente: sin cambios (2)\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n',
    );
    assert.equal(
        r.stderr,
        'Hay bajas en: uso_temporal (1). No copié nada; si son correctas, repetí con --aceptar-bajas.\n',
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
});

// Código de error que da esta plataforma al copiar o renombrar un archivo sobre una carpeta.
function codigoSobreCarpeta(operacion) {
    const dir = carpetaTemporal('act-codigo-');
    try {
        const archivo = path.join(dir, 'archivo.json');
        const carpeta = path.join(dir, 'carpeta');
        fs.writeFileSync(archivo, '{}');
        fs.mkdirSync(carpeta);
        try {
            operacion(archivo, carpeta);
        } catch (e) {
            return e.code;
        }
        throw new Error('La operación sobre una carpeta no falló.');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('con --aplicar muestra el reporte y, si no puede preparar una copia, no reemplaza nada', (t) => {
    const esc = prepararEscenario({ nuevas: nuevasSinBajas(), shp: SHP_AB });
    t.after(() => limpiar(esc));
    fs.mkdirSync(path.join(esc.visor, 'www/visor/geojson/rada_fuente.json.actualizando'));
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, ENCABEZADO + CON_ALTAS + '\n' + 'SHP de RADA (2 puntos): todos están en producción.\n');
    assert.equal(
        r.stderr,
        'No pude preparar la copia de www/visor/geojson/rada_fuente.json ' +
            `(${codigoSobreCarpeta(fs.copyFileSync)}); no se reemplazó ningún archivo del visor.\n`,
    );
    assert.deepEqual(fotografiar(esc.visor), antes);
});

test('con --aplicar, si falla al reemplazar dice qué quedó reemplazado y cómo recuperarlo', (t) => {
    const nuevas = nuevasSinBajas();
    const esc = prepararEscenario({ nuevas, shp: SHP_AB });
    t.after(() => limpiar(esc));
    const wwwUso = path.join(esc.visor, 'www/visor/geojson/uso_temporal.json');
    fs.unlinkSync(wwwUso);
    fs.mkdirSync(wwwUso);
    const antes = fotografiar(esc.visor);
    const r = correr(esc, ['--host', HOST, '--aplicar']);
    assert.equal(r.status, 1);
    assert.equal(
        r.stdout,
        ENCABEZADO +
            CON_ALTAS +
            'Aviso: en el visor, web y www de uso_temporal no coinciden; --aplicar las deja iguales.\n' +
            '\n' +
            'SHP de RADA (2 puntos): todos están en producción.\n',
    );
    assert.equal(
        r.stderr,
        `La copia se cortó al reemplazar www/visor/geojson/uso_temporal.json (${codigoSobreCarpeta(fs.renameSync)}).\n` +
            'Ya reemplazados: visor/geojson/faja_hito.json, www/visor/geojson/faja_hito.json, ' +
            'visor/geojson/uso_temporal.json.\n' +
            'Para recuperar el visor, repetí el comando o restaurá con: git checkout -- ' +
            'visor/geojson/faja_hito.json www/visor/geojson/faja_hito.json visor/geojson/uso_temporal.json\n',
    );
    assert.deepEqual(fotografiar(esc.visor), {
        ...antes,
        'visor/geojson/faja_hito.json': JSON.stringify(nuevas['faja_hito.json']),
        'www/visor/geojson/faja_hito.json': JSON.stringify(nuevas['faja_hito.json']),
    });
});
