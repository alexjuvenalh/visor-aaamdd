#!/usr/bin/env node
'use strict';

// Genera los íconos de Android, el splash, los íconos web y los gráficos de
// Google Play a partir de las dos fuentes vectoriales aprobadas:
//   recursos/icono.svg  ícono completo (cuadrado redondeado con la gota y el río)
//   recursos/gota.svg   solo la gota, fondo transparente; su viewBox se ajusta
//                       a la gota y el generador la centra con él
// Al final comprueba tamaños, canal alfa y zonas seguras de todo lo escrito.
// Requiere sharp instalado FUERA del repositorio (ver recursos/README.md).
// Uso: node recursos/generar-iconos.js [--hoja <archivo.png>]

const fs = require('fs');
const path = require('path');

let sharp;
try {
  sharp = require('sharp');
} catch (error) {
  console.error('No se encontró el módulo "sharp". Instálalo en una carpeta temporal');
  console.error('y define NODE_PATH antes de ejecutar este script (ver recursos/README.md).');
  process.exit(1);
}

const RAIZ = path.resolve(__dirname, '..');
const RES = path.join(RAIZ, 'android', 'app', 'src', 'main', 'res');
const IMAGENES = path.join(RAIZ, 'imagenes');
const PLAY = path.join(__dirname, 'play');

// Colores.
const FONDO = '#10303A'; // fondo a sangre, del ícono adaptativo y del splash
const FONDO_CLARO = '#1D4B56'; // extremo claro del degradado del gráfico de Play
const RGB_FONDO = [1, 3, 5].map((inicio) => parseInt(FONDO.slice(inicio, inicio + 2), 16));

// Alto de la caja (viewBox) de gota.svg respecto del lienzo de cada salida.
const GOTA_EN_ICONO = 832 / 1024; // la misma escala que en icono.svg (620 × 1,3419 / 1024)
const GOTA_ADAPTATIVO_DP = 72 * GOTA_EN_ICONO; // de un lienzo de 108 dp, del que se ven 72 dp
const GOTA_MASCARA = 0.6; // icono-maskable: la gota queda dentro del 60 % central
const GOTA_SPLASH = 0.278; // del lado corto: la gota visible ocupa ~27 %

// Zonas seguras que se comprueban al final.
const ZONA_SEGURA_DP = 33; // radio del círculo seguro de 66 dp del ícono adaptativo
const ZONA_MASCARA = 0.4; // radio del círculo del 80 % del ícono maskable

const DENSIDADES = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];

// Gráfico destacado de Google Play.
const FUENTE = "'Segoe UI', Roboto, Arial, sans-serif";
const TITULO = 'Visor Hídrico MDD';
const LEMA = ['Fajas marginales, hitos y RADA', 'de Madre de Dios']; // una entrada por línea
const INSIGNIA = 'Proyecto personal no oficial';

const n = (valor) => Number(valor.toFixed(3));
const relativo = (archivo) => path.relative(RAIZ, archivo).split(path.sep).join('/');
const escaparXml = (texto) => String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function leerSvg(archivo) {
  const texto = fs.readFileSync(archivo, 'utf8');
  const raiz = texto.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/);
  if (!raiz) throw new Error(`No es un SVG válido: ${archivo}`);
  const caja = raiz[1].match(/viewBox="([^"]+)"/);
  if (!caja) throw new Error(`El SVG necesita un viewBox: ${archivo}`);
  const [x, y, ancho, alto] = caja[1].trim().split(/[\s,]+/).map(Number);
  if (![x, y, ancho, alto].every(Number.isFinite) || ancho <= 0 || alto <= 0) {
    throw new Error(`viewBox inválido en ${archivo}`);
  }
  return { x, y, ancho, alto, interior: raiz[2].replace(/<title>[\s\S]*?<\/title>/g, '').trim() };
}

const ICONO = leerSvg(path.join(__dirname, 'icono.svg'));
const GOTA = leerSvg(path.join(__dirname, 'gota.svg'));

