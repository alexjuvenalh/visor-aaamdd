'use strict';

// Pruebas de la configuración de la app Android para Google Play: sin tráfico http
// ni contenido mixto, sin navegar a otros sitios dentro de la app y sin copia de
// seguridad de los datos de la app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';

function leer(relativa) {
    return fs.readFileSync(path.join(RAIZ, relativa), 'utf8');
}

test('capacitor.config.json no permite http, contenido mixto ni navegar a otros sitios', () => {
    const config = JSON.parse(leer('capacitor.config.json'));
    const permisos = [
        ['server.cleartext', config.server && config.server.cleartext],
        ['server.allowNavigation', config.server && config.server.allowNavigation],
        ['android.allowMixedContent', config.android && config.android.allowMixedContent],
    ].filter(([, valor]) => valor !== undefined).map(([nombre]) => nombre);
    assert.deepEqual(permisos, []);
});

test('capacitor.config.json conserva la identidad de la app', () => {
    const config = JSON.parse(leer('capacitor.config.json'));
    assert.deepEqual(
        [config.appId, config.appName, config.webDir],
        ['pe.ana.visor', 'Visor AAA - Madre de Dios', 'www'],
    );
});

test('AndroidManifest.xml desactiva la copia de seguridad de la app', () => {
    const application = /<application\b[^>]*>/.exec(leer(MANIFEST));
    assert.ok(application, 'falta <application>');
    assert.equal(/\sandroid:allowBackup="([^"]*)"/.exec(application[0])?.[1], 'false');
});

test('AndroidManifest.xml sigue pidiendo internet y ubicación', () => {
    const manifest = leer(MANIFEST);
    for (const permiso of ['INTERNET', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_NETWORK_STATE']) {
        assert.ok(manifest.includes(`<uses-permission android:name="android.permission.${permiso}"`), permiso);
    }
});
