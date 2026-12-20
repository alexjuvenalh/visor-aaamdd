'use strict';

// Pruebas de las hojas de estilo del visor (css/*.css) y del orden en que index.html
// las carga: el diseño de celular también vale con el celular en horizontal y nada lo
// pisa, lo que se toca mide 44 px como mínimo, el fondo oscuro del panel abierto cubre
// el mapa y no el panel, y el texto de los botones se lee bien (contraste de 4,5:1).
// Leen el CSS como texto, con un lector mínimo de reglas, @media y declaraciones.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const HOJAS = ['estilos.css', 'estilosmapa.css', 'celular.css', 'tablet.css', 'computadora.css'];
const MEDIA_CELULAR = '(max-width: 480px), (max-height: 500px) and (pointer: coarse)';

function leer(relativa) {
    return fs.readFileSync(path.join(RAIZ, relativa), 'utf8');
}

// --- Lector mínimo de CSS ------------------------------------------------------

// Parte `texto` en cada `separador` que no esté entre paréntesis ni comillas
// (un url(data:...) puede llevar ";" y ",").
function partir(texto, separador) {
    const partes = [];
    let nivel = 0;
    let comilla = null;
    let actual = '';
    for (const c of texto) {
        if (comilla) {
            if (c === comilla) comilla = null;
        } else if (c === '"' || c === "'") {
            comilla = c;
        } else if (c === '(') {
            nivel++;
        } else if (c === ')') {
            nivel--;
        } else if (c === separador && nivel === 0) {
            partes.push(actual);
            actual = '';
            continue;
        }
        actual += c;
    }
    partes.push(actual);
    return partes;
}

// { propiedad: valor }. Con !important, también { 'propiedad!': true }: hace falta para
// ganarle a un estilo en línea que pone el JavaScript.
function declaraciones(cuerpo) {
    const decl = {};
    for (const d of partir(cuerpo, ';')) {
        const i = d.indexOf(':');
        if (i === -1) continue;
        const propiedad = d.slice(0, i).trim().toLowerCase();
        const valor = d.slice(i + 1);
        decl[propiedad] = valor.replace(/!important/i, '').trim();
        if (/!important/i.test(valor)) decl[propiedad + '!'] = true;
    }
    return decl;
}

// Reglas de un CSS en orden: { media, selectores, decl }. `media` es la condición de la
// @media que la contiene, o null. @keyframes y las demás @reglas se saltean.
function reglas(css, media = null, salida = []) {
    const texto = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let i = 0;
    while (i < texto.length) {
        const llave = texto.indexOf('{', i);
        if (llave === -1) break;
        let nivel = 1;
        let j = llave + 1;
        while (j < texto.length && nivel > 0) {
            if (texto[j] === '{') nivel++;
            else if (texto[j] === '}') nivel--;
            j++;
        }
        const prelude = texto.slice(i, llave).trim().replace(/\s+/g, ' ');
        const cuerpo = texto.slice(llave + 1, j - 1);
        if (prelude.startsWith('@media')) {
            reglas(cuerpo, prelude.slice('@media'.length).trim(), salida);
        } else if (!prelude.startsWith('@')) {
            salida.push({ media, selectores: partir(prelude, ',').map((s) => s.trim()), decl: declaraciones(cuerpo) });
        }
        i = j;
    }
    return salida;
}

// Lo que declaran para `selector` las reglas de la lista (la última gana).
function declaracionesDe(lista, selector) {
    const decl = {};
    for (const r of lista) {
        if (r.selectores.includes(selector)) Object.assign(decl, r.decl);
    }
    return decl;
}

function reglasCelular() {
    return reglas(leer('css/celular.css')).filter((r) => r.media !== null);
}

function px(valor) {
    const m = /^(\d+(?:\.\d+)?)px$/.exec(String(valor || '').trim());
    return m ? Number(m[1]) : NaN;
}

const sinEspacios = (texto) => texto.replace(/\s+/g, '');

// --- Colores y contraste (WCAG 2.1) ---------------------------------------------

