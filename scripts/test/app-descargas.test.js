'use strict';

// Pruebas de las descargas del visor (js/descargas.js) sin navegador: cargan los
// scripts en un contexto vm con un DOM mínimo, en el orden de index.html (util.js
// y jsmapa/index.js dan sanitize y la regla de los PDF). En la web se descarga con
// un enlace blob; dentro de la app Android se usa Capacitor (Filesystem + Share).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { punto, coleccion } = require('./ayudantes');

const RAIZ = path.join(__dirname, '..', '..');
const SCRIPTS = ['js/util.js', 'jsmapa/index.js', 'js/descargas.js'];
const CACHE_APP = 'file:///data/user/0/pe.ana.visor/cache/';
const ICONO = '<Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-circle.png</href></Icon>';

// --- DOM mínimo ---------------------------------------------------------------

class Elemento {
    constructor(doc, etiqueta) {
        this.ownerDocument = doc;
        this.tagName = etiqueta.toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.style = {};
    }

    appendChild(hijo) {
        hijo.parentNode = this;
        this.children.push(hijo);
        return hijo;
    }

    removeChild(hijo) {
        this.children = this.children.filter((h) => h !== hijo);
        hijo.parentNode = null;
        return hijo;
    }

    click() {
        this.ownerDocument.clics.push(this);
    }
}

function crearDocumento() {
    const doc = { clics: [] };
    doc.body = new Elemento(doc, 'body');
    doc.createElement = (etiqueta) => new Elemento(doc, etiqueta);
    doc.addEventListener = () => {};
    return doc;
}

function crearUrls() {
    const blobs = new Map();
    return {
        blobs,
        URL: {
            createObjectURL(blob) {
                const url = 'blob:prueba/' + (blobs.size + 1);
                blobs.set(url, blob);
                return url;
            },
            revokeObjectURL() {},
        },
    };
}

// Capacitor de la app: Filesystem.writeFile devuelve la URI del archivo y Share lo comparte.
// `eventos` anota en orden rmdir, write y share. Con compartirEspera, el menú Compartir
// queda abierto hasta cerrarCompartir() (el usuario elige una app o vuelve).
function capacitorFalso({ escrituraFalla = null, compartirFalla = null, rmdirFalla = null, compartirEspera = false } = {}) {
    const cap = { escritos: [], compartidos: [], borrados: [], eventos: [], abiertos: [] };
    cap.isNativePlatform = () => true;
    cap.Plugins = {
        Filesystem: {
            rmdir(opciones) {
                cap.borrados.push(opciones);
                cap.eventos.push('rmdir ' + opciones.path);
                return rmdirFalla ? Promise.reject(rmdirFalla) : Promise.resolve();
            },
            writeFile(opciones) {
                cap.escritos.push(opciones);
                cap.eventos.push('write ' + opciones.path);
                if (escrituraFalla) return Promise.reject(escrituraFalla);
                return Promise.resolve({ uri: CACHE_APP + opciones.path });
            },
        },
        Share: {
            share(opciones) {
                cap.compartidos.push(opciones);
                cap.eventos.push('share ' + String(opciones.files[0]).slice(CACHE_APP.length));
                if (compartirFalla) return Promise.reject(compartirFalla);
                if (compartirEspera) return new Promise((resolver) => { cap.abiertos.push(resolver); });
                return Promise.resolve({ activityType: '' });
            },
        },
    };
    cap.cerrarCompartir = () => cap.abiertos.shift()({ activityType: 'com.google.android.gm' });
    return cap;
}

// window.Datos de js/cargar-datos.js: cargar(nombre) da una Promise con la
// FeatureCollection, nunca rechaza y llena la global de la capa. Si no consigue la
// capa, da una colección vacía y no toca la global.
const GLOBAL_DE = { faja_poligono: 'faja_poligono', faja_hito: 'faja_hito', uso_temporal: 'uso_temporal', rada_fuente: 'rada_por_fuente' };

