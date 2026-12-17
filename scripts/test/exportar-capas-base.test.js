'use strict';

// Pruebas de las validaciones de scripts/exportar-capas-base.js antes de conectarse a
// PostgreSQL. Nunca llegan a una base real: el script apunta a 127.0.0.1:1, donde no
// escucha nada, o a un servidor falso de la prueba que corta la conexión.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'exportar-capas-base.js');

const FALTA_PGPASSWORD = [
    '❌ Falta la variable de entorno PGPASSWORD (contraseña de PostgreSQL).',
    '   Definila antes de ejecutar, por ejemplo en PowerShell:',
    "   $env:PGPASSWORD = '<contraseña>'; node scripts/exportar-capas-base.js",
    '',
].join('\n');

function pgportInvalido(valor) {
    return [
        `❌ PGPORT no es un puerto válido: "${valor}".`,
        '   Usá un número entre 1 y 65535, o dejala vacía para usar el 5432.',
        '',
    ].join('\n');
}

// Corre el script con el entorno actual sin ninguna variable PG* (en Windows los
// nombres no distinguen mayúsculas), con PGHOST=127.0.0.1 y PGPORT=1, más `variables`.
function exportar(variables) {
    const env = {};
    for (const [nombre, valor] of Object.entries(process.env)) {
        if (!nombre.toUpperCase().startsWith('PG')) env[nombre] = valor;
    }
    Object.assign(env, { PGHOST: '127.0.0.1', PGPORT: '1' }, variables);
    return new Promise((resolve, reject) => {
        const hijo = spawn(process.execPath, [SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let salida = '';
        let errores = '';
        hijo.stdout.setEncoding('utf8').on('data', (d) => { salida += d; });
        hijo.stderr.setEncoding('utf8').on('data', (d) => { errores += d; });
        const limite = setTimeout(() => hijo.kill(), 30000);
        hijo.once('error', reject);
        hijo.once('close', (codigo) => {
            clearTimeout(limite);
            resolve({ codigo, salida, errores });
        });
    });
}

test('sin PGPASSWORD termina con código 1, lo avisa en stderr y no empieza a exportar', async () => {
    for (const variables of [{}, { PGPASSWORD: '' }]) {
        const r = await exportar(variables);
        assert.deepEqual(r, { codigo: 1, salida: '', errores: FALTA_PGPASSWORD }, JSON.stringify(variables));
    }
});

test('con un PGPORT inválido termina con código 1 y lo explica en castellano', async () => {
    for (const puerto of ['abc', '0', '70000', '5432.5', '-1']) {
        const r = await exportar({ PGPORT: puerto });
        assert.deepEqual(r, { codigo: 1, salida: '', errores: pgportInvalido(puerto) }, puerto);
    }
});

test('con un PGPORT válido se conecta a ese puerto', async (t) => {
    // Servidor falso: anota la conexión y la corta, así el script termina con error sin exportar nada.
    const conexiones = [];
    const servidor = net.createServer((socket) => {
        conexiones.push(socket.remotePort);
        socket.destroy();
    });
    await new Promise((resolve) => servidor.listen(0, '127.0.0.1', resolve));
    t.after(() => servidor.close());

    const r = await exportar({ PGPORT: String(servidor.address().port), PGPASSWORD: 'prueba' });
    assert.equal(r.codigo, 1);
    assert.equal(conexiones.length, 1);
    assert.match(r.errores, /^❌ Error: /);
});
