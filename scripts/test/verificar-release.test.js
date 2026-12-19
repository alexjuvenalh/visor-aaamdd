'use strict';

// Pruebas de punta a punta de verificar-release: arman un repositorio de prueba en
// una carpeta temporal y simulan apksigner, aapt2, keytool y git, así que no necesitan
// Java, el SDK de Android ni git, y no leen el repositorio real ni la llave.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { carpetaTemporal, aabDePrueba } = require('./ayudantes');
const { main } = require('../verificar-release');
const { HUELLA_OFICIAL } = require('../lib/release');

const APK = 'contenido de una APK de prueba';
const SHA_APK = crypto.createHash('sha256').update(APK).digest('hex');
const OTRA_HUELLA = 'a702d9d3e30ad3de0000000000000000000000000000000000000000000000ff';
const HERRAMIENTAS = { apksigner: 'apksigner.jar', aapt2: 'aapt2' };
// El paquete de la app desde la 2.0.0; hasta la 1.3.0 era pe.ana.visor.
const PAQUETE = 'io.github.alexjuvenalh.visormdd';
// El AAB para Google Play lleva en el nombre la versión de build.gradle.
const AAB = 'entregas/visor-hidrico-mdd-1.3.0.aab';

const OK_COMPILADA = 'OK     apk/app-release.apk es la APK compilada';
const OK_FIRMA = 'OK     firma oficial (v2, huella 5123971d54e4…)';
const OK_VERSION = 'OK     versión 1.3.0 (versionCode 8) igual a build.gradle';
const OK_AAB_FIRMA = `OK     ${AAB} firmado con la llave oficial (huella 5123971d54e4…)`;
const OK_AAB = `OK     ${AAB}: paquete ${PAQUETE}, versión 1.3.0 (versionCode 8)`;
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
    escribirArchivo(raiz, AAB, aabDePrueba({ paquete: PAQUETE, versionCode: 8, versionName: '1.3.0' }));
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

// Salida de keytool -printcert -jarfile: un firmante por huella; sin huellas, un archivo sin firma.
function salidaKeytool(huellas) {
    if (!huellas.length) return 'Not a signed jar file\n';
    return huellas
        .map((h, i) => [
            `Signer #${i + 1}:`,
            '',
            'Certificate #1:',
            'Owner: CN=Prueba, C=PE',
            'Certificate fingerprints:',
            `\t SHA256: ${h.toUpperCase().match(/../g).join(':')}`,
            '',
        ].join('\n'))
        .join('\n');
}

// Corre main sobre el repositorio de prueba con apksigner, aapt2, keytool y git simulados.
// Devuelve el código de salida, lo que imprimió y los comandos que pidió correr.
// `keytool` reemplaza la respuesta de keytool (por ejemplo, un error al ejecutarlo).
function verificar(
    raiz,
    {
        herramientas = HERRAMIENTAS,
        huellas = [HUELLA_OFICIAL],
        paquete = PAQUETE,
        version = { code: 8, name: '1.3.0' },
        huellasAab = [HUELLA_OFICIAL],
        keytool = null,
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
            const linea = `package: name='${paquete}' versionCode='${version.code}' versionName='${version.name}'`;
            return { status: 0, salida: `${linea} platformBuildVersionName='16'\nsdkVersion:'24'\n` };
        }
        if (comando === 'keytool') return keytool || { status: 0, salida: salidaKeytool(huellasAab) };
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
    assert.equal(
        r.salida,
        [OK_COMPILADA, OK_FIRMA, OK_VERSION, OK_AAB_FIRMA, OK_AAB, OK_INSTALAR, OK_LLAVE, TODO_EN_ORDEN].join('\n'),
    );
    assert.equal(r.codigo, 0);
    const apk = path.join(raiz, 'apk', 'app-release.apk');
    const aab = path.join(raiz, 'entregas', 'visor-hidrico-mdd-1.3.0.aab');
    assert.deepEqual(r.comandos, [
        ['java', '-jar', 'apksigner.jar', 'verify', '--verbose', '--print-certs', apk],
        ['aapt2', 'dump', 'badging', apk],
        ['keytool', '-J-Duser.language=en', '-printcert', '-jarfile', aab],
        ['git', 'ls-files', '--', '*.keystore', '*.jks', 'android/keystore.properties'],
        ['git', 'check-ignore', '-q', 'android/app/visor-hidrico-mdd.keystore'],
        ['git', 'check-ignore', '-q', 'android/keystore.properties'],
    ]);
    assert.deepEqual(r.entornos, [{}]);
});

