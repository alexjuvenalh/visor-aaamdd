'use strict';

// Pruebas de seguridad de la web del visor. Cargan los scripts del navegador
// (js/util.js, js/iconos-rada.js, jsmapa/index.js y js/archivos.js) en node con el
// módulo vm y un DOM mínimo, y comprueban que los datos de las capas (nombres de
// archivo, uso de RADA, nombres de campos) nunca se convierten en HTML ni en
// JavaScript: quedan escapados o, si un nombre de PDF no es válido, sin enlace.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');

// Ataques de prueba y cómo tienen que quedar en el HTML.
const ATAQUES = [
    ['<IMG SRC=X ONERROR=alert(1)>', '&lt;IMG SRC=X ONERROR=alert(1)&gt;'],
    ['x" onmouseover=alert(1) "', 'x&quot; onmouseover=alert(1) &quot;'],
    ["',alert(1),'", '&#39;,alert(1),&#39;'],
    ['"><img src=x onerror=alert(1)>', '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'],
];

const ANA = 'https://www.ana.gob.pe/sites/default/files/normatividad/files/';
const FILEDARH = 'https://filedarh.ana.gob.pe/dir_rada/';
const SNIRH = 'https://snirh.ana.gob.pe/MIDARH/output/Resolucion/';
const ESTILO_ENLACE_RADA = 'color:#0066cc;text-decoration:underline;';

// Escape que espera la prueba, independiente de util.js.
const ENTIDADES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapar = (texto) => texto.replace(/[&<>"']/g, (c) => ENTIDADES[c]);
const desescapar = (texto) => texto.replace(/&(amp|lt|gt|quot|#39);/g, (e) => {
    return Object.keys(ENTIDADES).find((c) => ENTIDADES[c] === e);
});

// Carga scripts del navegador en un contexto nuevo. `globales` es lo mínimo del
// navegador que usan al cargarse.
function cargar(archivos, globales = {}) {
    const contexto = vm.createContext({ console, ...globales });
    for (const archivo of archivos) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), contexto, { filename: archivo });
    }
    return contexto;
}

// El visor (util.js, iconos-rada.js y jsmapa/index.js). Anota los listeners de
// document, los pedidos a fetch y las ventanas abiertas con window.open.
function cargarVisor({ respuestaHead = () => Promise.resolve({ ok: true }) } = {}) {
    const escuchas = {};
    const pedidos = [];
    const ventanas = [];
    const contexto = cargar(['js/util.js', 'js/iconos-rada.js', 'jsmapa/index.js'], {
        window: {
            addEventListener() {},
            open: (...args) => {
                ventanas.push(args);
                return null;
            },
        },
        document: {
            addEventListener: (tipo, fn) => {
                (escuchas[tipo] = escuchas[tipo] || []).push(fn);
            },
        },
        fetch: (url, opciones) => {
            pedidos.push([url, opciones && opciones.method]);
            return respuestaHead();
        },
    });
    return { contexto, escuchas, pedidos, ventanas };
}

// Elemento <a> falso con los atributos (decodificados, como getAttribute) del primer
// enlace del HTML. closest() entiende selectores "a[atributo]", como el DOM.
function enlaceDe(html) {
    const etiqueta = /<a\s([^>]*)>/.exec(html);
    assert.ok(etiqueta, `no hay enlace en: ${html}`);
    const atributos = {};
    for (const m of etiqueta[1].matchAll(/([\w-]+)="([^"]*)"/g)) atributos[m[1]] = desescapar(m[2]);
    const enlace = {
        getAttribute: (nombre) => (nombre in atributos ? atributos[nombre] : null),
        closest: (selector) => {
            const m = /^a?\[([\w-]+)\]$/.exec(selector);
            return m && m[1] in atributos ? enlace : null;
        },
    };
    return { enlace, atributos };
}

