'use strict';

// Ayudantes compartidos por las pruebas (no es un archivo de pruebas).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

function punto(id, x, y, extra = {}) {
    return {
        type: 'Feature',
        properties: { id, ...extra },
        geometry: { type: 'Point', coordinates: [x, y] },
    };
}

function coleccion(features) {
    return { type: 'FeatureCollection', features };
}

function carpetaTemporal(prefijo) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
}

// Escribe un shapefile de puntos mínimo (.shp, .dbf y .cpg en UTF-8).
function escribirShpDePuntos(rutaBase, campos, registros) {
    const n = registros.length;
    const shp = Buffer.alloc(100 + n * 28);
    shp.writeInt32BE(9994, 0);
    shp.writeInt32BE(shp.length / 2, 24);
    shp.writeInt32LE(1000, 28);
    shp.writeInt32LE(1, 32);
    registros.forEach((r, i) => {
        const o = 100 + i * 28;
        shp.writeInt32BE(i + 1, o);
        shp.writeInt32BE(10, o + 4);
        shp.writeInt32LE(1, o + 8);
        shp.writeDoubleLE(r.x, o + 12);
        shp.writeDoubleLE(r.y, o + 20);
    });
    fs.writeFileSync(rutaBase + '.shp', shp);

    const largoRegistro = 1 + campos.reduce((s, c) => s + c.largo, 0);
    const largoCabecera = 32 + 32 * campos.length + 1;
    const dbf = Buffer.alloc(largoCabecera + n * largoRegistro + 1, 0x20);
    dbf.fill(0, 0, largoCabecera);
    dbf[0] = 0x03;
    dbf.writeUInt32LE(n, 4);
    dbf.writeUInt16LE(largoCabecera, 8);
    dbf.writeUInt16LE(largoRegistro, 10);
    campos.forEach((c, k) => {
        const o = 32 + k * 32;
        dbf.write(c.nombre, o, 'latin1');
        dbf[o + 11] = 'C'.charCodeAt(0);
        dbf[o + 16] = c.largo;
    });
    dbf[largoCabecera - 1] = 0x0d;
    registros.forEach((r, i) => {
        let o = largoCabecera + i * largoRegistro + 1;
        for (const c of campos) {
            Buffer.from(r.valores[c.nombre] || '', 'utf8').copy(dbf, o);
            o += c.largo;
        }
    });
    dbf[dbf.length - 1] = 0x1a;
    fs.writeFileSync(rutaBase + '.dbf', dbf);
    fs.writeFileSync(rutaBase + '.cpg', 'UTF-8');
}

// Zip mínimo, como un AAB de prueba: { nombre: contenido }. Cada archivo va comprimido
// con deflate, salvo los que están en `sinComprimir`.
function zipDePrueba(archivos, { sinComprimir = [] } = {}) {
    const partes = [];
    const indice = [];
    let posicion = 0;
    for (const [nombre, contenido] of Object.entries(archivos)) {
        const datos = Buffer.from(contenido);
        const metodo = sinComprimir.includes(nombre) ? 0 : 8;
        const guardado = metodo === 8 ? zlib.deflateRawSync(datos) : datos;
        const n = Buffer.from(nombre, 'utf8');
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(metodo, 8);
        local.writeUInt32LE(zlib.crc32(datos), 14);
        local.writeUInt32LE(guardado.length, 18);
        local.writeUInt32LE(datos.length, 22);
        local.writeUInt16LE(n.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(metodo, 10);
        central.writeUInt32LE(zlib.crc32(datos), 16);
        central.writeUInt32LE(guardado.length, 20);
        central.writeUInt32LE(datos.length, 24);
        central.writeUInt16LE(n.length, 28);
        central.writeUInt32LE(posicion, 42);
        partes.push(local, n, guardado);
        indice.push(central, n);
        posicion += local.length + n.length + guardado.length;
    }
    const directorio = Buffer.concat(indice);
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50, 0);
    fin.writeUInt16LE(indice.length / 2, 8);
    fin.writeUInt16LE(indice.length / 2, 10);
    fin.writeUInt32LE(directorio.length, 12);
    fin.writeUInt32LE(posicion, 16);
    return Buffer.concat([...partes, directorio, fin]);
}

// Protobuf mínimo para armar el AndroidManifest.xml de un AAB (XmlNode de aapt2).
function varintProto(n) {
    const bytes = [];
    do {
        bytes.push((n % 128) + (n >= 128 ? 128 : 0));
        n = Math.floor(n / 128);
    } while (n > 0);
    return Buffer.from(bytes);
}

function campoProto(numero, valor) {
    const datos = Buffer.from(valor);
    return Buffer.concat([varintProto(numero * 8 + 2), varintProto(datos.length), datos]);
}

const ANDROID = 'http://schemas.android.com/apk/res/android';

// <manifest package android:versionCode android:versionName> como lo guarda aapt2 en un
// AAB: con la declaración del espacio de nombres, el id de recurso (un varint) y el
// valor compilado de versionCode, que el lector tiene que saltear.
function manifiestoAab({ paquete, versionCode, versionName, elemento = 'manifest' }) {
    const atributo = (ns, nombre, valor, extra = Buffer.alloc(0)) =>
        campoProto(4, Buffer.concat([campoProto(1, ns), campoProto(2, nombre), campoProto(3, valor), extra]));
    const idDeRecurso = Buffer.concat([varintProto(5 * 8), varintProto(0x0101021b)]);
    const compilado = campoProto(6, Buffer.from('3a023009', 'hex'));
    return campoProto(1, Buffer.concat([
        campoProto(1, Buffer.concat([campoProto(1, 'android'), campoProto(2, ANDROID)])),
        campoProto(3, elemento),
        atributo('', 'package', paquete),
        atributo(ANDROID, 'versionCode', String(versionCode), Buffer.concat([idDeRecurso, compilado])),
        atributo(ANDROID, 'versionName', versionName),
    ]));
}

// AAB de prueba: un zip con base/manifest/AndroidManifest.xml y otros archivos alrededor.
function aabDePrueba(manifiesto, opciones) {
    return zipDePrueba({
        'BundleConfig.pb': 'configuración',
        'base/manifest/AndroidManifest.xml': manifiestoAab(manifiesto),
        'base/dex/classes.dex': 'código',
    }, opciones);
}

module.exports = {
    punto,
    coleccion,
    carpetaTemporal,
    escribirShpDePuntos,
    zipDePrueba,
    manifiestoAab,
    aabDePrueba,
};
