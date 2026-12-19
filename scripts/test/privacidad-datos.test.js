'use strict';

// Regresión de datos personales sobre las capas publicadas de verdad: la web (visor/geojson) y
// la copia que lleva la app (www/visor/geojson). Ninguna de las cuatro capas puede mostrar, en
// ninguna property, el número de documento de una persona natural: DNI, libreta electoral,
// documento de identidad, RUC 10, 15 o 17, carné de extranjería o pasaporte. Las reglas no usan
// las de scripts/lib/actualizacion.js: revisan lo publicado por su cuenta.
// Si algo falla, el mensaje dice la carpeta, la capa, el campo, la regla y cuántos hay, nunca el número.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const CARPETAS = ['visor/geojson', 'www/visor/geojson'];
const CAPAS = ['faja_poligono.json', 'faja_hito.json', 'uso_temporal.json', 'rada_fuente.json'];

// "N°", "Nº", "Nro." o ":" opcionales, y cualquier espacio, entre la etiqueta y el número.
const N = String.raw`\s*:?\s*(?:N(?:RO|O)?\.?\s*[°º]?\s*:?\s*)?`;

// Reglas para el texto de toda property: ninguna puede encontrar nada.
const REGLAS = {
    'número después de DNI': new RegExp(String.raw`\bD\.?N\.?I\.?S?` + N + String.raw`\d`, 'gi'),
    'número después de documento de identidad': new RegExp(
        String.raw`DOCUMENTO\s+(?:NACIONAL\s+)?DE\s+IDENTIDAD(?:\s*\(\s*D\.?N\.?I\.?\s*\))?` + N + String.raw`\d`,
        'giu',
    ),
    'número después de L.E., LE o libreta electoral': new RegExp(
        String.raw`(?<![\p{L}\p{N}.])(?:L(?:\.\s?)?E\.?|LIBRETA\s+ELECTORAL)` + N + String.raw`\d`,
        'giu',
    ),
    'número después de carné de extranjería, CE o pasaporte': new RegExp(
        String.raw`(?<![\p{L}\p{N}])(?:CARN[EÉ]\u0301?T?\s+(?:DE\s+)?EXTRANJER[IÍ]\u0301?A|C(?:\.\s?)?E\.?|PASAPORTE)` +
            N +
            String.raw`[A-Z]*\d`,
        'giu',
    ),
    'RUC 10, 15 o 17 (persona natural)': /(?<!\d)1[057]\d{9}(?!\d)/g,
    // Lo que queda si se oculta solo la primera parte de un número escrito en grupos.
    'número oculto a medias': /\*{8}[\s.-]?\d/g,
};

// En el documento de RADA, todo número de 8 dígitos es un DNI, diga lo que diga la etiqueta.
const OCHO_DIGITOS = /(?<!\d)\d{8}(?!\d)/g;

// El RUC de una empresa: debe seguir a la vista.
const RUC_20 = /(?<!\d)20\d{9}(?!\d)/g;

function contar(texto, regla) {
    return (texto.match(regla) || []).length;
}

// numero_documento de uso_temporal: el de una persona natural (8 dígitos, el tipo dice DNI o un
// RUC 10, 15 o 17) no se publica.
function esDePersona(tipo, numero) {
    const digitos = String(numero).replace(/[\s.-]/g, '');
    if (/^\d{8}$/.test(digitos) || /^1[057]\d{9}$/.test(digitos)) return true;
    return typeof tipo === 'string' && tipo.replace(/[\s.]/g, '').toUpperCase() === 'DNI';
}

function leer(carpeta, capa) {
    return JSON.parse(fs.readFileSync(path.join(RAIZ, carpeta, capa), 'utf8'));
}

// Cuántos hallazgos hay por "campo: regla". Solo cuentas, nunca los números.
function revisar(capa, datos) {
    const hallazgos = {};
    const anotar = (campo, regla, cantidad) => {
        if (cantidad) hallazgos[`${campo}: ${regla}`] = (hallazgos[`${campo}: ${regla}`] || 0) + cantidad;
    };
    for (const f of datos.features) {
        const p = f && typeof f === 'object' ? f.properties : null;
        if (!p || typeof p !== 'object') continue;
        for (const [campo, valor] of Object.entries(p)) {
            if (typeof valor !== 'string' && typeof valor !== 'number') continue;
            const texto = String(valor);
            for (const [nombre, regla] of Object.entries(REGLAS)) anotar(campo, nombre, contar(texto, regla));
            if (capa === 'rada_fuente.json' && campo === 'documento') {
                anotar(campo, 'número de 8 dígitos (un DNI)', contar(texto, OCHO_DIGITOS));
            }
        }
        const numero = p.numero_documento;
        if (numero !== null && numero !== undefined && String(numero).trim() !== '' && esDePersona(p.tipo_documento, numero)) {
            anotar('numero_documento', 'documento de persona natural', 1);
        }
    }
    return hallazgos;
}

for (const carpeta of CARPETAS) {
    for (const capa of CAPAS) {
        test(`${carpeta}/${capa} no muestra números de documento de personas naturales`, () => {
            const datos = leer(carpeta, capa);
            assert.ok(datos.features.length > 0, `${carpeta}/${capa} tiene elementos`);
            // deepEqual de cuentas: si falla, el mensaje no muestra ningún número de documento.
            assert.deepEqual(revisar(capa, datos), {}, `${carpeta}/${capa}`);
        });
    }

    test(`${carpeta}: el RUC 20 de las empresas sigue a la vista`, () => {
        let cantidad = 0;
        for (const capa of CAPAS) {
            for (const f of leer(carpeta, capa).features) {
                const p = f && typeof f === 'object' ? f.properties : null;
                if (!p || typeof p !== 'object') continue;
                for (const valor of Object.values(p)) {
                    if (typeof valor === 'string' || typeof valor === 'number') cantidad += contar(String(valor), RUC_20);
                }
            }
        }
        assert.ok(cantidad > 0, `${carpeta}: no queda ningún RUC 20 a la vista`);
    });
}
