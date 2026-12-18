'use strict';

// Pruebas de la lógica que verifica una publicación de la app Android.
// No necesitan Java ni el SDK: trabajan con textos de ejemplo.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    HUELLA_OFICIAL,
    PAQUETE,
    abreviar,
    leerVersionGradle,
    analizarApksigner,
    analizarBadging,
    analizarKeytool,
    analizarAab,
    revisarInstalar,
} = require('../lib/release');
const { zipDePrueba, manifiestoAab, aabDePrueba } = require('./ayudantes');

const SHA_APK = '966794bf28c2d887381f532d08c25d67075710965e147d36d10b7f29c9538dcb';
const OTRA_HUELLA = 'a702d9d3e30ad3de0000000000000000000000000000000000000000000000ff';

function pagina({ version = '1.3.0', sha = SHA_APK, huella = HUELLA_OFICIAL } = {}) {
    return [
        `<div class="badge">✅ APK Firmado - v${version}</div>`,
        `<a class="download-btn" href="apk/app-release.apk">⬇️ Descargar APK v${version}</a>`,
        sha === null ? '' : `<code id="sha256-apk">${sha}</code>`,
        huella === null ? '' : `<code id="huella-certificado">${huella}</code>`,
        `<p class="version">Visor AAA - Madre de Dios v${version}<br></p>`,
    ].join('\n');
}

test('leerVersionGradle lee versionCode y versionName de build.gradle', () => {
    const gradle = 'defaultConfig {\n        versionCode 8\n        versionName "1.3.0"\n    }';
    assert.deepEqual(leerVersionGradle(gradle), { versionCode: 8, versionName: '1.3.0' });
    assert.deepEqual(leerVersionGradle('android { }'), { versionCode: null, versionName: null });
});

test('leerVersionGradle acepta comillas simples y el signo =', () => {
    const esperado = { versionCode: 9, versionName: '1.4.0' };
    assert.deepEqual(leerVersionGradle("versionCode = 9\nversionName '1.4.0'"), esperado);
    assert.deepEqual(leerVersionGradle('versionCode 9\nversionName = "1.4.0"'), esperado);
    assert.deepEqual(leerVersionGradle("versionCode=9\nversionName='1.4.0'"), esperado);
    const calculada = 'versionCode rootProject.ext.versionCode\nversionName rootProject.ext.versionName';
    assert.deepEqual(leerVersionGradle(calculada), { versionCode: null, versionName: null });
});

test('abreviar muestra los primeros 12 caracteres de una huella o un checksum', () => {
    assert.equal(abreviar(HUELLA_OFICIAL), '762d3b0581a6…');
    assert.equal(abreviar(SHA_APK), '966794bf28c2…');
});

test('analizarApksigner reconoce firma válida, esquema v2 y huellas sin repetir', () => {
    const salida = [
        'Verifies',
        'Verified using v1 scheme (JAR signing): false',
        'Verified using v2 scheme (APK Signature Scheme v2): true',
        'Number of signers: 1',
        `Signer #1 certificate SHA-256 digest: ${HUELLA_OFICIAL}`,
        `V2 Signer: certificate SHA-256 digest: ${HUELLA_OFICIAL.toUpperCase()}`,
    ].join('\r\n');
    assert.deepEqual(analizarApksigner(salida), { verifica: true, v2: true, huellas: [HUELLA_OFICIAL] });
});

test('analizarApksigner marca una firma que no verifica', () => {
    const salida = 'DOES NOT VERIFY\nERROR: APK Signature Scheme v2 signer #1: signature did not verify';
    assert.deepEqual(analizarApksigner(salida), { verifica: false, v2: false, huellas: [] });
});

