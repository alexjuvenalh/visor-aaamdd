'use strict';

// Pruebas de js/pwa.js: en la web registra el service worker (sw.js, alcance "./")
// cuando la página terminó de cargar; dentro de la app Android (Capacitor nativo)
// nunca lo registra. Corre el archivo en un contexto de vm con window, document y
// navigator de prueba.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const OPCIONES = { scope: './', updateViaCache: 'none' };

// Carga js/pwa.js como lo haría la página. `capacitor` es window.Capacitor (si hay),
// `listo` dice si la página ya había terminado de cargar y `registro` es lo que
// devuelve navigator.serviceWorker.register.
function cargarPwa({ capacitor, conServiceWorker = true, listo = false, registro = () => Promise.resolve({}) } = {}) {
    const registros = [];
    const avisos = [];
    const oyentes = {};
    const contexto = {
        document: { readyState: listo ? 'complete' : 'loading' },
        navigator: {},
        console: { warn: (...args) => avisos.push(args.map(String).join(' ')), log() {}, error() {} },
        addEventListener: (tipo, fn) => {
            (oyentes[tipo] = oyentes[tipo] || []).push(fn);
        },
    };
    if (conServiceWorker) {
        contexto.navigator.serviceWorker = {
            register: (url, opciones) => {
                registros.push([url, { ...opciones }]);
                return registro();
            },
        };
    }
    if (capacitor) contexto.Capacitor = capacitor;
    contexto.window = contexto;
    vm.createContext(contexto);
    vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', 'pwa.js'), 'utf8'), contexto, { filename: 'js/pwa.js' });
    return {
        registros,
        avisos,
        // Dispara el "load" de la página.
        cargar: () => (oyentes.load || []).forEach((fn) => fn({ type: 'load' })),
    };
}

test('en la web registra sw.js con alcance "./" cuando la página termina de cargar', () => {
    const pwa = cargarPwa();
    assert.deepEqual(pwa.registros, [], 'no registra antes de que la página cargue');
    pwa.cargar();
    assert.deepEqual(pwa.registros, [['sw.js', OPCIONES]]);
});

test('si la página ya había cargado, lo registra enseguida', () => {
    const pwa = cargarPwa({ listo: true });
    assert.deepEqual(pwa.registros, [['sw.js', OPCIONES]]);
});

test('dentro de la app Android (Capacitor nativo) nunca registra el service worker', () => {
    const pwa = cargarPwa({ capacitor: { isNativePlatform: () => true } });
    pwa.cargar();
    assert.deepEqual(pwa.registros, []);
    const yaCargada = cargarPwa({ capacitor: { isNativePlatform: () => true }, listo: true });
    assert.deepEqual(yaCargada.registros, []);
});

test('con Capacitor en el navegador (no nativo) se comporta como la web y lo registra', () => {
    const pwa = cargarPwa({ capacitor: { isNativePlatform: () => false } });
    pwa.cargar();
    assert.deepEqual(pwa.registros, [['sw.js', OPCIONES]]);
});

test('sin soporte de service worker no hace nada y no falla', () => {
    const pwa = cargarPwa({ conServiceWorker: false });
    assert.doesNotThrow(() => pwa.cargar());
    assert.deepEqual(pwa.avisos, []);
});

test('si el registro falla, solo lo avisa en la consola', async () => {
    const pwa = cargarPwa({ registro: () => Promise.reject(new Error('sin permiso')) });
    pwa.cargar();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pwa.registros.length, 1);
    assert.equal(pwa.avisos.length, 1);
    assert.match(pwa.avisos[0], /sw\.js/);
    assert.match(pwa.avisos[0], /sin permiso/);
});
