/* js/pwa.js: registra el service worker (sw.js) de la web instalable (PWA).
 *
 * Solo en la web. Dentro de la app Android (Capacitor) no se registra: la app ya trae
 * sus archivos y actualiza sus datos por su cuenta (js/cargar-datos.js).
 * Se registra cuando la página terminó de cargar, para no competir con el mapa.
 */
(function () {
    'use strict';

    // App Android (Capacitor) o web, igual que en js/cargar-datos.js.
    function esAppNativa() {
        var cap = window.Capacitor;
        return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
    }

    function registrar() {
        if (esAppNativa() || !('serviceWorker' in navigator)) return;
        // updateViaCache 'none': el navegador siempre revisa sw.js contra el servidor.
        navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' })
            .catch(function (error) {
                console.warn('No se pudo registrar el service worker (sw.js):', error);
            });
    }

    if (document.readyState === 'complete') {
        registrar();
    } else {
        window.addEventListener('load', registrar);
    }
})();