// [r, g, b, alfa] de un color del CSS, o null si el valor no es solo un color.
function color(valor) {
    const v = String(valor || '').trim().toLowerCase();
    if (v === 'white') return [255, 255, 255, 1];
    if (v === 'black') return [0, 0, 0, 1];
    let m = /^#([0-9a-f]{3})$/.exec(v);
    if (m) return [...m[1]].map((c) => parseInt(c + c, 16)).concat(1);
    m = /^#([0-9a-f]{6})$/.exec(v);
    if (m) return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16)).concat(1);
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    return null;
}

function luminancia([r, g, b]) {
    const canal = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

// Un fondo semitransparente se mide sobre blanco y sobre negro, y vale el peor caso.
function contraste(texto, fondo) {
    const alfa = fondo[3];
    const detras = alfa < 1 ? [[255, 255, 255], [0, 0, 0]] : [[0, 0, 0]];
    return Math.min(...detras.map((d) => {
        const mezcla = [0, 1, 2].map((k) => fondo[k] * alfa + d[k] * (1 - alfa));
        const [claro, oscuro] = [luminancia(texto), luminancia(mezcla)].sort((a, b) => b - a);
        return (claro + 0.05) / (oscuro + 0.05);
    }));
}

// --- Pruebas -------------------------------------------------------------------

test('el diseño de celular también se usa con el celular en horizontal', () => {
    const todas = reglas(leer('css/celular.css'));
    assert.ok(todas.length > 0);
    const medias = [...new Set(todas.map((r) => r.media))];
    assert.deepEqual(medias.map((m) => m && sinEspacios(m)), [sinEspacios(MEDIA_CELULAR)], 'todo celular.css va dentro de esa @media');
});

test('estilos.css carga primero y celular.css al final: nada pisa el diseño de celular', () => {
    const enlaces = [...leer('index.html').matchAll(/<link\s[^>]*rel="stylesheet"[^>]*>/gi)].map((m) => m[0]);
    const propias = enlaces
        .map((e) => [/\shref="([^"]*)"/.exec(e)[1].split('?')[0], (/\smedia="([^"]*)"/.exec(e) || [])[1] || null])
        .filter(([href]) => href.startsWith('css/'));
    assert.deepEqual(propias, [
        ['css/estilos.css', null],
        ['css/estilosmapa.css', null],
        ['css/tablet.css', 'screen and (min-width: 768px)'],
        ['css/computadora.css', 'screen and (min-width: 1200px)'],
        ['css/celular.css', null],
    ]);
    const hrefs = enlaces.map((e) => /\shref="([^"]*)"/.exec(e)[1].split('?')[0]);
    assert.ok(hrefs.indexOf('leaflet/leaflet.css') < hrefs.findIndex((h) => h.startsWith('css/')), 'Leaflet sigue antes que el CSS propio');
});

test('en celular se toca cómodo: el botón Capas Base, el ℹ de RADA, las filas, los botones y el zoom miden 44 px o más', () => {
    const celular = reglasCelular();
    const objetivos = [
        ['.capas-base-panel .capas-base-toggle', ['width', 'height']],
        ['.capas-base-panel:not(.collapsed) .capas-base-toggle', ['width', 'height']],
        ['.btn-leyenda-rada', ['min-width', 'min-height']],
        ['.capas-base-panel label', ['min-height']],
        ['#controls label', ['min-height']],
        ['button', ['min-width', 'min-height']],
        ['.btn-descarga', ['min-width', 'min-height']],
        ['.leaflet-touch .leaflet-bar a', ['width', 'height']],
    ];
    const chicos = [];
    for (const [selector, propiedades] of objetivos) {
        const decl = declaracionesDe(celular, selector);
        for (const p of propiedades) {
            if (!(px(decl[p]) >= 44)) chicos.push(`${selector} ${p}: ${decl[p] || 'falta'}`);
        }
    }
    assert.deepEqual(chicos, []);
});

test('en celular los campos de texto usan 16 px: el iPhone no agranda la página al escribir', () => {
    const celular = reglasCelular();
    for (const selector of ['#search-box input', '#coords-box input[type="number"]']) {
        assert.ok(px(declaracionesDe(celular, selector)['font-size']) >= 16, selector);
    }
});

