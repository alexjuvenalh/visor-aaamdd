'use strict';

// Lógica para verificar una publicación de la app Android antes de subirla:
// interpreta build.gradle, apksigner, aapt2, keytool y el manifiesto del AAB, y revisa
// la página instalar.html.

const zlib = require('node:zlib');

// Certificado con el que se firman todas las versiones desde la 2.0.0 (llave visor-hidrico-mdd,
// con datos neutros). Si cambia, quien tenga la app instalada tiene que desinstalarla: ver
// android/README.md.
const HUELLA_OFICIAL = '5123971d54e4a35f5c4da3070284e3e9ab4841a4bde1a11314c10bd464f54411';
// Paquete desde la 2.0.0 (hasta la 1.3.0 era pe.ana.visor). En Google Play no se puede
// cambiar después de subir el primer AAB.
const PAQUETE = 'io.github.alexjuvenalh.visormdd';
const MANIFIESTO_AAB = 'base/manifest/AndroidManifest.xml';
const ANDROID = 'http://schemas.android.com/apk/res/android';

// Acepta versionCode 8 o versionCode = 8, y versionName con comillas simples o dobles, con o sin =.
// Lo que no reconoce (por ejemplo, una versión calculada) queda en null.
function leerVersionGradle(texto) {
    const codigo = texto.match(/^\s*versionCode(?:\s*=\s*|\s+)(\d+)/m);
    const nombre = texto.match(/^\s*versionName(?:\s*=\s*|\s+)(?:"([^"]+)"|'([^']+)')/m);
    return {
        versionCode: codigo ? Number(codigo[1]) : null,
        versionName: nombre ? (nombre[1] ?? nombre[2]) : null,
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

// Salida de: keytool -J-Duser.language=en -printcert -jarfile <aab>
// Las huellas SHA-256 de los certificados, sin repetir y en minúsculas ([] si no está firmado).
function analizarKeytool(salida) {
    const huellas = new Set();
    for (const m of salida.matchAll(/SHA-?256:\s*((?:[0-9a-f]{2}:){31}[0-9a-f]{2})\b/gi)) {
        huellas.add(m[1].replace(/:/g, '').toLowerCase());
    }
    return [...huellas];
}

// Un archivo de un zip (el AAB es un zip), o null si no está. Alcanza con zip sin cifrar,
// guardado tal cual o con deflate, y sin zip64 (el AAB pesa unos MB).
function archivoDelZip(zip, nombre) {
    let fin = -1;
    for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
        if (zip.readUInt32LE(i) === 0x06054b50) {
            fin = i;
            break;
        }
    }
    if (fin < 0) throw new Error('no es un archivo zip');
    let pos = zip.readUInt32LE(fin + 16);
    for (let n = zip.readUInt16LE(fin + 10); n > 0; n--) {
        if (zip.readUInt32LE(pos) !== 0x02014b50) throw new RangeError('índice del zip');
        const metodo = zip.readUInt16LE(pos + 10);
        const tamano = zip.readUInt32LE(pos + 20);
        const largoNombre = zip.readUInt16LE(pos + 28);
        const local = zip.readUInt32LE(pos + 42);
        if (zip.toString('utf8', pos + 46, pos + 46 + largoNombre) === nombre) {
            if (zip.readUInt32LE(local) !== 0x04034b50) throw new RangeError('cabecera del archivo');
            const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
            if (inicio + tamano > zip.length) throw new RangeError('datos del archivo');
            const datos = zip.subarray(inicio, inicio + tamano);
            if (metodo === 0) return datos;
            if (metodo === 8) return zlib.inflateRawSync(datos);
            throw new Error(`${nombre} usa una compresión que no conozco (método ${metodo})`);
        }
        pos += 46 + largoNombre + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
    }
    return null;
}

// Campos de un mensaje protobuf, [número, valor]: un número (varint) o un Buffer (texto o
// mensaje). Los de 32 y 64 bits se saltean: el manifiesto no los usa para lo que se lee.
function camposProtobuf(buf) {
    const campos = [];
    let pos = 0;
    const varint = () => {
        let valor = 0;
        for (let factor = 1; ; factor *= 128) {
            if (pos >= buf.length) throw new RangeError('varint');
            const byte = buf[pos++];
            valor += (byte & 0x7f) * factor;
            if (byte < 0x80) return valor;
        }
    };
    while (pos < buf.length) {
        const clave = varint();
        const numero = Math.floor(clave / 8);
        const tipo = clave % 8;
        if (tipo === 0) campos.push([numero, varint()]);
        else if (tipo === 2) {
            const largo = varint();
            campos.push([numero, buf.subarray(pos, pos + largo)]);
            pos += largo;
        } else if (tipo === 1) pos += 8;
        else if (tipo === 5) pos += 4;
        else throw new RangeError(`tipo de campo ${tipo}`);
        if (pos > buf.length) throw new RangeError('mensaje cortado');
    }
    return campos;
}

// Texto del primer campo `numero` que trae bytes, o ''.
function textoProtobuf(campos, numero) {
    const campo = campos.find(([n, valor]) => n === numero && Buffer.isBuffer(valor));
    return campo ? campo[1].toString('utf8') : '';
}

// AndroidManifest.xml de un AAB, en el protobuf de aapt2: XmlNode (1: elemento) >
// XmlElement (3: nombre, 4: atributos) > XmlAttribute (1: espacio de nombres, 2: nombre,
// 3: valor). Devuelve el paquete y la versión de <manifest>; lo que no encuentra queda en null.
function analizarManifiestoProto(buf) {
    const nulos = { paquete: null, versionCode: null, versionName: null };
    const nodo = camposProtobuf(buf).find(([n, valor]) => n === 1 && Buffer.isBuffer(valor));
    if (!nodo) return nulos;
    const elemento = camposProtobuf(nodo[1]);
    if (textoProtobuf(elemento, 3) !== 'manifest') return nulos;
    const atributos = new Map();
    for (const [n, valor] of elemento) {
        if (n !== 4 || !Buffer.isBuffer(valor)) continue;
        const atributo = camposProtobuf(valor);
        atributos.set(`${textoProtobuf(atributo, 1)}|${textoProtobuf(atributo, 2)}`, textoProtobuf(atributo, 3));
    }
    const codigo = atributos.get(`${ANDROID}|versionCode`) || '';
    return {
        paquete: atributos.get('|package') || null,
        versionCode: /^\d+$/.test(codigo) ? Number(codigo) : null,
        versionName: atributos.get(`${ANDROID}|versionName`) || null,
    };
}

// Paquete y versión de un AAB (el contenido del archivo). Si no lo puede leer, lanza un
// error con el motivo en castellano.
function analizarAab(aab) {
    let manifiesto;
    try {
        manifiesto = archivoDelZip(aab, MANIFIESTO_AAB);
    } catch (err) {
        if (err instanceof RangeError) throw new Error('el zip está cortado o dañado');
        throw err;
    }
    if (!manifiesto) throw new Error(`no tiene ${MANIFIESTO_AAB}`);
    try {
        return analizarManifiestoProto(manifiesto);
    } catch (err) {
        if (err instanceof RangeError) throw new Error('el AndroidManifest.xml del AAB está dañado');
        throw err;
    }
}

function abreviar(hex) {
    return `${hex.slice(0, 12)}…`;
}

function escaparParaRegex(texto) {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// La versión tiene que aparecer entera: v1.3.10 o v1.3.1.2 no valen por v1.3.1,
// pero sí un punto final de oración (v1.3.1.).
function muestraVersion(html, texto) {
    return new RegExp(`${escaparParaRegex(texto)}(?!\\.?\\d)`).test(html);
}

function codigoPorId(html, id) {
    const m = html.match(new RegExp(`id="${id}"[^>]*>\\s*([0-9a-fA-F]{64})\\s*<`));
    return m ? m[1].toLowerCase() : null;
}

// Revisa que instalar.html muestre la versión en sus tres lugares y publique el
// checksum de la APK y la huella oficial. Devuelve la lista de problemas (vacía si está bien).
// Sin versionName (build.gradle ilegible) revisa solo el checksum y la huella.
function revisarInstalar(html, { versionName, sha256Apk, huella = HUELLA_OFICIAL }) {
    const problemas = [];
    if (versionName) {
        const lugares = [
            [`APK Firmado - v${versionName}`, 'sello'],
            [`Descargar APK v${versionName}`, 'botón'],
            [`Madre de Dios v${versionName}`, 'pie'],
        ];
        for (const [texto, lugar] of lugares) {
            if (!muestraVersion(html, texto)) problemas.push(`falta "${texto}" (${lugar})`);
        }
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
    abreviar,
    leerVersionGradle,
    analizarApksigner,
    analizarBadging,
    analizarKeytool,
    analizarAab,
    revisarInstalar,
};
