'use strict';

// Lógica para verificar una publicación de la app Android antes de subirla:
// interpreta build.gradle, apksigner y aapt2, y revisa la página instalar.html.

// Certificado con el que se firman todas las versiones desde la 1.3.0.
// Si cambia, quien tenga la app instalada tiene que desinstalarla: ver android/README.md.
const HUELLA_OFICIAL = '762d3b0581a667ce1dc683a1d4213742ab6c1be6226778068c82e1bb59956995';
const PAQUETE = 'pe.ana.visor';

function leerVersionGradle(texto) {
    const codigo = texto.match(/^\s*versionCode\s+(\d+)/m);
    const nombre = texto.match(/^\s*versionName\s+"([^"]+)"/m);
    return {
        versionCode: codigo ? Number(codigo[1]) : null,
        versionName: nombre ? nombre[1] : null,
    };
}

// Salida de: apksigner verify --verbose --print-certs <apk>
function analizarApksigner(salida) {
    const huellas = new Set();
    for (const m of salida.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/gi)) {
        huellas.add(m[1].toLowerCase());
    }
    return {
        verifica: /^Verifies\s*$/m.test(salida),
        v2: /Verified using v2 scheme \(APK Signature Scheme v2\): true/.test(salida),
        huellas: [...huellas],
    };
}

// Salida de: aapt2 dump badging <apk>
function analizarBadging(salida) {
    const m = salida.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/);
    if (!m) return { paquete: null, versionCode: null, versionName: null };
    return { paquete: m[1], versionCode: Number(m[2]), versionName: m[3] };
}

function abreviar(hex) {
    return `${hex.slice(0, 12)}…`;
}

function codigoPorId(html, id) {
    const m = html.match(new RegExp(`id="${id}"[^>]*>\\s*([0-9a-fA-F]{64})\\s*<`));
    return m ? m[1].toLowerCase() : null;
}

// Revisa que instalar.html muestre la versión en sus tres lugares y publique el
// checksum de la APK y la huella oficial. Devuelve la lista de problemas (vacía si está bien).
function revisarInstalar(html, { versionName, sha256Apk, huella = HUELLA_OFICIAL }) {
    const problemas = [];
    const lugares = [
        [`APK Firmado - v${versionName}`, 'sello'],
        [`Descargar APK v${versionName}`, 'botón'],
        [`Madre de Dios v${versionName}`, 'pie'],
    ];
    for (const [texto, lugar] of lugares) {
        if (!html.includes(texto)) problemas.push(`falta "${texto}" (${lugar})`);
    }

    const sha = codigoPorId(html, 'sha256-apk');
    if (!sha) problemas.push('no hay checksum de la APK (<code id="sha256-apk">)');
    else if (sha !== sha256Apk.toLowerCase()) {
        problemas.push(`el checksum publicado (${abreviar(sha)}) no coincide con la APK (${abreviar(sha256Apk)})`);
    }

    const publicada = codigoPorId(html, 'huella-certificado');
    if (!publicada) problemas.push('no hay huella del certificado (<code id="huella-certificado">)');
    else if (publicada !== huella.toLowerCase()) {
        problemas.push(`la huella publicada (${abreviar(publicada)}) no es la oficial (${abreviar(huella)})`);
    }
    return problemas;
}

module.exports = {
    HUELLA_OFICIAL,
    PAQUETE,
    leerVersionGradle,
    analizarApksigner,
    analizarBadging,
    revisarInstalar,
};
