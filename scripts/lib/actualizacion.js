'use strict';

// Lógica de la actualización mensual del visor: comparar capas por ID,
// leer el SHP de RADA y copiar las capas aprobadas a web y www.
// No toca la base de datos ni git.

const fs = require('node:fs');
const path = require('node:path');

// Capas que publica el visor y el campo que identifica cada elemento.
const CAPAS = [
    { nombre: 'faja_poligono', archivo: 'faja_poligono.json', id: 'id_poligono_faja_marginal' },
    { nombre: 'faja_hito', archivo: 'faja_hito.json', id: 'id_punto_hito' },
    { nombre: 'uso_temporal', archivo: 'uso_temporal.json', id: 'id_poligono_aut' },
    { nombre: 'rada_fuente', archivo: 'rada_fuente.json', id: 'id_rada' },
];

// Cada capa existe dos veces: la web y la copia de la app Android (Capacitor).
const DESTINOS = ['visor/geojson', 'www/visor/geojson'];

function compararIds(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b));
}

function indexarPorId(coleccion, campoId) {
    const mapa = new Map();
    let duplicados = 0;
    for (const f of coleccion.features) {
        const clave = String(f.properties ? f.properties[campoId] : undefined);
        if (mapa.has(clave)) duplicados++;
        else mapa.set(clave, f);
    }
    return { mapa, duplicados };
}

// Compara la capa publicada con la recién exportada, elemento por elemento según su ID.
function compararCapa(publicada, nueva, campoId) {
    const antes = indexarPorId(publicada, campoId);
    const despues = indexarPorId(nueva, campoId);
    const altas = [];
    const bajas = [];
    const cambios = [];

    for (const [clave, f] of despues.mapa) {
        if (!antes.mapa.has(clave)) altas.push(f.properties[campoId]);
    }
    for (const [clave, f] of antes.mapa) {
        if (!despues.mapa.has(clave)) bajas.push(f.properties[campoId]);
    }
    for (const [clave, fNueva] of despues.mapa) {
        const fVieja = antes.mapa.get(clave);
        if (!fVieja) continue;
        const pVieja = fVieja.properties || {};
        const pNueva = fNueva.properties || {};
        const campos = [...new Set([...Object.keys(pVieja), ...Object.keys(pNueva)])]
            .filter((c) => JSON.stringify(pVieja[c]) !== JSON.stringify(pNueva[c]))
            .sort();
        const geometria = JSON.stringify(fVieja.geometry) !== JSON.stringify(fNueva.geometry);
        if (campos.length || geometria) cambios.push({ id: fNueva.properties[campoId], campos, geometria });
    }

    altas.sort(compararIds);
    bajas.sort(compararIds);
    cambios.sort((a, b) => compararIds(a.id, b.id));
    const duplicados = { publicada: antes.duplicados, nueva: despues.duplicados };
    const sinCambios =
        !altas.length && !bajas.length && !cambios.length && antes.duplicados === despues.duplicados;
    return { altas, bajas, cambios, duplicados, sinCambios };
}

// Resume una lista de ids agrupando los consecutivos: [1,2,3,5] -> "1-3, 5".
function resumirRangos(ids) {
    if (!ids.length) return '-';
    const ordenados = ids.slice().sort(compararIds);
    if (!ordenados.every(Number.isInteger)) return ordenados.join(', ');
    const partes = [];
    let inicio = ordenados[0];
    let fin = ordenados[0];
    for (const n of ordenados.slice(1)) {
        if (n === fin + 1) {
            fin = n;
            continue;
        }
        partes.push(inicio === fin ? `${inicio}` : `${inicio}-${fin}`);
        inicio = fin = n;
    }
    partes.push(inicio === fin ? `${inicio}` : `${inicio}-${fin}`);
    return partes.join(', ');
}

function codificacionDbf(rutaShp) {
    try {
        const cpg = fs.readFileSync(rutaShp.replace(/\.shp$/i, '.cpg'), 'latin1').trim().toLowerCase();
        if (cpg.includes('utf')) return 'utf-8';
        if (cpg.includes('1252') || cpg.includes('ansi') || cpg.includes('latin')) return 'windows-1252';
    } catch {
        // Sin .cpg: se asume UTF-8, igual que el importador de Sisgeoalfa.
    }
    return 'utf-8';
}

function limpiarTexto(texto) {
    return texto.replace(/\0/g, '').trim();
}

