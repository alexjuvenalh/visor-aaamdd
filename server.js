const express = require('express');
const compression = require('compression');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;
// Solo escucha en esta máquina: es un servidor local y no debe quedar abierto a la red.
const host = '127.0.0.1';

// Solo se publican los archivos del visor. El resto del repositorio (android/,
// scripts/, .git, node_modules, aaamdd/, odd/, www/, ...) responde 404.
// manifest.webmanifest y sw.js son de la web instalable (PWA); privacidad.html, la política de privacidad.
const ARCHIVOS_PUBLICOS = ['/', '/index.html', '/instalar.html', '/privacidad.html', '/manifest.webmanifest', '/sw.js'];
const SERVICE_WORKER = path.join(__dirname, 'sw.js');
const CARPETAS_PUBLICAS = ['css', 'js', 'jsmapa', 'leaflet', 'visor', 'imagenes', 'SVG', 'apk'];
// Llaves (.keystore, .jks) y archivos .properties nunca se sirven, aunque estén en una carpeta pública.
const ARCHIVOS_PRIVADOS = /\.(keystore|jks|properties)$/i;

// Gzip/Brotli compression — reduce GeoJSON de 32 MB a ~4 MB
app.use(compression({
    level: 6,           // balance velocidad/compresión
    threshold: 1024,    // comprimir todo > 1 KB
    filter: function(req, res) {
        // Forzar compresión incluso en JSON grandes
        return compression.filter(req, res);
    }
}));

// Log all requests
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
    next();
});

// Cache: 1 hora para estáticos, fuerza revalidación
const cacheOpts = {
    maxAge: '1h',
    etag: true,
    lastModified: true,
    dotfiles: 'ignore',  // nunca servir ocultos (.git, .env, ...), tampoco dentro de carpetas
    setHeaders: function(res, filePath) {
        // GeoJSON: cache más agresivo (cambian poco)
        if (filePath.endsWith('.json')) {
            res.setHeader('Cache-Control', 'public, max-age=3600');
        }
        // Manifiesto de la PWA con su tipo propio.
        if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=UTF-8');
        }
        // El service worker, sin caché: el navegador siempre ve si hay uno nuevo.
        if (filePath.toLowerCase() === SERVICE_WORKER.toLowerCase()) {
            res.setHeader('Content-Type', 'text/javascript; charset=UTF-8');
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
};

// Rechaza llaves y .properties, rutas con ":" (en Windows, "archivo::$DATA" abre el mismo archivo)
// y rutas con "~" en cualquier tramo (en Windows, el nombre corto 8.3 "ZZ-PRO~1.PRO" abre
// "zz-prueba.properties" sin que la ruta termine en .properties).
app.use((req, res, next) => {
    let ruta;
    try {
        ruta = decodeURIComponent(req.path);
    } catch (err) {
        return res.sendStatus(400);
    }
    if (ruta.includes(':') || ruta.includes('~') || ARCHIVOS_PRIVADOS.test(ruta)) {
        return res.sendStatus(404);
    }
    next();
});

// Serve static files: solo los ARCHIVOS_PUBLICOS de la raíz y las carpetas públicas
app.get(ARCHIVOS_PUBLICOS, express.static(__dirname, cacheOpts));
for (const carpeta of CARPETAS_PUBLICAS) {
    app.use('/' + carpeta, express.static(path.join(__dirname, carpeta), cacheOpts));
}

const server = app.listen(port, host, () => {
    const { address, port: puerto } = server.address();
    console.log(`Visor Hídrico MDD - http://${address}:${puerto}`);
    console.log('Compresión gzip activa | Cache 1h |:', __dirname);
});