function datosFalso(s, capas, { falla = false } = {}) {
    const datos = { pedidos: [] };
    datos.cargar = (nombre) => {
        datos.pedidos.push(nombre);
        return Promise.resolve().then(() => {
            if (falla) return { type: 'FeatureCollection', features: [] };
            s[GLOBAL_DE[nombre]] = capas[nombre];
            return capas[nombre];
        });
    };
    datos.cargado = (nombre) => !falla && s[GLOBAL_DE[nombre]] !== undefined;
    return datos;
}

function crearEntorno({ capacitor = null, shpwrite = null, capas = {} } = {}) {
    const doc = crearDocumento();
    const urls = crearUrls();
    const alertas = [];
    const s = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        document: doc,
        alert: (m) => { alertas.push(String(m)); },
        setTimeout: () => 0,
        clearTimeout() {},
        addEventListener() {},
        Blob,
        btoa,
        URL: urls.URL,
        ...capas,
    };
    s.window = s;
    if (capacitor) s.Capacitor = capacitor;
    if (shpwrite) s.shpwrite = shpwrite;
    vm.createContext(s);
    for (const archivo of SCRIPTS) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), s, { filename: archivo });
    }
    return { s, doc, urls, alertas };
}

function poligono(propiedades) {
    return {
        type: 'Feature',
        properties: propiedades,
        geometry: { type: 'Polygon', coordinates: [[[-69, -12], [-69.1, -12], [-69.1, -12.1], [-69, -12]]] },
    };
}

const FAJA = coleccion([poligono({ nombre_faja_marginal: 'Faja 1', numero_resolucion: 'R-1' })]);
const HITOS = coleccion([punto(1, -69.1, -12.5, { hito: 'H1' })]);
const USO = coleccion([poligono({ nombre_o_razon_social: 'Usuario 1', numero_resolucion: 'R-2' })]);
const RADA = coleccion([punto(1, -69.2, -12.6, { uso: 'MINERO', usuario: 'Ana' })]);
const AVISO_GEOJSON = 'No se pudo generar el SHP. Se descargó como GeoJSON.\n\n' +
    'Para convertir a SHP, usa QGIS: Capa → Importar → Guardar como → Shapefile';

// Una sección CDATA termina en el primer "]]>", como en un lector XML.
const SECCION = /<!\[CDATA\[((?:(?!\]\]>)[\s\S])*)\]\]>/g;

// Texto de cada <etiqueta> formada solo por secciones CDATA, ya unido.
function valoresCdata(kml, etiqueta) {
    const re = new RegExp(`<${etiqueta}>((?:<!\\[CDATA\\[(?:(?!\\]\\]>)[\\s\\S])*\\]\\]>)+)</${etiqueta}>`, 'g');
    return [...kml.matchAll(re)].map((m) => [...m[1].matchAll(SECCION)].map((s) => s[1]).join(''));
}

function contar(texto, buscado) {
    return texto.split(buscado).length - 1;
}

const esperar = () => new Promise((resolver) => setImmediate(resolver));

async function hasta(condicion) {
    for (let i = 0; i < 50 && !condicion(); i++) await esperar();
}

// --- KML -----------------------------------------------------------------------------

test('KML: un "]]>" en los datos no corta el CDATA ni agrega marcas', () => {
    const e = crearEntorno();
    const trampa = 'A ]]></name></Placemark><Placemark><name>falso';

    const kml = e.s.geojsonToKML(coleccion([poligono({ nombre_o_razon_social: trampa, numero_resolucion: 'R-1 ]]> 2' })]), 'Uso_Temporal', 'uso');
    const marcado = kml.replace(SECCION, '');
    assert.equal(contar(marcado, '<Placemark>'), 2, 'el polígono y su etiqueta, nada más');
    assert.equal(contar(marcado, ']]>'), 0);
    assert.deepEqual(valoresCdata(kml, 'name'), [trampa, 'R-1 ]]> 2']);
    assert.ok(valoresCdata(kml, 'description')[0].includes('nombre_o_razon_social: ' + trampa));

    const rada = e.s.geojsonToKMLRADA(coleccion([punto(1, -69.1, -12.5, { uso: 'x]]>y', usuario: trampa })]));
    assert.equal(contar(rada.replace(SECCION, ''), '<Placemark>'), 1);
    assert.deepEqual(valoresCdata(rada, 'name'), ['X]]>Y']);
    assert.ok(valoresCdata(rada, 'description')[0].includes('usuario: ' + trampa));
});

