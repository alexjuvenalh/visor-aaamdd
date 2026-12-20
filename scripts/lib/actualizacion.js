'use strict';

// Lógica de la actualización mensual del visor: comparar capas por ID,
// leer el SHP de RADA, redondear coordenadas, ocultar los documentos de
// personas naturales en todas las capas, describir los archivos en
// version.json y copiar las capas aprobadas a web y www.
// No toca la base de datos ni git.

const crypto = require('node:crypto');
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

// Sufijo de la copia provisional que se prepara junto a cada archivo publicado.
const SUFIJO_PROVISIONAL = '.actualizando';

// Archivo que describe las capas publicadas (fecha, sha256, bytes y elementos). La app
// compara el de GitHub con el que trae la APK para bajar en segundo plano lo que cambió.
const ARCHIVO_VERSION = 'version.json';

// 6 decimales de grado son unos 10 cm: se redondea solo la geometría, sin simplificar.
const FACTOR_DECIMALES = 1e6;

function redondear(valor) {
    return Math.round(valor * FACTOR_DECIMALES) / FACTOR_DECIMALES;
}

// Redondea cada número de un arreglo de coordenadas, a cualquier profundidad. No quita
// puntos aunque dos seguidos queden iguales, y como el primer y el último punto de un
// anillo son el mismo número, el anillo sigue cerrado.
function redondearPosiciones(coordenadas) {
    if (typeof coordenadas === 'number') return redondear(coordenadas);
    if (Array.isArray(coordenadas)) return coordenadas.map(redondearPosiciones);
    return coordenadas;
}

// Copia de la geometría con las coordenadas redondeadas; las claves quedan en el mismo orden.
function redondearGeometria(geometria) {
    if (!geometria || typeof geometria !== 'object') return geometria;
    const copia = { ...geometria };
    if ('coordinates' in copia) copia.coordinates = redondearPosiciones(copia.coordinates);
    if (Array.isArray(copia.geometries)) copia.geometries = copia.geometries.map(redondearGeometria);
    return copia;
}

// Copia de la FeatureCollection con todas las coordenadas redondeadas a 6 decimales.
// Las properties y el orden de las claves no cambian; la colección recibida tampoco.
function redondearCoordenadas(coleccion) {
    return {
        ...coleccion,
        features: coleccion.features.map((f) =>
            f && typeof f === 'object' && f.geometry ? { ...f, geometry: redondearGeometria(f.geometry) } : f,
        ),
    };
}

// Datos personales: ninguna capa publica el número de documento de una persona natural,
// es decir el DNI (también escrito como "documento de identidad"), la libreta electoral, el
// RUC que empieza con 10, que lleva el DNI adentro, el RUC 15 y el 17, el carné de
// extranjería y el pasaporte. El RUC de las empresas (20...) queda.
const OCULTO = '********';

// "N°", "Nº", "Nro." o ":" opcionales, un "-" o un "#" opcional ("DNI-n", "DNI #n", "DNI N°-n")
// y cualquier espacio, entre una etiqueta y su número.
const ANTES_DEL_NUMERO = String.raw`\s*:?\s*(?:N(?:RO|O)?\.?\s*[°º]?\s*:?\s*)?[-#]?\s*`;

// Los dígitos de un número de documento: seguidos o en partes separadas por puntos o guiones
// ("12345678", "12.345.678"), o en grupos de tres separados por espacios ("12 345 678").
// Un número que viene después, separado por un espacio, queda ("DNI 12345678 123 M2").
const NUMERO_EN_TEXTO = String.raw`(?:\d{1,2}(?:[\s.]\d{3}){2}(?!\d)|\d+(?:[.-]\d+)*)`;

// El número de un carné de extranjería o de un pasaporte: puede tener letras, como el pasaporte
// de otro país, y partes separadas por puntos o guiones, cada una con algún dígito.
const NUMERO_CON_LETRAS = String.raw`[A-Z]*\d[A-Z\d]*(?:[.-][A-Z]*\d[A-Z\d]*)*`;