test('busca el AAB con la versión de build.gradle: entregas/visor-hidrico-mdd-<versionName>.aab', (t) => {
    const raiz = prepararRepo(t);
    const aab = 'entregas/visor-hidrico-mdd-2.0.0.aab';
    escribirArchivo(raiz, 'android/app/build.gradle', gradle('9', '"2.0.0"'));
    escribirArchivo(raiz, aab, aabDePrueba({ paquete: PAQUETE, versionCode: 9, versionName: '2.0.0' }));
    escribirArchivo(raiz, 'instalar.html', pagina('2.0.0'));
    escribirArchivo(raiz, 'www/instalar.html', pagina('2.0.0'));
    const r = verificar(raiz, { version: { code: 9, name: '2.0.0' } });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            'OK     versión 2.0.0 (versionCode 9) igual a build.gradle',
            `OK     ${aab} firmado con la llave oficial (huella 5123971d54e4…)`,
            `OK     ${aab}: paquete ${PAQUETE}, versión 2.0.0 (versionCode 9)`,
            'OK     instalar.html muestra v2.0.0, el SHA-256 de la APK y la huella oficial',
            OK_LLAVE,
            TODO_EN_ORDEN,
        ].join('\n'),
    );
    assert.equal(r.codigo, 0);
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
            OK_AAB_FIRMA,
            OK_AAB,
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
            OK_AAB_FIRMA,
            OK_AAB,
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
            OK_AAB_FIRMA,
            OK_AAB,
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
            'FALLA  la firma no es la oficial (huella 5123971d54e4…, a702d9d3e30a…); quien tenga la app tendría que desinstalarla',
            OK_VERSION,
            OK_AAB_FIRMA,
            OK_AAB,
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
            OK_AAB_FIRMA,
            OK_AAB,
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la APK tiene el paquete de antes de la 2.0.0, pe.ana.visor', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { paquete: 'pe.ana.visor' });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            `FALLA  el paquete es pe.ana.visor, se esperaba ${PAQUETE}`,
            OK_AAB_FIRMA,
            OK_AAB,
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('sin el AAB de la versión lo informa como falla, no corre keytool y sigue', (t) => {
    const raiz = prepararRepo(t);
    fs.unlinkSync(path.join(raiz, AAB));
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [OK_COMPILADA, OK_FIRMA, OK_VERSION, `FALLA  no existe ${AAB}`, OK_INSTALAR, OK_LLAVE, UN_PROBLEMA].join('\n'),
    );
    assert.equal(r.codigo, 1);
    assert.deepEqual(r.comandos.filter(([comando]) => comando === 'keytool'), []);
});

const FIRMAS_AAB = [
    [[OTRA_HUELLA], `FALLA  ${AAB} no está firmado con la llave oficial (huella a702d9d3e30a…)`],
    [
        [HUELLA_OFICIAL, OTRA_HUELLA],
        `FALLA  ${AAB} no está firmado con la llave oficial (huella 5123971d54e4…, a702d9d3e30a…)`,
    ],
    [[], `FALLA  ${AAB} no está firmado`],
];

for (const [huellasAab, error] of FIRMAS_AAB) {
    test(`falla si el AAB no tiene solo la firma oficial: ${error.slice(7)}`, (t) => {
        const raiz = prepararRepo(t);
        const r = verificar(raiz, { huellasAab });
        assert.equal(
            r.salida,
            [OK_COMPILADA, OK_FIRMA, OK_VERSION, error, OK_AAB, OK_INSTALAR, OK_LLAVE, UN_PROBLEMA].join('\n'),
        );
        assert.equal(r.codigo, 1);
    });
}