test('KML RADA: el PDF se enlaza con la regla de los popups; un nombre no válido va como texto', () => {
    const e = crearEntorno();
    const kml = e.s.geojsonToKMLRADA(coleccion([
        punto(1, -69.1, -12.5, { uso: 'MINERO', usuario: 'Ana', archivo: '59-RA-0013-2021-02.pdf' }),
        punto(2, -69.2, -12.6, { uso: 'MINERO', usuario: 'Luis', archivo: '59-RA-0232-2004-02' }),
        punto(3, -69.3, -12.7, { uso: 'MINERO', usuario: 'Eva', archivo: 'RD N° 0342-2018-ANA' }),
        punto(4, -69.4, -12.8, { uso: 'MINERO', usuario: 'Leo', archivo: 'x" onclick="alert(1)' }),
    ]));
    const descripciones = valoresCdata(kml, 'description');
    const enlaces = descripciones.map((d) => {
        const m = d.match(/<a href="([^"]*)">📄 Ver PDF<\/a>$/);
        return m && m[1];
    });
    assert.deepEqual(enlaces, [
        'https://filedarh.ana.gob.pe/dir_rada/59/59-RA-0013-2021-02.pdf',
        'https://filedarh.ana.gob.pe/dir_rada/59/59-RA-0232-2004-02.pdf',
        'https://filedarh.ana.gob.pe/dir_rada/RD%20N%C2%B0%200342/RD%20N%C2%B0%200342-2018-ANA.pdf',
        null,
    ]);
    assert.ok(descripciones[3].endsWith('\nArchivo: x&quot; onclick=&quot;alert(1)'));
    assert.ok(!descripciones[3].includes('<a '), 'sin enlace');
});

test('KML: los íconos se piden por https', () => {
    const e = crearEntorno();
    const hitos = e.s.geojsonToKML(coleccion([punto(1, -69.1, -12.5, { hito: 'H1' })]), 'Hitos_Faja', 'hito');
    const rada = e.s.geojsonToKMLRADA(coleccion([punto(1, -69.1, -12.5, { uso: 'MINERO' })]));
    for (const kml of [hitos, rada]) {
        assert.ok(kml.includes(ICONO));
        assert.ok(!kml.includes('http://maps.google.com'));
    }
});

test('KML: el namespace sigue siendo exactamente http://www.opengis.net/kml/2.2 (como antes)', () => {
    const e = crearEntorno();
    const cabecera = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n';
    const faja = e.s.geojsonToKML(FAJA, 'Faja_Marginal', 'faja');
    const rada = e.s.geojsonToKMLRADA(coleccion([punto(1, -69.1, -12.5, { uso: 'MINERO' })]));
    for (const kml of [faja, rada]) {
        assert.ok(kml.startsWith(cabecera));
        assert.equal(contar(kml, 'xmlns='), 1);
    }
});

// --- Descargas -----------------------------------------------------------------------

test('Descargas web: el KML se descarga con un enlace blob (como antes)', async () => {
    const e = crearEntorno({ capas: { faja_poligono: FAJA } });
    e.s.descargarCapa('faja');
    const enlaces = e.doc.clics.filter((el) => el.tagName === 'A');
    assert.equal(enlaces.length, 1);
    assert.match(enlaces[0].download, /^Faja_Marginal_\d+\.kml$/);
    const blob = e.urls.blobs.get(enlaces[0].href);
    assert.equal(blob.type, 'application/vnd.google-earth.kml+xml');
    assert.match(await blob.text(), /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<kml xmlns="http:\/\/www\.opengis\.net\/kml\/2\.2">/);
    assert.deepEqual(e.alertas, []);
});