// Lo que separa los números de una lista que sigue a una sola etiqueta: ",", "/" o "y", con
// "N°", "Nº", "Nro." o ":" opcionales ("DNI N° n1 y n2", "DNIs N° n1, n2 y N° n3", "DNI n1 / n2").
const SEPARADOR_DE_LISTA = String.raw`(?:\s*[,/]|\s+Y(?=\s))` + ANTES_DEL_NUMERO;

// Una unidad después de un número: es una cantidad ("123 M2", "2,5 HA"), no un documento.
const UNIDAD = String.raw`(?:K?M[23²³]?|MTS?|ML|CM|MM|HAS?|HECT[AÁ]REAS?|METROS?|KG|TM|LTS?|LITROS|L/S|LPS|%)(?![\p{L}\p{N}])`;

// Un RUC de empresa (20...), junto o con guiones en cualquiera de sus posiciones habituales
// ("20-12345678-9", "2012345678-9", "20-123456789"): nunca se oculta, ni como primer número de
// una lista ni como el que sigue.
const RUC_DE_EMPRESA = String.raw`20-?\d{8}-?\d(?!\d)`;

// El número que sigue a una etiqueta (o ******** si ya estaba oculto) y los que siguen en la
// misma lista. Ni el primero ni los que siguen pueden ser un RUC 20, con guiones o sin ellos, y
// cada uno de la lista se toma entero y no puede ser una cantidad con su unidad. Lo que sigue a
// otra palabra ya no es parte de la lista: "DNI N° n1, CUT 12345", "DNI N° n1 Y RUC N° 20..." y
// "DNI N° n1 123 M2" dejan a la vista el segundo número.
function numerosDeLaLista(numero) {
    const valor = String.raw`(?:\*{8}|` + numero + ')';
    return (
        String.raw`(?!` + RUC_DE_EMPRESA + ')' +
        valor +
        '(?:' +
        SEPARADOR_DE_LISTA +
        String.raw`(?!` + RUC_DE_EMPRESA + String.raw`)(?=(?<entero>` +
        valor +
        String.raw`))\k<entero>(?!(?:[.,]\d+)?\s*` +
        UNIDAD +
        '))*'
    );
}

// Los números que siguen a "DNI" (también "D.N.I." o "DNIs"; con "N°", "Nº", "Nro." o ":"
// opcionales y cualquier espacio), con todos sus dígitos aunque los separen puntos, guiones
// o espacios.
const DNI_EN_TEXTO = new RegExp(
    String.raw`(\bD\.?N\.?I\.?S?` + ANTES_DEL_NUMERO + ')(' + numerosDeLaLista(NUMERO_EN_TEXTO) + ')',
    'giu',
);

// Los números que siguen a "documento de identidad" (también "documento nacional de identidad",
// con "(DNI)" o sin él) y a la libreta electoral ("L.E.", "LE" o "libreta electoral"), en
// mayúsculas o minúsculas y escritos como los del DNI. La etiqueta no puede ser el final de
// otra palabra ni de una sigla con puntos: "LEY N° 29338", "CALLE 12" y "S.R.L. E. 12" quedan.
const IDENTIDAD_O_LIBRETA_EN_TEXTO = new RegExp(
    String.raw`((?<![\p{L}\p{N}.])` +
        String.raw`(?:DOCUMENTO\s+(?:NACIONAL\s+)?DE\s+IDENTIDAD(?:\s*\(\s*D\.?N\.?I\.?\s*\))?|L(?:\.\s?)?E\.?|LIBRETA\s+ELECTORAL)` +
        ANTES_DEL_NUMERO +
        ')(' +
        numerosDeLaLista(NUMERO_EN_TEXTO) +
        ')',
    'giu',
);