test('con el panel abierto, el fondo oscuro cubre el mapa y no el panel', () => {
    const celular = reglasCelular();
    // El panel abierto tiene transform: un ::before con position: fixed adentro solo cubre el panel.
    const pseudo = celular.flatMap((r) => r.selectores).filter((s) => s.startsWith('#controls.controls-expanded::'));
    assert.deepEqual(pseudo, []);
    // La sombra del panel, sin desenfoque y muy extendida, oscurece toda la pantalla menos el panel.
    const sombra = declaracionesDe(celular, '#controls.controls-expanded')['box-shadow'] || '';
    assert.ok(partir(sombra, ',').some((s) => /^0 0 0 100vmax rgba\(0, ?0, ?0, ?0?\.5\)$/.test(s.trim())), sombra);
});

test('el texto de los botones con fondo de color tiene contraste de 4,5:1 o más', () => {
    const bajos = [];
    for (const hoja of HOJAS) {
        const lista = reglas(leer(path.join('css', hoja)));
        for (const r of lista) {
            const fondo = color(r.decl['background-color'] || r.decl.background);
            if (!fondo) continue;
            for (const selector of r.selectores) {
                // :hover y :active usan el color de texto de la regla base.
                let texto = color(r.decl.color);
                const base = selector.replace(/:(hover|active|focus)\b/g, '');
                if (!texto && base !== selector) {
                    texto = color(declaracionesDe(lista.filter((x) => x.media === r.media), base).color);
                }
                if (!texto) continue;
                const valor = contraste(texto, fondo);
                if (valor < 4.5) bajos.push(`${hoja} ${selector}: ${valor.toFixed(2)}`);
            }
        }
    }
    assert.deepEqual(bajos, []);
});

test('el botón Capas Base, que ahora es un <button>, se ve como antes: sin borde, relleno ni letra de botón', () => {
    const boton = declaracionesDe(reglasCelular(), '.capas-base-panel .capas-base-toggle');
    assert.deepEqual(
        ['border', 'padding', 'margin', 'font-family', 'appearance', 'background'].map((p) => [p, boton[p]]),
        [['border', 'none'], ['padding', '0'], ['margin', '0'], ['font-family', 'inherit'], ['appearance', 'none'], ['background', 'white']],
    );
    // En la computadora sigue oculto: el panel está siempre abierto.
    const escritorio = reglas(leer('css/estilosmapa.css')).filter((r) => r.media === null);
    assert.equal(declaracionesDe(escritorio, '.capas-base-panel .capas-base-toggle').display, 'none');
});

test('en el celular, también acostado, la lista de Capas Base se desplaza y termina arriba del botón ☰', () => {
    // El panel lleva también .info.legend, cuya regla de celular (más abajo) le pone
    // max-height: none; por eso el límite va en la lista y no en el panel.
    const lista = declaracionesDe(reglasCelular(), '.capas-base-panel:not(.collapsed) .capas-base-content');
    assert.equal(lista['overflow-y'], 'auto');
    // En la app instalada, el panel baja y el botón ☰ sube lo que ocupan el notch y la barra de inicio.
    assert.equal(
        sinEspacios(lista['max-height'] || ''),
        'calc(100vh-116px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))',
        '10 px de margen arriba, 16 de relleno, 90 para el botón ☰ y las áreas seguras',
    );
    // El título queda fijo arriba al desplazar: con fondo opaco, las filas no se ven a través.
    const titulo = color(declaracionesDe(reglasCelular(), '.capas-base-panel:not(.collapsed) h4').background);
    assert.ok(titulo && titulo[3] === 1, 'el título fijo de Capas Base necesita fondo opaco');
});

test('en la app instalada en el celular, el botón ☰, el panel y el resultado de la búsqueda esquivan el notch y la barra de inicio', () => {
    const celular = reglasCelular();
    const valor = (selector, propiedad) => sinEspacios(declaracionesDe(celular, selector)[propiedad] || '');
    assert.deepEqual(
        [
            ['#controls.controls-collapsed', 'bottom'],
            ['#controls.controls-collapsed', 'right'],
            ['#controls.controls-expanded', 'top'],
            ['#controls.controls-expanded', 'bottom'],
            ['#buscar-estado', 'bottom'],
        ].map(([selector, propiedad]) => [selector, propiedad, valor(selector, propiedad)]),
        [
            ['#controls.controls-collapsed', 'bottom', 'calc(24px+env(safe-area-inset-bottom,0px))'],
            ['#controls.controls-collapsed', 'right', 'calc(16px+env(safe-area-inset-right,0px))'],
            ['#controls.controls-expanded', 'top', 'calc(5vh+env(safe-area-inset-top,0px))'],
            ['#controls.controls-expanded', 'bottom', 'calc(5vh+env(safe-area-inset-bottom,0px))'],
            ['#buscar-estado', 'bottom', 'calc(90px+env(safe-area-inset-bottom,0px))'],
        ],
    );
    assert.equal(declaracionesDe(celular, '#buscar-estado')['bottom!'], true, 'con !important: js/search.js pone bottom: 90px en línea');
});

