'use strict';

// Ayudantes compartidos por las pruebas (no es un archivo de pruebas).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

module.exports = { punto, coleccion, carpetaTemporal, escribirShpDePuntos };
