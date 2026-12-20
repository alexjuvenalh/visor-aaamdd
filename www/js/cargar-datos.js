/**
 * cargar-datos.js — Cargador de datos GeoJSON del visor
 *
 * Capas principales (faja_poligono, faja_hito, uso_temporal, rada_fuente): se cargan
 * bajo demanda, al activarlas o al buscar. Ninguna se precarga: el mapa arranca enseguida.
 *
 * Contrato (lo usan jsmapa/index.js y js/search.js):
 *   • Datos.cargar(nombre) → Promise de una FeatureCollection. Memoizada: las llamadas
 *     simultáneas comparten un solo pedido y, una vez cargada, devuelve siempre la misma
 *     promesa. Nunca falla: si la capa no carga, resuelve con una FeatureCollection vacía
 *     (nueva, sin tocar las globales) y muestra el aviso con "Reintentar"; la próxima
 *     llamada vuelve a pedirla.
 *   • Datos.cargado(nombre) → true si la capa ya cargó.
 *   • Al cargar, llena AppState.data y window como antes: faja_poligono, faja_hito,
 *     uso_temporal y rada_por_fuente (la capa 'rada_fuente').
 *   • 'datos-cargados' se dispara una sola vez, después de 'load', sin esperar capas.
 *
 * Web: solo los archivos del mismo sitio (visor/geojson), nunca GitHub.
 * App (Capacitor): abre al instante con los archivos que trae la APK. En segundo plano
 * compara visor/geojson/version.json de GitHub con el de la APK, baja de a uno los
 * archivos que cambiaron y guarda en Cache Storage solo los que tienen el sha256 de
 * version.json y se pueden leer con sus elementos. Si el sha256 no coincide (el CDN de
 * GitHub puede servir una copia vieja junto a un version.json nuevo), no guarda nada y el
 * arranque siguiente reintenta; sin crypto.subtle no baja nada. Desde ahí (una capa
 * ya abierta, en el arranque siguiente) se usa lo guardado, solo si es más nuevo que lo
 * de la APK; si está dañado, se vuelve a la APK. Las fallas en segundo plano no
 * muestran aviso.
 *
 * Capas base (9): se cargan en segundo plano al arrancar, del mismo sitio o de la APK.
 * Río Principal y Río → lazy load al activar checkbox (jsmapa/index.js).
 */