test('en cualquier pantalla, los controles de Leaflet, el aviso de carga y el panel lateral respetan el área segura', () => {
    const general = reglas(leer('css/estilosmapa.css')).filter((r) => r.media === null);
    const valor = (selector, propiedad) => sinEspacios(declaracionesDe(general, selector)[propiedad] || '');
    // Las esquinas de Leaflet (zoom, Capas Base, leyenda): también en el iPad, que no usa celular.css.
    assert.deepEqual(
        [['.leaflet-top', 'top'], ['.leaflet-bottom', 'bottom'], ['.leaflet-left', 'left'], ['.leaflet-right', 'right']]
            .map(([selector, lado]) => valor(selector, lado)),
        ['top', 'bottom', 'left', 'right'].map((lado) => `env(safe-area-inset-${lado},0px)`),
    );
    // El aviso "Reintentar" de js/cargar-datos.js es fijo, con top: 10px en línea.
    assert.equal(valor('#aviso-carga-datos', 'top'), 'calc(10px+env(safe-area-inset-top,0px))');
    assert.equal(declaracionesDe(general, '#aviso-carga-datos')['top!'], true, 'con !important: gana al estilo en línea');
    // El panel lateral fijo (#info-panel) deja lugar arriba, a la derecha y abajo.
    assert.deepEqual(
        ['padding-top', 'padding-right', 'padding-bottom'].map((p) => valor('#info-panel', p)),
        ['top', 'right', 'bottom'].map((lado) => `env(safe-area-inset-${lado},0px)`),
    );
});

test('con la barra de estado transparente de la app en el iPhone, una franja del color de la app queda detrás de la hora', () => {
    const general = reglas(leer('css/estilosmapa.css')).filter((r) => r.media === null);
    const franja = declaracionesDe(general, 'body::before');
    assert.deepEqual(
        ['position', 'top', 'left', 'right', 'height', 'background', 'pointer-events'].map((p) => [p, sinEspacios(franja[p] || '')]),
        [
            ['position', 'fixed'],
            ['top', '0'],
            ['left', '0'],
            ['right', '0'],
            // Mide 0 fuera de la app instalada (en el navegador no hay nada detrás de la barra).
            ['height', 'env(safe-area-inset-top,0px)'],
            ['background', '#10303A'],
            ['pointer-events', 'none'],
        ],
    );
    assert.ok(Number(franja['z-index']) > 1000, 'arriba del mapa y de los controles (z-index 1000)');
});

test('el resultado de la búsqueda (#buscar-estado) usa el ancho que necesita y en el celular se lee a 14 px', () => {
    const general = HOJAS.flatMap((hoja) => reglas(leer(path.join('css', hoja))).filter((r) => r.media === null));
    // Con left: 50% (en línea, js/search.js) el cuadro se achicaba a la mitad del mapa.
    assert.equal(declaracionesDe(general, '#buscar-estado').width, 'max-content');
    const celular = declaracionesDe(reglasCelular(), '#buscar-estado');
    assert.equal(celular['font-size'], '14px');
    assert.equal(celular['font-size!'], true, 'con !important: js/search.js pone 13 px en línea');
});

test('el aviso "⏳ Cargando…" de una capa se lee sobre el panel de controles y sobre Capas Base', () => {
    const todas = HOJAS.flatMap((hoja) => reglas(leer(path.join('css', hoja))).filter((r) => r.media === null));
    const aviso = declaracionesDe(todas, '.capa-cargando');
    const texto = color(aviso.color);
    assert.ok(texto, 'falta el color de .capa-cargando');
    assert.equal(aviso['color!'], true, 'con !important: jsmapa/index.js le pone color en línea');
    const fondos = { 'panel de controles': color('#f5f5f5'), 'Capas Base': color('rgba(255, 255, 255, 0.75)') };
    for (const [donde, fondo] of Object.entries(fondos)) {
        assert.ok(contraste(texto, fondo) >= 4.5, `${donde}: ${contraste(texto, fondo).toFixed(2)}`);
    }
});