// Clic sobre `objetivo` recibido por los listeners de document. Devuelve si se
// llamó a preventDefault, después de que terminan las promesas pendientes.
async function clic(visor, objetivo) {
    let prevenido = false;
    const evento = { target: objetivo, preventDefault: () => { prevenido = true; } };
    for (const fn of visor.escuchas.click || []) fn(evento);
    await new Promise((resolve) => setImmediate(resolve));
    return prevenido;
}

// HTML del ícono RADA tal como lo armaba el visor.
function iconoRada(svg, etiqueta) {
    return '<div style="text-align:center;line-height:1;">' +
        '<div style="width:28px;height:28px;">' + svg + '</div>' +
        '<div style="font-size:9px;font-weight:bold;color:#333;text-shadow:0 0 2px #fff,0 0 2px #fff;margin-top:1px;max-width:70px;word-wrap:break-word;line-height:1.1;">' +
        etiqueta + '</div></div>';
}

test('sanitize escapa & < > " y \' sin usar el DOM', () => {
    const { sanitize } = cargar(['js/util.js']);
    for (const [ataque, escapado] of ATAQUES) assert.equal(sanitize(ataque), escapado, ataque);
    assert.equal(sanitize('a & b'), 'a &amp; b');
    assert.equal(sanitize('&lt;'), '&amp;lt;');
});

test('sanitize devuelve "" para null y undefined y pasa a texto el resto', () => {
    const { sanitize } = cargar(['js/util.js']);
    assert.equal(sanitize(null), '');
    assert.equal(sanitize(undefined), '');
    assert.equal(sanitize(0), '0');
    assert.equal(sanitize(12.5), '12.5');
    assert.equal(sanitize(false), 'false');
});

test('sanitize deja igual el texto normal de los datos', () => {
    const { sanitize } = cargar(['js/util.js']);
    for (const texto of ['RD N° 0342-2018-ANA-AAA-MDD', 'Río Madre de Dios', 'DOMÉSTICO - POBLACIONAL', 'Área (ha): 1,5']) {
        assert.equal(sanitize(texto), texto);
    }
});

test('el ícono RADA de cada uso de los datos se ve igual que antes', () => {
    const { contexto } = cargarVisor();
    const iconos = contexto.iconosRADA;
    const usos = ['Minero', 'Industrial', 'Poblacional', 'Acuícola', 'Recreativo', 'Agrícola', 'Pecuario',
        'Otros Usos', 'Doméstico - Poblacional', 'Energético', 'Turístico'];
    for (const uso of usos) {
        const clave = uso.toUpperCase();
        assert.ok(iconos[clave], clave);
        assert.equal(contexto.htmlIconoRada(uso), iconoRada(iconos[clave], clave), uso);
    }
    // Sin uso: ícono y etiqueta de OTROS USOS.
    assert.equal(contexto.htmlIconoRada(undefined), iconoRada(iconos['OTROS USOS'], 'OTROS USOS'));
});

test('el uso de RADA va escapado en el ícono y solo sirve para elegir el ícono', () => {
    const { contexto } = cargarVisor();
    const otros = contexto.iconosRADA['OTROS USOS'];
    for (const [ataque] of ATAQUES) {
        assert.equal(contexto.htmlIconoRada(ataque), iconoRada(otros, escapar(ataque.toUpperCase())), ataque);
    }
});

test('el enlace a PDF de faja, hitos y uso temporal es el de antes, con rel="noopener noreferrer"', () => {
    const { contexto } = cargarVisor();
    assert.equal(
        contexto.lineaArchivoAna('64-RD-0112-2021-24'),
        `<b>Archivo:</b> <a target="_blank" rel="noopener noreferrer" href="${ANA}64-RD-0112-2021-24.pdf">📄 Ver PDF</a>`,
    );
    // Si ya termina en .pdf (en mayúsculas o minúsculas), no se agrega otra vez.
    assert.equal(enlaceDe(contexto.lineaArchivoAna('59-RD-0111-2021-07.pdf')).atributos.href, `${ANA}59-RD-0111-2021-07.pdf`);
    assert.equal(enlaceDe(contexto.lineaArchivoAna('59-RD-0111-2021-07.PDF')).atributos.href, `${ANA}59-RD-0111-2021-07.PDF`);
    // Sin archivo no hay línea.
    for (const vacio of [undefined, null, '']) assert.equal(contexto.lineaArchivoAna(vacio), '');
});