// Los números que siguen a "carné de extranjería" (también "carnet" o "carne", con o sin "de"),
// a "CE" o "C.E." y a "pasaporte", en mayúsculas o minúsculas y con o sin tilde (también
// con el acento como un carácter aparte); con "N°", "Nº", "Nro." o ":" opcionales y cualquier
// espacio. La etiqueta no puede ser el final de otra palabra.
const CARNE_O_PASAPORTE_EN_TEXTO = new RegExp(
    String.raw`((?<![\p{L}\p{N}])` +
        String.raw`(?:CARN[EÉ]\u0301?T?\s+(?:DE\s+)?EXTRANJER[IÍ]\u0301?A|C(?:\.\s?)?E\.?|PASAPORTE)` +
        ANTES_DEL_NUMERO +
        ')(' +
        numerosDeLaLista(NUMERO_CON_LETRAS) +
        ')',
    'giu',
);

// Los números que siguen a "identificado con" o "identificada con" (también en plural), sin
// que haga falta nombrar el tipo de documento ("identificada con N° n"; si lo nombra, por
// ejemplo "identificada con DNI n", ya lo oculta DNI_EN_TEXTO). Una etiqueta de otra cosa en el
// medio, como "PARTIDA REGISTRAL" o "RUC", deja el número a la vista.
const IDENTIFICADO_EN_TEXTO = new RegExp(
    String.raw`(\bIDENTIFICAD[OA]S?\s+CON` + ANTES_DEL_NUMERO + ')(' + numerosDeLaLista(NUMERO_EN_TEXTO) + ')',
    'giu',
);

// Un RUC de persona natural dentro de un texto: 11 dígitos que empiezan con 10, 15 o 17, seguidos
// o con guiones en cualquiera de sus posiciones habituales ("10-12345678-9", "1712345678-9").
const RUC_DE_PERSONA_EN_TEXTO = /(?<!\d)1[057]-?\d{8}-?\d(?!\d)/g;

// Protege un RUC de empresa (20...) para que ocultarDocumentoEnCampo no confunda sus 8 dígitos
// del medio, cuando vienen separados por guiones, con un DNI suelto.
const RUC_DE_EMPRESA_EN_TEXTO = new RegExp(String.raw`(?<!\d)` + RUC_DE_EMPRESA, 'g');

// Para ocultar uno por uno los números de una lista; los separadores quedan.
const SEPARADOR_EN_LISTA = new RegExp('(' + SEPARADOR_DE_LISTA + ')', 'iu');

function ocultarLista(_, antes, numeros) {
    const partes = numeros.split(SEPARADOR_EN_LISTA);
    return antes + partes.map((parte, i) => (i % 2 ? parte : OCULTO)).join('');
}

// Cambia por ******** los números que siguen a "DNI", a "identificado/a con" (sin más etiqueta),
// a "documento de identidad", a la libreta electoral ("L.E." o "LE"), a "carné de extranjería",
// "CE" o "C.E." y a "pasaporte" (todos los de una lista: "DNI N° n1, n2 y n3"), y todo RUC 10, 15
// o 17 de un texto, con guiones o sin ellos; el resto del texto queda igual. Aplicarla dos veces
// da lo mismo. Lo que no es texto (null, por ejemplo) se devuelve tal cual.
function ocultarDocumentosEnTexto(texto) {
    if (typeof texto !== 'string') return texto;
    return texto
        .replace(DNI_EN_TEXTO, ocultarLista)
        .replace(IDENTIFICADO_EN_TEXTO, ocultarLista)
        .replace(IDENTIDAD_O_LIBRETA_EN_TEXTO, ocultarLista)
        .replace(CARNE_O_PASAPORTE_EN_TEXTO, ocultarLista)
        .replace(RUC_DE_PERSONA_EN_TEXTO, OCULTO);
}

// Un número suelto de 7 u 8 dígitos: un DNI, con 7 si perdió el cero inicial. No puede ser un
// RUC, que tiene 11.
const SIETE_U_OCHO_DIGITOS = /(?<!\d)\d{7,8}(?!\d)/g;

