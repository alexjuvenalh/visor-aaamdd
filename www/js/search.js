/**
 * search.js — Módulo de búsqueda del Visor AAA Madre de Dios
 *
 * Busca el texto (sin distinguir mayúsculas) en campos de las 4 capas principales
 * y de las capas base. Las principales se piden con Datos.cargar
 * (js/cargar-datos.js); las base livianas, con el cargador del mapa
 * (jsmapa/index.js) si todavía no llegaron, y Río y Río Principal solo si ya se
 * cargaron (son pesadas).
 *
 * Muestra sobre el mapa cuántos resultados hubo y de qué capas, prende la capa del
 * primero, lo encuadra y abre su popup. En el celular cierra el panel de controles.
 */

// Capas principales: tipo (lo que se muestra), capa del mapa que se prende, nombre
// para Datos.cargar, clave de sus datos en AppState.data y campos donde se busca.
var CAPAS_BUSQUEDA_PRINCIPALES = [
    { tipo: 'Faja Marginal', capa: 'faja', nombre: 'faja_poligono', varname: 'faja_poligono',
      campos: ['numero_resolucion', 'cut', 'resumen', 'nombre_faja_marginal', 'nombre_faja'] },
    { tipo: 'Hito', capa: 'hito', nombre: 'faja_hito', varname: 'faja_hito',
      campos: ['numero_resolucion', 'cut', 'resumen', 'hito'] },
    { tipo: 'Uso Temporal', capa: 'uso', nombre: 'uso_temporal', varname: 'uso_temporal',
      campos: ['numero_resolucion', 'cut', 'nombre_o_razon_social', 'numero_documento', 'resumen'] },
    { tipo: 'RADA Fuente', capa: 'rada', nombre: 'rada_fuente', varname: 'rada_por_fuente',
      campos: ['resolucion', 'cur', 'usuario', 'documento'] }
];

// Capas base: `capa` es también la clave de sus datos en AppState.data. Las
// marcadas siYaCargo (pesadas) solo se buscan si ya se cargaron.
var CAPAS_BUSQUEDA_BASE = [
    { tipo: 'AAA', capa: 'aaa', campos: ['nombre_aaa', 'cod_aaa'] },
    { tipo: 'ALA', capa: 'ala', campos: ['nombre_ala', 'codigo_ala'] },
    { tipo: 'Departamento', capa: 'departamento', campos: ['nombre_departamento', 'codigo_departamento'] },
    { tipo: 'Provincia', capa: 'provincia', campos: ['nombre_provincia', 'codigo_provincia'] },
    { tipo: 'Distrito', capa: 'distrito', campos: ['nombre_distrito', 'nombre_provincia', 'nombre_departamento'] },
    { tipo: 'Carta IGN', capa: 'carta', campos: ['carta', 'fila', 'columna', 'zona'] },
    { tipo: 'Lagos / Lagunas', capa: 'lago_laguna', campos: ['nombre', 'cod_laguna'] },
    { tipo: 'Cuenca Transf.', capa: 'cuenca_transfronteriza', campos: ['nombre', 'cod_cuenca'] },
    { tipo: 'Unidad Hidrog.', capa: 'unidad_hidrografica', campos: ['nombre'] },
    { tipo: 'Rio Principal', capa: 'rio_principal', campos: ['nombre_rio', 'codigo_rio'], siYaCargo: true },
    { tipo: 'Rio', capa: 'rio', campos: ['nombre_rio', 'codigo_rio'], siYaCargo: true }
];

var ID_ESTADO_BUSQUEDA = 'buscar-estado';
var MS_ESTADO_BUSQUEDA = 10000;   // el resultado queda a la vista 10 s
var numeroBusqueda = 0;           // para ignorar una búsqueda vieja que termina tarde
var temporizadorEstadoBusqueda = null;

function buscarEnCampo(prop, campo, texto) {
    if (!prop || !prop[campo]) return false;
    return String(prop[campo]).toUpperCase().includes(texto);
}

// Datos de una capa principal: con Datos.cargar o, sin el cargador nuevo, los que
// ya estén en AppState.data.
function datosPrincipalesParaBuscar(c) {
    var Datos = window.Datos;
    if (Datos && typeof Datos.cargar === 'function') {
        return Promise.resolve()
            .then(function() { return Datos.cargar(c.nombre); })
            .catch(function() { return null; });
    }
    return Promise.resolve(AppState.data[c.varname] || null);
}

// Datos de una capa base: los ya cargados o, si no es de las pesadas, su archivo
// (con el cargador del mapa). null si no hay.
function datosBaseParaBuscar(c) {
    if (AppState.data[c.capa] || c.siYaCargo) return Promise.resolve(AppState.data[c.capa] || null);
    var capas = window.CapasMapa;
    if (!capas || typeof capas.datosBase !== 'function') return Promise.resolve(null);
    return Promise.resolve(capas.datosBase(c.capa)).catch(function() { return null; });
}

function buscarEnCapas(capas, colecciones, texto, resultados) {
    capas.forEach(function(c, i) {
        var geojson = colecciones[i];
        if (!geojson || !geojson.features) return;
        geojson.features.forEach(function(f) {
            var p = f.properties;
            if (!p) return;
            for (var j = 0; j < c.campos.length; j++) {
                if (buscarEnCampo(p, c.campos[j], texto)) {
                    resultados.push({ tipo: c.tipo, capa: c.capa, data: f });
                    return;
                }
            }
        });
    });
}

