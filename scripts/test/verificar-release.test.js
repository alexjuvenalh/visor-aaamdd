'use strict';

// Pruebas de punta a punta de verificar-release: arman un repositorio de prueba en
// una carpeta temporal y simulan apksigner, aapt2 y git, así que no necesitan Java,
// el SDK de Android ni git, y no leen el repositorio real.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { carpetaTemporal } = require('./ayudantes');
const { main } = require('../verificar-release');
const { HUELLA_OFICIAL } = require('../lib/release');

const APK = 'contenido de una APK de prueba';
const SHA_APK = crypto.createHash('sha256').update(APK).digest('hex');
const OTRA_HUELLA = 'a702d9d3e30ad3de0000000000000000000000000000000000000000000000ff';
const HERRAMIENTAS = { apksigner: 'apksigner.jar', aapt2: 'aapt2' };

const OK_COMPILADA = 'OK     apk/app-release.apk es la APK compilada';
const OK_FIRMA = 'OK     firma oficial (v2, huella 762d3b0581a6…)';
const OK_VERSION = 'OK     versión 1.3.0 (versionCode 8) igual a build.gradle';
const OK_INSTALAR = 'OK     instalar.html muestra v1.3.0, el SHA-256 de la APK y la huella oficial';
const OK_INSTALAR_SIN_VERSION = 'OK     instalar.html muestra el SHA-256 de la APK y la huella oficial';
const OK_LLAVE = 'OK     la llave y sus contraseñas están fuera de git';
const TODO_EN_ORDEN = '\nTodo en orden: se puede publicar.';
const UN_PROBLEMA = '\n1 problema(s): no publiques todavía.';

function pagina(version = '1.3.0') {
    return [
        `<div class="badge">✅ APK Firmado - v${version}</div>`,
        `<a class="download-btn" href="apk/app-release.apk">⬇️ Descargar APK v${version}</a>`,
        `<code id="sha256-apk">${SHA_APK}</code>`,
        `<code id="huella-certificado">${HUELLA_OFICIAL}</code>`,
        `<p class="version">Visor AAA - Madre de Dios v${version}<br></p>`,
    ].join('\n');
}

function gradle(versionCode = '8', versionName = '"1.3.0"') {
    return `android {\n    defaultConfig {\n        versionCode ${versionCode}\n        versionName ${versionName}\n    }\n}\n`;
}

function escribirArchivo(raiz, relativa, contenido) {
    const ruta = path.join(raiz, relativa);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, contenido);
}

// Repositorio de prueba con una publicación en orden; cada prueba rompe lo que necesita.
function prepararRepo(t) {
    const raiz = carpetaTemporal('verificar-release-');
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    escribirArchivo(raiz, 'apk/app-release.apk', APK);
    escribirArchivo(raiz, 'android/app/build/outputs/apk/release/app-release.apk', APK);
    escribirArchivo(raiz, 'android/app/build.gradle', gradle());
    escribirArchivo(raiz, 'instalar.html', pagina());
    escribirArchivo(raiz, 'www/instalar.html', pagina());
    return raiz;
}

function salidaApksigner(huellas) {
    return [
        'Verifies',
        'Verified using v1 scheme (JAR signing): false',
        'Verified using v2 scheme (APK Signature Scheme v2): true',
        `Number of signers: ${huellas.length}`,
        ...huellas.map((h, i) => `Signer #${i + 1} certificate SHA-256 digest: ${h}`),
        '',
    ].join('\n');
}

// Corre main sobre el repositorio de prueba con apksigner, aapt2 y git simulados.
// Devuelve el código de salida, lo que imprimió y los comandos que pidió correr.
function verificar(
    raiz,
    {
        herramientas = HERRAMIENTAS,
        huellas = [HUELLA_OFICIAL],
        version = { code: 8, name: '1.3.0' },
        enGit = '',
        sinIgnorar = [],
    } = {},
) {
    const lineas = [];
    const comandos = [];
    const correr = (comando, args) => {
        comandos.push([comando, ...args]);
        if (comando === 'java') return { status: 0, salida: salidaApksigner(huellas) };
        if (comando === 'aapt2') {
            const paquete = `package: name='pe.ana.visor' versionCode='${version.code}' versionName='${version.name}'`;
            return { status: 0, salida: `${paquete} platformBuildVersionName='16'\nsdkVersion:'24'\n` };
        }
        if (comando === 'git' && args[0] === 'ls-files') return { status: 0, salida: enGit };
        if (comando === 'git' && args[0] === 'check-ignore') {
            return { status: sinIgnorar.includes(args[2]) ? 1 : 0, salida: '' };
        }
        throw new Error(`comando inesperado: ${comando} ${args.join(' ')}`);
    };
    const entornos = [];
    const codigo = main([], {}, {
        raiz,
        correr,
        buscarHerramientas: (env) => {
            entornos.push(env);
            return herramientas;
        },
        escribir: (linea) => lineas.push(linea),
    });
    return { codigo, salida: lineas.join('\n'), comandos, entornos };
}

