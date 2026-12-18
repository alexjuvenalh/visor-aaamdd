'use strict';

// Pruebas del servidor local del visor (server.js). Arranca `node server.js`
// en un puerto libre y comprueba que escucha solo en 127.0.0.1 y que publica
// únicamente los archivos del visor, nunca llaves, scripts ni carpetas internas.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const CARPETAS_PUBLICAS = ['css', 'js', 'jsmapa', 'leaflet', 'visor', 'imagenes', 'SVG', 'apk'];
// Caché de los archivos del visor (maxAge de 1 hora) y la que server.js les pone a los .json.
const CACHE_ARCHIVOS = 'public, max-age=3600';
const CACHE_JSON = 'public, max-age=3600';

let servidor;
let puerto;
let anuncio;
let salida = '';

function puertoLibre() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.once('error', reject);
        s.listen(0, () => {
            const { port } = s.address();
            s.close(() => resolve(port));
        });
    });
}

// GET al servidor por 127.0.0.1. Devuelve estado y cabeceras; el cuerpo se descarta.
function pedir(ruta, cabeceras = {}) {
    return new Promise((resolve, reject) => {
        const opciones = { host: '127.0.0.1', port: puerto, path: ruta, headers: cabeceras, agent: false };
        const req = http.get(opciones, (res) => {
            res.on('error', reject);
            res.on('end', () => resolve({ estado: res.statusCode, cabeceras: res.headers }));
            res.resume();
        });
        req.setTimeout(10000, () => req.destroy(new Error(`GET ${ruta}: sin respuesta`)));
        req.on('error', reject);
    });
}

// true si se logra abrir una conexión TCP a <host>:<puerto del servidor>.
function conecta(host) {
    return new Promise((resolve) => {
        const s = net.connect({ host, port: puerto });
        const fin = (ok) => {
            s.destroy();
            resolve(ok);
        };
        s.setTimeout(3000, () => fin(false));
        s.once('connect', () => fin(true));
        s.once('error', () => fin(false));
    });
}

// Primer archivo no oculto de una carpeta que cumple `acepta(nombre)` (orden
// alfabético, sigue por subcarpetas), o null.
function primerArchivo(carpeta, acepta = () => true) {
    if (!fs.existsSync(carpeta)) return null;
    const entradas = fs.readdirSync(carpeta, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.'))
        .sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entradas) {
        if (e.isFile() && acepta(e.name)) return path.join(carpeta, e.name);
    }
    for (const e of entradas) {
        const archivo = e.isDirectory() ? primerArchivo(path.join(carpeta, e.name), acepta) : null;
        if (archivo) return archivo;
    }
    return null;
}

const esJson = (nombre) => nombre.toLowerCase().endsWith('.json');