test('la nota "Acerca de" del panel de controles se ve en la computadora y en el celular, en su propia fila y con contraste de 4,5:1', () => {
    const general = HOJAS.flatMap((hoja) => reglas(leer(path.join('css', hoja))).filter((r) => r.media === null));
    const computadora = declaracionesDe(general, '.acerca-de');
    const celular = { ...computadora, ...declaracionesDe(reglasCelular(), '.acerca-de') };
    const panel = color('#f5f5f5');
    for (const [pantalla, nota] of Object.entries({ computadora, celular })) {
        assert.notEqual(nota.display, 'none', pantalla);
        assert.equal(nota['flex-basis'], '100%', `${pantalla}: su propia fila en el panel`);
        const texto = color(nota.color);
        assert.ok(texto && contraste(texto, panel) >= 4.5, `${pantalla}: color ${nota.color || 'falta'}`);
    }
});

test('la etiqueta del uso RADA se ve como antes (9 px, hasta 70 px de ancho, centrada) y se oculta como los nombres de los hitos', () => {
    const mapa = reglas(leer('css/estilosmapa.css')).filter((r) => r.media === null);
    const etiqueta = declaracionesDe(mapa, '.leaflet-tooltip.hito-label.rada-etiqueta');
    assert.deepEqual(
        ['font-size', 'color', 'width', 'max-width', 'white-space', 'text-align'].map((p) => [p, etiqueta[p]]),
        [['font-size', '9px'], ['color', '#333'], ['width', 'max-content'], ['max-width', '70px'], ['white-space', 'normal'], ['text-align', 'center']],
    );
    assert.equal(etiqueta.visibility, undefined, 'la visibilidad la siguen manejando las reglas de .hito-label');
    assert.equal(declaracionesDe(mapa, '.leaflet-tooltip.hito-label').visibility, 'hidden');
    assert.equal(declaracionesDe(mapa, '.mostrar-nombres-hitos .leaflet-tooltip.hito-label').visibility, 'visible');
});

test('los botones usan la paleta accesible: verde #2E7D32, azul #1565C0, rojo #C62828, gris #455A64 y texto negro sobre naranja', () => {
    const casos = [
        ['estilos.css', '.btn-descarga', 'background', '#455a64'],
        ['celular.css', '.btn-descarga', 'background', '#455a64'],
        ['estilos.css', '#btn-gps', 'background', '#2e7d32'],
        ['celular.css', '#btn-gps.btn-gps-primary', 'background', '#2e7d32'],
        ['celular.css', '.btn-gps-export.gpx', 'background', '#2e7d32'],
        ['estilos.css', '.btn-medir', 'background', '#1565c0'],
        ['estilosmapa.css', '#search-box button', 'background', '#1565c0'],
        ['celular.css', '#search-box button', 'background', '#1565c0'],
        ['celular.css', '.btn-gps-export.geojson', 'background', '#1565c0'],
        ['estilos.css', '#btn-limpiar-kml', 'background', '#c62828'],
        ['celular.css', '#btn-limpiar-kml.btn-danger', 'background', '#c62828'],
        ['celular.css', '.btn-gps-export.limpiar', 'background', '#c62828'],
        ['estilos.css', '#btn-export-gps', 'color', '#000'],
        ['celular.css', '#btn-export-gps.btn-export', 'color', '#000'],
        ['celular.css', '.btn-gps-export.txt', 'color', '#000'],
        ['estilosmapa.css', '#btn-ir-coordenada', 'color', '#000'],
        ['celular.css', '#btn-ir-coordenada', 'color', '#000'],
    ];
    const distintos = [];
    for (const [hoja, selector, propiedad, esperado] of casos) {
        const valor = (declaracionesDe(reglas(leer(path.join('css', hoja))), selector)[propiedad] || '').toLowerCase();
        if (valor !== esperado) distintos.push(`${hoja} ${selector} ${propiedad}: ${valor || 'falta'}`);
    }
    assert.deepEqual(distintos, []);
});