// El campo documento de rada_fuente ("DNI: n", "RUC: n", "Carnet extranjería: n" o
// "Pasaporte: n"; a veces varios, separados por "/"):
// oculta lo mismo que ocultarDocumentosEnTexto y, además, todo número de 7 u 8 dígitos, que en
// este campo es un DNI aunque la etiqueta diga otra cosa ("RUC: " con 7 u 8 dígitos, o sin
// etiqueta). El RUC 20 queda, también con un dígito de menos o de más: se protege antes de
// buscar números sueltos, porque con guiones sus 8 dígitos del medio parecen, aislados, un DNI.
// Aplicarla dos veces da lo mismo.
function ocultarDocumentoEnCampo(texto) {
    if (typeof texto !== 'string') return texto;
    const protegidos = [];
    const protegido = texto.replace(RUC_DE_EMPRESA_EN_TEXTO, (ruc) => {
        protegidos.push(ruc);
        return '\0'.repeat(ruc.length);
    });
    const oculto = ocultarDocumentosEnTexto(protegido).replace(SIETE_U_OCHO_DIGITOS, OCULTO);
    let i = 0;
    return oculto.replace(/\0+/g, () => protegidos[i++]);
}

// Los tipos de documento que solo tiene una persona natural, sin tildes, espacios, puntos ni
// guiones y en mayúsculas: el DNI (también "documento nacional de identidad"), el carné de
// extranjería ("CE", "C.E.", "carnet" o "carné", con o sin "de"), el pasaporte y la libreta
// electoral ("L.E." o "libreta electoral").
const TIPO_DE_PERSONA = /^(?:DNI|DOCUMENTO(?:NACIONAL)?DEIDENTIDAD|CE|CARNET?(?:DE)?EXTRANJERIA|PASAPORTE|LE|LIBRETAELECTORAL)$/;

// Un número de documento de persona natural: un DNI (8 dígitos), un RUC de 11 dígitos que
// empieza con 10, 15 o 17 (se ignoran espacios, puntos y guiones) o cualquier número, con el
// largo y las letras que tenga, si el tipo es uno de los de persona natural.
function esDocumentoDePersona(tipo, numero) {
    const digitos = String(numero).replace(/[\s.-]/g, '');
    if (/^\d{8}$/.test(digitos) || /^1[057]\d{9}$/.test(digitos)) return true;
    if (typeof tipo !== 'string') return false;
    const normalizado = tipo.normalize('NFD').replace(/[\u0300-\u036f\s.-]/g, '').toUpperCase();
    return TIPO_DE_PERSONA.test(normalizado);
}

// Copia de una capa sin los números de documento de personas naturales, en los campos que
// los publican: numero_documento (uso_temporal) queda en null si es de una persona natural
// (también el carné de extranjería, el pasaporte y la libreta electoral);
// en resumen (uso_temporal, faja_hito y faja_poligono) y en documento (rada_fuente), esos
// números quedan como ********. El RUC 20, las demás properties, el orden de las claves y
// la geometría no cambian; la colección recibida tampoco. Aplicarla dos veces da lo mismo.
function ocultarDocumentos(coleccion) {
    return {
        ...coleccion,
        features: coleccion.features.map((f) => {
            const p = f && typeof f === 'object' ? f.properties : null;
            if (!p || typeof p !== 'object') return f;
            const cambios = {};
            const numero = p.numero_documento;
            const conNumero = numero !== null && numero !== undefined && String(numero).trim() !== '';
            if (conNumero && esDocumentoDePersona(p.tipo_documento, numero)) cambios.numero_documento = null;
            const resumen = ocultarDocumentosEnTexto(p.resumen);
            if (resumen !== p.resumen) cambios.resumen = resumen;
            const documento = ocultarDocumentoEnCampo(p.documento);
            if (documento !== p.documento) cambios.documento = documento;
            // Son claves que ya existen: el spread las deja en su lugar.
            return Object.keys(cambios).length ? { ...f, properties: { ...p, ...cambios } } : f;
        }),
    };
}

