#!/usr/bin/env node
'use strict';

// Actualización mensual del visor: exporta las capas desde la base de producción
// a una carpeta temporal, redondea sus coordenadas a 6 decimales, oculta los
// números de documento de personas naturales, las compara por ID con las
// publicadas y, solo con --aplicar, las copia a web y www junto con
// version.json. Nunca toca git ni escribe en la base.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
    CAPAS,
    DESTINOS,
    ARCHIVO_VERSION,
    prepararCapa,
    crearVersion,
    textoVersion,
    compararCapa,
    resumirRangos,
    leerPuntosShp,
    puntosShpFaltantes,
    clasificarFaltantes,
    evaluarAplicacion,
    copiarCapas,
    ErrorDeCopia,
} = require('./lib/actualizacion');

const MAX_LISTA = 50;

const AYUDA = `Uso: npm run actualizar -- --host <IP de producción> [opciones]

Exporta faja_poligono, faja_hito, uso_temporal y rada_fuente desde la base de
producción a una carpeta temporal, las compara por ID con las que publica el
visor y avisa si el SHP de RADA tiene puntos que la base todavía no tiene.
Por defecto solo muestra el reporte: no copia nada y nunca toca git.

Opciones:
  --host <IP>          Servidor PostgreSQL de producción (o la variable VISOR_DB_HOST).
  --aplicar            Después del reporte, copia a web y www las capas que cambiaron.
  --aceptar-bajas      Con --aplicar, permite copiar aunque se eliminen registros.
  --shp <ruta>         SHP de RADA a revisar (o la variable VISOR_SHP).
  --sisgeoalfa <dir>   Carpeta de Sisgeoalfa (por defecto, ../Sisgeoalfa).
  --visor <dir>        Raíz del visor donde copiar (por defecto, este repositorio).
  -h, --help           Muestra esta ayuda.

El control del SHP solo avisa: sin ruta, o si no puede leerlo, lo omite y sigue.
Para no repetir la ruta, guardala una vez en la variable (en Windows):
  setx VISOR_SHP "<ruta al RADA.shp>"

--aplicar prepara cada copia junto a su destino y recién después reemplaza los
archivos publicados. Si falla, dice cuáles quedaron reemplazados y cómo recuperarlos.

Las coordenadas se redondean a 6 decimales (unos 10 cm), sin simplificar: la
comparación ya usa las redondeadas y --aplicar copia las capas así, junto con
visor/geojson/version.json, que la app usa para bajar los datos nuevos.

No se publica el número de documento de una persona natural (DNI, RUC que
empieza con 10, carné de extranjería y pasaporte): en uso_temporal,
numero_documento queda en null si es un DNI o un RUC 10; en el resumen de
uso_temporal, faja_hito y faja_poligono y en el documento de rada_fuente, esos
números se cambian por ********. El RUC de las empresas (20...) queda.

Códigos de salida: 0 bien, 1 error, 2 copia frenada por bajas.
`;

class ErrorDeUso extends Error {}

function leerArgumentos(argv) {
    const opciones = { aplicar: false, aceptarBajas: false, ayuda: false };
    const conValor = { '--host': 'host', '--shp': 'shp', '--sisgeoalfa': 'sisgeoalfa', '--visor': 'visor' };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--aplicar') opciones.aplicar = true;
        else if (arg === '--aceptar-bajas') opciones.aceptarBajas = true;
        else if (arg === '-h' || arg === '--help') opciones.ayuda = true;
        else if (conValor[arg]) {
            const valor = argv[i + 1];
            if (valor === undefined || valor.startsWith('--')) throw new ErrorDeUso(`Falta el valor de ${arg}.`);
            opciones[conValor[arg]] = valor;
            i++;
        } else {
            throw new ErrorDeUso(`Opción desconocida: ${arg}. Usá --help para ver las opciones.`);
        }
    }
    return opciones;
}

function fallar(mensaje, codigo) {
    process.stderr.write(mensaje + '\n');
    return codigo;
}

function imprimir(base, finales, codigo) {
    const lineas = finales.length ? [...base, '', ...finales] : base;
    process.stdout.write(lineas.join('\n') + '\n');
    return codigo;
}

