'use strict';

// Pruebas de accesibilidad de index.html: se puede hacer zoom, el buscador, las
// coordenadas y los botones de un solo emoji tienen nombre para los lectores de
// pantalla, y el botón que abre el panel de controles es un <button aria-expanded>
// que sigue al panel. También comprueban que siguen los id, las clases y los onclick
// que usan los scripts del visor.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const HTML = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');

function atributo(etiqueta, nombre) {
    const m = new RegExp(`\\s${nombre}\\s*=\\s*"([^"]*)"`, 'i').exec(etiqueta);
    return m ? m[1] : null;
}

// Etiqueta de apertura del elemento con ese id.
function etiquetaDe(id) {
    const m = new RegExp(`<\\w+\\s[^>]*\\bid="${id}"[^>]*>`).exec(HTML);
    assert.ok(m, `falta el elemento #${id}`);
    return m[0];
}

// Texto que se lee de un HTML, sin etiquetas, emojis ni símbolos.
function textoLegible(html) {
    return html.replace(/<[^>]*>/g, '').replace(/[\p{Extended_Pictographic}\p{So}\uFE0F\u200D]/gu, '').trim();
}

// Elementos `<etiqueta ...>contenido</etiqueta>` del HTML.
function elementos(etiqueta) {
    return [...HTML.matchAll(new RegExp(`<${etiqueta}\\b([^>]*)>([\\s\\S]*?)</${etiqueta}>`, 'g'))]
        .map((m) => ({ apertura: `<${etiqueta}${m[1]}>`, contenido: m[2] }));
}

test('el visor deja hacer zoom con los dedos: el viewport no tiene user-scalable=no ni maximum-scale', () => {
    const meta = /<meta\s[^>]*name="viewport"[^>]*>/i.exec(HTML);
    assert.ok(meta, 'falta <meta name="viewport">');
    const contenido = atributo(meta[0], 'content');
    assert.doesNotMatch(contenido, /user-scalable/i);
    assert.doesNotMatch(contenido, /maximum-scale/i);
    // viewport-fit=cover: en la app instalada el mapa llega a los bordes; el CSS aparta los
    // controles del notch y de la barra de inicio con env(safe-area-inset-*).
    assert.equal(contenido.replace(/\s+/g, ''), 'width=device-width,initial-scale=1.0,viewport-fit=cover');
});

test('el buscador, las coordenadas X/Y y los botones de un solo emoji tienen nombre para lectores de pantalla', () => {
    const nombres = {
        'buscar-input': 'Buscar por resolución, CUT o nombre',
        'btn-buscar': 'Buscar',
        'coord-x': 'Coordenada Este (X), UTM 19S',
        'coord-y': 'Coordenada Norte (Y), UTM 19S',
        'btn-limpiar-medir': 'Limpiar medición',
        'btn-limpiar-kml': 'Limpiar archivo subido',
        'controls-header': 'Controles',
    };
    for (const [id, nombre] of Object.entries(nombres)) {
        assert.equal(atributo(etiquetaDe(id), 'aria-label'), nombre, id);
    }
});

test('ningún botón ni campo de index.html queda sin nombre accesible', () => {
    const sinNombre = [];
    for (const { apertura, contenido } of elementos('button')) {
        if (!textoLegible(contenido) && !atributo(apertura, 'aria-label')) sinNombre.push(apertura);
    }
    const etiquetas = elementos('label');
    for (const m of HTML.matchAll(/<input\b[^>]*>/g)) {
        const id = atributo(m[0], 'id');
        const conLabel = etiquetas.some(({ apertura, contenido }) =>
            atributo(apertura, 'for') === id || contenido.includes(`id="${id}"`));
        if (!conLabel && !atributo(m[0], 'aria-label')) sinNombre.push(m[0]);
    }
    assert.deepEqual(sinNombre, []);
});

test('los íconos decorativos del botón del panel no se leen en voz alta', () => {
    for (const id of ['hamburger-icon', 'controls-arrow']) {
        assert.equal(atributo(etiquetaDe(id), 'aria-hidden'), 'true', id);
    }
});

// Panel #controls y botón #controls-header falsos para el script de index.html que
// mantiene aria-expanded. MutationObserver avisa cada cambio de clase del panel.
function panelFalso() {
    const clases = new Set(['controls-collapsed']);
    const observadores = [];
    const avisar = () => {
        for (const o of observadores) {
            if (o.objetivo === panel && o.opciones.attributes && o.opciones.attributeFilter.includes('class')) {
                o.fn([{ type: 'attributes', attributeName: 'class' }], o);
            }
        }
    };
    const panel = {
        classList: {
            contains: (c) => clases.has(c),
            add: (c) => { clases.add(c); avisar(); },
            remove: (c) => { clases.delete(c); avisar(); },
        },
    };
    const atributos = { 'aria-expanded': 'false' };
    const boton = {
        setAttribute: (nombre, valor) => { atributos[nombre] = String(valor); },
        getAttribute: (nombre) => (nombre in atributos ? atributos[nombre] : null),
    };
    class MutationObserver {
        constructor(fn) { this.fn = fn; }
        observe(objetivo, opciones) { Object.assign(this, { objetivo, opciones }); observadores.push(this); }
    }
    const document = { getElementById: (id) => ({ controls: panel, 'controls-header': boton })[id] || null };
    return { panel, boton, contexto: vm.createContext({ document, MutationObserver, window: {} }) };
}