// Inserta una fuente como <svg> anidado, con sus ids prefijados para que no choquen.
function anidar(fuente, prefijo, x, y, ancho, alto) {
  const interior = fuente.interior
    .replace(/\bid="([^"]+)"/g, `id="${prefijo}$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefijo}$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${prefijo}$1"`);
  const caja = `${fuente.x} ${fuente.y} ${fuente.ancho} ${fuente.alto}`;
  return `<svg x="${n(x)}" y="${n(y)}" width="${n(ancho)}" height="${n(alto)}" viewBox="${caja}">${interior}</svg>`;
}

function documento(ancho, alto, contenido, caja = `0 0 ${ancho} ${alto}`) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${ancho}" height="${alto}" viewBox="${caja}">${contenido}</svg>`;
}

const icono = (lado) => anidar(ICONO, 'icono-', 0, 0, lado, lado);
const fondo = (ancho, alto) => `<rect width="${ancho}" height="${alto}" fill="${FONDO}"/>`;

function gotaCentrada(ancho, alto, altoGota) {
  const anchoGota = (altoGota * GOTA.ancho) / GOTA.alto;
  return anidar(GOTA, 'gota-', (ancho - anchoGota) / 2, (alto - altoGota) / 2, anchoGota, altoGota);
}

const escritos = [];

// modo: 'alfa' (RGBA), 'opaco' (RGB, sin canal alfa) u 'opaco-alfa' (RGBA totalmente opaco).
async function escribirPng(svg, destino, modo) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  let imagen = sharp(Buffer.from(svg));
  if (modo !== 'alfa') imagen = imagen.flatten({ background: FONDO });
  if (modo !== 'opaco') imagen = imagen.ensureAlpha();
  await imagen.png({ compressionLevel: 9 }).toFile(destino);
  escritos.push(destino);
}

function escribirTexto(destino, texto) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, texto);
  escritos.push(destino);
}