// "archivo 553, geometría 2": cuántos elementos cambiaron cada campo.
function resumirCampos(cambios) {
    const cuenta = new Map();
    for (const c of cambios) {
        for (const campo of c.campos) cuenta.set(campo, (cuenta.get(campo) || 0) + 1);
        if (c.geometria) cuenta.set('geometría', (cuenta.get('geometría') || 0) + 1);
    }
    return [...cuenta]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([campo, n]) => `${campo} ${n}`)
        .join(', ');
}

function lineaCapa(nombre, antes, despues, c) {
    if (c.sinCambios) return `${nombre}: sin cambios (${despues})`;
    // Un ID cuyo único cambio es tener un duplicado de más o de menos no suma campos.
    const campos = resumirCampos(c.cambios);
    const partes = [
        `${nombre}: ${antes} -> ${despues}`,
        `altas ${c.altas.length}${c.altas.length ? ` (${resumirRangos(c.altas)})` : ''}`,
        `bajas ${c.bajas.length}${c.bajas.length ? ` (${resumirRangos(c.bajas)})` : ''}`,
        `cambios ${c.cambios.length}${campos ? ` (${campos})` : ''}`,
    ];
    if (c.duplicados.publicada !== c.duplicados.nueva) {
        partes.push(`duplicados ${c.duplicados.publicada} -> ${c.duplicados.nueva}`);
    }
    // Elementos sin ID: "sin id N" en la capa nueva, o "sin id A -> N" si la publicada tenía otra cantidad.
    const { publicada, nueva } = c.sinId;
    if (publicada || nueva) {
        partes.push(`sin id ${publicada && publicada !== nueva ? `${publicada} -> ${nueva}` : nueva}`);
    }
    return partes.join(' | ');
}

function agregarLista(lineas, titulo, puntos) {
    if (!puntos.length) return;
    lineas.push(`  ${titulo} (${puntos.length}):`);
    for (const p of puntos.slice(0, MAX_LISTA)) {
        lineas.push(`    - ${p.archivo} (${p.x.toFixed(6)}, ${p.y.toFixed(6)})`);
    }
    if (puntos.length > MAX_LISTA) lineas.push(`    ... y ${puntos.length - MAX_LISTA} más.`);
}

function revisarShp(rutaShp, rada) {
    if (!rutaShp) return ['SHP de RADA: sin ruta; indicá --shp <ruta> o la variable VISOR_SHP para revisarlo.'];
    if (!fs.existsSync(rutaShp)) {
        return [`SHP de RADA: no encontré ${rutaShp}; usá --shp <ruta> para revisarlo.`];
    }
    // El control solo avisa: si el SHP no se puede leer, se omite y la actualización sigue.
    let puntos;
    try {
        puntos = leerPuntosShp(rutaShp);
    } catch (e) {
        return [`SHP de RADA: no pude leer ${rutaShp} (${e.message}); se omite el control.`];
    }
    const faltantes = puntosShpFaltantes(puntos, rada);
    const total = `${puntos.length} ${puntos.length === 1 ? 'punto' : 'puntos'}`;
    if (!faltantes.length) return [`SHP de RADA (${total}): todos están en producción.`];
    const lineas = [
        `SHP de RADA (${total}): ${faltantes.length} ${faltantes.length === 1 ? 'no está' : 'no están'} en producción.`,
    ];
    const { nuevos, otraCoordenada } = clasificarFaltantes(faltantes, rada);
    agregarLista(lineas, 'Nuevos, el importador los cargaría', nuevos);
    agregarLista(lineas, 'Mismo archivo con otra coordenada, el importador no los toca', otraCoordenada);
    return lineas;
}

// Interpreta un GeoJSON (tolera la marca BOM de UTF-8) y exige una FeatureCollection.
// Si no lo es, lanza un Error con el motivo.
function leerColeccion(bytes) {
    let texto = bytes.toString('utf8');
    if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
    let datos;
    try {
        datos = JSON.parse(texto);
    } catch (e) {
        throw new Error(`JSON mal formado: ${e.message}`);
    }
    if (!datos || datos.type !== 'FeatureCollection' || !Array.isArray(datos.features)) {
        throw new Error('se esperaba una FeatureCollection');
    }
    return datos;
}