test('si keytool no corre o no puede leer la firma del AAB lo informa y sigue', (t) => {
    const casos = [
        [
            { status: null, salida: '', error: new Error('spawnSync keytool ENOENT') },
            'FALLA  no pude ejecutar keytool: spawnSync keytool ENOENT',
        ],
        [
            { status: 1, salida: 'keytool error: java.lang.SecurityException: SHA-256 digest error\n' },
            `FALLA  keytool no pudo leer la firma de ${AAB} (código 1)`,
        ],
    ];
    for (const [keytool, error] of casos) {
        const raiz = prepararRepo(t);
        const r = verificar(raiz, { keytool });
        assert.equal(
            r.salida,
            [OK_COMPILADA, OK_FIRMA, OK_VERSION, error, OK_AAB, OK_INSTALAR, OK_LLAVE, UN_PROBLEMA].join('\n'),
        );
        assert.equal(r.codigo, 1);
    }
});

test('falla si el AAB tiene otro paquete, otra versión o un manifiesto sin paquete', (t) => {
    const casos = [
        [
            { paquete: 'pe.ana.visor', versionCode: 8, versionName: '1.3.0' },
            `FALLA  el paquete de ${AAB} es pe.ana.visor, se esperaba ${PAQUETE}`,
        ],
        [
            { paquete: PAQUETE, versionCode: 9, versionName: '1.4.0' },
            `FALLA  ${AAB} es 1.4.0 (9) pero build.gradle dice 1.3.0 (8)`,
        ],
        [{ paquete: '', versionCode: 8, versionName: '1.3.0' }, `FALLA  no pude leer el paquete y la versión de ${AAB}`],
    ];
    for (const [manifiesto, error] of casos) {
        const raiz = prepararRepo(t);
        escribirArchivo(raiz, AAB, aabDePrueba(manifiesto));
        const r = verificar(raiz);
        assert.equal(
            r.salida,
            [OK_COMPILADA, OK_FIRMA, OK_VERSION, OK_AAB_FIRMA, error, OK_INSTALAR, OK_LLAVE, UN_PROBLEMA].join('\n'),
        );
        assert.equal(r.codigo, 1);
    }
});

test('si el AAB no se puede leer lo informa con el motivo y sigue', (t) => {
    const raiz = prepararRepo(t);
    escribirArchivo(raiz, AAB, 'no es un zip');
    const r = verificar(raiz);
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            OK_AAB_FIRMA,
            `FALLA  no pude leer el paquete y la versión de ${AAB} (no es un archivo zip)`,
            OK_INSTALAR,
            OK_LLAVE,
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('falla si la llave está en git', (t) => {
    const raiz = prepararRepo(t);
    const r = verificar(raiz, { enGit: 'android/app/visor-hidrico-mdd.keystore\nandroid/keystore.properties\n' });
    assert.equal(
        r.salida,
        [
            OK_COMPILADA,
            OK_FIRMA,
            OK_VERSION,
            OK_AAB_FIRMA,
            OK_AAB,
            OK_INSTALAR,
            'FALLA  la llave está en git: android/app/visor-hidrico-mdd.keystore, android/keystore.properties',
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});

test('si no puede leer la versión de build.gradle lo dice una vez y no la compara', (t) => {
    const raiz = prepararRepo(t);
    escribirArchivo(raiz, 'android/app/build.gradle', gradle('rootProject.ext.versionCode', 'rootProject.ext.versionName'));
    const r = verificar(raiz);
    // Sin la versión tampoco sabe cómo se llama el AAB: no lo revisa.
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
    assert.deepEqual(r.comandos.filter(([comando]) => comando === 'keytool'), []);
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
    'instalar.html': [
        OK_COMPILADA,
        OK_FIRMA,
        OK_VERSION,
        OK_AAB_FIRMA,
        OK_AAB,
        'FALLA  no existe instalar.html',
        OK_LLAVE,
        UN_PROBLEMA,
    ],
    'www/instalar.html': [
        OK_COMPILADA,
        OK_FIRMA,
        OK_VERSION,
        OK_AAB_FIRMA,
        OK_AAB,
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
            OK_AAB_FIRMA,
            OK_AAB,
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
            OK_AAB_FIRMA,
            OK_AAB,
            OK_INSTALAR,
            'FALLA  git no ignora: android/keystore.properties',
            UN_PROBLEMA,
        ].join('\n'),
    );
    assert.equal(r.codigo, 1);
});
