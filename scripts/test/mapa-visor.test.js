'use strict';

// Pruebas del mapa del visor sin navegador (Fase 2B). Cargan js/util.js,
// js/iconos-rada.js, js/search.js y jsmapa/index.js en un contexto vm con un
// Leaflet y un DOM falsos (lo justo para el visor) y disparan 'load' como la página.
//
// window.Datos es falso y sigue el contrato de js/cargar-datos.js: cargar(nombre)
// devuelve la misma promesa (memorizada) de una FeatureCollection y nunca falla; si
// la carga falla da una colección vacía, cargado(nombre) queda en false, las
// globales no cambian y la próxima llamada reintenta. Sin window.Datos (cargador
// viejo) el mapa espera 'datos-cargados' y usa AppState.data, como antes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const CONSULTA_CELULAR = '(max-width: 480px), (max-height: 500px) and (pointer: coarse)';
const ANA = 'https://www.ana.gob.pe/sites/default/files/normatividad/files/';
const FILEDARH = 'https://filedarh.ana.gob.pe/dir_rada/';
const SNIRH = 'https://snirh.ana.gob.pe/MIDARH/output/Resolucion/';
const PRINCIPALES = ['faja_poligono', 'faja_hito', 'uso_temporal', 'rada_fuente'];
const VARIABLE = { faja_poligono: 'faja_poligono', faja_hito: 'faja_hito', uso_temporal: 'uso_temporal', rada_fuente: 'rada_por_fuente' };

// --- DOM mínimo ---------------------------------------------------------------
// Elementos con atributos, clases, estilo, hijos y eventos (captura y burbujeo
// hasta document). innerHTML arma los hijos a partir de HTML simple, como el del visor.

const ETIQUETAS_VACIAS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link']);
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decodificar = (texto) => texto.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENTIDADES[e]);

function crearEstilo() {
    const estilo = {};
    Object.defineProperty(estilo, 'cssText', {
        enumerable: false,
        get: () => Object.keys(estilo).map((k) => `${k}:${estilo[k]}`).join(';'),
        set: (css) => {
            for (const k of Object.keys(estilo)) delete estilo[k];
            for (const declaracion of String(css).split(';')) {
                const i = declaracion.indexOf(':');
                if (i > 0) estilo[declaracion.slice(0, i).trim().replace(/-([a-z])/g, (_, l) => l.toUpperCase())] = declaracion.slice(i + 1).trim();
            }
        },
    });
    return estilo;
}

class Elemento {
    constructor(doc, etiqueta) {
        this.ownerDocument = doc;
        this.tagName = etiqueta.toUpperCase();
        this.atributos = {};
        this.children = [];
        this.parentNode = null;
        this.oyentes = [];
        this.texto = '';
        this.html = '';
        this.checked = false;
        this.disabled = false;
        this.value = '';
        this.style = crearEstilo();
        this.classList = {
            contains: (c) => this.clases().includes(c),
            add: (...cs) => { this.className = [...new Set([...this.clases(), ...cs])].join(' '); },
            remove: (...cs) => { this.className = this.clases().filter((c) => !cs.includes(c)).join(' '); },
            toggle: (c, forzar) => {
                const poner = forzar === undefined ? !this.clases().includes(c) : Boolean(forzar);
                if (poner) this.classList.add(c);
                else this.classList.remove(c);
                return poner;
            },
        };
    }

    clases() { return (this.atributos.class || '').split(/\s+/).filter(Boolean); }
    get id() { return this.atributos.id || ''; }
    set id(v) { this.atributos.id = String(v); }
    get className() { return this.atributos.class || ''; }
    set className(v) { this.atributos.class = String(v); }
    get type() { return this.atributos.type || (this.tagName === 'BUTTON' ? 'submit' : ''); }
    set type(v) { this.atributos.type = String(v); }
    get title() { return this.atributos.title || ''; }
    set title(v) { this.atributos.title = String(v); }
    get textContent() { return this.texto + this.children.map((h) => h.textContent).join(''); }
    set textContent(v) { this.soltarHijos(); this.html = ''; this.texto = String(v); }
    get innerHTML() { return this.html; }
    set innerHTML(v) { this.soltarHijos(); this.texto = ''; this.html = String(v); analizarHtml(this, this.html); }

    soltarHijos() {
        for (const h of this.children) h.parentNode = null;
        this.children = [];
    }

    setAttribute(nombre, valor) { this.atributos[nombre] = String(valor); }
    getAttribute(nombre) { return nombre in this.atributos ? this.atributos[nombre] : null; }
    hasAttribute(nombre) { return nombre in this.atributos; }
    removeAttribute(nombre) { delete this.atributos[nombre]; }

    appendChild(hijo) {
        if (hijo.parentNode) hijo.parentNode.removeChild(hijo);
        hijo.parentNode = this;
        this.children.push(hijo);
        return hijo;
    }

    removeChild(hijo) {
        this.children = this.children.filter((h) => h !== hijo);
        hijo.parentNode = null;
        return hijo;
    }

    remove() { if (this.parentNode) this.parentNode.removeChild(this); }

    contains(nodo) {
        for (let n = nodo; n; n = n.parentNode) if (n === this) return true;
        return false;
    }

    closest(selector) {
        for (let n = this; n && n.tagName !== '#DOCUMENT'; n = n.parentNode) if (coincide(n, selector)) return n;
        return null;
    }

