'use strict';

// Pruebas de la configuración de la app Android para Google Play: sin tráfico http
// ni contenido mixto, sin navegar a otros sitios dentro de la app, sin copia de
// seguridad de los datos de la app, y con el nombre y el paquete nuevos
// ("Visor Hídrico MDD", io.github.alexjuvenalh.visormdd) en todos lados.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const PAQUETE = 'io.github.alexjuvenalh.visormdd';
const NOMBRE = 'Visor Hídrico MDD';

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

test('capacitor.config.json usa el nombre y el paquete nuevos de la app', () => {
    const config = JSON.parse(leer('capacitor.config.json'));
    assert.deepEqual([config.appId, config.appName, config.webDir], [PAQUETE, NOMBRE, 'www']);
});

test('build.gradle usa el paquete nuevo como namespace y applicationId', () => {
    const gradle = leer('android/app/build.gradle');
    assert.equal(/^\s*namespace\s*=?\s*"([^"]+)"/m.exec(gradle)?.[1], PAQUETE, 'namespace');
    assert.equal(/^\s*applicationId\s*=?\s*"([^"]+)"/m.exec(gradle)?.[1], PAQUETE, 'applicationId');
});

test('en Android la app se llama "Visor Hídrico MDD" y strings.xml usa el paquete nuevo', () => {
    const strings = leer('android/app/src/main/res/values/strings.xml');
    const valor = (nombre) => new RegExp(`<string name="${nombre}">([^<]*)</string>`).exec(strings)?.[1];
    assert.deepEqual(
        ['app_name', 'title_activity_main', 'package_name', 'custom_url_scheme'].map(valor),
        [NOMBRE, NOMBRE, PAQUETE, PAQUETE],
    );
});

test('MainActivity está en la carpeta del paquete nuevo, declara ese paquete y el manifiesto la nombra así', () => {
    const ruta = `android/app/src/main/java/${PAQUETE.split('.').join('/')}/MainActivity.java`;
    assert.ok(fs.existsSync(path.join(RAIZ, ruta)), `falta ${ruta}`);
    const java = leer(ruta);
    assert.match(java, new RegExp(`^package ${PAQUETE.split('.').join('\\.')};`, 'm'));
    assert.match(java, /public class MainActivity extends BridgeActivity\b/);
    // ".MainActivity" es relativa al namespace de build.gradle.
    const actividad = /<activity\b[^>]*>/.exec(leer(MANIFEST));
    assert.ok(actividad, 'falta <activity>');
    assert.equal(/\sandroid:name="([^"]*)"/.exec(actividad[0])?.[1], '.MainActivity');
});

test('AndroidManifest.xml no escribe el paquete a mano: el FileProvider usa ${applicationId}', () => {
    const manifest = leer(MANIFEST);
    assert.doesNotMatch(/<manifest\b[^>]*>/.exec(manifest)[0], /\spackage=/);
    for (const paquete of ['pe.ana.visor', PAQUETE]) assert.ok(!manifest.includes(paquete), paquete);
    const authorities = [...manifest.matchAll(/\sandroid:authorities="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(authorities, ['${applicationId}.fileprovider']);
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