test('Descargas web: el SHP sale como .zip con el enlace blob (como antes)', async () => {
    const zip = new Blob([Uint8Array.from([80, 75, 3, 4, 0, 255])], { type: 'application/zip' });
    const e = crearEntorno({ shpwrite: { zip: () => Promise.resolve(zip) }, capas: { faja_poligono: FAJA } });
    e.s.descargarCapaShp('faja');
    await hasta(() => e.doc.clics.length > 0);
    const enlaces = e.doc.clics.filter((el) => el.tagName === 'A');
    assert.equal(enlaces.length, 1);
    assert.match(enlaces[0].download, /^PoligonoFajaMarginal_\d+\.zip$/);
    assert.equal(e.urls.blobs.get(enlaces[0].href), zip);
    assert.deepEqual(e.alertas, []);
});

test('Descargas en la app: el KML se guarda en la caché y se abre Compartir', async () => {
    const cap = capacitorFalso();
    const e = crearEntorno({ capacitor: cap, capas: { faja_poligono: FAJA } });
    e.s.descargarCapa('faja');
    await hasta(() => cap.compartidos.length > 0);

    assert.equal(cap.escritos.length, 1);
    const escrito = cap.escritos[0];
    assert.match(escrito.path, /^compartir\/Faja_Marginal_\d+\.kml$/);
    assert.equal(escrito.directory, 'CACHE');
    assert.equal(escrito.encoding, 'utf8');
    assert.equal(escrito.recursive, true);
    assert.match(escrito.data, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<kml /);
    assert.equal(cap.compartidos.length, 1);
    assert.deepEqual(Array.from(cap.compartidos[0].files), [CACHE_APP + escrito.path]);
    assert.equal(e.doc.clics.length, 0, 'en la app no se usa el enlace blob');
    assert.equal(e.urls.blobs.size, 0);
    assert.deepEqual(e.alertas, []);
});

test('Descargas en la app: el SHP (.zip binario) se guarda en base64 y se comparte', async () => {
    const bytes = Uint8Array.from([80, 75, 3, 4, 0, 255, 128, 10]);
    const cap = capacitorFalso();
    const e = crearEntorno({
        capacitor: cap,
        shpwrite: { zip: () => Promise.resolve(new Blob([bytes], { type: 'application/zip' })) },
        capas: { faja_poligono: FAJA },
    });
    e.s.descargarCapaShp('faja');
    await hasta(() => cap.compartidos.length > 0);

    assert.equal(cap.escritos.length, 1);
    const escrito = cap.escritos[0];
    assert.match(escrito.path, /^compartir\/PoligonoFajaMarginal_\d+\.zip$/);
    assert.equal(escrito.directory, 'CACHE');
    assert.equal(escrito.encoding, undefined, 'sin encoding, Filesystem espera base64');
    assert.deepEqual([...Buffer.from(escrito.data, 'base64')], [...bytes]);
    assert.deepEqual(Array.from(cap.compartidos[0].files), [CACHE_APP + escrito.path]);
    assert.equal(e.doc.clics.length, 0);
    assert.deepEqual(e.alertas, []);
});

test('Descargas en la app: cerrar Compartir no es un error; si no se puede guardar, se avisa', async () => {
    const cancelado = capacitorFalso({ compartirFalla: new Error('Share canceled') });
    const e1 = crearEntorno({ capacitor: cancelado, capas: { faja_poligono: FAJA } });
    e1.s.descargarCapa('faja');
    await hasta(() => cancelado.compartidos.length > 0);
    await esperar();
    assert.deepEqual(e1.alertas, []);

    const sinEspacio = capacitorFalso({ escrituraFalla: new Error('No space left on device') });
    const e2 = crearEntorno({ capacitor: sinEspacio, capas: { faja_poligono: FAJA } });
    e2.s.descargarCapa('faja');
    await hasta(() => e2.alertas.length > 0);
    assert.equal(e2.alertas.length, 1);
    assert.match(e2.alertas[0], /^No se pudo guardar el archivo Faja_Marginal_\d+\.kml\.\nNo space left on device$/);
    assert.equal(sinEspacio.compartidos.length, 0);
    assert.equal(e2.doc.clics.length, 0);
});

// --- GeoJSON de respaldo del SHP -------------------------------------------------------