    descendientes() { return this.children.flatMap((h) => [h, ...h.descendientes()]); }
    querySelectorAll(selector) { return this.descendientes().filter((n) => coincide(n, selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() {}
    blur() {}

    addEventListener(tipo, fn, opciones) {
        this.oyentes.push({ tipo, fn, captura: opciones === true || Boolean(opciones && opciones.capture) });
    }

    removeEventListener(tipo, fn) {
        this.oyentes = this.oyentes.filter((o) => o.tipo !== tipo || o.fn !== fn);
    }

    // Captura desde document hasta el padre, el objetivo y burbujeo de vuelta.
    dispatchEvent(evento) {
        let detenido = false;
        evento.target = this;
        evento.stopPropagation = () => { detenido = true; };
        evento.preventDefault = () => { evento.defaultPrevented = true; };
        const ancestros = [];
        for (let n = this.parentNode; n; n = n.parentNode) ancestros.unshift(n);
        const llamar = (nodo, fase) => {
            for (const o of nodo.oyentes.slice()) {
                if (o.tipo !== evento.type || (fase === 'captura' && !o.captura) || (fase === 'burbuja' && o.captura)) continue;
                evento.currentTarget = nodo;
                o.fn.call(nodo, evento);
            }
        };
        for (const n of ancestros) if (!detenido) llamar(n, 'captura');
        if (!detenido) llamar(this, 'objetivo');
        for (const n of ancestros.reverse()) if (!detenido) llamar(n, 'burbuja');
        return !evento.defaultPrevented;
    }

    // Como el navegador: una casilla cambia antes del 'click' y avisa 'change' después.
    click() {
        if (this.disabled) return;
        const casilla = this.tagName === 'INPUT' && this.type === 'checkbox';
        if (casilla) this.checked = !this.checked;
        this.dispatchEvent({ type: 'click' });
        if (casilla) this.dispatchEvent({ type: 'change' });
    }
}

// Selectores simples: etiqueta, #id, .clase y [atributo] o [atributo="valor"], separados por comas.
function coincide(el, selector) {
    return selector.split(',').some((parte) => {
        const m = /^([a-zA-Z0-9]*)((?:[#.][\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)$/.exec(parte.trim());
        if (!m) throw new Error(`Selector no soportado en la prueba: ${parte}`);
        if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
        for (const p of m[2].match(/[#.][\w-]+/g) || []) {
            if (p[0] === '#' && el.id !== p.slice(1)) return false;
            if (p[0] === '.' && !el.clases().includes(p.slice(1))) return false;
        }
        for (const a of m[3].match(/\[[^\]]+\]/g) || []) {
            const [, nombre, valor] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(a);
            if (!(nombre in el.atributos) || (valor !== undefined && el.atributos[nombre] !== valor)) return false;
        }
        return true;
    });
}

function analizarHtml(raiz, html) {
    const pila = [raiz];
    const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
    for (const m of html.matchAll(re)) {
        const actual = pila[pila.length - 1];
        if (m[1]) {
            const i = pila.map((e) => e.tagName).lastIndexOf(m[1].toUpperCase());
            if (i > 0) pila.length = i;
        } else if (m[2]) {
            const el = raiz.ownerDocument.createElement(m[2]);
            for (const a of (m[3] || '').matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
                el.atributos[a[1].toLowerCase()] = decodificar(a[2] ?? a[3] ?? a[4] ?? '');
            }
            if ('style' in el.atributos) el.style.cssText = el.atributos.style;
            if ('checked' in el.atributos) el.checked = true;
            actual.appendChild(el);
            if (!m[4] && !ETIQUETAS_VACIAS.has(m[2].toLowerCase())) pila.push(el);
        } else if (m[5]) {
            actual.texto += decodificar(m[5]);
        }
    }
}

function crearDocumento(html) {
    const doc = new Elemento(null, '#document');
    doc.ownerDocument = doc;
    doc.readyState = 'complete';
    doc.createElement = (etiqueta) => new Elemento(doc, etiqueta);
    doc.getElementById = (id) => doc.descendientes().find((n) => n.id === id) || null;
    doc.body = doc.appendChild(doc.createElement('body'));
    doc.documentElement = doc.body;
    analizarHtml(doc.body, html);
    return doc;
}

// Lo que importa de index.html. El panel arranca abierto para ver si se cierra.
const PAGINA = `
<main class="container">
  <div id="controls" class="controls-expanded">
    <button type="button" id="controls-header" aria-expanded="true"><span id="title-text">Controles</span></button>
    <div id="controls-body">
      <div class="capa-item"><label><input type="checkbox" id="chkFaja"> Faja Marginal</label></div>
      <div class="capa-item"><label><input type="checkbox" id="chkHito"> Hitos Faja</label></div>
      <div class="capa-item"><label><input type="checkbox" id="chkAut"> Uso Temporal</label></div>
      <div class="capa-item"><label><input type="checkbox" id="chkRadaFuente"> RADA Fuente</label></div>
      <div id="search-box"><input type="text" id="buscar-input"><button id="btn-buscar">🔍</button></div>
      <div id="coords-box"><input type="number" id="coord-x"><input type="number" id="coord-y"><button id="btn-ir-coordenada">🎯 Ir</button></div>
      <div id="medir-box"><button id="btn-medir">📏<br>Medir</button></div>
    </div>
  </div>
  <div id="map"></div>
</main>`;

// --- Leaflet falso --------------------------------------------------------------
// Lo que usa el visor. Anota en `reg` lo que se crea y lo que pasa en el mapa.

function limitesDe(numeros) {
    const xs = numeros.filter((_, i) => i % 2 === 0);
    const ys = numeros.filter((_, i) => i % 2 === 1);
    if (!xs.length) return { isValid: () => false };
    return { oeste: Math.min(...xs), sur: Math.min(...ys), este: Math.max(...xs), norte: Math.max(...ys), isValid: () => true };
}

const caja = (l) => ({ oeste: l.oeste, sur: l.sur, este: l.este, norte: l.norte });
const htmlDelPopup = (capa) => (typeof capa.popup === 'function' ? capa.popup(capa) : capa.popup);

function crearLeaflet(doc, reg) {
    class Evented {
        constructor() { this.oyentesL = {}; }
        on(tipos, fn) {
            if (typeof tipos === 'object') {
                for (const t of Object.keys(tipos)) this.on(t, tipos[t]);
                return this;
            }
            for (const t of tipos.split(/\s+/)) (this.oyentesL[t] = this.oyentesL[t] || []).push({ fn, unaVez: false });
            return this;
        }
        once(tipo, fn) { (this.oyentesL[tipo] = this.oyentesL[tipo] || []).push({ fn, unaVez: true }); return this; }
        off(tipo, fn) {
            if (this.oyentesL[tipo]) this.oyentesL[tipo] = this.oyentesL[tipo].filter((o) => o.fn !== fn);
            return this;
        }
        fire(tipo, datos = {}) {
            const lista = this.oyentesL[tipo] || [];
            this.oyentesL[tipo] = lista.filter((o) => !o.unaVez);
            for (const o of lista) o.fn.call(this, { type: tipo, target: this, ...datos });
            return this;
        }
    }

    class Capa extends Evented {
        constructor(opciones) { super(); this.options = { ...(opciones || {}) }; this._map = null; }
        addTo(mapa) { mapa.addLayer(this); return this; }
        remove() { if (this._map) this._map.removeLayer(this); return this; }
        onAdd() {}
        onRemove() {}
        bindPopup(contenido) { this.popup = contenido; return this; }
        getPopup() { return this.popup ? { _source: this } : null; }
        bindTooltip(contenido, opciones) { this.tooltip = { contenido, opciones }; return this; }
        openPopup() { reg.eventos.push(['openPopup', this, htmlDelPopup(this)]); return this; }
    }

    class Marcador extends Capa {
        constructor(latlng, opciones) { super(opciones); this.latlng = latlng; }
        getLatLng() { return this.latlng; }
    }

    class Trazo extends Capa {
        constructor(coordenadas, opciones) { super(opciones); this.coordenadas = coordenadas; }
        getBounds() { return limitesDe(this.coordenadas.flat(Infinity)); }
    }

    class Grupo extends Capa {
        constructor(opciones) { super(opciones); this.hijas = []; }
        addLayer(capa) { this.hijas.push(capa); if (this._map) this._map.addLayer(capa); return this; }
        eachLayer(fn, ctx) { for (const h of this.hijas.slice()) fn.call(ctx, h); return this; }
        getLayers() { return this.hijas.slice(); }
        onAdd(mapa) { for (const h of this.hijas) mapa.addLayer(h); }
        onRemove(mapa) { for (const h of this.hijas) mapa.removeLayer(h); }
        getBounds() {
            const numeros = [];
            for (const h of this.hijas) {
                if (h.getBounds) {
                    const b = h.getBounds();
                    if (b.isValid()) numeros.push(b.oeste, b.sur, b.este, b.norte);
                } else if (h.getLatLng) {
                    numeros.push(h.getLatLng().lng, h.getLatLng().lat);
                }
            }
            return limitesDe(numeros);
        }
    }

    class GeoJSON extends Grupo {
        constructor(datos, opciones = {}) {
            super(opciones);
            this.datos = datos;
            reg.geojson.push(this);
            for (const f of datos.type === 'FeatureCollection' ? datos.features : [datos]) {
                const g = f.geometry;
                let capa;
                if (g.type === 'Point') {
                    const latlng = { lat: g.coordinates[1], lng: g.coordinates[0] };
                    capa = opciones.pointToLayer ? opciones.pointToLayer(f, latlng) : new Marcador(latlng);
                } else {
                    capa = new Trazo(g.coordinates, typeof opciones.style === 'function' ? opciones.style(f) : opciones.style);
                }
                capa.feature = f;
                if (opciones.onEachFeature) opciones.onEachFeature(f, capa);
                this.addLayer(capa);
            }
        }
    }

    // Como markercluster 1.1: al agregarse al mapa agrupa sus marcadores (con
    // chunkedLoading, en tandas), llama a chunkProgress(hechos, total) al terminar
    // cada tanda y después sigue usando el mapa. Quitarlo a medias lo rompe.
    class Cluster extends Capa {
        constructor(opciones) {
            super(opciones);
            this.marcadores = [];
            this.agrupados = false;
            this.agrupando = false;
            reg.clusters.push(this);
        }
        addLayer(capa) {
            for (const m of capa.getLayers ? capa.getLayers() : [capa]) this.marcadores.push(m);
            return this;
        }
        eachLayer(fn, ctx) { for (const m of this.marcadores.slice()) fn.call(ctx, m); return this; }
        getLayers() { return this.marcadores.slice(); }
        onAdd() {
            const total = this.agrupados ? 0 : this.marcadores.length;
            this.agrupados = true;
            this.agrupando = true;
            const terminar = () => {
                if (!this._map) {
                    reg.fallasCluster.push('siguió agrupando sin mapa');
                    return;
                }
                if (this.options.chunkProgress) this.options.chunkProgress(total, total, 1);
                if (!this._map) reg.fallasCluster.push('quitado del mapa dentro de chunkProgress');
                this.agrupando = false;
            };
            if (reg.tandasManuales) reg.tandas.push(terminar);
            else terminar();
        }
        onRemove() { if (this.agrupando) reg.fallasCluster.push('quitado del mapa mientras agrupaba'); }
        // markercluster 1.1 sabe si el marcador ya se ve por su _icon: con círculos (sin
        // ícono, como los hitos) nunca llama a `listo`.
        zoomToShowLayer(marcador, listo) {
            if (this.agrupando || !this.marcadores.includes(marcador)) reg.fallasCluster.push('zoomToShowLayer sin el marcador agrupado');
            reg.eventos.push(['zoomToShowLayer', marcador]);
            if (marcador.options.icon) listo();
        }
    }

    class Mapa extends Evented {
        constructor(id, opciones = {}) {
            super();
            this.options = opciones;
            this.contenedor = doc.getElementById(id);
            this.capas = new Set();
            this.zoom = opciones.zoom;
            this.panes = {};
            this.doubleClickZoom = { enable() {}, disable() {} };
            reg.mapas.push(this);
        }
        addLayer(capa) {
            if (this.capas.has(capa)) return this;
            this.capas.add(capa);
            capa._map = this;
            capa.onAdd(this);
            this.fire('layeradd', { layer: capa });
            return this;
        }
        removeLayer(capa) {
            if (!this.capas.has(capa)) return this;
            capa.onRemove(this);
            this.capas.delete(capa);
            capa._map = null;
            this.fire('layerremove', { layer: capa });
            return this;
        }
        hasLayer(capa) { return this.capas.has(capa); }
        eachLayer(fn, ctx) { for (const c of [...this.capas]) fn.call(ctx, c); return this; }
        getContainer() { return this.contenedor; }
        getZoom() { return this.zoom; }
        setZoom(zoom) { this.zoom = zoom; this.fire('zoomend'); return this; }
        getPane(nombre) { return this.panes[nombre]; }
        createPane(nombre) { return (this.panes[nombre] = doc.createElement('div')); }
        fitBounds(limites) { reg.eventos.push(['fitBounds', limites]); this.fire('moveend'); return this; }
        setView(centro, zoom) { reg.eventos.push(['setView', centro, zoom]); if (zoom !== undefined) this.zoom = zoom; this.fire('moveend'); return this; }
        openPopup(popup, latlng) { reg.eventos.push(['openPopup', popup._source, htmlDelPopup(popup._source), latlng]); return this; }
        panTo() { return this; }
        removeControl() { return this; }
    }

    const L = {
        map: (id, opciones) => new Mapa(id, opciones),
        tileLayer: (url, opciones) => new Capa(opciones),
        geoJson: (datos, opciones) => new GeoJSON(datos, opciones),
        marker: (latlng, opciones) => new Marcador(latlng, opciones),
        circleMarker: (latlng, opciones) => Object.assign(new Marcador(latlng, opciones), { circulo: true }),
        icon: (opciones) => { const i = { tipo: 'icon', options: opciones }; reg.iconos.push(i); return i; },
        divIcon: (opciones) => { const i = { tipo: 'divIcon', options: opciones }; reg.iconos.push(i); return i; },
        markerClusterGroup: (opciones) => new Cluster(opciones),
        control: (opciones) => ({
            options: opciones,
            addTo(mapa) { this.contenedor = this.onAdd(mapa); mapa.getContainer().appendChild(this.contenedor); return this; },
            remove() { if (this.contenedor) this.contenedor.remove(); return this; },
        }),
        DomUtil: {
            create(etiqueta, clase, padre) {
                const el = doc.createElement(etiqueta);
                if (clase) el.className = clase;
                if (padre) padre.appendChild(el);
                return el;
            },
        },
        DomEvent: { on() {}, off() {}, stop() {}, stopPropagation() {}, disableClickPropagation() {}, disableScrollPropagation() {} },
    };
    L.Control = { extend: (proto) => function Control() { return Object.assign(L.control(proto.options), proto); } };
    L.geoJSON = L.geoJson;
    return L;
}

// --- window.Datos falso -----------------------------------------------------------

function crearDatos(s) {
    const d = { llamadas: [], promesas: {}, resolvedores: {}, cargados: new Set() };
    d.Datos = {
        cargar(nombre) {
            d.llamadas.push(nombre);
            if (!d.promesas[nombre]) d.promesas[nombre] = new Promise((resolver) => { d.resolvedores[nombre] = resolver; });
            return d.promesas[nombre];
        },
        cargado: (nombre) => d.cargados.has(nombre),
    };
    // La carga pendiente de `nombre` termina bien y llena las globales, como cargar-datos.js.
    d.terminar = (nombre, coleccionDatos) => {
        assert.ok(d.resolvedores[nombre], `nadie pidió ${nombre}`);
        d.cargados.add(nombre);
        s.AppState.data[VARIABLE[nombre]] = coleccionDatos;
        s[VARIABLE[nombre]] = coleccionDatos;
        d.resolvedores[nombre](coleccionDatos);
    };
    // La carga pendiente de `nombre` falla: colección vacía nueva y la próxima vez reintenta.
    d.fallar = (nombre) => {
        const resolver = d.resolvedores[nombre];
        delete d.promesas[nombre];
        delete d.resolvedores[nombre];
        resolver({ type: 'FeatureCollection', features: [] });
    };
    return d;
}

// --- Visor ---------------------------------------------------------------------

function diferido() {
    let resolver;
    const promesa = new Promise((r) => { resolver = r; });
    return { promesa, resolver };
}

const respuestaJson = (datos, ok = true, status = 200) => ({ ok, status, json: () => Promise.resolve(datos) });

// conDatos: hay window.Datos (cargador nuevo). datosGlobales: lo que ya dejó el
// cargador en AppState.data. celular: lo que responde matchMedia(CONSULTA_CELULAR).
function crearVisor({ conDatos = true, datosGlobales = null, celular = false, ancho = 1280, tandasManuales = false } = {}) {
    const doc = crearDocumento(PAGINA);
    const reg = {
        mapas: [], geojson: [], clusters: [], iconos: [], eventos: [], fallasCluster: [], tandas: [], tandasManuales,
        alertas: [], pedidos: [], respuestas: {}, temporizadores: [], consultas: [],
    };
    const L = crearLeaflet(doc, reg);
    const oyentes = {};
    const s = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        document: doc,
        L,
        navigator: { onLine: true, userAgent: 'node' },
        innerWidth: ancho,
        matchMedia: (consulta) => {
            reg.consultas.push(consulta);
            return { media: consulta, matches: celular && consulta.replace(/\s+/g, ' ').trim() === CONSULTA_CELULAR };
        },
        alert: (mensaje) => reg.alertas.push(String(mensaje)),
        fetch: (url) => {
            reg.pedidos.push(url);
            const r = reg.respuestas[url];
            if (typeof r === 'function') return r();
            if (r) return r.promesa;
            return Promise.resolve(respuestaJson(coleccion([])));
        },
        setTimeout: (fn, ms) => reg.temporizadores.push({ fn, ms }),
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {},
        addEventListener: (tipo, fn) => (oyentes[tipo] = oyentes[tipo] || []).push(fn),
        removeEventListener: (tipo, fn) => { oyentes[tipo] = (oyentes[tipo] || []).filter((f) => f !== fn); },
        dispatchEvent: (evento) => {
            for (const fn of (oyentes[evento.type] || []).slice()) fn.call(s, evento);
            return true;
        },
        initGPSButton() {},
    };
    s.window = s;
    const datos = conDatos ? crearDatos(s) : null;
    if (datos) s.Datos = datos.Datos;
    vm.createContext(s);
    for (const archivo of ['js/util.js', 'js/iconos-rada.js', 'js/search.js', 'jsmapa/index.js']) {
        vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), s, { filename: archivo });
    }
    if (datosGlobales) Object.assign(s.AppState.data, datosGlobales);
    const v = { s, doc, reg, L, datos };
    v.cargarPagina = () => s.dispatchEvent({ type: 'load' });
    v.mapa = () => reg.mapas[0];
    v.$ = (id) => doc.getElementById(id);
    // Corre los setTimeout pendientes (el visor viejo cableaba las capas base con uno).
    v.correrTemporizadores = () => {
        const pendientes = reg.temporizadores.splice(0);
        for (const t of pendientes) t.fn();
    };
    return v;
}

const esperar = () => new Promise((resolver) => setImmediate(resolver));

async function hasta(condicion, mensaje) {
    for (let i = 0; i < 100 && !condicion(); i++) await esperar();
    assert.ok(condicion(), mensaje);
}

// Visor con el cargador viejo y los datos ya cargados, como antes de la Fase 2.
function visorConDatosGlobales(opciones = {}) {
    const v = crearVisor({ conDatos: false, datosGlobales: datosDePrueba(), ...opciones });
    v.cargarPagina();
    v.correrTemporizadores();
    return v;
}

// Visor con window.Datos, ya cargado.
function visorConDatos(opciones = {}) {
    const v = crearVisor(opciones);
    v.cargarPagina();
    return v;
}

const capasEnMapa = (v) => [...v.mapa().capas];
const geojsonDe = (v, datos) => v.reg.geojson.find((g) => g.datos === datos);
const textoDeLaCasilla = (v, id) => v.$(id).parentNode.textContent;
const panelAbierto = (v) => v.$('controls').classList.contains('controls-expanded') && !v.$('controls').classList.contains('controls-collapsed');

// --- Datos de prueba -------------------------------------------------------------

function poligono(propiedades, x = -69.2, y = -12.6) {
    return {
        type: 'Feature',
        properties: propiedades,
        geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y]]] },
    };
}