test('una publicación en orden pasa todas las revisiones y termina con 0', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz);
    assert.equal(r.salida, [OK_COMPILADA, OK_FIRMA, OK_VERSION, OK_INSTALAR, OK_LLAVE, TODO_EN_ORDEN].join('\n'));
    assert.equal(r.codigo, 0);
    const apk = path.join(raiz, 'apk', 'app-release.apk');
    assert.deepEqual(r.comandos, [
        ['java', '-jar', 'apksigner.jar', 'verify', '--verbose', '--print-certs', apk],
        ['aapt2', 'dump', 'badging', apk],
        ['git', 'ls-files', '--', '*.keystore', '*.jks', 'android/keystore.properties'],
        ['git', 'check-ignore', '-q', 'android/app/visor-aaa-mdd.keystore'],
        ['git', 'check-ignore', '-q', 'android/keystore.properties'],
    ]);
    assert.deepEqual(r.entornos, [{}]);
});

test('sin apk/app-release.apk falla enseguida y no corre nada', (t) => {
    const raiz = prepararRepo(t);
    fs.unlinkSync(path.join(raiz, 'apk', 'app-release.apk'));
    const r = verificar(raiz);
    assert.equal(r.salida, 'FALLA  no existe apk/app-release.apk');
    assert.equal(r.codigo, 1);
    assert.deepEqual(r.comandos, []);
    assert.deepEqual(r.entornos, []);
});

test('sin apksigner y aapt2 en el SDK falla enseguida y no corre nada', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { herramientas: null });
    assert.equal(
        r.salida,
        [OK_COMPILADA, 'FALLA  no encontré apksigner y aapt2 en el SDK de Android; definí ANDROID_HOME'].join('\n'),
    );
    assert.equal(r.codigo, 1);
    assert.deepEqual(r.comandos, []);
});

test('sin APK compilada para comparar avisa y no lo cuenta como falla', (t) => {
    const raiz = prepararRepo(t);
    fs.unlinkSync(path.join(raiz, 'android/app/build/outputs/apk/release/app-release.apk'));
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [
            'AVISO  no hay APK compilada para comparar; se revisa solo apk/app-release.apk',
            OK_FIRMA,
            OK_VERSION,
            OK_INSTALAR,
            OK_LLAVE,
            TODO_EN_ORDEN,
        ].join('\n'),
    );
    assert.equal(r.codigo, 0);
});

test('falla si instalar.html y www/instalar.html no son iguales', (t) => {
    const raiz = prepararRepo(t);
    escribirArchivo(raiz, 'www/instalar.html', `${pagina()}\n<!-- copia vieja -->`);
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            'FALLA  instalar.html y www/instalar.html no son iguales',
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la APK está firmada con otra llave', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { huellas: [OTRA_HUELLA] });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            'FALLA  la firma no es la oficial (huella a702d9d3e30a…); quien tenga la app tendría que desinstalarla',
            OK_VERSION,
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la APK tiene dos firmas, aunque una sea la oficial', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { huellas: [HUELLA_OFICIAL, OTRA_HUELLA] });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            'FALLA  la firma no es la oficial (huella 762d3b0581a6…, a702d9d3e30a…); quien tenga la app tendría que desinstalarla',
            OK_VERSION,
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la versión de la APK no es la de build.gradle', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { version: { code: 9, name: '1.4.0' } });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            'FALLA  la APK es 1.4.0 (9) pero build.gradle dice 1.3.0 (8)',
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la llave está en git', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { enGit: 'android/app/visor-aaa-mdd.keystore\nandroid/keystore.properties\n' });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            OK_INSTALAR,
            'FALLA  la llave está en git: android/app/visor-aaa-mdd.keystore, android/keystore.properties',
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('si no puede leer la versión de build.gradle lo dice una vez y no la compara', (t) => {
    const raiz = prepararRepo(t);
    escribirArchivo(raiz, 'android/app/build.gradle', gradle('rootProject.ext.versionCode', 'rootProject.ext.versionName'));
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            'FALLA  no pude leer versionCode/versionName de android/app/build.gradle',
            OK_INSTALAR_SIN_VERSION,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

const SIN_ARCHIVO = {
    'android/app/build.gradle': [
        OK_COMPILADA,
        OK_FIRMA,
        'FALLA  no existe android/app/build.gradle',
        OK_INSTALAR_SIN_VERSION,
        OK_LLAVE,
        UN_PROBLEMA,
    ],
    'instalar.html': [OK_COMPILADA, OK_FIRMA, OK_VERSION, 'FALLA  no existe instalar.html', OK_LLAVE, UN_PROBLEMA],
    'www/instalar.html': [
        OK_COMPILADA,
        OK_FIRMA,
        OK_VERSION,
        'FALLA  no existe www/instalar.html',
        OK_INSTALAR,
        OK_LLAVE,
        UN_PROBLEMA,
    ],
};

for (const [archivo, esperado] of Object.entries(SIN_ARCHIVO)) {
    test(`si falta ${archivo} lo informa como falla, sigue y termina con el resumen`, (t) => {
        const raiz = prepararRepo(t);
        fs.unlinkSync(path.join(raiz, archivo));
        const r = verificar(raiz);
        assert.equal(r.salida, esperado.join('\n'));
        assert.equal(r.codigo, 1);
    });
}

test('si no puede leer un archivo lo informa con el motivo y sigue', (t) => {
    const raiz = prepararRepo(t);
    fs.unlinkSync(path.join(raiz, 'www/instalar.html'));
    fs.mkdirSync(path.join(raiz, 'www/instalar.html'));
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            'FALLA  no pude leer www/instalar.html (EISDIR)',
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si git no ignora la llave o sus contraseñas', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { sinIgnorar: ['android/keystore.properties'] });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            OK_INSTALAR,
            'FALLA  git no ignora: android/keystore.properties',
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});