test('analizarBadging lee paquete y versión de aapt2', () => {
    const salida = "package: name='pe.ana.visor' versionCode='8' versionName='1.3.0' platformBuildVersionName='16'\nsdkVersion:'24'";
    assert.deepEqual(analizarBadging(salida), { paquete: 'pe.ana.visor', versionCode: 8, versionName: '1.3.0' });
    assert.deepEqual(analizarBadging('sin datos'), { paquete: null, versionCode: null, versionName: null });
});

test('el paquete esperado es el de la 2.0.0, io.github.alexjuvenalh.visormdd', () => {
    assert.equal(PAQUETE, 'io.github.alexjuvenalh.visormdd');
});

// Huella con dos puntos y en mayúsculas, como la muestra keytool.
function conDosPuntos(hex) {
    return hex.toUpperCase().match(/../g).join(':');
}

function salidaKeytool(huellas) {
    return huellas
        .map((h, i) => [
            `Signer #${i + 1}:`,
            '',
            'Certificate #1:',
            'Owner: CN=Prueba, C=PE',
            'Issuer: CN=Prueba, C=PE',
            'Certificate fingerprints:',
            '\t SHA1: E2:A5:42:AB:CB:19:67:6E:E6:96:24:62:53:E8:FE:A8:BA:5A:91:40',
            `\t SHA256: ${conDosPuntos(h)}`,
            'Signature algorithm name: SHA384withRSA',
            '',
        ].join('\r\n'))
        .join('\r\n');
}

test('analizarKeytool lee las huellas SHA-256 de keytool -printcert -jarfile, sin repetir y en minúsculas', () => {
    assert.deepEqual(analizarKeytool(salidaKeytool([HUELLA_OFICIAL])), [HUELLA_OFICIAL]);
    assert.deepEqual(
        analizarKeytool(salidaKeytool([HUELLA_OFICIAL, OTRA_HUELLA, HUELLA_OFICIAL])),
        [HUELLA_OFICIAL, OTRA_HUELLA],
    );
});

test('analizarKeytool no encuentra huellas en un archivo sin firma', () => {
    assert.deepEqual(analizarKeytool('Not a signed jar file\n'), []);
    assert.deepEqual(analizarKeytool(''), []);
});

const MANIFIESTO = { paquete: 'io.github.alexjuvenalh.visormdd', versionCode: 9, versionName: '2.0.0' };

test('analizarAab lee el paquete y la versión del AndroidManifest.xml de un AAB, comprimido o no', () => {
    assert.deepEqual(analizarAab(aabDePrueba(MANIFIESTO)), MANIFIESTO);
    const guardado = aabDePrueba(MANIFIESTO, { sinComprimir: ['base/manifest/AndroidManifest.xml'] });
    assert.deepEqual(analizarAab(guardado), MANIFIESTO);
    // Un versionCode de varios bytes en el varint de su largo y en el valor.
    const grande = { ...MANIFIESTO, versionCode: 2000000123, versionName: 'x'.repeat(200) };
    assert.deepEqual(analizarAab(aabDePrueba(grande)), grande);
});

test('analizarAab deja en null lo que no encuentra en el manifiesto', () => {
    const nulos = { paquete: null, versionCode: null, versionName: null };
    assert.deepEqual(analizarAab(aabDePrueba({ ...MANIFIESTO, elemento: 'application' })), nulos);
    assert.deepEqual(analizarAab(aabDePrueba({ paquete: '', versionCode: '', versionName: '' })), nulos);
    assert.deepEqual(
        analizarAab(aabDePrueba({ ...MANIFIESTO, versionCode: '9a' })),
        { ...MANIFIESTO, versionCode: null },
    );
});

test('analizarAab avisa en castellano si el archivo no es un AAB que pueda leer', () => {
    const casos = [
        [Buffer.from('no es un zip'), 'no es un archivo zip'],
        [zipDePrueba({ 'BundleConfig.pb': 'x' }), 'no tiene base/manifest/AndroidManifest.xml'],
        [aabDePrueba(MANIFIESTO).subarray(40), 'el zip está cortado o dañado'],
        [
            zipDePrueba({ 'base/manifest/AndroidManifest.xml': manifiestoAab(MANIFIESTO).subarray(0, 30) }),
            'el AndroidManifest.xml del AAB está dañado',
        ],
    ];
    for (const [aab, mensaje] of casos) {
        assert.throws(() => analizarAab(aab), { message: mensaje });
    }
});