test('los nombres con espacios, ° o º llevan a la misma URL que antes', () => {
    const { contexto } = cargarVisor();
    const nombres = ['RD N° 0342-2018-ANA-AAA-MDD', 'RD. Nº 0028-2017-ANA-AAA XIII.MDD', 'RD N° 0133-2015-ANA-AAA-XIII-MDD.pdf'];
    for (const nombre of nombres) {
        const { href } = enlaceDe(contexto.lineaArchivoAna(nombre)).atributos;
        // Antes el nombre iba tal cual en el href y el navegador lo codificaba.
        const antes = ANA + nombre + (nombre.toLowerCase().endsWith('.pdf') ? '' : '.pdf');
        assert.equal(new URL(href).href, new URL(antes).href, nombre);
    }
});

test('el enlace a PDF de RADA lleva las URLs en atributos y no tiene onclick', () => {
    const { contexto } = cargarVisor();
    const html = contexto.lineaArchivoRada('59-RA-0232-2004-02');
    assert.equal(
        html,
        `<b>Archivo:</b> <a href="${FILEDARH}59/59-RA-0232-2004-02.pdf" target="_blank" rel="noopener noreferrer"` +
            ` data-pdf-respaldo="${SNIRH}59-RA-0232-2004-02.pdf" style="${ESTILO_ENLACE_RADA}">📄 Ver PDF</a><br/>`,
    );
    assert.doesNotMatch(html, /onclick/i);
    assert.equal(enlaceDe(contexto.lineaArchivoRada('59-RA-0013-2021-02.pdf')).atributos.href, `${FILEDARH}59/59-RA-0013-2021-02.pdf`);
    for (const vacio of [undefined, null, '']) assert.equal(contexto.lineaArchivoRada(vacio), '');
});

test('un nombre de PDF inválido se muestra escapado y sin enlace', () => {
    const { contexto } = cargarVisor();
    for (const [ataque, escapado] of ATAQUES) {
        assert.equal(contexto.lineaArchivoAna(ataque), `<b>Archivo:</b> ${escapado}`, ataque);
        assert.equal(contexto.lineaArchivoRada(ataque), `<b>Archivo:</b> ${escapado}<br/>`, ataque);
    }
    for (const nombre of ['../../x', 'a\\b', 'a&b', 'a;b', 'a=b', 'a?b', 'a#b', 'a:b']) {
        assert.doesNotMatch(contexto.lineaArchivoAna(nombre), /<a /, nombre);
        assert.doesNotMatch(contexto.lineaArchivoRada(nombre), /<a /, nombre);
    }
});

test('todos los archivos de los datos publicados cumplen ARCHIVO_PDF_VALIDO y conservan su enlace', () => {
    const { contexto } = cargarVisor();
    const capas = [
        ['faja_poligono', 'lineaArchivoAna'],
        ['faja_hito', 'lineaArchivoAna'],
        ['uso_temporal', 'lineaArchivoAna'],
        ['rada_fuente', 'lineaArchivoRada'],
    ];
    const sinEnlace = [];
    for (const [capa, linea] of capas) {
        const texto = fs.readFileSync(path.join(RAIZ, 'visor', 'geojson', `${capa}.json`), 'utf8');
        const nombres = new Set();
        for (const f of JSON.parse(texto.replace(/^\uFEFF/, '')).features) {
            if (f.properties && f.properties.archivo) nombres.add(f.properties.archivo);
        }
        assert.ok(nombres.size > 0, `${capa} no tiene archivos`);
        for (const nombre of nombres) {
            const valido = contexto.ARCHIVO_PDF_VALIDO.test(String(nombre));
            if (!valido || !contexto[linea](nombre).includes('<a ')) sinEnlace.push(`${capa}: ${nombre}`);
        }
    }
    assert.deepEqual(sinEnlace, []);
});