(function (window) {
    'use strict';

    // titulo: nombre de la casilla en index.html, para el aviso si la capa no carga.
    var PRIMARY_FILES = [
        { name: 'faja_poligono',  varname: 'faja_poligono',    titulo: 'Faja Marginal', url: 'visor/geojson/faja_poligono.json' },
        { name: 'faja_hito',      varname: 'faja_hito',        titulo: 'Hitos Faja',    url: 'visor/geojson/faja_hito.json' },
        { name: 'uso_temporal',   varname: 'uso_temporal',     titulo: 'Uso Temporal',  url: 'visor/geojson/uso_temporal.json' },
        { name: 'rada_fuente',    varname: 'rada_por_fuente',  titulo: 'RADA Fuente',   url: 'visor/geojson/rada_fuente.json' }
    ];

    var BASE_FILES = [
        { name: 'aaa',            varname: 'aaa',              url: 'visor/geojson/aaa.json' },
        { name: 'ala',            varname: 'ala',              url: 'visor/geojson/ala.json' },
        { name: 'departamento',   varname: 'departamento',     url: 'visor/geojson/departamento.json' },
        { name: 'provincia',      varname: 'provincia',        url: 'visor/geojson/provincia.json' },
        { name: 'distrito',       varname: 'distrito',         url: 'visor/geojson/distrito.json' },
        { name: 'carta',          varname: 'carta',            url: 'visor/geojson/carta.json' },
        { name: 'lago_laguna',    varname: 'lago_laguna',      url: 'visor/geojson/lago_laguna.json' },
        { name: 'cuenca_transf',  varname: 'cuenca_transfronteriza', url: 'visor/geojson/cuenca_transfronteriza.json' },
        { name: 'unidad_hidro',   varname: 'unidad_hidrografica', url: 'visor/geojson/unidad_hidrografica.json' }
    ];

    // Solo la app consulta GitHub, y solo en segundo plano.
    var GITHUB_BASE = 'https://raw.githubusercontent.com/alexjuvenalh/visor-aaamdd/master/';
    var VERSION_URL = 'visor/geojson/version.json';
    var CACHE_DATOS = 'visor-datos';
    var ESPERA_VERSION_MS = 10000;   // version.json de GitHub
    var ESPERA_ARCHIVO_MS = 120000;  // cada capa que se baja de GitHub
    var ESPERA_REVALIDAR_MS = 30000; // reintento único de una capa servida desde la caché de sw.js (web)

    var PRINCIPALES = Object.create(null);
    PRIMARY_FILES.forEach(function (f) { PRINCIPALES[f.name] = f; });

    function coleccionVacia() {
        return { type: 'FeatureCollection', features: [] };
    }

    function esColeccion(datos) {
        return !!datos && datos.type === 'FeatureCollection' && Array.isArray(datos.features);
    }

    // App Android (Capacitor) o web, igual que en gps.js y descargas.js.
    function esApp() {
        var cap = window.Capacitor;
        return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
    }

    // Pide una FeatureCollection; falla si la respuesta no es 2xx, no es JSON o no es una colección.
    function pedirColeccion(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function (datos) {
            if (!esColeccion(datos)) throw new Error('no es una FeatureCollection');
            return datos;
        });
    }

    // Pide una capa principal del mismo sitio (web) o de la APK. En la web, sw.js marca con
    // X-Visor-Origen: cache lo que sirve sin conexión o porque la red tardó demasiado: eso
    // dispara el aviso "Sin conexión" (nunca en la app, que no usa sw.js).
    function pedirColeccionPrimaria(file) {
        return fetch(file.url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            var deCache = !esApp() && r.headers.get('X-Visor-Origen') === 'cache';
            return r.json().then(function (datos) {
                if (!esColeccion(datos)) throw new Error('no es una FeatureCollection');
                if (deCache) {
                    avisarDatosDeCache(file);
                    programarRevalidacion(file);
                } else {
                    quitarCapaDeCache(file);
                }
                return datos;
            });
        });
    }

    // Una capa servida desde la caché de sw.js (sin conexión, o la red tardó demasiado) se
    // vuelve a pedir una sola vez, más tarde: si para entonces llega fresca (sin
    // X-Visor-Origen: cache), actualiza los datos ya cargados y sale del aviso "Sin
    // conexión". Si sigue viniendo de la caché o falla, no se repite sola: Datos.cargar
    // sigue devolviendo lo que ya cargó (su promesa no cambia).
    function programarRevalidacion(file) {
        setTimeout(function () {
            fetch(file.url).then(function (r) {
                if (!r.ok || r.headers.get('X-Visor-Origen') === 'cache') return;
                return r.json().then(function (datos) {
                    if (!esColeccion(datos)) return;
                    guardarGlobal(file, datos);
                    quitarCapaDeCache(file);
                });
            }).catch(function () {});
        }, ESPERA_REVALIDAR_MS);
    }

    // Texto de una url con límite de tiempo: pasados `ms`, el AbortController corta el
    // pedido, también si ya está bajando el contenido.
    function pedirTextoConLimite(url, ms) {
        var control = new AbortController();
        var reloj = setTimeout(function () { control.abort(); }, ms);
        return fetch(url, { signal: control.signal, cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.text();
            })
            .then(function (texto) {
                clearTimeout(reloj);
                return texto;
            }, function (err) {
                clearTimeout(reloj);
                throw err;
            });
    }

    function guardarGlobal(file, datos) {
        AppState.data[file.varname] = datos;
        window[file.varname] = datos;
    }

    // === VERSIÓN DE LOS DATOS (app) ===
    // version.json: { generado: fecha ISO, archivos: { 'faja_hito.json': { sha256, bytes, features }, ... } }

    function esVersion(v) {
        return !!v && typeof v.generado === 'string' && !isNaN(Date.parse(v.generado)) &&
            !!v.archivos && typeof v.archivos === 'object';
    }

    function masNueva(fecha, que) {
        return Date.parse(fecha) > Date.parse(que);
    }

    // version.json que trae la APK, o null si falta o no es válido (entonces no se usa lo bajado).
    var versionLocal = null;
    function leerVersionLocal() {
        if (!versionLocal) {
            versionLocal = fetch(VERSION_URL).then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            }).then(function (v) {
                return esVersion(v) ? v : null;
            }).catch(function () {
                return null;
            });
        }
        return versionLocal;
    }

    function olvidar(cache, file) {
        cache.delete(file.url).catch(function () {});
    }

    // Lo bajado de una capa, si es más nuevo que lo que trae la APK; si no, null.
    // Lo viejo o dañado se borra y la capa sale de la APK.
    function leerCopiaGuardada(file) {
        if (!window.caches) return Promise.resolve(null);
        return leerVersionLocal().then(function (local) {
            if (!local) return null;
            return window.caches.open(CACHE_DATOS).then(function (cache) {
                return cache.match(file.url).then(function (guardada) {
                    if (!guardada) return null;
                    if (!masNueva(guardada.headers.get('X-Visor-Generado'), local.generado)) {
                        olvidar(cache, file);
                        return null;
                    }
                    return guardada.text().then(function (texto) {
                        var datos = JSON.parse(texto);
                        if (!esColeccion(datos) || datos.features.length !== Number(guardada.headers.get('X-Visor-Features'))) {
                            throw new Error('no es la capa que se guardó');
                        }
                        return datos;
                    }).catch(function (err) {
                        console.warn('[Datos] Lo guardado de ' + file.name + ' está dañado; se usa el de la app', err);
                        olvidar(cache, file);
                        return null;
                    });
                });
            });
        }).catch(function (err) {
            console.warn('[Datos] No se pudo leer lo guardado de ' + file.name, err);
            return null;
        });
    }

    // Datos de una capa principal: en la app, lo bajado si es más nuevo; si no, el archivo
    // del sitio o de la APK (visor/geojson). Nunca espera a GitHub.
    function leerCapa(file) {
        var guardada = esApp() ? leerCopiaGuardada(file) : Promise.resolve(null);
        return guardada.then(function (datos) {
            if (datos) return { datos: datos, origen: 'la actualización guardada' };
            return pedirColeccionPrimaria(file).then(function (d) {
                return { datos: d, origen: file.url };
            });
        });
    }

    // === CAPAS PRINCIPALES: Datos.cargar / Datos.cargado ===

    var pedidos = Object.create(null);   // pedido en curso, o cumplido si la capa cargó
    var promesas = Object.create(null);  // lo que devuelve Datos.cargar
    var cargadas = Object.create(null);

    // Pedido compartido (Datos.cargar y Reintentar): resuelve con los datos, o con null si
    // la capa no cargó; nunca falla. Si no cargó, la próxima llamada vuelve a pedirla.
    function pedirCapa(file) {
        if (!pedidos[file.name]) {
            pedidos[file.name] = leerCapa(file).then(function (r) {
                guardarGlobal(file, r.datos);
                cargadas[file.name] = true;
                console.log('✅ ' + file.name + ' desde ' + r.origen + ' (' + r.datos.features.length + ' features)');
                try {
                    capaRecuperada(file);
                } catch (err) {
                    console.error('[Datos] No se pudo actualizar el aviso', err); // la capa ya cargó igual
                }
                return r.datos;
            }, function (err) {
                console.error('❌ No se pudo cargar ' + file.name, err);
                delete pedidos[file.name];
                return null;
            });
        }
        return pedidos[file.name];
    }

    function cargar(nombre) {
        var file = PRINCIPALES[nombre];
        if (!file) {
            console.error('[Datos] Capa desconocida: ' + nombre);
            return Promise.resolve(coleccionVacia());
        }
        if (!promesas[nombre]) {
            promesas[nombre] = pedirCapa(file).then(function (datos) {
                if (datos) return datos;
                delete promesas[nombre];
                avisarFalla(file);
                return coleccionVacia();
            }).catch(function (err) {
                // Salvaguarda: Datos.cargar nunca falla.
                console.error('[Datos] Error inesperado con ' + nombre, err);
                delete promesas[nombre];
                return coleccionVacia();
            });
        }
        return promesas[nombre];
    }

    function cargado(nombre) {
        return cargadas[nombre] === true;
    }

    // === AVISO DE CAPAS PRINCIPALES QUE NO CARGARON ===
    var AVISO_CARGA_ID = 'aviso-carga-datos';
    var FIN_AVISO_FALLA = '. El mapa funciona con las demás capas. Revisa tu conexión y toca Reintentar.';

    var fallidas = [];          // capas que no cargaron, en el orden del panel
    var reintentosEnCurso = 0;  // mientras Reintentar trabaja, el aviso lo arma él

    function nombresDeCapas(archivos) {
        return archivos.map(function (f) { return f.titulo; }).join(', ');
    }

    function quitarAvisoCarga() {
        var aviso = document.getElementById(AVISO_CARGA_ID);
        if (aviso && aviso.parentNode) aviso.parentNode.removeChild(aviso);
    }

    // Aviso fijo arriba del mapa con el texto dado, "Reintentar" (vuelve a pedir las
    // capas pendientes) y "Cerrar".
    function mostrarAvisoCarga(pendientes, texto) {
        quitarAvisoCarga();

        var aviso = document.createElement('div');
        aviso.id = AVISO_CARGA_ID;
        aviso.setAttribute('role', 'alert');
        aviso.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:10000;' +
            'width:max-content;max-width:90%;box-sizing:border-box;padding:10px 14px;border-radius:6px;' +
            'background:#fff3cd;color:#664d03;border:1px solid #ffc107;box-shadow:0 2px 8px rgba(0,0,0,0.3);' +
            'font-family:sans-serif;font-size:14px;text-align:center;';

        var mensaje = document.createElement('div');
        mensaje.style.cssText = 'margin-bottom:8px;';
        mensaje.textContent = texto;

        var reintentar = document.createElement('button');
        reintentar.type = 'button';
        reintentar.textContent = 'Reintentar';
        reintentar.style.cssText = 'padding:6px 14px;border:none;border-radius:4px;background:#ffc107;color:#000;font-weight:bold;cursor:pointer;';
        reintentar.addEventListener('click', function() { reintentarCarga(pendientes, reintentar); });

        var cerrar = document.createElement('button');
        cerrar.type = 'button';
        cerrar.textContent = 'Cerrar';
        cerrar.style.cssText = 'margin-left:8px;padding:6px 10px;border:1px solid #664d03;border-radius:4px;background:transparent;color:#664d03;cursor:pointer;';
        cerrar.addEventListener('click', quitarAvisoCarga);

        aviso.appendChild(mensaje);
        aviso.appendChild(reintentar);
        aviso.appendChild(cerrar);
        document.body.appendChild(aviso);
    }

    function avisoDeFalla(archivos) {
        return '⚠️ No se pudieron cargar: ' + nombresDeCapas(archivos) + FIN_AVISO_FALLA;
    }

    // Una capa no cargó: se suma al aviso, que nombra todas las que faltan.
    function avisarFalla(file) {
        if (fallidas.indexOf(file) < 0) {
            fallidas.push(file);
            fallidas.sort(function (a, b) { return PRIMARY_FILES.indexOf(a) - PRIMARY_FILES.indexOf(b); });
        }
        mostrarAvisoCarga(fallidas.slice(), avisoDeFalla(fallidas));
    }

    // Una capa que había fallado cargó (por ejemplo, al volver a activarla): sale del aviso,
    // que se quita si ya no falta ninguna.
    function capaRecuperada(file) {
        var i = fallidas.indexOf(file);
        if (i < 0) return;
        fallidas.splice(i, 1);
        if (reintentosEnCurso > 0 || !document.getElementById(AVISO_CARGA_ID)) return;
        if (fallidas.length > 0) mostrarAvisoCarga(fallidas.slice(), avisoDeFalla(fallidas));
        else quitarAvisoCarga();
    }

    // === AVISO "SIN CONEXIÓN": DATOS SERVIDOS DESDE LA CACHÉ DEL SERVICE WORKER (WEB) ===
    // Igual de chico y descartable que el de arriba, pero sin Reintentar: la capa ya
    // cargó (con datos viejos); no hace falta volver a pedirla.
    var AVISO_CACHE_ID = 'aviso-datos-cache';
    var capasDeCache = [];  // principales cuyo último dato cargado vino de la caché, sin conexión

    function quitarAvisoDatosCache() {
        var aviso = document.getElementById(AVISO_CACHE_ID);
        if (aviso && aviso.parentNode) aviso.parentNode.removeChild(aviso);
    }

    function mostrarAvisoDatosCache() {
        quitarAvisoDatosCache();

        var aviso = document.createElement('div');
        aviso.id = AVISO_CACHE_ID;
        aviso.setAttribute('role', 'status');
        aviso.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:10000;' +
            'width:max-content;max-width:90%;box-sizing:border-box;padding:10px 14px;border-radius:6px;' +
            'background:#fff3cd;color:#664d03;border:1px solid #ffc107;box-shadow:0 2px 8px rgba(0,0,0,0.3);' +
            'font-family:sans-serif;font-size:14px;text-align:center;';

        var mensaje = document.createElement('div');
        mensaje.style.cssText = 'margin-bottom:8px;';
        mensaje.textContent = 'Sin conexión: se muestran los datos guardados de ' + nombresDeCapas(capasDeCache);

        var cerrar = document.createElement('button');
        cerrar.type = 'button';
        cerrar.textContent = 'Cerrar';
        cerrar.style.cssText = 'padding:6px 10px;border:1px solid #664d03;border-radius:4px;background:transparent;color:#664d03;cursor:pointer;';
        cerrar.addEventListener('click', quitarAvisoDatosCache);

        aviso.appendChild(mensaje);
        aviso.appendChild(cerrar);
        document.body.appendChild(aviso);
    }

    // Una capa se sirvió desde la caché (sin conexión, o la red tardó demasiado): se suma
    // al aviso, que nombra todas las que están así. Si el usuario ya lo cerró, solo se
    // vuelve a mostrar por una capa NUEVA (nunca por una que ya estaba en la lista).
    function avisarDatosDeCache(file) {
        var esNueva = capasDeCache.indexOf(file) < 0;
        if (esNueva) {
            capasDeCache.push(file);
            capasDeCache.sort(function (a, b) { return PRIMARY_FILES.indexOf(a) - PRIMARY_FILES.indexOf(b); });
        }
        if (esNueva || document.getElementById(AVISO_CACHE_ID)) mostrarAvisoDatosCache();
    }

    // Una capa que estaba en el aviso ahora llegó fresca de la red: sale de la lista. Si ya
    // no queda ninguna, el aviso se quita (esté abierto o no). Si quedan otras, el aviso se
    // actualiza solo si sigue abierto: si el usuario ya lo cerró, no se recrea por esto
    // (ninguna capa NUEVA se sirvió desde la caché, solo se redujo la lista).
    function quitarCapaDeCache(file) {
        var i = capasDeCache.indexOf(file);
        if (i < 0) return;
        capasDeCache.splice(i, 1);
        if (capasDeCache.length === 0) { quitarAvisoDatosCache(); return; }
        if (document.getElementById(AVISO_CACHE_ID)) mostrarAvisoDatosCache();
    }

    // Vuelve a pedir solo las capas que fallaron. Si cargan, recarga el visor para que el
    // mapa las arme completas. Si siguen fallando, el aviso queda y no se recarga: en la
    // web, recargar sin conexión dejaría al usuario sin visor. Si algo se corta con un
    // error, vuelve a dibujar el aviso para poder reintentar. Nunca vuelve a disparar
    // 'datos-cargados'.
    function reintentarCarga(pendientes, boton) {
        boton.disabled = true; // los toques mientras reintenta no se suman
        boton.textContent = 'Reintentando...';
        reintentosEnCurso++;
        Promise.all(pendientes.map(pedirCapa)).then(function(resultados) {
            reintentosEnCurso--;
            return resultados;
        }, function(err) {
            reintentosEnCurso--;
            throw err;
        }).then(function(resultados) {
            var siguen = pendientes.filter(function(f, i) { return !resultados[i]; });
            if (siguen.length > 0) {
                mostrarAvisoCarga(siguen, '⚠️ Todavía no se pudieron cargar: ' + nombresDeCapas(siguen) + FIN_AVISO_FALLA);
                return;
            }
            console.log('✅ Capas recuperadas: ' + nombresDeCapas(pendientes) + '. Recargando el visor...');
            if (confirmarRecarga()) {
                window.location.reload();
            } else {
                mostrarAvisoCarga(pendientes, '✅ Ya se pueden cargar: ' + nombresDeCapas(pendientes) + '. Toca Reintentar para recargar el visor y verlas.');
            }
        }).catch(function(err) {
            console.error('❌ Reintentar no pudo terminar', err);
            mostrarAvisoCarga(pendientes, avisoDeFalla(pendientes));
        });
    }

    // Recargar borra el recorrido GPS: si hay uno, se pregunta antes.
    function confirmarRecarga() {
        var gps = AppState.gps;
        var hayRecorrido = gps && gps.trackCoords && gps.trackCoords.length > 0;
        return !hayRecorrido || confirm('Las capas ya cargaron. Para verlas se recargará el visor y se perderá el recorrido GPS actual. ¿Recargar ahora?');
    }

    // === CAPAS BASE (segundo plano) ===
    function cargarCapasBase() {
        return Promise.all(BASE_FILES.map(function (file) {
            return pedirColeccion(file.url).then(function (datos) {
                guardarGlobal(file, datos);
                console.log('✅ ' + file.name + ' (' + datos.features.length + ' features)');
            }).catch(function (err) {
                console.error('❌ No se pudo cargar ' + file.name, err);
            });
        })).then(function () {
            console.log('📊 Capas base listas. Río Principal + Ríos → carga bajo demanda');
        });
    }

    // === DATOS NUEVOS DESDE GITHUB (app, segundo plano) ===

    // Compara version.json de GitHub con el de la APK y baja, de a uno, los archivos que
    // cambiaron. Lo bajado se usa desde el próximo arranque. Si algo falla, solo queda en
    // la consola: sin aviso.
    function buscarActualizacion() {
        if (!window.caches) return Promise.resolve();
        if (!puedeComprobarSha256()) {
            console.warn('[Datos] Sin crypto.subtle no se puede comprobar lo que se baje de GitHub; no se buscan datos nuevos');
            return Promise.resolve();
        }
        return leerVersionLocal().then(function (local) {
            if (!local) return; // sin version.json en la APK no hay con qué comparar
            return pedirTextoConLimite(GITHUB_BASE + VERSION_URL, ESPERA_VERSION_MS).then(function (texto) {
                var remota = JSON.parse(texto);
                if (!esVersion(remota)) throw new Error('version.json de GitHub no es válido');
                if (!masNueva(remota.generado, local.generado)) return;
                return window.caches.open(CACHE_DATOS).then(function (cache) {
                    return PRIMARY_FILES.reduce(function (anterior, file) {
                        return anterior.then(function () { return actualizarArchivo(cache, file, local, remota); });
                    }, Promise.resolve());
                });
            });
        }).catch(function (err) {
            console.warn('[Datos] No se pudo buscar datos nuevos en GitHub', err);
        });
    }

    // Baja una capa si GitHub tiene otra distinta de la de la APK y todavía no está guardada.
    function actualizarArchivo(cache, file, local, remota) {
        var archivo = file.url.split('/').pop();
        var nueva = remota.archivos[archivo];
        var propia = local.archivos[archivo];
        if (!nueva || typeof nueva.sha256 !== 'string') return Promise.resolve();
        if (propia && propia.sha256 === nueva.sha256) {
            olvidar(cache, file); // la APK ya trae estos datos
            return Promise.resolve();
        }
        return cache.match(file.url).then(function (guardada) {
            if (guardada && guardada.headers.get('X-Visor-Sha256') === nueva.sha256 &&
                masNueva(guardada.headers.get('X-Visor-Generado'), local.generado)) {
                return; // ya bajada
            }
            return pedirTextoConLimite(GITHUB_BASE + file.url, ESPERA_ARCHIVO_MS).then(function (texto) {
                return guardarSiCoincide(cache, file, remota, nueva, texto);
            });
        }).catch(function (err) {
            console.warn('[Datos] No se pudo bajar ' + file.name + ' de GitHub', err);
        });
    }

    // Guarda lo bajado de una capa solo si es la que describe version.json: el sha256 de su
    // texto es el de version.json, se puede leer y tiene sus elementos. Si el sha256 no
    // coincide (el CDN de GitHub puede servir una copia vieja junto a un version.json nuevo),
    // no guarda nada: sigue lo de la APK o lo bajado antes, y el próximo arranque reintenta.
    function guardarSiCoincide(cache, file, remota, nueva, texto) {
        return sha256(texto).then(function (huella) {
            if (huella !== nueva.sha256) {
                console.warn('[Datos] ' + file.name + ' de GitHub no coincide con el sha256 de version.json; no se guarda y se reintenta en el próximo arranque');
                return;
            }
            var datos = JSON.parse(texto);
            if (!esColeccion(datos) || datos.features.length !== nueva.features) {
                throw new Error('no coincide con version.json');
            }
            return cache.put(file.url, new Response(texto, {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Visor-Generado': remota.generado,
                    'X-Visor-Sha256': huella,
                    'X-Visor-Features': String(datos.features.length)
                }
            })).then(function () {
                console.log('⬇️ ' + file.name + ': datos nuevos guardados para el próximo arranque');
            });
        });
    }

    // crypto.subtle solo existe en un contexto seguro (la app abre en https://localhost).
    function puedeComprobarSha256() {
        var cripto = window.crypto;
        return !!(cripto && cripto.subtle && typeof cripto.subtle.digest === 'function' &&
            typeof window.TextEncoder === 'function');
    }

    // SHA-256 del texto en UTF-8, en hexadecimal y minúsculas, como el sha256 de version.json.
    function sha256(texto) {
        return window.crypto.subtle.digest('SHA-256', new window.TextEncoder().encode(texto)).then(function (resumen) {
            var bytes = new Uint8Array(resumen);
            var hex = '';
            for (var i = 0; i < bytes.length; i++) {
                hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
            }
            return hex;
        });
    }

    // === ARRANQUE ===

    // rada_por_derecho no tiene archivo: queda vacía, como antes.
    AppState.data.rada_por_derecho = AppState.data.rada_por_derecho || coleccionVacia();
    window.rada_por_derecho = AppState.data.rada_por_derecho;

    window.Datos = { cargar: cargar, cargado: cargado };

    var arrancado = false;
    function arrancar() {
        if (arrancado) return;
        arrancado = true;
        window.dispatchEvent(new Event('datos-cargados'));
        cargarCapasBase();
        if (esApp()) buscarActualizacion();
    }

    // Después de 'load' (y de todos sus oyentes): 'datos-cargados' una sola vez, las capas
    // base y, en la app, la búsqueda de datos nuevos.
    if (document.readyState === 'complete') {
        setTimeout(arrancar, 0);
    } else {
        window.addEventListener('load', function () { setTimeout(arrancar, 0); });
    }
}(window));