test('revisarInstalar no encuentra problemas en una página al día', () => {
    assert.deepEqual(revisarInstalar(pagina(), { versionName: '1.3.0', sha256Apk: SHA_APK }), []);
    assert.deepEqual(
        revisarInstalar(pagina({ sha: SHA_APK.toUpperCase() }), { versionName: '1.3.0', sha256Apk: SHA_APK }),
        [],
    );
});

test('revisarInstalar avisa cada lugar con la versión vieja', () => {
    assert.deepEqual(revisarInstalar(pagina({ version: '1.2.1' }), { versionName: '1.3.0', sha256Apk: SHA_APK }), [
        'falta "APK Firmado - v1.3.0" (sello)',
        'falta "Descargar APK v1.3.0" (botón)',
        'falta "Madre de Dios v1.3.0" (pie)',
    ]);
});

test('revisarInstalar no acepta una versión que solo empieza como la esperada', () => {
    for (const version of ['1.3.10', '1.3.1.2']) {
        assert.deepEqual(
            revisarInstalar(pagina({ version }), { versionName: '1.3.1', sha256Apk: SHA_APK }),
            [
                'falta "APK Firmado - v1.3.1" (sello)',
                'falta "Descargar APK v1.3.1" (botón)',
                'falta "Madre de Dios v1.3.1" (pie)',
            ],
            version,
        );
    }
});

test('revisarInstalar acepta un punto final después de la versión', () => {
    const html = pagina({ version: '1.3.1' }).replace('Madre de Dios v1.3.1<br>', 'Madre de Dios v1.3.1.<br>');
    assert.deepEqual(revisarInstalar(html, { versionName: '1.3.1', sha256Apk: SHA_APK }), []);
});

test('revisarInstalar sin versionName revisa solo el checksum y la huella', () => {
    assert.deepEqual(revisarInstalar(pagina({ version: '1.2.1' }), { versionName: null, sha256Apk: SHA_APK }), []);
    const html = pagina({ version: '1.2.1', huella: OTRA_HUELLA });
    assert.deepEqual(revisarInstalar(html, { versionName: null, sha256Apk: 'f'.repeat(64) }), [
        'el checksum publicado (966794bf28c2…) no coincide con la APK (ffffffffffff…)',
        'la huella publicada (a702d9d3e30a…) no es la oficial (762d3b0581a6…)',
    ]);
});

test('revisarInstalar avisa si el checksum falta o no coincide con la APK', () => {
    assert.deepEqual(revisarInstalar(pagina({ sha: null }), { versionName: '1.3.0', sha256Apk: SHA_APK }), [
        'no hay checksum de la APK (<code id="sha256-apk">)',
    ]);
    const otroSha = 'f'.repeat(64);
    assert.deepEqual(revisarInstalar(pagina({ sha: otroSha }), { versionName: '1.3.0', sha256Apk: SHA_APK }), [
        'el checksum publicado (ffffffffffff…) no coincide con la APK (966794bf28c2…)',
    ]);
});

test('revisarInstalar avisa si la huella falta o no es la oficial', () => {
    assert.deepEqual(revisarInstalar(pagina({ huella: null }), { versionName: '1.3.0', sha256Apk: SHA_APK }), [
        'no hay huella del certificado (<code id="huella-certificado">)',
    ]);
    assert.deepEqual(revisarInstalar(pagina({ huella: OTRA_HUELLA }), { versionName: '1.3.0', sha256Apk: SHA_APK }), [
        'la huella publicada (a702d9d3e30a…) no es la oficial (762d3b0581a6…)',
    ]);
});