function punto(propiedades, x = -69.2, y = -12.6) {
    return { type: 'Feature', properties: propiedades, geometry: { type: 'Point', coordinates: [x, y] } };
}

function coleccion(features) {
    return { type: 'FeatureCollection', features };
}

const PROPS_FAJA = {
    clase_resolucion: 'Delimitación', nombre_faja_marginal: 'Faja Marginal del río Heath', nombre_faja: 'TRAMO PUERTO PARDO',
    numero_resolucion: 'RD N° 0112-2021-ANA-AAA.MDD', fecha_resolucion: '2021-05-10', cut: '12345-2021', aaa: 'MADRE DE DIOS',
    ala: 'MALDONADO', margen: 'Derecha', departamento: 'MADRE DE DIOS', provincia: 'TAMBOPATA', distrito: 'TAMBOPATA',
    sector: 'Km 5 <norte> & "sur"', resumen: "Río 'grande'", archivo: '64-RD-0112-2021-24',
};

const PROPS_HITO = {
    clase_resolucion: 'Delimitación', hito: 'H-1 <b>', numero_resolucion: 'RD 0112-2021', fecha_resolucion: '2021-05-10',
    cut: '12345-2021', aaa: 'MADRE DE DIOS', ala: 'MALDONADO', margen: 'Izquierda', ancho_faja: 25, tipo: 'Hito',
    nombre_fuente: 'Río Heath', este: 480123.5, norte: 8610000, departamento: 'MADRE DE DIOS', provincia: 'TAMBOPATA',
    distrito: 'TAMBOPATA', resumen: 'Hito de prueba', archivo: '59-RD-0111-2021-07.pdf',
};