// Rutas de los src y href locales de una página de la raíz: sin las de otros
// sitios, las de otros esquemas (data:, mailto:, ...) ni las anclas "#...".
function referenciasLocales(html) {
    const base = new URL('http://visor.local/');
    const rutas = [];
    for (const m of html.matchAll(/\s(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) {
        const valor = m[2].trim();
        if (!valor || valor.startsWith('#')) continue;
        const destino = new URL(valor, base);
        if (destino.origin === base.origin) rutas.push(destino.pathname + destino.search);
    }
    return rutas;
}

function url(archivo) {
    return '/' + path.relative(RAIZ, archivo).split(path.sep).map(encodeURIComponent).join('/');
}

// Rutas que el servidor respondió con algo distinto de 404 o 403.
async function servidas(rutas) {
    const resultado = [];
    for (const ruta of rutas) {
        const { estado } = await pedir(ruta);
        if (estado !== 404 && estado !== 403) resultado.push(`${ruta} -> ${estado}`);
    }
    return resultado;
}

before(async () => {
    puerto = await puertoLibre();
    servidor = spawn(process.execPath, ['server.js'], {
        cwd: RAIZ,
        env: { ...process.env, PORT: String(puerto) },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    // server.js anuncia "http://<dirección>:<puerto>" cuando ya está escuchando.
    anuncio = await new Promise((resolve, reject) => {
        const limite = setTimeout(() => {
            servidor.kill();
            reject(new Error(`server.js no arrancó:\n${salida}`));
        }, 15000);
        servidor.stdout.on('data', (d) => {
            salida += d;
            const m = /http:\/\/(\S+?):(\d+)/.exec(salida);
            if (m) {
                clearTimeout(limite);
                resolve({ direccion: m[1], puerto: Number(m[2]) });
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
});

after(async () => {
    if (servidor && servidor.exitCode === null && servidor.signalCode === null) {
        const terminado = new Promise((resolve) => servidor.once('exit', resolve));
        servidor.kill();
        await terminado;
    }
});

test('sirve index.html', async () => {
    const r = await pedir('/index.html');
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras['content-type'], /^text\/html/);
});

test('sirve el manifiesto de la web instalable como application/manifest+json', async () => {
    const r = await pedir('/manifest.webmanifest');
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras['content-type'], /^application\/manifest\+json(;|$)/);
});

test('sirve sw.js como text/javascript y sin caché: el navegador siempre revisa el service worker nuevo', async () => {
    const r = await pedir('/sw.js');
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras['content-type'], /^text\/javascript(;|$)/);
    assert.equal(r.cabeceras['cache-control'], 'no-cache');
});

test('sirve la política de privacidad (privacidad.html) como página, con la caché de 1 hora', async () => {
    const r = await pedir('/privacidad.html');
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras['content-type'], /^text\/html/);
    assert.equal(r.cabeceras['cache-control'], CACHE_ARCHIVOS);
});

test('los demás .js siguen con su tipo y su caché de 1 hora', async () => {
    const r = await pedir('/js/util.js');
    assert.equal(r.estado, 200);
    assert.match(r.cabeceras['content-type'], /^application\/javascript(;|$)/);
    assert.equal(r.cabeceras['cache-control'], CACHE_ARCHIVOS);
});

test('escucha solo en 127.0.0.1', async () => {
    assert.deepEqual(anuncio, { direccion: '127.0.0.1', puerto });
    // Desde las otras interfaces de la máquina no se puede conectar.
    const otras = Object.values(os.networkInterfaces()).flat()
        .filter((i) => i.family === 'IPv4' && !i.internal)
        .map((i) => i.address);
    const aceptan = [];
    await Promise.all(otras.map(async (ip) => {
        if (await conecta(ip)) aceptan.push(ip);
    }));
    assert.deepEqual(aceptan, []);
});

test('no sirve archivos internos del repositorio', async () => {
    const rutas = [
        '/android/keystore.properties',
        '/android/build.gradle',
        '/scripts/exportar-capas-base.js',
        '/.git/config',
        '/node_modules/express/package.json',
        '/odd/tasks/actualizacion-mensual.md',
        '/www/index.html',
        '/server.js',
        '/package.json',
        '/css/../scripts/exportar-capas-base.js',
        '/css/..%5cscripts%5cexportar-capas-base.js',
    ];
    const deAaamdd = primerArchivo(path.join(RAIZ, 'aaamdd'));
    if (deAaamdd) rutas.push(url(deAaamdd));
    assert.deepEqual(await servidas(rutas), []);
});

test('no sirve llaves, .properties ni carpetas ocultas aunque estén en una carpeta pública', async (t) => {
    // leaflet/ solo versiona los archivos listados en .gitignore: estos de prueba no entran a git.
    const nombre = `prueba-servidor-${process.pid}`;
    const carpeta = path.join(RAIZ, 'leaflet');
    const oculta = path.join(carpeta, `.${nombre}`);
    t.after(() => {
        fs.rmSync(path.join(carpeta, `${nombre}.properties`), { force: true });
        fs.rmSync(path.join(carpeta, `${nombre}.keystore`), { force: true });
        fs.rmSync(oculta, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(carpeta, `${nombre}.properties`), 'no publicar\n');
    fs.writeFileSync(path.join(carpeta, `${nombre}.keystore`), 'no publicar\n');
    fs.mkdirSync(oculta);
    fs.writeFileSync(path.join(oculta, 'config'), 'no publicar\n');

    assert.deepEqual(await servidas([
        `/leaflet/${nombre}.properties`,
        `/leaflet/${nombre}.keystore`,
        `/leaflet/${nombre}.PROPERTIES`,
        `/leaflet/${nombre}.properties::$DATA`,
        `/leaflet/.${nombre}/config`,
    ]), []);
});

test('no sirve rutas con "~" (nombres cortos 8.3 de Windows) ni llaves .jks', async (t) => {
    // Con nombres 8.3, "ZZ-PRO~1.PRO" abre "zz-prueba.properties" sin terminar en .properties.
    const nombre = `prueba-servidor-${process.pid}`;
    const carpeta = path.join(RAIZ, 'leaflet');
    const conTilde = path.join(carpeta, `${nombre}~1.js`);
    const jks = path.join(carpeta, `${nombre}.jks`);
    t.after(() => {
        fs.rmSync(conTilde, { force: true });
        fs.rmSync(jks, { force: true });
    });
    fs.writeFileSync(conTilde, 'no publicar\n');
    fs.writeFileSync(jks, 'no publicar\n');

    assert.deepEqual(await servidas([
        `/leaflet/${nombre}~1.js`,
        `/leaflet/${nombre}%7E1.js`,
        `/leaflet/${nombre}.jks`,
        `/leaflet/${nombre}.JKS`,
        '/leaflet/ZZ-PRO~1.PRO',
    ]), []);
});

test('todos los src y href locales de index.html e instalar.html responden 200', async () => {
    const fallas = [];
    for (const pagina of ['index.html', 'instalar.html']) {
        const rutas = referenciasLocales(fs.readFileSync(path.join(RAIZ, pagina), 'utf8'));
        assert.ok(rutas.length > 0, `${pagina} no tiene referencias locales`);
        for (const ruta of rutas) {
            const { estado } = await pedir(ruta);
            if (estado !== 200) fallas.push(`${pagina}: ${ruta} -> ${estado}`);
        }
    }
    assert.deepEqual(fallas, []);
});

test('sigue sirviendo los archivos del visor con caché de 1 hora y compresión', async () => {
    const rutas = ['/', '/index.html', '/instalar.html'];
    for (const carpeta of CARPETAS_PUBLICAS) {
        // Los .json tienen su propia caché y se prueban aparte, así que no importa
        // qué archivo aparece primero en cada carpeta.
        const archivo = primerArchivo(path.join(RAIZ, carpeta), (nombre) => !esJson(nombre));
        if (archivo) rutas.push(url(archivo));
    }
    for (const ruta of rutas) {
        const r = await pedir(ruta);
        assert.equal(r.estado, 200, ruta);
        assert.equal(r.cabeceras['cache-control'], CACHE_ARCHIVOS, ruta);
        assert.ok(r.cabeceras.etag && r.cabeceras['last-modified'], ruta);
    }
    const comprimida = await pedir('/index.html', { 'accept-encoding': 'gzip' });
    assert.equal(comprimida.cabeceras['content-encoding'], 'gzip');
});

test('sirve los GeoJSON con la caché de los .json', async () => {
    const archivo = primerArchivo(path.join(RAIZ, 'visor'), esJson);
    assert.ok(archivo, 'no hay .json en visor/');
    const r = await pedir(url(archivo));
    assert.equal(r.estado, 200);
    assert.equal(r.cabeceras['cache-control'], CACHE_JSON);
    assert.ok(r.cabeceras.etag && r.cabeceras['last-modified']);
});