// Lo mismo que window.toggleControls (jsmapa/index.js): solo cambia las clases del panel.
function alternar(panel) {
    if (panel.classList.contains('controls-collapsed')) {
        panel.classList.remove('controls-collapsed');
        panel.classList.add('controls-expanded');
    } else {
        panel.classList.remove('controls-expanded');
        panel.classList.add('controls-collapsed');
    }
}

test('el botón del panel de controles es un <button aria-expanded> que sigue al panel', () => {
    const boton = etiquetaDe('controls-header');
    assert.match(boton, /^<button\s/);
    assert.equal(atributo(boton, 'type'), 'button');
    assert.equal(atributo(boton, 'aria-expanded'), 'false', 'el panel arranca cerrado');
    assert.equal(atributo(boton, 'aria-controls'), 'controls-body');
    assert.equal(atributo(boton, 'onclick'), 'toggleControls()');
    assert.match(etiquetaDe('controls'), /class="controls-collapsed"/);

    const scripts = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('aria-expanded'));
    assert.equal(scripts.length, 1, 'un script de index.html mantiene aria-expanded');
    const f = panelFalso();
    vm.runInContext(scripts[0], f.contexto, { filename: 'index.html' });
    assert.equal(f.boton.getAttribute('aria-expanded'), 'false');

    alternar(f.panel);
    assert.equal(f.boton.getAttribute('aria-expanded'), 'true', 'abierto');
    alternar(f.panel);
    assert.equal(f.boton.getAttribute('aria-expanded'), 'false', 'cerrado');

    // Si otro script cierra el panel cambiando las clases, aria-expanded también lo sigue.
    alternar(f.panel);
    f.panel.classList.remove('controls-expanded');
    f.panel.classList.add('controls-collapsed');
    assert.equal(f.boton.getAttribute('aria-expanded'), 'false');
});

test('index.html conserva los id, las clases, los onclick y los scripts que usa el visor (como antes)', () => {
    const ids = ['controls', 'controls-header', 'controls-title', 'hamburger-icon', 'title-text', 'controls-arrow',
        'controls-body', 'chkFaja', 'chkHito', 'chkAut', 'chkRadaFuente', 'search-box', 'buscar-input', 'btn-buscar',
        'coords-box', 'coord-x', 'coord-y', 'btn-ir-coordenada', 'medir-box', 'btn-medir', 'btn-limpiar-medir',
        'file-input-box', 'file-kml', 'btn-limpiar-kml', 'gps-box', 'btn-gps', 'btn-export-gps', 'map'];
    for (const id of ids) {
        assert.equal(HTML.split(`id="${id}"`).length - 1, 1, `id="${id}"`);
    }

    const clases = [...HTML.matchAll(/\sclass="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/));
    const cuantas = (c) => clases.filter((x) => x === c).length;
    const esperadas = {
        container: 1, 'controls-collapsed': 1, 'capa-item': 4, 'capa-btns': 4, 'btn-descarga': 8, 'section-title': 4,
        'mobile-row': 4, 'btn-medir': 1, 'btn-danger': 2, 'btn-gps-primary': 1, 'btn-export': 1,
    };
    for (const [clase, n] of Object.entries(esperadas)) assert.equal(cuantas(clase), n, `class ${clase}`);

    const tipos = { chkFaja: 'checkbox', chkHito: 'checkbox', chkAut: 'checkbox', chkRadaFuente: 'checkbox',
        'buscar-input': 'text', 'coord-x': 'number', 'coord-y': 'number', 'file-kml': 'file' };
    for (const [id, tipo] of Object.entries(tipos)) assert.equal(atributo(etiquetaDe(id), 'type'), tipo, id);
    assert.equal(atributo(etiquetaDe('file-kml'), 'accept'), '.kml,.kmz,.gpx,.geojson,.json');

    const onclicks = [...HTML.matchAll(/\sonclick="([^"]*)"/g)].map((m) => m[1]);
    const capas = ['faja', 'hito', 'uso', 'rada'];
    assert.deepEqual(onclicks, ['toggleControls()', ...capas.flatMap((c) => [`descargarCapa('${c}')`, `descargarCapaShp('${c}')`])]);

    // Los scripts del visor siguen y en el mismo orden (puede haber otros en el medio).
    const srcs = [...HTML.matchAll(/<script\s[^>]*src="([^"]*)"/g)].map((m) => m[1].split('?')[0]);
    const orden = ['leaflet/leaflet.js', 'leaflet/leaflet.markercluster.js', 'leaflet/jszip.min.js', 'leaflet/shpwrite.js',
        'leaflet/proj4.js', 'js/util.js', 'js/cargar-datos.js', 'leaflet/togeojson.js', 'js/iconos-rada.js', 'js/gps.js',
        'js/search.js', 'jsmapa/index.js', 'js/descargas.js', 'js/archivos.js', 'js/coordenadas.js', 'js/medir.js'];
    let desde = 0;
    for (const src of orden) {
        const i = srcs.indexOf(src, desde);
        assert.ok(i >= 0, `${src} falta o cambió de lugar`);
        desde = i + 1;
    }
});