test('al tocar "Ver PDF" de RADA abre el PDF de filedarh si existe, con noopener y noreferrer', async () => {
    const visor = cargarVisor({ respuestaHead: () => Promise.resolve({ ok: true }) });
    assert.equal((visor.escuchas.click || []).length, 1, 'un solo listener de clic en document');
    const { enlace, atributos } = enlaceDe(visor.contexto.lineaArchivoRada('59-RA-0232-2004-02'));
    assert.equal(await clic(visor, enlace), true);
    assert.deepEqual(visor.pedidos, [[atributos.href, 'HEAD']]);
    assert.deepEqual(visor.ventanas, [[atributos.href, '_blank', 'noopener,noreferrer']]);
});

test('si el PDF no está en filedarh o no responde, abre el de snirh', async () => {
    const respuestas = [() => Promise.resolve({ ok: false }), () => Promise.reject(new TypeError('Failed to fetch'))];
    for (const respuestaHead of respuestas) {
        const visor = cargarVisor({ respuestaHead });
        const { enlace, atributos } = enlaceDe(visor.contexto.lineaArchivoRada('59-RA-0232-2004-02'));
        assert.equal(await clic(visor, enlace), true);
        assert.deepEqual(visor.ventanas, [[atributos['data-pdf-respaldo'], '_blank', 'noopener,noreferrer']]);
    }
});

test('los demás clics, también en los enlaces a PDF de faja, siguen su curso normal', async () => {
    const visor = cargarVisor();
    const { enlace: enlaceAna } = enlaceDe(visor.contexto.lineaArchivoAna('64-RD-0112-2021-24'));
    const otro = { closest: () => null };
    for (const objetivo of [enlaceAna, otro]) assert.equal(await clic(visor, objetivo), false);
    assert.deepEqual(visor.pedidos, []);
    assert.deepEqual(visor.ventanas, []);
});

test('los nombres de los campos van escapados en el popup genérico del mapa', () => {
    const { contexto } = cargarVisor();
    for (const [ataque, escapado] of ATAQUES) {
        assert.equal(contexto.contenidoPopupGenerico({ [ataque]: 'valor' }), `<b>${escapado}:</b> valor<br/>`, ataque);
    }
});

test('el popup genérico del mapa sigue mostrando solo los campos con valor', () => {
    const { contexto } = cargarVisor();
    const props = { nombre: 'Tambopata', codigo: 12, vacio: '', nulo: null, falta: undefined, cero: 0, nota: 'a<b' };
    assert.equal(
        contexto.contenidoPopupGenerico(props),
        '<b>nombre:</b> Tambopata<br/><b>codigo:</b> 12<br/><b>cero:</b> 0<br/><b>nota:</b> a&lt;b<br/>',
    );
});

function cargarArchivos() {
    return cargar(['js/util.js', 'js/archivos.js'], { document: { readyState: 'loading', addEventListener() {} } });
}

test('los nombres de los campos van escapados en el popup de un archivo subido', () => {
    const contexto = cargarArchivos();
    for (const [ataque, escapado] of ATAQUES) {
        assert.equal(contexto.contenidoPopupArchivo({ [ataque]: 'valor' }), `<b>Feature</b><br/>${escapado}: valor<br/>`, ataque);
    }
});

test('el popup de un archivo subido sigue mostrando todos sus campos', () => {
    const contexto = cargarArchivos();
    assert.equal(
        contexto.contenidoPopupArchivo({ name: 'Punto 1', description: '<b>x</b>', vacio: null }),
        '<b>Feature</b><br/>name: Punto 1<br/>description: &lt;b&gt;x&lt;/b&gt;<br/>vacio: <br/>',
    );
    assert.equal(contexto.contenidoPopupArchivo(undefined), '<b>Feature</b><br/>');
});