// Lo que se compara y se publica de una capa exportada, igual en todas las capas: las
// coordenadas redondeadas a 6 decimales y sin los números de documento de personas naturales.
function prepararCapa(coleccion) {
    return ocultarDocumentos(redondearCoordenadas(coleccion));
}

// Contenido de version.json: `generado` (fecha ISO) y, por archivo, sha256, bytes y
// cantidad de elementos. archivos: [{ archivo, bytes (Buffer), features }], en ese orden.
function crearVersion(archivos, generado = new Date().toISOString()) {
    const version = { generado, archivos: {} };
    for (const a of archivos) {
        version.archivos[a.archivo] = {
            sha256: crypto.createHash('sha256').update(a.bytes).digest('hex'),
            bytes: a.bytes.length,
            features: a.features,
        };
    }
    return version;
}

function textoVersion(version) {
    return JSON.stringify(version, null, 2) + '\n';
}

// La copia falló: el mensaje dice qué pasó y, si quedó algo reemplazado, cómo recuperarlo.
class ErrorDeCopia extends Error {
    constructor(mensaje, reemplazados) {
        super(mensaje);
        this.name = 'ErrorDeCopia';
        this.reemplazados = reemplazados;
    }
}

function compararIds(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b));
}

// Las properties de un elemento; si son null o faltan, un objeto vacío.
function propiedades(f) {
    return f && f.properties && typeof f.properties === 'object' ? f.properties : {};
}

// Agrupa los elementos por ID, en el orden del archivo. Los que no tienen el campo
// (o lo tienen en null) no se pueden comparar por ID: solo se cuentan.
function agruparPorId(coleccion, campoId) {
    const grupos = new Map();
    let duplicados = 0;
    let sinId = 0;
    for (const f of coleccion.features) {
        const id = propiedades(f)[campoId];
        if (id === undefined || id === null) {
            sinId++;
            continue;
        }
        const clave = String(id);
        const grupo = grupos.get(clave);
        if (grupo) {
            grupo.elementos.push(f);
            duplicados++;
        } else {
            grupos.set(clave, { id, elementos: [f] });
        }
    }
    return { grupos, duplicados, sinId };
}

// Compara todos los elementos de un mismo ID, en orden: un campo o geometría distinta,
// un reordenamiento o un duplicado de más o de menos hacen distinto al grupo.
function compararGrupo(viejos, nuevos) {
    const campos = new Set();
    let geometria = false;
    for (let i = 0; i < Math.min(viejos.length, nuevos.length); i++) {
        const pVieja = propiedades(viejos[i]);
        const pNueva = propiedades(nuevos[i]);
        for (const c of new Set([...Object.keys(pVieja), ...Object.keys(pNueva)])) {
            if (JSON.stringify(pVieja[c]) !== JSON.stringify(pNueva[c])) campos.add(c);
        }
        if (JSON.stringify(viejos[i].geometry) !== JSON.stringify(nuevos[i].geometry)) geometria = true;
    }
    const distinto = campos.size > 0 || geometria || viejos.length !== nuevos.length;
    return { campos: [...campos].sort(), geometria, distinto };
}