async function android() {
  for (const [densidad, factor] of DENSIDADES) {
    const carpeta = path.join(RES, `mipmap-${densidad}`);
    const lado = 48 * factor;
    const radio = lado / 2;
    await escribirPng(documento(lado, lado, icono(lado)), path.join(carpeta, 'ic_launcher.png'), 'alfa');
    await escribirPng(
      documento(lado, lado,
        `<defs><clipPath id="recorte-circular"><circle cx="${radio}" cy="${radio}" r="${radio}"/></clipPath></defs>` +
        `<g clip-path="url(#recorte-circular)">${icono(lado)}</g>`),
      path.join(carpeta, 'ic_launcher_round.png'), 'alfa');
    const ladoFrente = 108 * factor;
    await escribirPng(
      documento(ladoFrente, ladoFrente, gotaCentrada(108, 108, GOTA_ADAPTATIVO_DP), '0 0 108 108'),
      path.join(carpeta, 'ic_launcher_foreground.png'), 'alfa');
  }
  escribirTexto(path.join(RES, 'values', 'ic_launcher_background.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
    `    <color name="ic_launcher_background">${FONDO}</color>\n</resources>\n`);
}

// Rehace cada drawable*/splash.png con su tamaño y orientación actuales.
async function splash() {
  const hechos = [];
  const carpetas = fs.readdirSync(RES).filter((carpeta) => /^drawable/.test(carpeta)).sort();
  for (const carpeta of carpetas) {
    const destino = path.join(RES, carpeta, 'splash.png');
    if (!fs.existsSync(destino)) continue;
    const { width: ancho, height: alto } = await sharp(fs.readFileSync(destino)).metadata();
    const altoGota = GOTA_SPLASH * Math.min(ancho, alto);
    await escribirPng(documento(ancho, alto, fondo(ancho, alto) + gotaCentrada(ancho, alto, altoGota)), destino, 'opaco');
    hechos.push({ destino, ancho, alto });
  }
  return hechos;
}

async function web() {
  await escribirPng(documento(48, 48, icono(48)), path.join(IMAGENES, 'favicon.png'), 'alfa');
  await escribirPng(documento(180, 180, fondo(180, 180) + gotaCentrada(180, 180, GOTA_EN_ICONO * 180)),
    path.join(IMAGENES, 'apple-touch-icon.png'), 'opaco');
  for (const lado of [192, 512]) {
    await escribirPng(documento(lado, lado, icono(lado)), path.join(IMAGENES, `icono-${lado}.png`), 'alfa');
  }
  await escribirPng(documento(512, 512, fondo(512, 512) + gotaCentrada(512, 512, GOTA_MASCARA * 512)),
    path.join(IMAGENES, 'icono-maskable-512.png'), 'opaco');
}

// Ancho de la tinta de un texto, medido renderizándolo con las mismas fuentes.
async function medirTexto(texto, tamano, peso) {
  const alto = Math.ceil(tamano * 2);
  const svg = documento(4000, alto,
    `<rect width="4000" height="${alto}" fill="#FFFFFF"/>` +
    `<text x="${tamano}" y="${Math.round(tamano * 1.4)}" font-family="${FUENTE}" font-size="${tamano}" ` +
    `font-weight="${peso}" fill="#000000">${escaparXml(texto)}</text>`);
  const { info } = await sharp(Buffer.from(svg))
    .flatten({ background: '#FFFFFF' })
    .trim({ background: '#FFFFFF', threshold: 10 })
    .toBuffer({ resolveWithObject: true });
  return info.width;
}

async function tamanoQueCabe(lineas, tamano, peso, disponible) {
  let mayor = 0;
  for (const linea of lineas) mayor = Math.max(mayor, await medirTexto(linea, tamano, peso));
  return mayor <= disponible ? tamano : Math.floor((tamano * disponible) / mayor);
}

async function svgGraficoPlay() {
  const ancho = 1024;
  const alto = 500;
  const lado = 264;
  const xIcono = 84;
  const yIcono = (alto - lado) / 2;
  const x0 = xIcono + lado + 52;
  const disponible = ancho - x0 - 64;

  const tamTitulo = await tamanoQueCabe([TITULO], 58, 700, disponible);
  const tamLema = await tamanoQueCabe(LEMA, 28, 400, disponible);
  const pasoLema = Math.round(tamLema * 1.3);
  const tamInsignia = 17;
  const altoInsignia = 36;
  const anchoInsignia = (await medirTexto(INSIGNIA, tamInsignia, 600)) + 34;

  // Bloque de texto centrado verticalmente con el ícono.
  const altoMayusculas = 0.7 * tamTitulo;
  const baseTituloALema = Math.round(tamLema * 1.75);
  const lemaAInsignia = 26;
  const bloque = altoMayusculas + baseTituloALema + pasoLema * (LEMA.length - 1) + lemaAInsignia + altoInsignia;
  const baseTitulo = alto / 2 - bloque / 2 + altoMayusculas;
  const baseLema = baseTitulo + baseTituloALema;
  const yInsignia = baseLema + pasoLema * (LEMA.length - 1) + lemaAInsignia;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}">`,
    '  <!-- Generado por recursos/generar-iconos.js: edita el script, no este archivo. -->',
    '  <defs>',
    `    <linearGradient id="grafico-fondo" gradientUnits="userSpaceOnUse" x1="0" y1="${alto}" x2="${ancho}" y2="0">`,
    `      <stop offset="0" stop-color="${FONDO}"/>`,
    `      <stop offset="1" stop-color="${FONDO_CLARO}"/>`,
    '    </linearGradient>',
    // La sombra se calcula en sRGB, como en los editores gráficos.
    '    <filter id="grafico-sombra" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">',
    '      <feGaussianBlur in="SourceAlpha" stdDeviation="12"/>',
    '      <feOffset dy="8" result="desenfoque"/>',
    '      <feFlood flood-color="#000000" flood-opacity="0.4"/>',
    '      <feComposite in2="desenfoque" operator="in"/>',
    '      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>',
    '    </filter>',
    '  </defs>',
    `  <rect width="${ancho}" height="${alto}" fill="url(#grafico-fondo)"/>`,
    `  <g filter="url(#grafico-sombra)">${anidar(ICONO, 'icono-', xIcono, yIcono, lado, lado)}</g>`,
    `  <g font-family="${FUENTE}">`,
    `    <text x="${x0}" y="${n(baseTitulo)}" font-size="${tamTitulo}" font-weight="700" fill="#FFFFFF">${escaparXml(TITULO)}</text>`,
    ...LEMA.map((linea, i) =>
      `    <text x="${x0}" y="${n(baseLema + i * pasoLema)}" font-size="${tamLema}" fill="#CFE4EA">${escaparXml(linea)}</text>`),
    `    <rect x="${x0 + 1}" y="${n(yInsignia)}" width="${anchoInsignia}" height="${altoInsignia}" rx="${altoInsignia / 2}" ` +
      'fill="none" stroke="#FFFFFF" stroke-opacity="0.75" stroke-width="1.5"/>',
    `    <text x="${n(x0 + 1 + anchoInsignia / 2)}" y="${n(yInsignia + altoInsignia / 2 + 0.35 * tamInsignia)}" ` +
      `font-size="${tamInsignia}" font-weight="600" fill="#E6F2F5" text-anchor="middle">${escaparXml(INSIGNIA)}</text>`,
    '  </g>',
    '</svg>',
    '',
  ].join('\n');
}