// Lee un shapefile de puntos (.shp + .dbf) y devuelve coordenadas y atributos de cada punto.
function leerPuntosShp(rutaShp) {
    const base = rutaShp.replace(/\.shp$/i, '');
    const shp = fs.readFileSync(base + '.shp');
    const dbf = fs.readFileSync(base + '.dbf');
    const decodificador = new TextDecoder(codificacionDbf(rutaShp));

    const total = dbf.readUInt32LE(4);
    const largoCabecera = dbf.readUInt16LE(8);
    const largoRegistro = dbf.readUInt16LE(10);
    const campos = [];
    for (let o = 32; o < largoCabecera && dbf[o] !== 0x0d; o += 32) {
        campos.push({ nombre: limpiarTexto(decodificador.decode(dbf.subarray(o, o + 11))), largo: dbf[o + 16] });
    }
    const campoArchivo = campos.find((c) => c.nombre.toLowerCase() === 'archivo');

    const puntos = [];
    let desplazamiento = 100;
    for (let i = 0; i < total && desplazamiento + 8 <= shp.length; i++) {
        const largoContenido = shp.readInt32BE(desplazamiento + 4) * 2;
        const tipo = shp.readInt32LE(desplazamiento + 8);
        const registro = largoCabecera + i * largoRegistro;
        const borrado = dbf[registro] === 0x2a;
        if ((tipo === 1 || tipo === 11 || tipo === 21) && !borrado) {
            const atributos = {};
            let p = registro + 1;
            for (const c of campos) {
                atributos[c.nombre] = limpiarTexto(decodificador.decode(dbf.subarray(p, p + c.largo)));
                p += c.largo;
            }
            puntos.push({
                archivo: campoArchivo ? atributos[campoArchivo.nombre] : '',
                x: shp.readDoubleLE(desplazamiento + 12),
                y: shp.readDoubleLE(desplazamiento + 20),
                atributos,
            });
        }
        desplazamiento += 8 + largoContenido;
    }
    return puntos;
}

// Devuelve los puntos del SHP que la capa RADA no tiene con el mismo archivo (exacto,
// como compara el importador) y las mismas coordenadas. Los puntos sin archivo se ignoran.
function puntosShpFaltantes(puntosShp, rada, tolerancia = 1e-6) {
    const porArchivo = new Map();
    for (const f of rada.features) {
        const archivo = f.properties && f.properties.archivo;
        if (!archivo || !f.geometry || f.geometry.type !== 'Point') continue;
        if (!porArchivo.has(archivo)) porArchivo.set(archivo, []);
        const [x, y] = f.geometry.coordinates;
        porArchivo.get(archivo).push({ x, y, usado: false });
    }
    return puntosShp.filter((pt) => {
        if (!pt.archivo) return false;
        const candidato = (porArchivo.get(pt.archivo) || []).find(
            (c) => !c.usado && Math.abs(c.x - pt.x) <= tolerancia && Math.abs(c.y - pt.y) <= tolerancia,
        );
        if (!candidato) return true;
        candidato.usado = true;
        return false;
    });
}

// Separa los puntos faltantes: los de un archivo que producción no tiene (el importador
// de Sisgeoalfa los cargaría) y los de un archivo que ya existe con otra coordenada
// (el importador los salta, hay que corregirlos a mano).
function clasificarFaltantes(faltantes, rada) {
    const archivos = new Set(rada.features.map((f) => f.properties && f.properties.archivo).filter(Boolean));
    return {
        nuevos: faltantes.filter((p) => !archivos.has(p.archivo)),
        otraCoordenada: faltantes.filter((p) => archivos.has(p.archivo)),
    };
}

// Decide si se puede copiar: las bajas solo se aceptan con permiso explícito.
function evaluarAplicacion(comparaciones, { aceptarBajas = false } = {}) {
    const capasConBajas = Object.entries(comparaciones)
        .filter(([, c]) => c.bajas.length > 0)
        .map(([nombre, c]) => `${nombre} (${c.bajas.length})`);
    return { permitido: capasConBajas.length === 0 || aceptarBajas, capasConBajas };
}

// Copia las capas pedidas de origen a destino, en web y www, y verifica que queden idénticas.
function copiarCapas(origenRaiz, destinoRaiz, archivos) {
    const copiados = [];
    for (const archivo of archivos) {
        for (const sub of DESTINOS) {
            const desde = path.join(origenRaiz, sub, archivo);
            const hacia = path.join(destinoRaiz, sub, archivo);
            fs.copyFileSync(desde, hacia);
            if (!fs.readFileSync(desde).equals(fs.readFileSync(hacia))) {
                throw new Error(`La copia de ${sub}/${archivo} no quedó idéntica al export.`);
            }
            copiados.push(`${sub}/${archivo}`);
        }
    }
    return copiados;
}

module.exports = {
    CAPAS,
    DESTINOS,
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    clasificarFaltantes,
    evaluarAplicacion,
    copiarCapas,
};