const PROPS_USO = {
    clase_resolucion: 'Autorización', nombre_o_razon_social: 'Juan Pérez & Hijos', tipo_documento: 'DNI', numero_documento: '12345678',
    numero_resolucion: 'RD 0310-2018', fecha_resolucion: '2018-01-02', cut: '555-2018', aaa: 'MADRE DE DIOS', ala: 'MALDONADO',
    tipo_aut: 'Uso temporal', area_total: 1.5, area_otorgada: 1, bien_asociado: 'Faja', periodo_autorizacion: '2 años',
    fecha_autorizacion: '2018-01-03', departamento: 'MADRE DE DIOS', provincia: 'TAMBOPATA', distrito: 'LAS PIEDRAS',
    sector: 'Sector 1', resumen: 'Uso de prueba', archivo: 'RD N° 0342-2018-ANA-AAA-MDD',
};

const PROPS_RADA = {
    uso: 'Minero', usuario: 'Minera <X>', documento: '20123456789', resolucion: 'RA 0232-2004', fecha: '2004-03-01',
    fuente: 'Río Madre de Dios', lugar_de_uso: '', volumen: 0, area: null, ala: 'MALDONADO', aaa: 'MADRE DE DIOS',
    departamento: 'MADRE DE DIOS', provincia: 'TAMBOPATA', distrito: 'INAMBARI', cur: 'CUR-777', zona: 19, este: 400000,
    norte: 8600000, datum: 'WGS84', archivo: '59-RA-0232-2004-02',
};

function datosDePrueba() {
    return {
        faja_poligono: coleccion([
            poligono(PROPS_FAJA),
            poligono({ nombre_faja_marginal: 'Faja Marginal del río Las Piedras', nombre_faja: 'LAS PIEDRAS', numero_resolucion: 'RD 0200-2020', cut: '999-2020' }, -69.5, -12.2),
        ]),
        faja_hito: coleccion([
            punto(PROPS_HITO, -69.21, -12.61),
            punto({ hito: 'TP-15', numero_resolucion: 'RD 0300-2019', cut: '777-2019' }, -69.3, -12.7),
            punto({ numero_resolucion: 'RD 0301-2019' }, -69.31, -12.71),
        ]),
        uso_temporal: coleccion([poligono(PROPS_USO, -69.1, -12.5)]),
        rada_por_fuente: coleccion([punto(PROPS_RADA, -69.0, -12.4)]),
    };
}

// Las cuatro capas principales de `colecciones` (por defecto, datosDePrueba()) por nombre de Datos.
function principalesDe(colecciones = datosDePrueba()) {
    return Object.fromEntries(PRINCIPALES.map((n) => [n, colecciones[VARIABLE[n]]]));
}

// --- HTML de los popups tal como lo armaba el visor (escape propio de la prueba) ---

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) => ESCAPES[c]));
const lineas = (p, campos) => campos.map(([campo, titulo]) => `<b>${titulo}:</b> ${esc(p[campo])}<br/>`).join('');

const POPUP_FAJA =
    '<b>Clase:</b> Delimitación<br/><b>Nombre:</b> Faja Marginal del río Heath<br/><b>Nombre Faja:</b> TRAMO PUERTO PARDO<br/>' +
    '<b>Resolución:</b> RD N° 0112-2021-ANA-AAA.MDD<br/><b>Fecha:</b> 2021-05-10<br/><b>CUT:</b> 12345-2021<br/>' +
    '<b>AAA:</b> MADRE DE DIOS<br/><b>ALA:</b> MALDONADO<br/><b>Margen:</b> Derecha<br/><b>Departamento:</b> MADRE DE DIOS<br/>' +
    '<b>Provincia:</b> TAMBOPATA<br/><b>Distrito:</b> TAMBOPATA<br/><b>Sector:</b> Km 5 &lt;norte&gt; &amp; &quot;sur&quot;<br/>' +
    '<b>Resumen:</b> Río &#39;grande&#39;<br/>' +
    `<b>Archivo:</b> <a target="_blank" rel="noopener noreferrer" href="${ANA}64-RD-0112-2021-24.pdf">📄 Ver PDF</a>`;

const POPUP_HITO = lineas(PROPS_HITO, [
    ['clase_resolucion', 'Clase'], ['hito', 'Hito'], ['numero_resolucion', 'Resolución'], ['fecha_resolucion', 'Fecha'],
    ['cut', 'CUT'], ['aaa', 'AAA'], ['ala', 'ALA'], ['margen', 'Margen'], ['ancho_faja', 'Ancho Faja'], ['tipo', 'Tipo'],
    ['nombre_fuente', 'Fuente'], ['este', 'Este'], ['norte', 'Norte'], ['departamento', 'Departamento'],
    ['provincia', 'Provincia'], ['distrito', 'Distrito'], ['sector', 'Sector'], ['resumen', 'Resumen'],
]) + `<b>Archivo:</b> <a target="_blank" rel="noopener noreferrer" href="${ANA}59-RD-0111-2021-07.pdf">📄 Ver PDF</a>`;

const POPUP_USO = lineas(PROPS_USO, [['clase_resolucion', 'Clase'], ['nombre_o_razon_social', 'Usuario']]) +
    '<b>Documento:</b> DNI 12345678<br/>' +
    lineas(PROPS_USO, [
        ['numero_resolucion', 'Resolución'], ['fecha_resolucion', 'Fecha'], ['cut', 'CUT'], ['aaa', 'AAA'], ['ala', 'ALA'],
        ['tipo_aut', 'Tipo'], ['area_total', 'Área Total'], ['area_otorgada', 'Área Otorgada'], ['bien_asociado', 'Bien Asociado'],
        ['periodo_autorizacion', 'Período'], ['fecha_autorizacion', 'Fecha Aut'], ['departamento', 'Departamento'],
        ['provincia', 'Provincia'], ['distrito', 'Distrito'], ['sector', 'Sector'], ['resumen', 'Resumen'],
    ]) +
    `<b>Archivo:</b> <a target="_blank" rel="noopener noreferrer" href="${ANA}RD%20N%C2%B0%200342-2018-ANA-AAA-MDD.pdf">📄 Ver PDF</a>`;

// Sin lugar_de_uso (vacío) ni area (null); volumen 0 sí se muestra.
const POPUP_RADA = '<div style="max-width:250px;max-height:200px;overflow:auto;">' +
    lineas(PROPS_RADA, [
        ['uso', 'Uso'], ['usuario', 'Usuario'], ['documento', 'Documento'], ['resolucion', 'Resolución'], ['fecha', 'Fecha'],
        ['fuente', 'Fuente'], ['volumen', 'Volumen (m³)'], ['ala', 'ALA'], ['aaa', 'AAA'], ['departamento', 'Departamento'],
        ['provincia', 'Provincia'], ['distrito', 'Distrito'], ['cur', 'CUR'], ['zona', 'Zona'], ['este', 'Este'],
        ['norte', 'Norte'], ['datum', 'DATUM'],
    ]) +
    `<b>Archivo:</b> <a href="${FILEDARH}59/59-RA-0232-2004-02.pdf" target="_blank" rel="noopener noreferrer"` +
    ` data-pdf-respaldo="${SNIRH}59-RA-0232-2004-02.pdf" style="color:#0066cc;text-decoration:underline;">📄 Ver PDF</a><br/>` +
    '</div>';

// =================================================================================
// Mapa y carga de capas
// =================================================================================