// Compara la capa publicada con la recién exportada, elemento por elemento según su ID.
function compararCapa(publicada, nueva, campoId) {
    const antes = agruparPorId(publicada, campoId);
    const despues = agruparPorId(nueva, campoId);
    const altas = [];
    const bajas = [];
    const cambios = [];

    for (const [clave, grupo] of despues.grupos) {
        const previo = antes.grupos.get(clave);
        if (!previo) {
            altas.push(grupo.id);
            continue;
        }
        const { campos, geometria, distinto } = compararGrupo(previo.elementos, grupo.elementos);
        if (distinto) cambios.push({ id: grupo.id, campos, geometria });
    }
    for (const [clave, grupo] of antes.grupos) {
        if (!despues.grupos.has(clave)) bajas.push(grupo.id);
    }

    altas.sort(compararIds);
    bajas.sort(compararIds);
    cambios.sort((a, b) => compararIds(a.id, b.id));
    const duplicados = { publicada: antes.duplicados, nueva: despues.duplicados };
    const sinId = { publicada: antes.sinId, nueva: despues.sinId };
    const sinCambios =
        !altas.length &&
        !bajas.length &&
        !cambios.length &&
        antes.duplicados === despues.duplicados &&
        !antes.sinId &&
        !despues.sinId;
    return { altas, bajas, cambios, duplicados, sinId, sinCambios };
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

// Lee una parte del shapefile; si falta o no se puede abrir, lo dice en castellano.
function leerParteShp(ruta, extension) {
    try {
        return fs.readFileSync(ruta);
    } catch (e) {
        if (e.code === 'ENOENT') throw new Error(`falta el ${extension}`);
        throw new Error(`no se puede abrir el ${extension}: ${e.code || e.message}`);
    }
}

// Lee un shapefile de puntos (.shp + .dbf) y devuelve coordenadas y atributos de cada punto.
// Si falta una parte, o está cortada o dañada, lanza un Error con el motivo en castellano.
function leerPuntosShp(rutaShp) {
    const base = rutaShp.replace(/\.shp$/i, '');
    const shp = leerParteShp(base + '.shp', '.shp');
    const dbf = leerParteShp(base + '.dbf', '.dbf');
    const decodificador = new TextDecoder(codificacionDbf(rutaShp));

    if (shp.length < 100) throw new Error('la cabecera del .shp está incompleta');
    if (dbf.length < 32) throw new Error('la cabecera del .dbf está incompleta');
    const total = dbf.readUInt32LE(4);
    const largoCabecera = dbf.readUInt16LE(8);
    const largoRegistro = dbf.readUInt16LE(10);
    if (largoCabecera < 32 || largoCabecera > dbf.length) throw new Error('la cabecera del .dbf está incompleta');
    if (largoCabecera + total * largoRegistro > dbf.length) throw new Error('el .dbf está cortado');
    const campos = [];
    for (let o = 32; o < largoCabecera && dbf[o] !== 0x0d; o += 32) {
        campos.push({ nombre: limpiarTexto(decodificador.decode(dbf.subarray(o, o + 11))), largo: dbf[o + 16] });
    }
    const campoArchivo = campos.find((c) => c.nombre.toLowerCase() === 'archivo');

    // Cada fila del .dbf tiene su registro en el .shp: si falta o se sale del archivo, está cortado.
    const puntos = [];
    let desplazamiento = 100;
    for (let i = 0; i < total; i++) {
        if (desplazamiento + 8 > shp.length) throw new Error('el .shp está cortado');
        const largoContenido = shp.readInt32BE(desplazamiento + 4) * 2;
        if (largoContenido < 4) throw new Error(`el registro ${i + 1} del .shp está dañado`);
        if (desplazamiento + 8 + largoContenido > shp.length) throw new Error('el .shp está cortado');
        const tipo = shp.readInt32LE(desplazamiento + 8);
        const esPunto = tipo === 1 || tipo === 11 || tipo === 21;
        if (esPunto && largoContenido < 20) throw new Error(`el registro ${i + 1} del .shp está dañado`);
        const registro = largoCabecera + i * largoRegistro;
        const borrado = dbf[registro] === 0x2a;
        if (esPunto && !borrado) {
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

// Decide si se puede copiar: las bajas solo se aceptan con permiso explícito. Los elementos
// sin ID no figuran en las bajas, así que si la capa nueva tiene menos, la diferencia también cuenta.
function evaluarAplicacion(comparaciones, { aceptarBajas = false } = {}) {
    const capasConBajas = [];
    for (const [nombre, c] of Object.entries(comparaciones)) {
        const sinIdQueFaltan = c.sinId ? Math.max(0, c.sinId.publicada - c.sinId.nueva) : 0;
        const total = c.bajas.length + sinIdQueFaltan;
        if (total > 0) capasConBajas.push(`${nombre} (${total})`);
    }
    return { permitido: capasConBajas.length === 0 || aceptarBajas, capasConBajas };
}

function motivoDe(error) {
    return error.code || error.message;
}

// Borra las copias provisionales. Lo que no se puede borrar (por ejemplo, una carpeta
// que ya ocupaba ese nombre) se deja como está.
function descartar(sistema, rutas) {
    for (const ruta of rutas) {
        try {
            sistema.unlinkSync(ruta);
        } catch {
            // Nada que hacer: no existe o no es una copia nuestra.
        }
    }
}

function mensajeDeCorte(relativo, motivo, reemplazados) {
    const lineas = [`La copia se cortó al reemplazar ${relativo} (${motivo}).`];
    if (!reemplazados.length) {
        lineas.push('No se reemplazó ningún archivo del visor.');
    } else {
        lineas.push(`Ya reemplazados: ${reemplazados.join(', ')}.`);
        lineas.push(
            `Para recuperar el visor, repetí el comando o restaurá con: git checkout -- ${reemplazados.join(' ')}`,
        );
    }
    return lineas.join('\n');
}

// Copia las capas pedidas de origen a destino, en web y www, sin dejar el visor a medias:
// 1. Copia cada archivo a un nombre provisional junto a su destino y verifica los bytes.
//    Si algo falla, borra lo provisional y no reemplaza ningún archivo publicado.
// 2. Recién entonces renombra cada copia a su lugar. Si un renombrado falla, se detiene,
//    borra lo provisional que queda y avisa qué se reemplazó y cómo recuperarlo.
// Falla con ErrorDeCopia. `sistema` es fs; las pruebas pasan uno que simula fallas.
function copiarCapas(origenRaiz, destinoRaiz, archivos, sistema = fs) {
    const copias = [];
    for (const archivo of archivos) {
        for (const sub of DESTINOS) {
            const hacia = path.join(destinoRaiz, sub, archivo);
            copias.push({
                relativo: `${sub}/${archivo}`,
                desde: path.join(origenRaiz, sub, archivo),
                hacia,
                provisional: hacia + SUFIJO_PROVISIONAL,
            });
        }
    }

    const preparadas = [];
    for (const c of copias) {
        preparadas.push(c.provisional);
        try {
            sistema.copyFileSync(c.desde, c.provisional);
            if (!sistema.readFileSync(c.desde).equals(sistema.readFileSync(c.provisional))) {
                throw new Error('la copia no quedó idéntica al export');
            }
        } catch (e) {
            descartar(sistema, preparadas);
            throw new ErrorDeCopia(
                `No pude preparar la copia de ${c.relativo} (${motivoDe(e)}); no se reemplazó ningún archivo del visor.`,
                [],
            );
        }
    }

    const reemplazados = [];
    for (const [i, c] of copias.entries()) {
        try {
            sistema.renameSync(c.provisional, c.hacia);
        } catch (e) {
            descartar(sistema, copias.slice(i).map((pendiente) => pendiente.provisional));
            throw new ErrorDeCopia(mensajeDeCorte(c.relativo, motivoDe(e), reemplazados), reemplazados);
        }
        reemplazados.push(c.relativo);
    }
    return reemplazados;
}

module.exports = {
    CAPAS,
    DESTINOS,
    ARCHIVO_VERSION,
    redondearCoordenadas,
    ocultarDocumentosEnTexto,
    ocultarDocumentos,
    prepararCapa,
    crearVersion,
    textoVersion,
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    clasificarFaltantes,
    evaluarAplicacion,
    copiarCapas,
    ErrorDeCopia,
};