async function play() {
  await escribirPng(documento(512, 512, fondo(512, 512) + gotaCentrada(512, 512, GOTA_EN_ICONO * 512)),
    path.join(PLAY, 'icono-512.png'), 'opaco-alfa');
  const svg = await svgGraficoPlay();
  escribirTexto(path.join(PLAY, 'grafico-1024x500.svg'), svg);
  await escribirPng(svg, path.join(PLAY, 'grafico-1024x500.png'), 'opaco');
}

async function pixeles(archivo) {
  const { data, info } = await sharp(fs.readFileSync(archivo)).raw().toBuffer({ resolveWithObject: true });
  return { data, ancho: info.width, alto: info.height, canales: info.channels };
}

// Caja y radio máximo (esquina más lejana de cada píxel, desde el centro) de los píxeles con tinta.
function tinta(p, conTinta) {
  const cx = p.ancho / 2;
  const cy = p.alto / 2;
  let radio = 0;
  let caja = null;
  for (let y = 0; y < p.alto; y++) {
    for (let x = 0; x < p.ancho; x++) {
      if (!conTinta(p.data, (y * p.ancho + x) * p.canales)) continue;
      const dx = Math.max(Math.abs(x - cx), Math.abs(x + 1 - cx));
      const dy = Math.max(Math.abs(y - cy), Math.abs(y + 1 - cy));
      radio = Math.max(radio, Math.hypot(dx, dy));
      if (!caja) caja = { x0: x, y0: y, x1: x + 1, y1: y + 1 };
      caja.x0 = Math.min(caja.x0, x);
      caja.x1 = Math.max(caja.x1, x + 1);
      caja.y1 = y + 1;
    }
  }
  return { radio, caja };
}

const conAlfa = (datos, i) => datos[i + 3] > 0;
const distintoDelFondo = (datos, i) =>
  datos[i] !== RGB_FONDO[0] || datos[i + 1] !== RGB_FONDO[1] || datos[i + 2] !== RGB_FONDO[2];