test('Mapa: se crea al cargar la página, sin esperar datos ni pedir capas principales, y dibuja en canvas', () => {
    const v = visorConDatos();
    assert.equal(v.reg.mapas.length, 1, 'el mapa existe enseguida');
    assert.ok(v.s.AppState.map === v.mapa());
    assert.equal(v.mapa().options.preferCanvas, true);
    assert.deepEqual(v.datos.llamadas, [], 'ninguna capa principal se pide al iniciar');
    assert.equal(v.reg.geojson.length, 0, 'ninguna capa se arma al iniciar');
});

test('Mapa: sin window.Datos espera "datos-cargados" como antes y arma las capas con AppState.data', async () => {
    const v = crearVisor({ conDatos: false });
    v.cargarPagina();
    assert.equal(v.reg.mapas.length, 0, 'con el cargador viejo espera los datos');
    Object.assign(v.s.AppState.data, datosDePrueba());
    v.s.dispatchEvent({ type: 'datos-cargados' });
    v.correrTemporizadores();
    assert.equal(v.reg.mapas.length, 1);

    v.$('chkFaja').click();
    await hasta(() => v.mapa().hasLayer(v.s.AppState.layers.faja || {}), 'dibuja la faja con los datos globales');
    assert.equal(geojsonDe(v, v.s.AppState.data.faja_poligono).getLayers().length, 2);
});

test('Capas: la Faja se pide con Datos.cargar al marcarla por primera vez, con aviso de carga junto a la casilla', async () => {
    const v = visorConDatos();
    assert.doesNotMatch(textoDeLaCasilla(v, 'chkFaja'), /Cargando/);
    v.$('chkFaja').click();
    await esperar();
    assert.deepEqual(v.datos.llamadas, ['faja_poligono']);
    assert.match(textoDeLaCasilla(v, 'chkFaja'), /Cargando/, 'se ve que la capa está cargando');
    assert.equal(v.reg.geojson.length, 0, 'todavía no hay capa');

    const datos = principalesDe();
    v.datos.terminar('faja_poligono', datos.faja_poligono);
    await hasta(() => v.reg.geojson.length === 1);
    await esperar();
    const capa = v.reg.geojson[0];
    assert.ok(capa.datos === datos.faja_poligono, 'la capa se arma con lo que dio Datos.cargar');
    assert.ok(v.mapa().hasLayer(capa), 'la capa se dibuja');
    assert.doesNotMatch(textoDeLaCasilla(v, 'chkFaja'), /Cargando/, 'el aviso se va al terminar');

    v.$('chkFaja').click();
    assert.ok(!v.mapa().hasLayer(capa), 'desmarcar la quita');
    v.$('chkFaja').click();
    await esperar();
    assert.ok(v.mapa().hasLayer(capa), 'marcarla otra vez vuelve a dibujar la misma capa');
    assert.equal(v.reg.geojson.length, 1, 'no se arma de nuevo');
});

test('Capas: desmarcar la casilla mientras carga deja la capa sin dibujar', async () => {
    const v = visorConDatos();
    v.$('chkAut').click();
    await esperar();
    v.$('chkAut').click();
    v.datos.terminar('uso_temporal', principalesDe().uso_temporal);
    await esperar();
    await esperar();
    assert.equal(v.$('chkAut').checked, false);
    assert.equal(capasEnMapa(v).filter((c) => c.datos).length, 0, 'no se dibuja nada');
    assert.doesNotMatch(textoDeLaCasilla(v, 'chkAut'), /Cargando/);
});

test('Capas: hay una sola carga en curso por capa aunque se marque y desmarque varias veces', async () => {
    const v = visorConDatos();
    const casilla = v.$('chkFaja');
    casilla.click(); // marca
    casilla.click(); // desmarca
    casilla.click(); // marca
    casilla.click(); // desmarca
    casilla.click(); // marca
    await esperar();
    assert.deepEqual(v.datos.llamadas, ['faja_poligono'], 'un solo pedido');
    assert.equal((textoDeLaCasilla(v, 'chkFaja').match(/Cargando/g) || []).length, 1, 'un solo aviso');

    v.datos.terminar('faja_poligono', principalesDe().faja_poligono);
    await hasta(() => v.reg.geojson.length > 0);
    await esperar();
    assert.equal(v.reg.geojson.length, 1, 'se arma una vez');
    assert.ok(v.mapa().hasLayer(v.reg.geojson[0]), 'y queda dibujada porque la casilla terminó marcada');
});

test('Capas: si la carga falla, la casilla se desmarca, no queda como cargada y el próximo clic reintenta', async () => {
    const v = visorConDatos();
    v.$('chkFaja').click();
    await esperar();
    v.datos.fallar('faja_poligono');
    await esperar();
    await esperar();
    assert.equal(v.$('chkFaja').checked, false, 'la casilla se desmarca');
    assert.equal(v.reg.geojson.length, 0, 'la colección vacía de la falla no se arma');
    assert.doesNotMatch(textoDeLaCasilla(v, 'chkFaja'), /Cargando/);

    v.$('chkFaja').click();
    await esperar();
    assert.deepEqual(v.datos.llamadas, ['faja_poligono', 'faja_poligono'], 'reintenta');
    const datos = principalesDe();
    v.datos.terminar('faja_poligono', datos.faja_poligono);
    await hasta(() => v.reg.geojson.length === 1);
    await esperar();
    assert.ok(v.mapa().hasLayer(v.reg.geojson[0]));
    assert.ok(v.reg.geojson[0].datos === datos.faja_poligono);
});

test('Capas: hitos y RADA van en markercluster con chunkedLoading y no se quitan del mapa a medio agrupar', async () => {
    const v = visorConDatos({ tandasManuales: true });
    const datos = principalesDe();
    v.$('chkHito').click();
    await esperar();
    v.datos.terminar('faja_hito', datos.faja_hito);
    await hasta(() => v.reg.clusters.length === 1);
    const cluster = v.reg.clusters[0];
    assert.equal(cluster.options.chunkedLoading, true);
    assert.ok(v.mapa().hasLayer(cluster), 'se agrega al mapa y empieza a agrupar');

    v.$('chkHito').click(); // desmarcar mientras agrupa
    await esperar();
    assert.deepEqual(v.reg.fallasCluster, [], 'no se quita a medias');
    v.reg.tandas.shift()(); // markercluster termina la última tanda
    await esperar();
    assert.deepEqual(v.reg.fallasCluster, []);
    assert.ok(!v.mapa().hasLayer(cluster), 'al terminar se quita, porque la casilla quedó desmarcada');

    v.$('chkRadaFuente').click();
    await esperar();
    v.datos.terminar('rada_fuente', datos.rada_fuente);
    await hasta(() => v.reg.clusters.length === 2);
    assert.equal(v.reg.clusters[1].options.chunkedLoading, true);
});

// =================================================================================
// Popups
// =================================================================================

test('Popups: el HTML se arma al abrir el popup, no al crear la capa', async () => {
    const v = visorConDatosGlobales();
    const sanitize = v.s.sanitize;
    let escapados = 0;
    v.s.sanitize = (x) => { escapados++; return sanitize(x); };

    for (const id of ['chkFaja', 'chkAut']) v.$(id).click();
    await esperar();
    await esperar();
    assert.equal(escapados, 0, 'armar faja y uso temporal no arma ningún popup');
    const faja = geojsonDe(v, v.s.AppState.data.faja_poligono).getLayers()[0];
    assert.equal(typeof faja.popup, 'function', 'el popup es una función que Leaflet llama al abrirlo');
    assert.equal(htmlDelPopup(faja), POPUP_FAJA);
    assert.ok(escapados > 0);

    escapados = 0;
    for (const id of ['chkHito', 'chkRadaFuente']) v.$(id).click();
    await esperar();
    await esperar();
    const marcadores = v.reg.clusters.flatMap((c) => c.getLayers());
    assert.equal(marcadores.length, 4);
    // Solo las etiquetas fijas (nombre del hito y uso de RADA) se arman al crear la capa.
    const etiquetas = marcadores.filter((m) => m.tooltip).length;
    assert.equal(escapados, etiquetas, 'ningún popup de hitos ni RADA se arma al crear la capa');
    for (const m of marcadores) assert.equal(typeof m.popup, 'function');
});

test('Popups: faja, hitos, uso temporal y RADA muestran el mismo HTML que antes', async () => {
    const v = visorConDatosGlobales();
    for (const id of ['chkFaja', 'chkHito', 'chkAut', 'chkRadaFuente']) v.$(id).click();
    await esperar();
    await esperar();
    const d = v.s.AppState.data;
    assert.equal(htmlDelPopup(geojsonDe(v, d.faja_poligono).getLayers()[0]), POPUP_FAJA);
    assert.equal(htmlDelPopup(geojsonDe(v, d.faja_hito).getLayers()[0]), POPUP_HITO);
    assert.equal(htmlDelPopup(geojsonDe(v, d.uso_temporal).getLayers()[0]), POPUP_USO);
    assert.equal(htmlDelPopup(geojsonDe(v, d.rada_por_fuente).getLayers()[0]), POPUP_RADA);
});

