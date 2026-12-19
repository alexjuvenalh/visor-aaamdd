#!/usr/bin/env node
'use strict';

// Verifica una publicación de la app Android antes de subirla: firma oficial,
// paquete y versión de la APK y del AAB para Google Play, página instalar.html y que
// la llave no esté en git. No modifica nada.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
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
} = require('./lib/release');

const RAIZ = path.resolve(__dirname, '..');
const APK = 'apk/app-release.apk';
const APK_COMPILADA = 'android/app/build/outputs/apk/release/app-release.apk';
const GRADLE = 'android/app/build.gradle';
const ARCHIVOS_LLAVE = ['android/app/visor-hidrico-mdd.keystore', 'android/keystore.properties'];
// El AAB para Google Play, con la versión de build.gradle en el nombre. entregas/ no va a git.
const rutaAab = (versionName) => `entregas/visor-hidrico-mdd-${versionName}.aab`;

const AYUDA = `Uso: npm run verificar-release

Comprueba, antes de publicar una versión de la app Android, que:
  1. apk/app-release.apk sea la misma APK que salió de la compilación,
  2. esté firmada con la llave oficial (esquema v2),
  3. su paquete y versión coincidan con android/app/build.gradle,
  4. el AAB para Google Play, entregas/visor-hidrico-mdd-<versión>.aab, esté
     firmado con la llave oficial (keytool) y tenga ese paquete y esa versión,
  5. instalar.html y www/instalar.html sean iguales y muestren esa versión,
     el SHA-256 de la APK y la huella oficial,
  6. la llave y sus contraseñas no estén en git.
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

function correr(comando, args, cwd) {
    const r = spawnSync(comando, args, { encoding: 'utf8', cwd });
    return { status: r.status, salida: `${r.stdout || ''}${r.stderr || ''}`, error: r.error };
}

// deps permite probar main sin Java, el SDK ni git: la raíz del repositorio, cómo
// correr un comando, cómo encontrar apksigner y aapt2, y cómo escribir cada línea.
function main(argv, env, deps = {}) {
    const {
        raiz = RAIZ,
        correr: ejecutar = (comando, args) => correr(comando, args, raiz),
        buscarHerramientas: buscar = buscarHerramientas,
        escribir = (linea) => console.log(linea),
    } = deps;
    if (argv.includes('-h') || argv.includes('--help')) {
        process.stdout.write(AYUDA);
        return 0;
    }
    let fallas = 0;
    const ok = (texto) => escribir(`OK     ${texto}`);
    const falla = (texto) => {
        fallas++;
        escribir(`FALLA  ${texto}`);
    };
    const aviso = (texto) => escribir(`AVISO  ${texto}`);
    // Lee un archivo del repositorio; si falta o no se puede leer, lo anota como falla y devuelve null.
    const leer = (relativa) => {
        try {
            return fs.readFileSync(path.join(raiz, relativa));
        } catch (err) {
            if (err.code === 'ENOENT') falla(`no existe ${relativa}`);
            else falla(`no pude leer ${relativa} (${err.code || err.message})`);
            return null;
        }
    };

    const rutaApk = path.join(raiz, APK);
    if (!fs.existsSync(rutaApk)) {
        falla('no existe apk/app-release.apk');
        return 1;
    }
    const shaApk = sha256(rutaApk);

    // 1. La APK a publicar es la que salió de la compilación.
    const rutaCompilada = path.join(raiz, APK_COMPILADA);
    if (!fs.existsSync(rutaCompilada)) aviso('no hay APK compilada para comparar; se revisa solo apk/app-release.apk');
    else if (sha256(rutaCompilada) === shaApk) ok('apk/app-release.apk es la APK compilada');
    else falla('apk/app-release.apk no es la última APK compilada (android/app/build/outputs/apk/release)');

    const herramientas = buscar(env);
    if (!herramientas) {
        falla('no encontré apksigner y aapt2 en el SDK de Android; definí ANDROID_HOME');
        return 1;
    }

    // 2. Firmada con la llave oficial.
    const firma = ejecutar('java', ['-jar', herramientas.apksigner, 'verify', '--verbose', '--print-certs', rutaApk]);
    if (firma.error) falla(`no pude ejecutar java: ${firma.error.message}`);
    else {
        const f = analizarApksigner(firma.salida);
        if (!f.verifica || !f.v2) falla('la firma no verifica con el esquema v2');
        else if (f.huellas.length !== 1 || f.huellas[0] !== HUELLA_OFICIAL) {
            const vistas = f.huellas.map((h) => abreviar(h)).join(', ') || 'desconocida';
            falla(`la firma no es la oficial (huella ${vistas}); quien tenga la app tendría que desinstalarla`);
        } else ok(`firma oficial (v2, huella ${abreviar(HUELLA_OFICIAL)})`);
    }

    // 3. Paquete y versión iguales a build.gradle.
    const textoGradle = leer(GRADLE);
    const gradle = leerVersionGradle(textoGradle === null ? '' : textoGradle.toString('utf8'));
    const gradleLegible = gradle.versionCode !== null && gradle.versionName !== null;
    // Si build.gradle falta, leer ya anotó la falla.
    if (textoGradle !== null && !gradleLegible) falla(`no pude leer versionCode/versionName de ${GRADLE}`);
    const apk = analizarBadging(ejecutar(herramientas.aapt2, ['dump', 'badging', rutaApk]).salida);
    if (!apk.paquete) falla('no pude leer el paquete y la versión de la APK con aapt2');
    else if (apk.paquete !== PAQUETE) falla(`el paquete es ${apk.paquete}, se esperaba ${PAQUETE}`);
    else if (!gradleLegible) {
        // Sin la versión de build.gradle no hay con qué comparar; esa falla ya quedó anotada.
    } else if (apk.versionCode !== gradle.versionCode || apk.versionName !== gradle.versionName) {
        falla(
            `la APK es ${apk.versionName} (${apk.versionCode}) pero build.gradle dice ${gradle.versionName} (${gradle.versionCode})`,
        );
    } else ok(`versión ${apk.versionName} (versionCode ${apk.versionCode}) igual a build.gradle`);

    // 4. El AAB para Google Play: firmado con la llave oficial, con el paquete y la versión de
    // build.gradle. Sin esa versión no se sabe cómo se llama; esa falla ya quedó anotada.
    if (gradleLegible) {
        const aab = rutaAab(gradle.versionName);
        const contenido = leer(aab);
        if (contenido !== null) {
            const firmaAab = ejecutar('keytool', ['-J-Duser.language=en', '-printcert', '-jarfile', path.join(raiz, aab)]);
            const huellas = firmaAab.error || firmaAab.status !== 0 ? [] : analizarKeytool(firmaAab.salida);
            if (firmaAab.error) falla(`no pude ejecutar keytool: ${firmaAab.error.message}`);
            else if (firmaAab.status !== 0) falla(`keytool no pudo leer la firma de ${aab} (código ${firmaAab.status})`);
            else if (!huellas.length) falla(`${aab} no está firmado`);
            else if (huellas.length !== 1 || huellas[0] !== HUELLA_OFICIAL) {
                const vistas = huellas.map((h) => abreviar(h)).join(', ');
                falla(`${aab} no está firmado con la llave oficial (huella ${vistas})`);
            } else ok(`${aab} firmado con la llave oficial (huella ${abreviar(HUELLA_OFICIAL)})`);

            let manifiesto = null;
            try {
                manifiesto = analizarAab(contenido);
            } catch (err) {
                falla(`no pude leer el paquete y la versión de ${aab} (${err.message})`);
            }
            if (!manifiesto) {
                // Ya quedó anotado por qué.
            } else if (!manifiesto.paquete || manifiesto.versionCode === null || !manifiesto.versionName) {
                falla(`no pude leer el paquete y la versión de ${aab}`);
            } else if (manifiesto.paquete !== PAQUETE) {
                falla(`el paquete de ${aab} es ${manifiesto.paquete}, se esperaba ${PAQUETE}`);
            } else if (manifiesto.versionCode !== gradle.versionCode || manifiesto.versionName !== gradle.versionName) {
                falla(
                    `${aab} es ${manifiesto.versionName} (${manifiesto.versionCode}) pero build.gradle dice ${gradle.versionName} (${gradle.versionCode})`,
                );
            } else ok(`${aab}: paquete ${PAQUETE}, versión ${manifiesto.versionName} (versionCode ${manifiesto.versionCode})`);
        }
    }

    // 5. Página de instalación al día, en web y www.
    // Si falta una copia, leer ya anotó la falla; el contenido se revisa en instalar.html.
    const web = leer('instalar.html');
    const app = leer('www/instalar.html');
    if (web !== null && app !== null && !web.equals(app)) falla('instalar.html y www/instalar.html no son iguales');
    if (web !== null) {
        const problemas = revisarInstalar(web.toString('utf8'), { versionName: gradle.versionName, sha256Apk: shaApk });
        for (const p of problemas) falla(`instalar.html: ${p}`);
        const version = gradle.versionName ? `v${gradle.versionName}, ` : '';
        if (!problemas.length) ok(`instalar.html muestra ${version}el SHA-256 de la APK y la huella oficial`);
    }

    // 6. La llave y sus contraseñas fuera de git.
    const versionadas = ejecutar('git', ['ls-files', '--', '*.keystore', '*.jks', 'android/keystore.properties']).salida.trim();
    const sinIgnorar = ARCHIVOS_LLAVE.filter((f) => ejecutar('git', ['check-ignore', '-q', f]).status !== 0);
    if (versionadas) falla(`la llave está en git: ${versionadas.replace(/\s+/g, ', ')}`);
    if (sinIgnorar.length) falla(`git no ignora: ${sinIgnorar.join(', ')}`);
    if (!versionadas && !sinIgnorar.length) ok('la llave y sus contraseñas están fuera de git');

    escribir(fallas ? `\n${fallas} problema(s): no publiques todavía.` : '\nTodo en orden: se puede publicar.');
    return fallas ? 1 : 0;
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2), process.env);
}

module.exports = { AYUDA, main };
