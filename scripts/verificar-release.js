#!/usr/bin/env node
'use strict';

// Verifica una publicación de la app Android antes de subirla: firma oficial,
// versión, página instalar.html y que la llave no esté en git. No modifica nada.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const {
    HUELLA_OFICIAL,
    PAQUETE,
    leerVersionGradle,
    analizarApksigner,
    analizarBadging,
    revisarInstalar,
} = require('./lib/release');

const RAIZ = path.resolve(__dirname, '..');
const APK = path.join(RAIZ, 'apk', 'app-release.apk');
const APK_COMPILADA = path.join(RAIZ, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const ARCHIVOS_LLAVE = ['android/app/visor-aaa-mdd.keystore', 'android/keystore.properties'];

const AYUDA = `Uso: npm run verificar-release

Comprueba, antes de publicar una versión de la app Android, que:
  1. apk/app-release.apk sea la misma APK que salió de la compilación,
  2. esté firmada con la llave oficial (esquema v2),
  3. su paquete y versión coincidan con android/app/build.gradle,
  4. instalar.html y www/instalar.html sean iguales y muestren esa versión,
     el SHA-256 de la APK y la huella oficial,
  5. la llave y sus contraseñas no estén en git.
No modifica nada. Código de salida: 0 si todo está bien, 1 si algo falla.
Más detalles en android/README.md.
`;

function sha256(ruta) {
    return crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex');
}

// Busca apksigner y aapt2 en la versión más nueva de build-tools del SDK.
function buscarHerramientas(env) {
    const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk');
    let versiones;
    try {
        versiones = fs.readdirSync(path.join(sdk, 'build-tools'));
    } catch {
        return null;
    }
    versiones.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versiones) {
        const dir = path.join(sdk, 'build-tools', version);
        const apksigner = path.join(dir, 'lib', 'apksigner.jar');
        const aapt2 = ['aapt2.exe', 'aapt2'].map((n) => path.join(dir, n)).find((p) => fs.existsSync(p));
        if (fs.existsSync(apksigner) && aapt2) return { apksigner, aapt2 };
    }
    return null;
}

function correr(comando, args) {
    const r = spawnSync(comando, args, { encoding: 'utf8', cwd: RAIZ });
    return { status: r.status, salida: `${r.stdout || ''}${r.stderr || ''}`, error: r.error };
}

function main(argv, env) {
    if (argv.includes('-h') || argv.includes('--help')) {
        process.stdout.write(AYUDA);
        return 0;
    }
    let fallas = 0;
    const ok = (texto) => console.log(`OK     ${texto}`);
    const falla = (texto) => {
        fallas++;
        console.log(`FALLA  ${texto}`);
    };
    const aviso = (texto) => console.log(`AVISO  ${texto}`);

    if (!fs.existsSync(APK)) {
        falla('no existe apk/app-release.apk');
        return 1;
    }
    const shaApk = sha256(APK);

    // 1. La APK a publicar es la que salió de la compilación.
    if (!fs.existsSync(APK_COMPILADA)) aviso('no hay APK compilada para comparar; se revisa solo apk/app-release.apk');
    else if (sha256(APK_COMPILADA) === shaApk) ok('apk/app-release.apk es la APK compilada');
    else falla('apk/app-release.apk no es la última APK compilada (android/app/build/outputs/apk/release)');

    const herramientas = buscarHerramientas(env);
    if (!herramientas) {
        falla('no encontré apksigner y aapt2 en el SDK de Android; definí ANDROID_HOME');
        return 1;
    }

    // 2. Firmada con la llave oficial.
    const firma = correr('java', ['-jar', herramientas.apksigner, 'verify', '--verbose', '--print-certs', APK]);
    if (firma.error) falla(`no pude ejecutar java: ${firma.error.message}`);
    else {
        const f = analizarApksigner(firma.salida);
        if (!f.verifica || !f.v2) falla('la firma no verifica con el esquema v2');
        else if (f.huellas.length !== 1 || f.huellas[0] !== HUELLA_OFICIAL) {
            const vistas = f.huellas.map((h) => `${h.slice(0, 12)}…`).join(', ') || 'desconocida';
            falla(`la firma no es la oficial (huella ${vistas}); quien tenga la app tendría que desinstalarla`);
        } else ok(`firma oficial (v2, huella ${HUELLA_OFICIAL.slice(0, 12)}…)`);
    }

    // 3. Paquete y versión iguales a build.gradle.
    const gradle = leerVersionGradle(fs.readFileSync(path.join(RAIZ, 'android', 'app', 'build.gradle'), 'utf8'));
    const apk = analizarBadging(correr(herramientas.aapt2, ['dump', 'badging', APK]).salida);
    if (!apk.paquete) falla('no pude leer el paquete y la versión de la APK con aapt2');
    else if (apk.paquete !== PAQUETE) falla(`el paquete es ${apk.paquete}, se esperaba ${PAQUETE}`);
    else if (apk.versionCode !== gradle.versionCode || apk.versionName !== gradle.versionName) {
        falla(
            `la APK es ${apk.versionName} (${apk.versionCode}) pero build.gradle dice ${gradle.versionName} (${gradle.versionCode})`,
        );
    } else ok(`versión ${apk.versionName} (versionCode ${apk.versionCode}) igual a build.gradle`);

    // 4. Página de instalación al día, en web y www.
    const web = fs.readFileSync(path.join(RAIZ, 'instalar.html'));
    const app = fs.readFileSync(path.join(RAIZ, 'www', 'instalar.html'));
    if (!web.equals(app)) falla('instalar.html y www/instalar.html no son iguales');
    const problemas = revisarInstalar(web.toString('utf8'), { versionName: gradle.versionName, sha256Apk: shaApk });
    for (const p of problemas) falla(`instalar.html: ${p}`);
    if (!problemas.length) ok(`instalar.html muestra v${gradle.versionName}, el SHA-256 de la APK y la huella oficial`);

    // 5. La llave y sus contraseñas fuera de git.
    const versionadas = correr('git', ['ls-files', '--', '*.keystore', '*.jks', 'android/keystore.properties']).salida.trim();
    const sinIgnorar = ARCHIVOS_LLAVE.filter((f) => correr('git', ['check-ignore', '-q', f]).status !== 0);
    if (versionadas) falla(`la llave está en git: ${versionadas.replace(/\s+/g, ', ')}`);
    if (sinIgnorar.length) falla(`git no ignora: ${sinIgnorar.join(', ')}`);
    if (!versionadas && !sinIgnorar.length) ok('la llave y sus contraseñas están fuera de git');

    console.log(fallas ? `\n${fallas} problema(s): no publiques todavía.` : '\nTodo en orden: se puede publicar.');
    return fallas ? 1 : 0;
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2), process.env);
}

module.exports = { AYUDA, main };