async function comprobar(splashes) {
  const fallos = [];
  const exigir = (condicion, mensaje) => {
    if (!condicion) fallos.push(mensaje);
  };
  async function revisar(archivo, ancho, alto, canales) {
    const p = await pixeles(archivo);
    exigir(p.ancho === ancho && p.alto === alto,
      `${relativo(archivo)}: mide ${p.ancho}x${p.alto}; se esperaba ${ancho}x${alto}`);
    exigir(p.canales === canales, `${relativo(archivo)}: tiene ${p.canales} canales; se esperaban ${canales}`);
    return p;
  }
  const alfa = (p, x, y) => p.data[(y * p.ancho + x) * p.canales + 3];
  function esquinasTransparentes(p, archivo) {
    exigir(alfa(p, 0, 0) === 0 && alfa(p, p.ancho - 1, p.alto - 1) === 0,
      `${relativo(archivo)}: las esquinas deberían ser transparentes`);
    exigir(alfa(p, p.ancho >> 1, p.alto >> 1) === 255, `${relativo(archivo)}: el centro debería ser opaco`);
  }

  let radioFrente = 0;
  for (const [densidad, factor] of DENSIDADES) {
    const carpeta = path.join(RES, `mipmap-${densidad}`);
    for (const nombre of ['ic_launcher.png', 'ic_launcher_round.png']) {
      const archivo = path.join(carpeta, nombre);
      esquinasTransparentes(await revisar(archivo, 48 * factor, 48 * factor, 4), archivo);
    }
    const frente = path.join(carpeta, 'ic_launcher_foreground.png');
    const { radio, caja } = tinta(await revisar(frente, 108 * factor, 108 * factor, 4), conAlfa);
    exigir(caja !== null, `${relativo(frente)}: está vacío`);
    exigir(radio <= ZONA_SEGURA_DP * factor,
      `${relativo(frente)}: la gota sale del círculo seguro de 66 dp (radio ${(radio / factor).toFixed(2)} dp)`);
    radioFrente = Math.max(radioFrente, radio / factor);
  }
  const xmlFondo = path.join(RES, 'values', 'ic_launcher_background.xml');
  exigir(fs.readFileSync(xmlFondo, 'utf8').includes(`>${FONDO}<`), `${relativo(xmlFondo)}: no tiene el color ${FONDO}`);

  const proporciones = [];
  for (const { destino, ancho, alto } of splashes) {
    const { caja } = tinta(await revisar(destino, ancho, alto, 3), distintoDelFondo);
    exigir(caja !== null, `${relativo(destino)}: no se ve la gota`);
    if (!caja) continue;
    const proporcion = (caja.y1 - caja.y0) / Math.min(ancho, alto);
    proporciones.push(proporcion);
    exigir(proporcion > 0.25 && proporcion < 0.29,
      `${relativo(destino)}: la gota ocupa el ${(proporcion * 100).toFixed(1)} % del lado corto`);
    exigir(Math.abs((caja.x0 + caja.x1 - ancho) / 2) <= 2 && Math.abs((caja.y0 + caja.y1 - alto) / 2) <= 2,
      `${relativo(destino)}: la gota no está centrada`);
  }

  const favicon = path.join(IMAGENES, 'favicon.png');
  esquinasTransparentes(await revisar(favicon, 48, 48, 4), favicon);
  const apple = path.join(IMAGENES, 'apple-touch-icon.png');
  const pApple = await revisar(apple, 180, 180, 3);
  exigir(!distintoDelFondo(pApple.data, 0), `${relativo(apple)}: debería ser a sangre (esquina con ${FONDO})`);
  for (const lado of [192, 512]) {
    const archivo = path.join(IMAGENES, `icono-${lado}.png`);
    esquinasTransparentes(await revisar(archivo, lado, lado, 4), archivo);
  }
  const mascara = path.join(IMAGENES, 'icono-maskable-512.png');
  const { radio: radioMascara, caja: cajaMascara } = tinta(await revisar(mascara, 512, 512, 3), distintoDelFondo);
  const margen = ((1 - GOTA_MASCARA) / 2) * 512;
  exigir(cajaMascara !== null && radioMascara <= ZONA_MASCARA * 512,
    `${relativo(mascara)}: la gota sale del círculo del 80 %`);
  exigir(cajaMascara !== null && cajaMascara.x0 >= margen && cajaMascara.y0 >= margen &&
    cajaMascara.x1 <= 512 - margen && cajaMascara.y1 <= 512 - margen,
  `${relativo(mascara)}: la gota sale del 60 % central`);

  const iconoPlay = path.join(PLAY, 'icono-512.png');
  const pPlay = await revisar(iconoPlay, 512, 512, 4);
  let alfaMinimo = 255;
  for (let i = 3; i < pPlay.data.length; i += 4) alfaMinimo = Math.min(alfaMinimo, pPlay.data[i]);
  exigir(alfaMinimo === 255, `${relativo(iconoPlay)}: debería ser totalmente opaco`);
  await revisar(path.join(PLAY, 'grafico-1024x500.png'), 1024, 500, 3);

  return { fallos, radioFrente, radioMascara: radioMascara / 512, proporciones };
}

