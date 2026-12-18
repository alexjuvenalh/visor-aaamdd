'use strict';

// Pruebas de la identidad del visor como proyecto personal y no oficial: se llama
// "Visor Hídrico MDD", index.html (en el panel de controles) e instalar.html avisan que
// no es una aplicación oficial de la ANA, y ningún texto que se ve usa los nombres
// viejos ("Visor AAA", "Visor GIS ANA") ni dice que la APK es "la oficial". La única
// excepción es el aviso de instalar.html que nombra la app vieja para que la desinstalen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const NOMBRE = 'Visor Hídrico MDD';
const APP_VIEJA = 'Visor AAA - Madre de Dios';
const AVISO = 'Proyecto personal de apoyo. No es una aplicación oficial de la Autoridad Nacional del Agua (ANA) ' +
    'ni de ninguna entidad del Estado. Los datos provienen de información pública de la ANA.';
const PROHIBIDOS = ['Visor AAA', 'Visor GIS ANA', 'la APK es la oficial'];

function leer(relativa) {
    return fs.readFileSync(path.join(RAIZ, relativa), 'utf8');
}

// Texto que se ve (o que lee un lector de pantalla) en un pedazo de HTML: sin
// comentarios, scripts ni estilos, más los atributos alt, title, aria-label,
// placeholder y content, con los espacios juntados.
function textoVisible(html) {
    const sinCodigo = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const atributos = [...sinCodigo.matchAll(/\s(?:alt|title|aria-label|placeholder|content)\s*=\s*"([^"]*)"/gi)]
        .map((m) => m[1]);
    return [sinCodigo.replace(/<[^>]*>/g, ' '), ...atributos].join(' ').replace(/\s+/g, ' ').trim();
}