test('Popups: uso temporal con el número de documento oculto (null) no muestra "null" ni un renglón vacío', async () => {
    const datos = datosDePrueba();
    datos.uso_temporal = coleccion([
        poligono({ ...PROPS_USO, numero_documento: null }, -69.1, -12.5),
        poligono({ ...PROPS_USO, tipo_documento: null, numero_documento: null }, -69.0, -12.5),
        poligono({ ...PROPS_USO, tipo_documento: 'RUC', numero_documento: '20123456789' }, -68.9, -12.5),
    ]);
    const v = visorConDatosGlobales({ datosGlobales: datos });
    v.$('chkAut').click();
    await esperar();
    await esperar();
    const capas = geojsonDe(v, v.s.AppState.data.uso_temporal).getLayers();
    const [dni, sinDocumento, ruc] = capas.map((capa) => htmlDelPopup(capa));
    const documento = '<b>Documento:</b> DNI 12345678<br/>';
    assert.equal(dni, POPUP_USO.replace(documento, '<b>Documento:</b> DNI<br/>'));
    assert.equal(sinDocumento, POPUP_USO.replace(documento, ''));
    assert.equal(ruc, POPUP_USO.replace(documento, '<b>Documento:</b> RUC 20123456789<br/>'), 'el RUC de una empresa se ve como antes');
    for (const html of [dni, sinDocumento, ruc]) assert.doesNotMatch(html, /null/i);
});

// =================================================================================
// Íconos RADA y etiquetas
// =================================================================================

const USOS_DE_LOS_DATOS = ['Acuícola', 'Minero', 'Poblacional', 'Otros Usos', 'Agrícola', 'Doméstico - Poblacional',
    'Industrial', 'Recreativo', 'Pecuario', 'Energético', 'Turístico'];
const ATAQUE = '<img src=x onerror=alert(1)>';

// RADA con los 11 usos y variantes: mayúsculas, sin tilde, desconocido, vacío y un ataque.
function radaConTodosLosUsos() {
    const usos = [...USOS_DE_LOS_DATOS, 'MINERO', 'minero', 'ACUICOLA', 'Desconocido', undefined, ATAQUE];
    return coleccion(usos.map((uso, i) => punto(uso === undefined ? {} : { uso }, -69 - i / 100, -12.4)));
}

function clavesDeIcono(uso) {
    const clave = String(uso || 'OTROS USOS').toUpperCase();
    const canonica = { MINERO: 'MINERO', ACUICOLA: 'ACUÍCOLA' }[clave] || clave;
    return USOS_DE_LOS_DATOS.map((u) => u.toUpperCase()).includes(canonica) ? canonica : 'OTROS USOS';
}

function elementosConEtiqueta(nodo, etiquetas) {
    return nodo.descendientes().filter((n) => etiquetas.includes(n.tagName));
}

test('Íconos RADA: un ícono de imagen compartido por uso (11 en total) y ningún SVG dentro del HTML', async () => {
    const v = visorConDatosGlobales({ datosGlobales: { ...datosDePrueba(), rada_por_fuente: radaConTodosLosUsos() } });
    v.$('chkRadaFuente').click();
    await esperar();
    await esperar();
    const marcadores = v.reg.clusters[0].getLayers();
    assert.equal(marcadores.length, 17);

    const porClave = new Map();
    for (const m of marcadores) {
        const clave = clavesDeIcono(m.feature.properties.uso);
        if (!porClave.has(clave)) porClave.set(clave, m.options.icon);
        assert.ok(m.options.icon === porClave.get(clave), `mismo ícono para ${m.feature.properties.uso}`);
    }
    assert.equal(porClave.size, 11);
    assert.equal(new Set(porClave.values()).size, 11, 'un ícono distinto por uso');
    assert.equal(v.reg.iconos.length, 11, 'se crean 11 íconos y se comparten');

    for (const [clave, icono] of porClave) {
        assert.equal(icono.tipo, 'icon', `${clave}: ícono de imagen, sin HTML por marcador`);
        const url = icono.options.iconUrl;
        assert.match(url, /^data:image\/svg\+xml/);
        assert.equal(decodeURIComponent(url.slice(url.indexOf(',') + 1)), v.s.iconosRADA[clave], `${clave}: la imagen es su SVG`);
        assert.deepEqual([...icono.options.iconSize], [28, 28]);
        assert.deepEqual([...icono.options.iconAnchor], [14, 14]);
    }

    // La leyenda también usa las imágenes: en la página no hay SVG en línea ni clipPath repetidos.
    assert.equal(elementosConEtiqueta(v.doc, ['SVG', 'CLIPPATH']).length, 0, 'sin <svg> ni <clipPath> en la página');
    const imagenes = elementosConEtiqueta(v.doc, ['IMG']).filter((img) => /^data:image\/svg\+xml/.test(img.getAttribute('src')));
    assert.equal(imagenes.length, 22, 'leyenda completa y mini leyenda: 11 íconos cada una');
});

test('Íconos RADA: el uso escrito va escapado y se ve solo desde el zoom 15, como los nombres de los hitos', async () => {
    const v = visorConDatosGlobales({ datosGlobales: { ...datosDePrueba(), rada_por_fuente: radaConTodosLosUsos() } });
    v.$('chkRadaFuente').click();
    await esperar();
    await esperar();
    const etiquetas = v.reg.clusters[0].getLayers().map((m) => m.tooltip);
    for (const t of etiquetas) {
        assert.ok(t, 'cada marcador tiene su etiqueta');
        assert.equal(t.opciones.permanent, true);
        assert.ok(t.opciones.className.split(/\s+/).includes('hito-label'), 'oculta hasta el zoom 15 por css (hito-label)');
    }
    assert.deepEqual(etiquetas.slice(0, 2).map((t) => t.contenido), ['ACUÍCOLA', 'MINERO']);
    assert.equal(etiquetas[15].contenido, 'OTROS USOS', 'sin uso');
    assert.equal(etiquetas[16].contenido, '&lt;IMG SRC=X ONERROR=ALERT(1)&gt;', 'el ataque queda escapado');

    const contenedor = v.mapa().getContainer();
    for (const [zoom, visible] of [[14, false], [15, true], [17, true], [12, false]]) {
        v.mapa().setZoom(zoom);
        assert.equal(contenedor.classList.contains('mostrar-nombres-hitos'), visible, `zoom ${zoom}`);
    }
    const css = fs.readdirSync(path.join(RAIZ, 'css')).map((f) => fs.readFileSync(path.join(RAIZ, 'css', f), 'utf8')).join('\n');
    assert.match(css, /\.leaflet-tooltip\.hito-label\s*\{[^}]*visibility:\s*hidden/);
    assert.match(css, /\.mostrar-nombres-hitos\s+\.leaflet-tooltip\.hito-label\s*\{[^}]*visibility:\s*visible/);
});

test('Hitos: el nombre sigue fijo arriba del punto, escapado, y se ve desde el zoom 15', async () => {
    const v = visorConDatosGlobales();
    v.$('chkHito').click();
    await esperar();
    await esperar();
    const [conNombre, tp15, sinNombre] = v.reg.clusters[0].getLayers();
    assert.ok(conNombre.circulo, 'los hitos siguen siendo círculos');
    assert.deepEqual(conNombre.tooltip.contenido, 'H-1 &lt;b&gt;');
    assert.deepEqual({ ...conNombre.tooltip.opciones, offset: [...conNombre.tooltip.opciones.offset] },
        { permanent: true, direction: 'top', offset: [0, -7], className: 'hito-label' });
    assert.equal(tp15.tooltip.contenido, 'TP-15');
    assert.equal(sinNombre.tooltip, undefined, 'sin nombre no hay etiqueta');

    const contenedor = v.mapa().getContainer();
    assert.equal(contenedor.classList.contains('mostrar-nombres-hitos'), false, 'al iniciar (zoom 8) no se ven');
    v.mapa().setZoom(15);
    assert.equal(contenedor.classList.contains('mostrar-nombres-hitos'), true);
    v.mapa().setZoom(14);
    assert.equal(contenedor.classList.contains('mostrar-nombres-hitos'), false);
});

// =================================================================================
// Capas base
// =================================================================================