// Compara bytes con un archivo; si falta o no se puede leer, cuenta como distinto.
function mismoContenido(bytes, ruta) {
    try {
        return bytes.equals(fs.readFileSync(ruta));
    } catch {
        return false;
    }
}

// Muestra las líneas que explican el error del generador (o las últimas).
function resumirSalidaGenerador(r) {
    const lineas = `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).filter((l) => l.trim());
    const errores = lineas.filter((l) => /error|❌/i.test(l));
    return (errores.length ? errores.slice(0, 3) : lineas.slice(-5)).map((l) => '  ' + l.trim());
}

function actualizar({ host, raizVisor, dirSisgeoalfa, generador, rutaShp, temporal, opciones, env }) {
    // 1. Exportar desde producción (el generador solo lee la base) a la carpeta temporal.
    const r = spawnSync(process.execPath, [generador], {
        cwd: dirSisgeoalfa,
        env: { ...env, DB_HOST: host, VISOR_GEOJSON_DIR: temporal },
        encoding: 'utf8',
    });
    if (r.status !== 0) {
        const codigo = r.error ? r.error.message : r.status;
        return fallar(
            [`La exportación desde producción falló (código ${codigo}).`, ...resumirSalidaGenerador(r)].join('\n'),
            1,
        );
    }

    // 2. Validar lo exportado y compararlo con lo publicado.
    const comparaciones = {};
    const lineasCapas = [];
    const avisos = [];
    const aCopiar = [];
    // Por archivo, los bytes y elementos de la capa exportada (ya preparada) y de la publicada.
    const exportadas = {};
    const publicadas = {};
    let radaNueva = null;
    for (const capa of CAPAS) {
        const [web, www] = DESTINOS.map((sub) => path.join(temporal, sub, capa.archivo));
        for (const ruta of [web, www]) {
            if (!fs.existsSync(ruta)) {
                return fallar(`La exportación no generó ${path.relative(temporal, ruta).split(path.sep).join('/')}.`, 1);
            }
        }
        const bytesWeb = fs.readFileSync(web);
        if (!bytesWeb.equals(fs.readFileSync(www))) {
            return fallar(`La exportación dejó distintas las copias web y www de ${capa.nombre}.`, 1);
        }
        let nueva;
        try {
            nueva = leerColeccion(bytesWeb);
        } catch (e) {
            return fallar(`La exportación de ${capa.nombre} no es un GeoJSON válido (${e.message}).`, 1);
        }
        const [pubWeb, pubWww] = DESTINOS.map((sub) => path.join(raizVisor, sub, capa.archivo));
        if (!fs.existsSync(pubWeb)) return fallar(`No encontré ${capa.archivo} en el visor (${pubWeb}).`, 1);
        const bytesPubWeb = fs.readFileSync(pubWeb);
        let publicada;
        try {
            publicada = leerColeccion(bytesPubWeb);
        } catch (e) {
            return fallar(
                `El archivo publicado ${DESTINOS[0]}/${capa.archivo} no es un GeoJSON válido (${e.message}).`,
                1,
            );
        }
        // Si la copia www falta o no se puede leer, cuenta como distinta y --aplicar la repone.
        const publicadasIguales = mismoContenido(bytesPubWeb, pubWww);

        // Se compara y se publica la capa preparada. Sus coordenadas van redondeadas a 6
        // decimales (unos 10 cm): lo que cambia después del sexto decimal no cuenta como
        // cambio. En todas las capas van ocultos los números de DNI, RUC 10, carné de
        // extranjería y pasaporte, así que ocultarlos no cuenta como cambio cada mes.
        const preparada = prepararCapa(nueva);
        exportadas[capa.archivo] = { bytes: Buffer.from(JSON.stringify(preparada)), features: preparada.features.length };
        publicadas[capa.archivo] = { bytes: bytesPubWeb, features: publicada.features.length };

        const c = compararCapa(publicada, preparada, capa.id);
        comparaciones[capa.nombre] = c;
        lineasCapas.push(lineaCapa(capa.nombre, publicada.features.length, nueva.features.length, c));
        if (!publicadasIguales) {
            avisos.push(`Aviso: en el visor, web y www de ${capa.nombre} no coinciden; --aplicar las deja iguales.`);
        }
        if (!c.sinCambios || !publicadasIguales) aCopiar.push(capa);
        // El control del SHP compara con las coordenadas exactas de producción.
        if (capa.nombre === 'rada_fuente') radaNueva = nueva;
    }

    // 3. Revisar el SHP de RADA contra lo que tiene producción (solo avisa).
    const lineasShp = revisarShp(rutaShp, radaNueva);

    // 4. Informar y, solo con --aplicar, copiar.
    const base = [`Actualización del visor desde producción (${host})`, '', ...lineasCapas, ...avisos, '', ...lineasShp];
    if (!aCopiar.length) return imprimir(base, ['El visor ya está al día.'], 0);
    if (!opciones.aplicar) {
        const nombres = aCopiar.map((c) => c.nombre).join(', ');
        return imprimir(base, [`Hay cambios en: ${nombres}. Para copiarlos a web y www, repetí con --aplicar.`], 0);
    }
    // Con --aplicar, el reporte completo sale antes de tocar el visor: queda a la vista aunque la copia falle.
    imprimir(base, [], 0);
    const evaluacion = evaluarAplicacion(comparaciones, { aceptarBajas: opciones.aceptarBajas });
    if (!evaluacion.permitido) {
        return fallar(
            `Hay bajas en: ${evaluacion.capasConBajas.join(', ')}. No copié nada; si son correctas, repetí con --aceptar-bajas.`,
            2,
        );
    }
    const archivos = aCopiar.map((c) => c.archivo);
    // Se copian las capas preparadas y version.json, que describe las cuatro capas como
    // quedan publicadas. version.json va último: se reemplaza después de las capas.
    const version = textoVersion(
        crearVersion(
            CAPAS.map((capa) => ({
                archivo: capa.archivo,
                ...(archivos.includes(capa.archivo) ? exportadas : publicadas)[capa.archivo],
            })),
        ),
    );
    for (const sub of DESTINOS) {
        for (const archivo of archivos) fs.writeFileSync(path.join(temporal, sub, archivo), exportadas[archivo].bytes);
        fs.writeFileSync(path.join(temporal, sub, ARCHIVO_VERSION), version);
    }
    try {
        copiarCapas(temporal, raizVisor, [...archivos, ARCHIVO_VERSION]);
    } catch (e) {
        if (e instanceof ErrorDeCopia) return fallar(e.message, 1);
        throw e;
    }
    const finales = [
        `Copiado a web y www: ${archivos.join(', ')}.`,
        'Git queda en tus manos: revisá con git status y decidí el commit.',
    ];
    process.stdout.write(['', ...finales].join('\n') + '\n');
    return 0;
}

function main(argv, env) {
    let opciones;
    try {
        opciones = leerArgumentos(argv);
    } catch (e) {
        if (e instanceof ErrorDeUso) return fallar(e.message, 1);
        throw e;
    }
    if (opciones.ayuda) {
        process.stdout.write(AYUDA);
        return 0;
    }
    const host = opciones.host || env.VISOR_DB_HOST;
    if (!host) return fallar('Falta el host de producción: usá --host <IP> o la variable VISOR_DB_HOST.', 1);

    const raizVisor = path.resolve(opciones.visor || path.join(__dirname, '..'));
    const dirSisgeoalfa = path.resolve(opciones.sisgeoalfa || path.join(__dirname, '..', '..', 'Sisgeoalfa'));
    const generador = path.join(dirSisgeoalfa, 'scripts', 'generar-geojson.js');
    if (!fs.existsSync(generador)) {
        return fallar(`No encontré el generador de Sisgeoalfa en ${generador}; usá --sisgeoalfa <carpeta>.`, 1);
    }
    // Sin ruta no hay valor por defecto: el control del SHP se omite con un aviso.
    const rutaShp = opciones.shp || env.VISOR_SHP || null;

    const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'visor-actualizar-'));
    try {
        return actualizar({ host, raizVisor, dirSisgeoalfa, generador, rutaShp, temporal, opciones, env });
    } finally {
        fs.rmSync(temporal, { recursive: true, force: true });
    }
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2), process.env);
}

module.exports = { AYUDA, main };