// "1 resultado para "x" (Hito)." o "3 resultados para "x" (Hito: 2, Uso Temporal: 1). Se muestra el primero."
function textoResultadosBusqueda(resultados, buscado) {
    var cuentas = {};
    var tipos = [];
    resultados.forEach(function(r) {
        if (!cuentas[r.tipo]) {
            cuentas[r.tipo] = 0;
            tipos.push(r.tipo);
        }
        cuentas[r.tipo]++;
    });
    if (resultados.length === 1) return '1 resultado para "' + buscado + '" (' + tipos[0] + ').';
    var detalle = tipos.map(function(t) { return t + ': ' + cuentas[t]; }).join(', ');
    return resultados.length + ' resultados para "' + buscado + '" (' + detalle + '). Se muestra el primero.';
}

// Mensaje de la búsqueda sobre el mapa, abajo al centro: se ve también con el panel
// cerrado y no tapa el popup del resultado, que se abre hacia arriba. Queda sobre la
// leyenda y el botón de controles del celular. Se toca para cerrarlo; si `seOculta`,
// se va solo después de unos segundos.
function mostrarEstadoBusqueda(texto, seOculta) {
    var estado = document.getElementById(ID_ESTADO_BUSQUEDA);
    if (!estado) {
        var mapa = document.getElementById('map');
        if (!mapa) return;
        estado = document.createElement('div');
        estado.id = ID_ESTADO_BUSQUEDA;
        estado.setAttribute('role', 'status');
        estado.setAttribute('aria-live', 'polite');
        estado.title = 'Tocar para cerrar';
        estado.style.cssText = 'position:absolute;bottom:90px;left:50%;transform:translateX(-50%);z-index:1001;' +
            'max-width:90%;box-sizing:border-box;padding:8px 14px;border-radius:6px;background:rgba(33,47,61,0.95);' +
            'color:#fff;font-family:sans-serif;font-size:13px;line-height:1.3;text-align:center;' +
            'box-shadow:0 2px 8px rgba(0,0,0,0.3);cursor:pointer;';
        estado.addEventListener('click', ocultarEstadoBusqueda);
        if (window.L && L.DomEvent) L.DomEvent.disableClickPropagation(estado);
        mapa.appendChild(estado);
    }
    estado.textContent = texto;
    estado.style.display = 'block';
    clearTimeout(temporizadorEstadoBusqueda);
    temporizadorEstadoBusqueda = seOculta ? setTimeout(ocultarEstadoBusqueda, MS_ESTADO_BUSQUEDA) : null;
}

function ocultarEstadoBusqueda() {
    var estado = document.getElementById(ID_ESTADO_BUSQUEDA);
    if (estado) estado.style.display = 'none';
}

// Prende la capa del resultado, lo encuadra y abre su popup (jsmapa/index.js). Si
// no se puede, al menos acerca el mapa, como antes.
function irAlResultadoBusqueda(r) {
    var capas = window.CapasMapa;
    var mostrado = capas && typeof capas.mostrarEntidad === 'function'
        ? Promise.resolve(capas.mostrarEntidad(r.capa, r.data))
        : Promise.resolve(false);
    return mostrado.then(function(ok) {
        if (!ok) encuadrarEntidadBusqueda(r.data);
    });
}

function encuadrarEntidadBusqueda(feature) {
    var mapa = AppState.map;
    if (!mapa) { alert('Mapa no inicializado'); return; }
    var bounds = L.geoJson(feature).getBounds();
    if (bounds.isValid()) { mapa.fitBounds(bounds, { padding: [50, 50] }); }
    else if (feature.geometry.type === 'Point') { var c = feature.geometry.coordinates; mapa.setView([c[1], c[0]], 15); }
}

function buscarPorResolucion() {
    var inputBuscar = document.getElementById('buscar-input');
    if (!inputBuscar) return Promise.resolve();

    var buscado = inputBuscar.value.trim();
    var texto = buscado.toUpperCase();
    if (!texto) return Promise.resolve();

    var numero = ++numeroBusqueda;
    console.log('[Busqueda] Buscando: ' + texto);
    mostrarEstadoBusqueda('🔍 Buscando "' + buscado + '"…', false);

    return Promise.all([
        Promise.all(CAPAS_BUSQUEDA_PRINCIPALES.map(datosPrincipalesParaBuscar)),
        Promise.all(CAPAS_BUSQUEDA_BASE.map(datosBaseParaBuscar))
    ]).then(function(datos) {
        if (numero !== numeroBusqueda) return; // ya hay una búsqueda más nueva

        var resultados = [];
        buscarEnCapas(CAPAS_BUSQUEDA_PRINCIPALES, datos[0], texto, resultados);
        buscarEnCapas(CAPAS_BUSQUEDA_BASE, datos[1], texto, resultados);
        console.log('[Busqueda] Resultados: ' + resultados.length);

        if (resultados.length === 0) {
            mostrarEstadoBusqueda('Sin resultados para "' + buscado + '".', true);
            return;
        }
        mostrarEstadoBusqueda(textoResultadosBusqueda(resultados, buscado), true);
        if (typeof window.cerrarPanelControles === 'function') window.cerrarPanelControles();
        return irAlResultadoBusqueda(resultados[0]);
    }).catch(function(err) {
        console.error('[Busqueda] Error al buscar', err);
        if (numero === numeroBusqueda) mostrarEstadoBusqueda('No se pudo completar la búsqueda. Intenta de nuevo.', true);
    });
}

function initSearch() {
    var btnBuscar = document.getElementById('btn-buscar');
    var inputBuscar = document.getElementById('buscar-input');
    if (btnBuscar && inputBuscar) {
        btnBuscar.addEventListener('click', buscarPorResolucion);
        inputBuscar.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') buscarPorResolucion();
        });
    }
}