test('Capas base: se piden al marcarlas, con aviso, una sola carga en curso y se dibujan al llegar', async () => {
    const v = visorConDatosGlobales();
    const pedido = diferido();
    v.reg.respuestas['visor/geojson/aaa.json'] = pedido;
    const casilla = v.$('chkBaseAAA');
    casilla.click();
    await esperar();
    assert.deepEqual(v.reg.pedidos, ['visor/geojson/aaa.json']);
    assert.match(textoDeLaCasilla(v, 'chkBaseAAA'), /Cargando/);
    assert.equal(v.doc.querySelector('.capas-base-toggle').textContent, '⏳', 'con el panel cerrado, el botón avisa que algo carga');
    casilla.click();
    casilla.click();
    await esperar();
    assert.deepEqual(v.reg.pedidos, ['visor/geojson/aaa.json'], 'un solo pedido');

    const aaa = coleccion([poligono({ nombre_aaa: 'MADRE DE DIOS' })]);
    pedido.resolver(respuestaJson(aaa));
    await hasta(() => geojsonDe(v, aaa));
    await esperar();
    assert.ok(v.mapa().hasLayer(geojsonDe(v, aaa)));
    assert.ok(v.s.AppState.data.aaa === aaa, 'los datos quedan para la búsqueda');
    assert.doesNotMatch(textoDeLaCasilla(v, 'chkBaseAAA'), /Cargando/);
    assert.equal(v.doc.querySelector('.capas-base-toggle').textContent, '🗂️');
    assert.equal(htmlDelPopup(geojsonDe(v, aaa).getLayers()[0]), '<b>nombre_aaa:</b> MADRE DE DIOS<br/>');
});

test('Capas base: una respuesta HTTP no ok no se dibuja, avisa, desmarca y el próximo clic reintenta', async () => {
    const v = visorConDatosGlobales();
    const paginaDeError = coleccion([poligono({})]);
    v.reg.respuestas['visor/geojson/ala.json'] = () => Promise.resolve(respuestaJson(paginaDeError, false, 404));
    v.$('chkBaseALA').click();
    await hasta(() => v.reg.alertas.length > 0);
    await esperar();
    assert.match(v.reg.alertas[0], /No se pudo cargar la capa ALA/);
    assert.equal(v.$('chkBaseALA').checked, false);
    assert.equal(Boolean(geojsonDe(v, paginaDeError)), false, 'lo que vino con el error no se dibuja');
    assert.equal(v.s.AppState.data.ala, undefined);

    const ala = coleccion([poligono({ nombre_ala: 'MALDONADO' })]);
    v.reg.respuestas['visor/geojson/ala.json'] = () => Promise.resolve(respuestaJson(ala));
    v.$('chkBaseALA').click();
    await hasta(() => geojsonDe(v, ala));
    await esperar();
    assert.deepEqual(v.reg.pedidos, ['visor/geojson/ala.json', 'visor/geojson/ala.json']);
    assert.ok(v.mapa().hasLayer(geojsonDe(v, ala)));
});

test('Capas base: desmarcar mientras carga deja la capa sin dibujar', async () => {
    const v = visorConDatosGlobales();
    const pedido = diferido();
    v.reg.respuestas['visor/geojson/rio.json'] = pedido;
    v.$('chkBaseRio').click();
    await esperar();
    v.$('chkBaseRio').click();
    const rio = coleccion([poligono({ nombre_rio: 'Madre de Dios' })]);
    pedido.resolver(respuestaJson(rio));
    await hasta(() => v.s.AppState.data.rio === rio);
    await esperar();
    assert.equal(Boolean(geojsonDe(v, rio)), false, 'no se arma ni se dibuja');
});

test('Capas base: si cargar-datos.js ya las trajo, se dibujan sin pedirlas (como antes)', async () => {
    const departamento = coleccion([poligono({ nombre_departamento: 'MADRE DE DIOS' })]);
    const v = visorConDatosGlobales({ datosGlobales: { ...datosDePrueba(), departamento } });
    v.$('chkBaseDepto').click();
    await hasta(() => geojsonDe(v, departamento));
    await esperar();
    assert.ok(v.mapa().hasLayer(geojsonDe(v, departamento)));
    assert.deepEqual(v.reg.pedidos, []);
    v.$('chkBaseDepto').click();
    assert.ok(!v.mapa().hasLayer(geojsonDe(v, departamento)));
});

// =================================================================================
// Panel Capas Base
// =================================================================================

test('Panel Capas Base: el botón es un <button type="button"> con aria-expanded que sigue al panel', () => {
    const v = visorConDatosGlobales();
    const boton = v.doc.querySelector('.capas-base-toggle');
    const panel = v.doc.querySelector('.capas-base-panel');
    assert.equal(boton.tagName, 'BUTTON');
    assert.equal(boton.type, 'button');
    assert.equal(boton.getAttribute('aria-expanded'), 'false');
    assert.equal(boton.textContent, '🗂️');

    boton.click();
    assert.equal(panel.classList.contains('collapsed'), false);
    assert.equal(boton.getAttribute('aria-expanded'), 'true');
    assert.equal(boton.textContent, '✕');
    assert.equal(boton.title, 'Cerrar');

    boton.click();
    assert.equal(panel.classList.contains('collapsed'), true);
    assert.equal(boton.getAttribute('aria-expanded'), 'false');
    assert.equal(boton.title, 'Capas Base');
});

test('Panel Capas Base: en el celular, también apaisado, se cierra al marcar una capa o tocar el mapa', () => {
    // Celular apaisado: 800 px de ancho, pero la consulta de celular.css da true.
    const v = visorConDatosGlobales({ celular: true, ancho: 800 });
    const boton = v.doc.querySelector('.capas-base-toggle');
    const panel = v.doc.querySelector('.capas-base-panel');

    boton.click();
    v.$('chkBaseCarta').click();
    assert.equal(panel.classList.contains('collapsed'), true, 'marcar una capa cierra el panel');
    assert.equal(boton.getAttribute('aria-expanded'), 'false');

    boton.click();
    v.mapa().fire('click');
    assert.equal(panel.classList.contains('collapsed'), true, 'tocar el mapa cierra el panel');
    assert.equal(boton.getAttribute('aria-expanded'), 'false');
    assert.ok(v.reg.consultas.some((c) => c.replace(/\s+/g, ' ').trim() === CONSULTA_CELULAR), 'usa la consulta de css/celular.css');
});

test('Panel Capas Base: en la computadora queda abierto al marcar una capa o tocar el mapa (como antes)', () => {
    const v = visorConDatosGlobales({ celular: false, ancho: 1280 });
    const boton = v.doc.querySelector('.capas-base-toggle');
    const panel = v.doc.querySelector('.capas-base-panel');
    boton.click();
    v.$('chkBaseCarta').click();
    v.mapa().fire('click');
    assert.equal(panel.classList.contains('collapsed'), false);
    assert.equal(boton.getAttribute('aria-expanded'), 'true');
});

// =================================================================================
// Búsqueda
// =================================================================================

async function buscar(v, texto) {
    v.$('buscar-input').value = texto;
    v.$('btn-buscar').click();
    await esperar();
}

// Termina las cargas de Datos que pidió la búsqueda.
async function terminarCargas(v, colecciones = principalesDe()) {
    await hasta(() => PRINCIPALES.every((n) => v.datos.llamadas.includes(n)), 'la búsqueda pide las 4 capas con Datos.cargar');
    for (const n of PRINCIPALES) if (!v.datos.cargados.has(n)) v.datos.terminar(n, colecciones[n]);
}

const estadoDeBusqueda = (v) => (v.$('buscar-estado') ? v.$('buscar-estado').textContent : '');
const popupsAbiertos = (v) => v.reg.eventos.filter((e) => e[0] === 'openPopup');

test('Búsqueda: encuentra por nombre de la faja, prende su capa, la encuadra, abre su popup y cuenta en pantalla', async () => {
    const v = visorConDatos();
    const colecciones = principalesDe();
    await buscar(v, 'Heath');
    assert.match(estadoDeBusqueda(v), /Buscando/);
    await terminarCargas(v, colecciones);
    await hasta(() => popupsAbiertos(v).length > 0, 'abre el popup del resultado');

    assert.equal(estadoDeBusqueda(v), '1 resultado para "Heath" (Faja Marginal).');
    assert.equal(v.$('chkFaja').checked, true, 'prende la capa del resultado');
    const capa = geojsonDe(v, colecciones.faja_poligono);
    assert.ok(v.mapa().hasLayer(capa));
    const poligonoBuscado = capa.getLayers()[0];
    const encuadre = v.reg.eventos.find((e) => e[0] === 'fitBounds');
    assert.deepEqual(caja(encuadre[1]), caja(poligonoBuscado.getBounds()));
    const [, abierto, html] = popupsAbiertos(v)[0];
    assert.ok(abierto === poligonoBuscado, 'el popup abierto es el del polígono encontrado');
    assert.equal(html, POPUP_FAJA);
    assert.equal(panelAbierto(v), false, 'cierra el panel del celular');
    assert.deepEqual(v.reg.alertas, []);
});