test('Descargas web: si no se puede generar el SHP, baja el GeoJSON con el enlace blob y avisa (como antes)', async () => {
    const e = crearEntorno({ capas: { faja_poligono: FAJA } });
    e.s.descargarCapaShp('faja');
    await hasta(() => e.alertas.length > 0);
    const enlaces = e.doc.clics.filter((el) => el.tagName === 'A');
    assert.equal(enlaces.length, 1);
    assert.match(enlaces[0].download, /^PoligonoFajaMarginal_\d+\.geojson$/);
    const blob = e.urls.blobs.get(enlaces[0].href);
    assert.equal(blob.type, 'application/json');
    assert.equal(await blob.text(), JSON.stringify(FAJA, null, 2));
    assert.deepEqual(e.alertas, [AVISO_GEOJSON]);
});

test('Descargas en la app: el aviso del GeoJSON sale después de guardar y compartir, no antes', async () => {
    const cap = capacitorFalso({ compartirEspera: true });
    const e = crearEntorno({ capacitor: cap, capas: { faja_poligono: FAJA } });
    e.s.descargarCapaShp('faja');
    await hasta(() => cap.compartidos.length > 0);
    await esperar();
    assert.match(cap.escritos[0].path, /^compartir\/PoligonoFajaMarginal_\d+\.geojson$/);
    assert.deepEqual(e.alertas, [], 'con el menú Compartir abierto todavía no hay aviso');

    cap.cerrarCompartir();
    await hasta(() => e.alertas.length > 0);
    assert.deepEqual(e.alertas, [AVISO_GEOJSON]);
});

test('Descargas en la app: si el GeoJSON no se pudo guardar, solo se avisa eso', async () => {
    const cap = capacitorFalso({ escrituraFalla: new Error('No space left on device') });
    const e = crearEntorno({ capacitor: cap, capas: { faja_poligono: FAJA } });
    e.s.descargarCapaShp('faja');
    await hasta(() => e.alertas.length > 0);
    await esperar();
    assert.equal(e.alertas.length, 1, e.alertas.join(' | '));
    assert.match(e.alertas[0], /^No se pudo guardar el archivo PoligonoFajaMarginal_\d+\.geojson\.\nNo space left on device$/);
    assert.equal(cap.compartidos.length, 0);
});

// --- Carpeta compartir/ ----------------------------------------------------------------

test('Descargas en la app: antes de cada archivo se vacía compartir/ y los archivos se comparten de a uno', async () => {
    const cap = capacitorFalso({ compartirEspera: true });
    const e = crearEntorno({ capacitor: cap, capas: { faja_poligono: FAJA, faja_hito: HITOS } });
    e.s.descargarCapa('faja');
    e.s.descargarCapa('hito'); // segundo toque con el menú Compartir del primero todavía abierto
    await hasta(() => cap.compartidos.length > 0);
    await esperar();
    const pasos = () => cap.eventos.map((ev) => ev.replace(/_\d+\./, '_N.'));
    assert.deepEqual(pasos(), ['rmdir compartir', 'write compartir/Faja_Marginal_N.kml', 'share compartir/Faja_Marginal_N.kml']);
    assert.deepEqual({ ...cap.borrados[0] }, { path: 'compartir', directory: 'CACHE', recursive: true });

    cap.cerrarCompartir();
    await hasta(() => cap.compartidos.length > 1);
    assert.deepEqual(pasos(), [
        'rmdir compartir', 'write compartir/Faja_Marginal_N.kml', 'share compartir/Faja_Marginal_N.kml',
        'rmdir compartir', 'write compartir/Hitos_Faja_N.kml', 'share compartir/Hitos_Faja_N.kml',
    ]);
    cap.cerrarCompartir();
    await esperar();
    assert.deepEqual(e.alertas, []);
});

test('Descargas en la app: si compartir/ todavía no existe, el archivo igual se guarda y se comparte', async () => {
    const noExiste = new Error("'rmdir' failed because file at '/data/user/0/pe.ana.visor/cache/compartir' does not exist.");
    const cap = capacitorFalso({ rmdirFalla: noExiste });
    const e = crearEntorno({ capacitor: cap, capas: { faja_poligono: FAJA } });
    e.s.descargarCapa('faja');
    await hasta(() => cap.compartidos.length > 0);
    await esperar();
    assert.equal(cap.borrados.length, 1);
    assert.equal(cap.escritos.length, 1);
    assert.equal(cap.compartidos.length, 1);
    assert.deepEqual(e.alertas, []);
});