// Hoja de contacto para revisar todo de un vistazo (opcional, --hoja).
function superelipse(centro, radio, exponente) {
  const puntos = [];
  for (let i = 0; i < 360; i++) {
    const t = (i * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    puntos.push(`${n(centro + radio * Math.sign(c) * Math.abs(c) ** (2 / exponente))},` +
      `${n(centro + radio * Math.sign(s) * Math.abs(s) ** (2 / exponente))}`);
  }
  return `M${puntos.join('L')}Z`;
}

async function vistaAdaptativa(forma, lado) {
  // 432 px = 108 dp en xxxhdpi; el lanzador muestra los 72 dp centrales (288 px).
  const frente = fs.readFileSync(path.join(RES, 'mipmap-xxxhdpi', 'ic_launcher_foreground.png'));
  const compuesto = await sharp({ create: { width: 432, height: 432, channels: 4, background: FONDO } })
    .composite([{ input: frente }]).png().toBuffer();
  const visible = await sharp(compuesto).extract({ left: 72, top: 72, width: 288, height: 288 }).png().toBuffer();
  const silueta = forma === 'circulo' ? '<circle cx="144" cy="144" r="144"/>' : `<path d="${superelipse(144, 144, 4)}"/>`;
  const recortado = await sharp(visible)
    .composite([{ input: Buffer.from(documento(288, 288, silueta)), blend: 'dest-in' }]).png().toBuffer();
  return sharp(recortado).resize(lado, lado).png().toBuffer();
}

async function hojaDeContacto(destino) {
  const ancho = 1840;
  const alto = 1490;
  const capas = [];
  const dibujo = [
    `<text x="40" y="38" font-size="22" font-weight="700">${escaparXml(`${TITULO}: hoja de contacto`)}</text>`,
  ];
  async function poner(entrada, x, y, w, h, etiqueta, ranura = w) {
    const imagen = await sharp(entrada).resize(w, h).png().toBuffer();
    const izquierda = Math.round(x + (ranura - w) / 2);
    capas.push({ input: imagen, left: izquierda, top: y });
    dibujo.push(`<text x="${n(x + ranura / 2)}" y="${y + h + 24}" text-anchor="middle">${escaparXml(etiqueta)}</text>`);
    return izquierda;
  }
  const leer = (...partes) => fs.readFileSync(path.join(...partes));

  await poner(leer(PLAY, 'grafico-1024x500.png'), 40, 56, 1024, 500, 'Play: gráfico destacado 1024×500');
  await poner(leer(PLAY, 'icono-512.png'), 1104, 56, 512, 512, 'Play: ícono 512 (Google aplica la máscara)');

  const fila = 630;
  let x = 40;
  const ranuras = [
    [leer(RES, 'mipmap-xxxhdpi', 'ic_launcher.png'), 192, 'ic_launcher xxxhdpi'],
    [leer(RES, 'mipmap-xxxhdpi', 'ic_launcher_round.png'), 192, 'ic_launcher_round xxxhdpi'],
    [await vistaAdaptativa('circulo', 192), 192, 'Adaptativo: círculo'],
    [await vistaAdaptativa('squircle', 192), 192, 'Adaptativo: squircle'],
    [leer(RES, 'mipmap-mdpi', 'ic_launcher.png'), 48, 'Ícono 48 px', 150],
    [leer(IMAGENES, 'favicon.png'), 48, 'favicon 48', 150],
    [leer(IMAGENES, 'apple-touch-icon.png'), 180, 'apple-touch 180'],
    [leer(IMAGENES, 'icono-maskable-512.png'), 256, 'maskable 512 (círculo 80 %)'],
  ];
  for (const [entrada, lado, etiqueta, ranura = lado] of ranuras) {
    const izquierda = await poner(entrada, x, fila, lado, lado, etiqueta, ranura);
    if (etiqueta.startsWith('maskable')) {
      dibujo.push(`<circle cx="${izquierda + lado / 2}" cy="${fila + lado / 2}" r="${n(ZONA_MASCARA * lado)}" ` +
        'fill="none" stroke="#FF5252" stroke-width="2" stroke-dasharray="6 4"/>');
    }
    x += ranura + 32;
  }

  const vertical = path.join(RES, 'drawable-port-xxhdpi', 'splash.png');
  const horizontal = path.join(RES, 'drawable-land-xhdpi', 'splash.png');
  const mv = await sharp(fs.readFileSync(vertical)).metadata();
  const mh = await sharp(fs.readFileSync(horizontal)).metadata();
  const anchoVertical = Math.round((mv.width * 480) / mv.height);
  await poner(fs.readFileSync(vertical), 40, 960, anchoVertical, 480, `Splash vertical (${mv.width}×${mv.height})`);
  await poner(fs.readFileSync(horizontal), 40 + anchoVertical + 40, 960, Math.round((mh.width * 480) / mh.height), 480,
    `Splash horizontal (${mh.width}×${mh.height})`);

  const rotulos = documento(ancho, alto,
    `<g font-family="${FUENTE}" font-size="15" fill="#22313A">${dibujo.join('')}</g>`);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  await sharp({ create: { width: ancho, height: alto, channels: 4, background: '#E9EEF0' } })
    .composite([...capas, { input: Buffer.from(rotulos), left: 0, top: 0 }])
    .flatten({ background: '#E9EEF0' })
    .png({ compressionLevel: 9 })
    .toFile(destino);
}

async function principal() {
  const argumentos = process.argv.slice(2);
  let hoja = null;
  if (argumentos.length === 2 && argumentos[0] === '--hoja') hoja = path.resolve(argumentos[1]);
  else if (argumentos.length) {
    console.error('Uso: node recursos/generar-iconos.js [--hoja <archivo.png>]');
    process.exit(2);
  }
  sharp.cache(false);

  await android();
  const splashes = await splash();
  await web();
  await play();
  console.log(`Escritos ${escritos.length} archivos:`);
  for (const archivo of escritos) console.log(`  ${relativo(archivo)}`);

  const { fallos, radioFrente, radioMascara, proporciones } = await comprobar(splashes);
  if (fallos.length) {
    console.error(`Comprobación: ${fallos.length} fallo(s)`);
    for (const fallo of fallos) console.error(`  - ${fallo}`);
    process.exit(1);
  }
  const porcentaje = (valor) => `${(valor * 100).toFixed(1)} %`;
  console.log('Comprobación: OK (tamaños, canales y alfa de todas las salidas).');
  console.log(`  Adaptativo: la gota llega a ${radioFrente.toFixed(2)} dp del centro (máximo ${ZONA_SEGURA_DP}).`);
  console.log(`  Maskable: la gota llega al ${porcentaje(radioMascara)} del lado (máximo ${porcentaje(ZONA_MASCARA)}).`);
  console.log(`  Splash: la gota ocupa del ${porcentaje(Math.min(...proporciones))} al ` +
    `${porcentaje(Math.max(...proporciones))} del lado corto.`);

  if (hoja) {
    await hojaDeContacto(hoja);
    console.log(`Hoja de contacto: ${hoja}`);
  }
}

principal().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