// El elemento con ese id, { html, contenido }, si adentro no tiene otro de su mismo tipo.
function elemento(html, id) {
    const m = new RegExp(`<(\\w+)\\b[^>]*\\sid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    return m ? { html: m[0], contenido: m[2] } : null;
}

// Lo que hay adentro del <div id="..."> de `html`, contando los <div> anidados.
function adentroDelDiv(html, id) {
    const apertura = new RegExp(`<div\\b[^>]*\\sid="${id}"[^>]*>`).exec(html);
    assert.ok(apertura, `falta <div id="${id}">`);
    const inicio = apertura.index + apertura[0].length;
    const divs = /<\/?div\b[^>]*>/g;
    divs.lastIndex = inicio;
    let abiertos = 1;
    for (let m = divs.exec(html); m; m = divs.exec(html)) {
        abiertos += m[0].startsWith('</') ? -1 : 1;
        if (abiertos === 0) return html.slice(inicio, m.index);
    }
    return assert.fail(`<div id="${id}"> no se cierra`);
}

test('index.html se llama "Visor Hídrico MDD" en el título y en la descripción', () => {
    const html = leer('index.html');
    assert.equal(/<title>([^<]*)<\/title>/.exec(html)?.[1], NOMBRE);
    const meta = /<meta\s[^>]*name="description"[^>]*>/.exec(html);
    assert.ok(meta, 'falta <meta name="description">');
    const descripcion = /\scontent="([^"]*)"/.exec(meta[0])?.[1] || '';
    assert.ok(descripcion.startsWith(`${NOMBRE}:`), descripcion);
    assert.ok(descripcion.includes('no oficial'), descripcion);
});

test('el panel de controles de index.html muestra la nota "Acerca de" con el aviso de que no es oficial', () => {
    const html = leer('index.html');
    const nota = elemento(html, 'acerca-de');
    assert.ok(nota, 'falta la nota #acerca-de');
    // Después del aviso, el enlace a la política de privacidad (web-privacidad.test.js).
    assert.equal(textoVisible(nota.contenido), `Acerca de: ${AVISO} Política de privacidad`);
    // Adentro del panel: en el celular se ve al abrirlo con el botón ☰.
    assert.ok(adentroDelDiv(html, 'controls-body').includes(nota.html), 'la nota no está en #controls-body');
});

test('instalar.html se llama "Visor Hídrico MDD" y muestra el mismo aviso de que no es oficial', () => {
    const html = leer('instalar.html');
    assert.equal(/<title>([^<]*)<\/title>/.exec(html)?.[1], `Instalar ${NOMBRE}`);
    const h1 = /<h1>([\s\S]*?)<\/h1>/.exec(html);
    assert.ok(h1 && textoVisible(h1[1]).endsWith(NOMBRE), h1 ? h1[0] : 'falta <h1>');
    assert.ok(textoVisible(html).includes(AVISO), 'falta el aviso de que no es oficial');
});

test('instalar.html pide desinstalar la app vieja, "Visor AAA - Madre de Dios", porque la nueva es otra app', () => {
    const aviso = elemento(leer('instalar.html'), 'app-anterior');
    assert.ok(aviso, 'falta el aviso #app-anterior');
    const texto = textoVisible(aviso.contenido);
    for (const parte of [`"${APP_VIEJA}"`, 'Desinstalala', 'es otra app']) {
        assert.ok(texto.includes(parte), `falta ${parte} en: ${texto}`);
    }
});

test('ningún texto que se ve dice "Visor AAA", "Visor GIS ANA" ni "la APK es la oficial"', () => {
    const instalar = leer('instalar.html');
    const aviso = elemento(instalar, 'app-anterior');
    const textos = {
        'index.html': textoVisible(leer('index.html')),
        // Salvo el aviso que nombra la app vieja para que la desinstalen.
        'instalar.html': textoVisible(aviso ? instalar.replace(aviso.html, '') : instalar),
        'privacidad.html': textoVisible(leer('privacidad.html')),
        'strings.xml': textoVisible(leer('android/app/src/main/res/values/strings.xml')),
        'capacitor.config.json': JSON.parse(leer('capacitor.config.json')).appName,
        'package.json': JSON.parse(leer('package.json')).description,
    };
    const encontrados = [];
    for (const [archivo, texto] of Object.entries(textos)) {
        for (const prohibido of PROHIBIDOS) {
            if (texto.toLowerCase().includes(prohibido.toLowerCase())) encontrados.push(`${archivo}: ${prohibido}`);
        }
    }
    assert.deepEqual(encontrados, []);
});

test('package.json usa el nombre nuevo', () => {
    const paquete = JSON.parse(leer('package.json'));
    assert.equal(paquete.name, 'visor-hidrico-mdd');
    assert.ok(paquete.description.startsWith(NOMBRE), paquete.description);
});

test('server.js se anuncia como "Visor Hídrico MDD"', async (t) => {
    // Con PORT=0 el sistema elige un puerto libre y server.js anuncia cuál.
    const servidor = spawn(process.execPath, ['server.js'], {
        cwd: RAIZ,
        env: { ...process.env, PORT: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(async () => {
        if (servidor.exitCode === null && servidor.signalCode === null) {
            const terminado = new Promise((resolve) => servidor.once('exit', resolve));
            servidor.kill();
            await terminado;
        }
    });
    let salida = '';
    const anuncio = await new Promise((resolve, reject) => {
        const limite = setTimeout(() => reject(new Error(`server.js no arrancó:\n${salida}`)), 15000);
        servidor.stdout.setEncoding('utf8');
        servidor.stdout.on('data', (d) => {
            salida += d;
            const linea = salida.split('\n').slice(0, -1).find((l) => l.includes('http://'));
            if (linea) {
                clearTimeout(limite);
                resolve(linea.trim());
            }
        });
        servidor.stderr.on('data', (d) => {
            salida += d;
        });
        servidor.once('exit', (codigo) => {
            clearTimeout(limite);
            reject(new Error(`server.js terminó (código ${codigo}):\n${salida}`));
        });
    });
    assert.match(anuncio, /^Visor Hídrico MDD - http:\/\/127\.0\.0\.1:\d+$/);
});
