'use strict';

// Regresión de datos personales sobre las capas publicadas de verdad: la web (visor/geojson) y
// la copia que lleva la app (www/visor/geojson). Ninguna de las cuatro capas puede mostrar, en
// ninguna property, el número de documento de una persona natural: DNI, libreta electoral,
// documento de identidad, RUC 10, 15 o 17, carné de extranjería o pasaporte.
// Las reglas son propias y más amplias que las de scripts/lib/actualizacion.js: no usan sus
// expresiones ni su predicado, así que un hueco de la biblioteca no se repite acá. Las dos
// últimas pruebas muestran que las reglas encuentran cada caso difícil y que lo que publica
// prepararCapa con esos casos las pasa.
// Si algo falla con las capas publicadas, el mensaje dice la carpeta, la capa, el campo, la regla
// y cuántos hay, nunca el número.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { prepararCapa } = require('../lib/actualizacion');

const RAIZ = path.join(__dirname, '..', '..');
const CARPETAS = ['visor/geojson', 'www/visor/geojson'];
const CAPAS = ['faja_poligono.json', 'faja_hito.json', 'uso_temporal.json', 'rada_fuente.json'];

// Las reglas leen el texto sin tildes y en mayúsculas: "Carné", "CARNE" y "carne\u0301" son lo mismo.
function normalizar(valor) {
    return String(valor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

// Lo que puede ir entre una etiqueta y su número: espacios, ":", ".", ",", "#", "°", "º", "-",
// paréntesis y "N", "NO", "NRO", "NUM" o "NUMERO", en cualquier cantidad.
const ENTRE = String.raw`(?:[\s:.,#°º()-]|N(?:RO|UM(?:ERO)?|O)?(?![A-Z]))*`;

// Una etiqueta no puede ser el final de otra palabra, y una sigla tampoco el comienzo de otra.
const INICIO = String.raw`(?<![A-Z0-9])`;
const FIN = String.raw`(?![A-Z0-9])`;

// Reglas para el texto de toda property: ninguna puede encontrar nada.
const REGLAS = {
    'número después de DNI o documento de identidad': new RegExp(
        INICIO +
            String.raw`(?:D\W?N\W?I(?:\W?S)?` +
            FIN +
            String.raw`|DOC(?:UMENTO)?S?\.?\s+(?:NACIONAL(?:ES)?\s+)?DE\s+IDENTI(?:DAD|FICACION))` +
            ENTRE +
            String.raw`\d`,
        'g',
    ),
    'número después de "identificado con"': new RegExp(INICIO + String.raw`IDENTIFICAD[OA]S?\s+CON` + ENTRE + String.raw`\d`, 'g'),
    // "S.R.L. E. 12" no es una libreta electoral.
    'número después de L.E., LE o libreta electoral': new RegExp(
        String.raw`(?<![A-Z0-9.])(?:L\.?\s?E\.?` + FIN + String.raw`|LIB(?:RETA)?S?\.?\s+ELECTORAL(?:ES)?)` + ENTRE + String.raw`\d`,
        'g',
    ),
    // El número de un carné o de un pasaporte puede empezar con letras.
    'número después de carné de extranjería, CE o pasaporte': new RegExp(
        INICIO + String.raw`(?:CARNE?T?S?\s+(?:DE\s+)?EXTRANJERIA|C\.?\s?E\.?` + FIN + String.raw`|PASAPORTES?)` + ENTRE + String.raw`[A-Z]*\d`,
        'g',
    ),
    // También escrito en partes: "10-12345678-9".
    'RUC 10, 15 o 17 (persona natural)': /(?<!\d)1[057](?:[\s-]?\d){9}(?!\d)/g,
};

// Un número a la vista pegado a uno oculto: la otra parte de un número escrito en grupos
// ("******** 345 678", "********.345.678") o el que sigue en la misma lista ("******** Y 87654321",
// "********, N° 87654321", "********/87654321").
const PEGADO_A_UN_OCULTO = new RegExp(
    String.raw`\*{8}(?:\s*[,/&]\s*|\s+[YEO]\s+|[.-](?=\d)|\s+)` +
        String.raw`(?:(?:N(?:RO|UM(?:ERO)?|O)?(?![A-Z])|[#°º:])\.?\s*)*` +
        String.raw`([A-Z]{0,3}\d+(?:[.,]\d+)*)`,
    'g',
);

// Lo que convierte a un número en una cantidad: "123 M2", "2 HA", "1500.50 M2".
const UNIDAD = /^\s*(?:K?M[23²³]?|MTS?|ML|CM|MM|HAS?|HECTAREAS?|METROS?|KG|TM|LTS?|LITROS|L\/S|LPS|%)(?![A-Z0-9])/;

// Pueden quedar junto a uno oculto una cantidad con su unidad ("******** 123 M2", "********, 2 HA")
// y el RUC de una empresa ("******** Y 20123456789").
function pegadosAUnOculto(texto) {
    let cantidad = 0;
    for (const m of texto.matchAll(PEGADO_A_UN_OCULTO)) {
        if (/^20\d{9}$/.test(m[1])) continue;
        if (UNIDAD.test(texto.slice(m.index + m[0].length))) continue;
        cantidad++;
    }
    return cantidad;
}

// En documento (RADA) solo puede quedar a la vista el RUC de una empresa: un número de menos de 10
// dígitos (un DNI, también sin el cero inicial, o un carné) o que empieza con 10, 15 o 17 es de una
// persona natural, diga lo que diga la etiqueta.
function numerosDePersonaEnDocumento(texto) {
    return (texto.match(/\d+(?:[.-]\d+)*/g) || []).filter((numero) => {
        const digitos = numero.replace(/\D/g, '');
        return digitos.length < 10 || /^1[057]/.test(digitos);
    }).length;
}

// numero_documento solo puede quedar a la vista si es el RUC de una empresa (20 y 9 dígitos más)
// y el tipo no dice otra cosa.
function muestraDocumentoDePersona(p) {
    const numero = p.numero_documento;
    if (numero === null || numero === undefined || String(numero).trim() === '') return false;
    const tipo = p.tipo_documento === null || p.tipo_documento === undefined ? '' : normalizar(p.tipo_documento).replace(/[^A-Z]/g, '');
    return !(/^20\d{9}$/.test(String(numero).replace(/[\s.-]/g, '')) && (tipo === '' || tipo === 'RUC'));
}

function contar(texto, regla) {
    return (texto.match(regla) || []).length;
}

// Cuántos hallazgos hay por "campo: regla". Solo cuentas, nunca los números.
function revisar(datos) {
    const hallazgos = {};
    const anotar = (campo, regla, cantidad) => {
        if (cantidad) hallazgos[`${campo}: ${regla}`] = (hallazgos[`${campo}: ${regla}`] || 0) + cantidad;
    };
    for (const f of datos.features) {
        const p = f && typeof f === 'object' ? f.properties : null;
        if (!p || typeof p !== 'object') continue;
        for (const [campo, valor] of Object.entries(p)) {
            if (typeof valor !== 'string' && typeof valor !== 'number') continue;
            const texto = normalizar(valor);
            for (const [nombre, regla] of Object.entries(REGLAS)) anotar(campo, nombre, contar(texto, regla));
            anotar(campo, 'número a la vista junto a uno oculto', pegadosAUnOculto(texto));
            if (campo === 'documento') anotar(campo, 'número que no es el RUC de una empresa', numerosDePersonaEnDocumento(texto));
        }
        if (muestraDocumentoDePersona(p)) anotar('numero_documento', 'documento que no es el RUC de una empresa', 1);
    }
    return hallazgos;
}

function leer(carpeta, capa) {
    return JSON.parse(fs.readFileSync(path.join(RAIZ, carpeta, capa), 'utf8'));
}

for (const carpeta of CARPETAS) {
    for (const capa of CAPAS) {
        test(`${carpeta}/${capa} no muestra números de documento de personas naturales`, () => {
            const datos = leer(carpeta, capa);
            assert.ok(datos.features.length > 0, `${carpeta}/${capa} tiene elementos`);
            // deepEqual de cuentas: si falla, el mensaje no muestra ningún número de documento.
            assert.deepEqual(revisar(datos), {}, `${carpeta}/${capa}`);
        });
    }
}

// --- Las mismas reglas sobre casos difíciles de prueba ------------------------------------

// Cada caso tal como lo exporta producción. fuga: muestra el número de una persona natural.
// queda: lo que tiene que seguir a la vista después de prepararCapa. Los casos sin fuga quedan
// iguales, como el RUC 20, sin depender de que las capas publicadas tengan uno.
const RESUMENES = [
    { texto: 'OTORGAR A JUAN PEREZ, CON DNI N° 12345678, EL USO TEMPORAL', fuga: true },
    { texto: 'IDENTIFICADA CON DNI Nº 1234567.', fuga: true },
    { texto: 'con d.n.i. n° 12.345.678 y domicilio en el sector', fuga: true },
    { texto: 'CON DNI N° 12 345 678, EL USO', fuga: true },
    { texto: 'DNI: 12345678/DNI: N° 87654321', fuga: true },
    // Una lista después de una sola etiqueta.
    { texto: 'CON DNI N° 12345678 Y 87654321, EL USO', fuga: true },
    { texto: 'CON DNIS N° 12345678, 87654321 Y N° 11223344, EL USO', fuga: true },
    { texto: 'DNI 12345678 / 87654321', fuga: true },
    { texto: 'D.N.I. N° 12.345.678, 8 765 432 Y Nº 1234567.', fuga: true },
    { texto: 'CON DOCUMENTO NACIONAL DE IDENTIDAD (DNI) N° 12345678 Y 87654321', fuga: true },
    { texto: 'CON L.E. N° 12345678, LE 87654321 Y LIBRETA ELECTORAL N° 1234567', fuga: true },
    { texto: 'CON CARNET DE EXTRANJERIA N° 001234567 Y 007654321', fuga: true },
    { texto: 'Carne\u0301 de extranjeri\u0301a: 001234567; C.E. Nº 007654321', fuga: true },
    { texto: 'PASAPORTE N° FP123456 / C01X00T47-2', fuga: true },
    { texto: 'CON RUC N° 10123456789, RUC N° 15123456789 Y RUC N° 17123456789', fuga: true },
    // Junto a un número oculto pueden quedar una cantidad con su unidad y el RUC de una empresa.
    { texto: 'CON DNI N° 12345678 123 M2', fuga: true, queda: ['******** 123 M2'] },
    { texto: 'CON DNI N° 12345678, 2 HA Y 1500.50 M2', fuga: true, queda: ['2 HA Y 1500.50 M2'] },
    { texto: 'CON DNI N° 12345678 Y RUC N° 20123456789', fuga: true, queda: ['RUC N° 20123456789'] },
    { texto: 'CON DNI N° 12345678 Y 20123456789', fuga: true, queda: ['Y 20123456789'] },
    // Sin números de personas naturales.
    { texto: 'A FAVOR DE MINERA S.A.C., CON RUC N° 20123456789 (RD N° 0112-2021, CUT 12345-2021)', fuga: false },
    { texto: 'PREDIO CON PARTIDA REGISTRAL Nº 11223344. UBICADO EN EL SECTOR', fuga: false },
    { texto: 'LEY N° 29338, CALLE 12, VALLE 3, SE LE OTORGA 2 HA', fuga: false },
    { texto: 'S.R.L. E. 12, C.E.I. N° 123, CERCA DEL KM 12, A ONCE 15 M', fuga: false },
    { texto: 'CUT 151234567890, 171234567890 M2, 16123456789', fuga: false },
    { texto: 'PASAPORTE VIGENTE, CARNET DE EXTRANJERIA EN TRAMITE', fuga: false },
    // "identificado/a con", sin nombrar el tipo de documento o nombrándolo.
    { texto: 'SOLICITADO POR JUAN PEREZ, IDENTIFICADO CON N° 12345678, LA DELIMITACION', fuga: true },
    { texto: 'OTORGAR A ANA ROJAS, IDENTIFICADA CON DNI 1234567', fuga: true },
    { texto: 'MINERA S.A.C., IDENTIFICADA CON RUC N° 20123456789', fuga: false },
    // "DNI" con un guion o un "#" en vez de "N°".
    { texto: 'CON DNI-12345678, EL USO', fuga: true },
    { texto: 'CON DNI #12345678, EL USO', fuga: true },
    // El RUC 10, 15 y 17 también escrito con guiones.
    { texto: 'A FAVOR DE LUIS DIAZ, CON RUC N° 10-12345678-9', fuga: true },
    { texto: 'RUC: 15-12345678-9/RUC: 17-12345678-9', fuga: true },
    { texto: 'A FAVOR DE MINERA S.A.C., CON RUC N° 20-12345678-9', fuga: false },
];

// El campo documento de RADA.
const DOCUMENTOS = [
    { texto: 'DNI: 12345678/DNI: 87654321/DN', fuga: true },
    { texto: 'DNI: 1234567', fuga: true },
    { texto: 'RUC: 10123456789', fuga: true },
    { texto: 'RUC: 17123456789/RUC: 15123456789', fuga: true },
    { texto: 'RUC: 10-12345678-9', fuga: true },
    { texto: 'RUC: 20-12345678-9', fuga: false },
    // Con 7 u 8 dígitos es un DNI aunque diga RUC.
    { texto: 'RUC: 12345678', fuga: true },
    { texto: 'RUC: 1234567', fuga: true },
    { texto: ': 12345678', fuga: true },
    { texto: 'Pasaporte: FP123456/Carnet extranjería: 001234567/DNI: 12345678', fuga: true },
    { texto: 'CARNÉ DE EXTRANJERÍA: 001234567/RUC: 20123456789', fuga: true, queda: ['RUC: 20123456789'] },
    // El RUC de una empresa, también con un dígito de menos o de más.
    { texto: 'RUC: 20123456789', fuga: false },
    { texto: 'RUC: 2012345678', fuga: false },
    { texto: 'RUC: 220123456789', fuga: false },
    { texto: 'RUC: Organización Comunal', fuga: false },
];

// tipo_documento y numero_documento de uso_temporal.
const NUMEROS = [
    { tipo: 'DNI', numero: '12345678', fuga: true },
    { tipo: 'DNI', numero: '1234567', fuga: true },
    { tipo: null, numero: 87654321, fuga: true },
    { tipo: 'RUC', numero: '10123456789', fuga: true },
    { tipo: 'RUC', numero: '15123456789', fuga: true },
    { tipo: 'RUC', numero: '17123456789', fuga: true },
    { tipo: 'CE', numero: '001234567', fuga: true },
    { tipo: 'C.E.', numero: 'X12345', fuga: true },
    { tipo: 'CARNET DE EXTRANJERIA', numero: '000123456', fuga: true },
    { tipo: 'Carné de Extranjería', numero: '123456', fuga: true },
    { tipo: 'PASAPORTE', numero: 'FP123456', fuga: true },
    { tipo: 'L.E.', numero: '1234567', fuga: true },
    { tipo: 'LIBRETA ELECTORAL', numero: '123456789', fuga: true },
    { tipo: 'RUC', numero: '20123456789', fuga: false },
];

// Un elemento con más de 6 decimales, como los exporta producción.
function elemento(propiedades) {
    return { type: 'Feature', properties: propiedades, geometry: { type: 'Point', coordinates: [-69.12345649, -12.00000051] } };
}

function coleccion(features) {
    return { type: 'FeatureCollection', features };
}

// Las cuatro capas de prueba: por elemento, el caso, el campo que lo lleva y el elemento.
function capasDePrueba() {
    const resumen = (campoId, extra) => (caso, i) => ({ caso, campo: 'resumen', elemento: elemento({ [campoId]: i + 1, ...extra, resumen: caso.texto }) });
    return {
        'uso_temporal.json': [
            ...RESUMENES.map(resumen('id_poligono_aut', { nombre_o_razon_social: 'TITULAR DE PRUEBA', tipo_documento: null, numero_documento: null })),
            ...NUMEROS.map((caso, i) => ({
                caso,
                campo: 'numero_documento',
                elemento: elemento({
                    id_poligono_aut: 100 + i,
                    nombre_o_razon_social: 'TITULAR DE PRUEBA',
                    tipo_documento: caso.tipo,
                    numero_documento: caso.numero,
                    resumen: null,
                }),
            })),
        ],
        'faja_hito.json': RESUMENES.map(resumen('id_punto_hito', { hito: 'H-1' })),
        'faja_poligono.json': RESUMENES.map(resumen('id_poligono_faja_marginal', { nombre_faja: 'TRAMO 1' })),
        'rada_fuente.json': DOCUMENTOS.map((caso, i) => ({
            caso,
            campo: 'documento',
            elemento: elemento({ id_rada: i + 1, usuario: 'USUARIO DE PRUEBA', documento: caso.texto }),
        })),
    };
}

test('las reglas encuentran cada caso difícil tal como lo exporta producción y nada en lo que no es de una persona natural', () => {
    for (const [capa, casos] of Object.entries(capasDePrueba())) {
        for (const { caso, campo, elemento: f } of casos) {
            const hallazgos = revisar(coleccion([f]));
            const nombre = `${capa} ${campo}: ${JSON.stringify(f.properties[campo])}`;
            if (caso.fuga) assert.notDeepEqual(hallazgos, {}, nombre);
            else assert.deepEqual(hallazgos, {}, nombre);
        }
    }
});

test('lo que publica prepararCapa con los casos difíciles pasa las mismas reglas; el RUC 20, las cantidades y lo que no es de una persona natural quedan', () => {
    for (const [capa, casos] of Object.entries(capasDePrueba())) {
        const entrada = coleccion(casos.map((c) => c.elemento));
        const publicada = prepararCapa(entrada);
        assert.deepEqual(revisar(publicada), {}, capa);
        casos.forEach(({ caso, campo }, i) => {
            const antes = entrada.features[i].properties[campo];
            const despues = publicada.features[i].properties[campo];
            const nombre = `${capa} ${campo}: ${JSON.stringify(antes)}`;
            if (!caso.fuga) assert.equal(despues, antes, `${nombre} queda igual`);
            for (const texto of caso.queda || []) assert.ok(String(despues).includes(texto), `${nombre} sigue mostrando ${texto}`);
        });
    }
});