// --- Capas que todavía no se cargaron (window.Datos) ----------------------------------

test('Descargas: una capa que todavía no se cargó se pide a Datos.cargar y después se descarga', async () => {
    const capas = { faja_poligono: FAJA, faja_hito: HITOS, uso_temporal: USO, rada_fuente: RADA };
    const casos = [
        ['descargarCapa', 'faja', 'faja_poligono', /^Faja_Marginal_\d+\.kml$/],
        ['descargarCapa', 'hito', 'faja_hito', /^Hitos_Faja_\d+\.kml$/],
        ['descargarCapa', 'uso', 'uso_temporal', /^Uso_Temporal_\d+\.kml$/],
        ['descargarCapa', 'rada', 'rada_fuente', /^RADA_Fuente_\d+\.kml$/],
        ['descargarCapaShp', 'faja', 'faja_poligono', /^PoligonoFajaMarginal_\d+\.zip$/],
        ['descargarCapaShp', 'hito', 'faja_hito', /^HitosFajaMarginal_\d+\.zip$/],
        ['descargarCapaShp', 'uso', 'uso_temporal', /^AUT_\d+\.zip$/],
        ['descargarCapaShp', 'rada', 'rada_fuente', /^RADA_\d+\.zip$/],
    ];
    for (const [funcion, capa, nombre, archivo] of casos) {
        const zipeados = [];
        const zip = new Blob([Uint8Array.from([80, 75, 3, 4])], { type: 'application/zip' });
        const e = crearEntorno({ shpwrite: { zip: (geojson) => { zipeados.push(geojson); return Promise.resolve(zip); } } });
        e.s.Datos = datosFalso(e.s, capas);
        e.s[funcion](capa);
        await hasta(() => e.doc.clics.length > 0 || e.alertas.length > 0);

        const caso = `${funcion}('${capa}')`;
        assert.deepEqual(e.s.Datos.pedidos, [nombre], caso);
        assert.deepEqual(e.alertas, [], caso);
        const enlaces = e.doc.clics.filter((el) => el.tagName === 'A');
        assert.equal(enlaces.length, 1, caso);
        assert.match(enlaces[0].download, archivo, caso);
        if (funcion === 'descargarCapaShp') {
            assert.equal(zipeados[0], capas[nombre], caso + ': el SHP sale de la capa cargada');
        } else {
            const kml = await e.urls.blobs.get(enlaces[0].href).text();
            assert.equal(contar(kml, '<Placemark>') > 0, true, caso + ': el KML trae la capa cargada');
        }
    }
});

test('Descargas: si Datos.cargar no consigue la capa, se avisa "No hay datos para descargar" como antes', async () => {
    for (const funcion of ['descargarCapa', 'descargarCapaShp']) {
        const e = crearEntorno({ shpwrite: { zip: () => Promise.resolve(new Blob([])) } });
        e.s.Datos = datosFalso(e.s, {}, { falla: true });
        e.s[funcion]('uso');
        await hasta(() => e.alertas.length > 0);
        assert.deepEqual(e.s.Datos.pedidos, ['uso_temporal'], funcion);
        assert.deepEqual(e.alertas, ['No hay datos para descargar'], funcion);
        assert.equal(e.doc.clics.length, 0, funcion);
    }
});

test('Descargas: una capa que ya estaba cargada se sigue descargando igual (como antes)', async () => {
    const e = crearEntorno({ capas: { faja_poligono: FAJA } });
    e.s.Datos = datosFalso(e.s, { faja_poligono: FAJA });
    e.s.descargarCapa('faja');
    await hasta(() => e.doc.clics.length > 0);
    const enlaces = e.doc.clics.filter((el) => el.tagName === 'A');
    assert.equal(enlaces.length, 1);
    assert.match(enlaces[0].download, /^Faja_Marginal_\d+\.kml$/);
    assert.equal(await e.urls.blobs.get(enlaces[0].href).text(), e.s.geojsonToKML(FAJA, 'Faja_Marginal', 'faja'));
    assert.deepEqual(e.alertas, []);
});