test('Búsqueda: encuentra por nombre_faja y por hito; el mapa va al hito o al punto RADA y abre su popup', async () => {
    const v = visorConDatos();
    const colecciones = principalesDe();
    await buscar(v, 'puerto pardo');
    await terminarCargas(v, colecciones);
    await hasta(() => popupsAbiertos(v).length === 1);
    assert.ok(popupsAbiertos(v)[0][1].feature.properties === PROPS_FAJA);

    await buscar(v, 'tp-15');
    await hasta(() => popupsAbiertos(v).length === 2, 'abre el popup del hito');
    assert.equal(estadoDeBusqueda(v), '1 resultado para "tp-15" (Hito).');
    assert.equal(v.$('chkHito').checked, true);
    const cluster = v.reg.clusters[0];
    assert.ok(v.mapa().hasLayer(cluster));
    // Los hitos son círculos: zoomToShowLayer no sirve. Se acerca el mapa al punto y
    // se abre su popup ahí, esté o no agrupado.
    const hito = cluster.getLayers()[1];
    const ll = hito.getLatLng();
    const iVista = v.reg.eventos.findIndex((e) => e[0] === 'setView' && e[1].lat === ll.lat && e[1].lng === ll.lng);
    assert.ok(iVista >= 0, 'acerca el mapa al hito');
    assert.ok(v.reg.eventos[iVista][2] >= 15, 'tan cerca que se ve su nombre');
    const iPopup = v.reg.eventos.findIndex((e) => e[0] === 'openPopup' && e[1] === hito);
    assert.ok(iPopup > iVista, 'después abre el popup del hito');
    assert.match(v.reg.eventos[iPopup][2], /^<b>Clase:<\/b> <br\/><b>Hito:<\/b> TP-15<br\/>/);
    assert.deepEqual(v.reg.fallasCluster, []);

    // Los puntos RADA tienen ícono: markercluster los muestra con zoomToShowLayer.
    await buscar(v, 'cur-777');
    await hasta(() => popupsAbiertos(v).length === 3, 'abre el popup del punto RADA');
    assert.equal(estadoDeBusqueda(v), '1 resultado para "cur-777" (RADA Fuente).');
    const rada = v.reg.clusters[1].getLayers()[0];
    const pasos = v.reg.eventos.filter((e) => e[1] === rada).map((e) => e[0]);
    assert.deepEqual(pasos, ['zoomToShowLayer', 'openPopup']);
    assert.equal(popupsAbiertos(v)[2][2], POPUP_RADA);
});

test('Búsqueda: con varios resultados muestra cuántos hay por capa y va al primero', async () => {
    const v = visorConDatos();
    await buscar(v, 'RD 03');
    await terminarCargas(v);
    await hasta(() => popupsAbiertos(v).length === 1);
    assert.equal(estadoDeBusqueda(v), '3 resultados para "RD 03" (Hito: 2, Uso Temporal: 1). Se muestra el primero.');
    assert.equal(popupsAbiertos(v)[0][1].feature.properties.hito, 'TP-15');
});

test('Búsqueda: sin resultados lo dice en pantalla, sin alert, y deja el panel abierto', async () => {
    const v = visorConDatos();
    await buscar(v, 'zzz');
    await terminarCargas(v);
    await hasta(() => /Sin resultados/.test(estadoDeBusqueda(v)));
    assert.equal(estadoDeBusqueda(v), 'Sin resultados para "zzz".');
    assert.deepEqual(v.reg.alertas, []);
    assert.equal(panelAbierto(v), true);
    assert.equal(v.$('chkFaja').checked, false);
});

// El mapa va al resultado: encuadra la entidad (fitBounds) o, si es un punto agrupado en
// markercluster, la muestra con zoomToShowLayer.
function fueAlResultado(v, feature) {
    const esperado = caja(v.L.geoJson(feature).getBounds());
    return v.reg.eventos.some((e) => (e[0] === 'fitBounds' && JSON.stringify(caja(e[1])) === JSON.stringify(esperado)) ||
        (e[0] === 'zoomToShowLayer' && e[1].feature === feature));
}

test('Búsqueda: los campos de antes siguen encontrando y el mapa va al resultado', async () => {
    for (const [texto, datos, indice] of [['12345678', 'uso_temporal', 0], ['cur-777', 'rada_por_fuente', 0], ['999-2020', 'faja_poligono', 1]]) {
        const v = visorConDatosGlobales();
        await buscar(v, texto);
        const feature = v.s.AppState.data[datos].features[indice];
        await hasta(() => fueAlResultado(v, feature), `${texto}: el mapa va al resultado`);
    }
});

test('Búsqueda: un número de documento oculto (null) no se encuentra; el RUC de una empresa sí', async () => {
    const datos = datosDePrueba();
    // El primero tenía el DNI 45678912, que se publica en null.
    datos.uso_temporal = coleccion([
        poligono({ ...PROPS_USO, numero_documento: null }, -69.1, -12.5),
        poligono({ ...PROPS_USO, tipo_documento: 'RUC', numero_documento: '20987654321' }, -69.0, -12.5),
    ]);
    for (const [texto, estado] of [
        ['45678912', 'Sin resultados para "45678912".'],
        ['null', 'Sin resultados para "null".'],
        ['20987654321', '1 resultado para "20987654321" (Uso Temporal).'],
    ]) {
        const v = visorConDatos();
        await buscar(v, texto);
        await terminarCargas(v, principalesDe(datos));
        await hasta(() => estadoDeBusqueda(v) === estado, `${texto}: ${estado}`);
    }
});

test('Popups y búsqueda: los documentos ocultos de RADA y del resumen se ven tal cual y no se encuentran; el RUC de una empresa sí', async () => {
    const datos = datosDePrueba();
    // El primero tenía el DNI 45678912 y el hito, el DNI 87654321: se publican como ********.
    datos.rada_por_fuente = coleccion([
        punto({ ...PROPS_RADA, documento: 'DNI: ********' }, -69.0, -12.4),
        punto({ ...PROPS_RADA, documento: 'RUC: 20987654321' }, -68.9, -12.4),
    ]);
    datos.faja_hito.features[0].properties = { ...PROPS_HITO, resumen: 'SOLICITADO POR JUAN PEREZ, CON DNI N° ********' };
    const v = visorConDatosGlobales({ datosGlobales: datos });
    for (const id of ['chkHito', 'chkRadaFuente']) v.$(id).click();
    await esperar();
    await esperar();
    const d = v.s.AppState.data;
    const [oculto, ruc] = geojsonDe(v, d.rada_por_fuente).getLayers().map((capa) => htmlDelPopup(capa));
    const documento = '<b>Documento:</b> 20123456789<br/>';
    assert.equal(oculto, POPUP_RADA.replace(documento, '<b>Documento:</b> DNI: ********<br/>'));
    assert.equal(ruc, POPUP_RADA.replace(documento, '<b>Documento:</b> RUC: 20987654321<br/>'), 'el RUC de una empresa se ve como antes');
    assert.equal(
        htmlDelPopup(geojsonDe(v, d.faja_hito).getLayers()[0]),
        POPUP_HITO.replace('<b>Resumen:</b> Hito de prueba<br/>', '<b>Resumen:</b> SOLICITADO POR JUAN PEREZ, CON DNI N° ********<br/>'),
    );
    for (const [texto, estado] of [
        ['45678912', 'Sin resultados para "45678912".'],
        ['20987654321', '1 resultado para "20987654321" (RADA Fuente).'],
    ]) {
        const w = visorConDatos();
        await buscar(w, texto);
        await terminarCargas(w, principalesDe(datos));
        await hasta(() => estadoDeBusqueda(w) === estado, `${texto}: ${estado}`);
    }
});

// =================================================================================
// Panel de controles del celular
// =================================================================================

test('Panel: "Medir" lo cierra; "Ir" lo cierra solo si llegó al punto', () => {
    const v = crearVisor({ conDatos: false, datosGlobales: datosDePrueba() });
    // Como js/coordenadas.js: con valores válidos agrega un marcador; si no, avisa.
    let valido = false;
    v.$('btn-ir-coordenada').addEventListener('click', () => {
        if (valido) v.mapa().addLayer(v.L.marker({ lat: -12.5, lng: -69.2 }));
        else v.s.alert('Ingresá valores numéricos válidos');
    });
    v.cargarPagina();

    v.$('btn-ir-coordenada').click();
    assert.equal(panelAbierto(v), true, 'con un error queda abierto');
    valido = true;
    v.$('btn-ir-coordenada').click();
    assert.equal(panelAbierto(v), false, 'al llegar al punto se cierra');

    v.s.toggleControls();
    assert.equal(panelAbierto(v), true, 'toggleControls lo abre como antes');
    v.$('btn-medir').click();
    assert.equal(panelAbierto(v), false);
    v.s.toggleControls();
    v.s.toggleControls();
    assert.equal(panelAbierto(v), false, 'y lo cierra como antes');
});
