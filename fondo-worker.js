/*
 * fondo-worker.js - Recompresión y preview del fondo propio fuera del hilo
 * principal (OffscreenCanvas + createImageBitmap en un Web Worker dedicado).
 *
 * Mensaje de entrada:
 *   { dataUrl, hacerCompleta, ladoMaximo, calidad,
 *     ladoPreview, calidadPreview, caracteresPreview }
 * Respuesta: { ok: true, recortada, preview } o { ok: false, error }.
 * `recortada` es la foto completa recomprimida (JPEG, solo si es más pequeña
 * que la original); `preview` es la miniatura JPEG de arranque. La CSP permite
 * worker-src 'self'.
 */
'use strict';

function dataUrlABlob(dataUrl) {
  const coma = dataUrl.indexOf(',');
  if (coma === -1) throw new Error('data URL inválida');
  const cabecera = dataUrl.slice(0, coma);
  const tipo = (/^data:([^;]+)/i.exec(cabecera) || [])[1] || 'image/png';
  const binario = atob(dataUrl.slice(coma + 1));
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}

async function blobADataUrlJpeg(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binario = '';
  const paso = 0x8000;
  for (let i = 0; i < bytes.length; i += paso) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + paso));
  }
  return 'data:image/jpeg;base64,' + btoa(binario);
}

async function jpegDeLienzo(bitmap, ancho, alto, calidad) {
  const lienzo = new OffscreenCanvas(ancho, alto);
  const contexto = lienzo.getContext('2d');
  if (!contexto) return '';
  contexto.drawImage(bitmap, 0, 0, ancho, alto);
  const blob = await lienzo.convertToBlob({ type: 'image/jpeg', quality: calidad });
  return blobADataUrlJpeg(blob);
}

self.onmessage = async (e) => {
  const datos = e && e.data;
  let bitmap = null;
  try {
    if (!datos || typeof datos.dataUrl !== 'string' || !datos.dataUrl) {
      self.postMessage({ ok: false, error: 'sin imagen' });
      return;
    }
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') {
      self.postMessage({ ok: false, error: 'sin OffscreenCanvas' });
      return;
    }
    const original = datos.dataUrl;
    bitmap = await createImageBitmap(dataUrlABlob(original));
    const ancho = Number(bitmap.width) || 0;
    const alto = Number(bitmap.height) || 0;
    if (ancho <= 0 || alto <= 0) {
      self.postMessage({ ok: false, error: 'imagen vacía' });
      return;
    }

    let recortada = '';
    if (datos.hacerCompleta === true) {
      const lado = Number(datos.ladoMaximo) || 1920;
      const calidad = Number(datos.calidad) || 0.82;
      const factor = Math.min(1, lado / Math.max(ancho, alto));
      const w = Math.max(1, Math.round(ancho * factor));
      const h = Math.max(1, Math.round(alto * factor));
      const url = await jpegDeLienzo(bitmap, w, h, calidad);
      if (typeof url === 'string' && /^data:image\/jpeg;base64,/.test(url) &&
          url.length < original.length) {
        recortada = url;
      }
    }

    const tope = Number(datos.caracteresPreview) || 200000;
    const intentos = [
      [Number(datos.ladoPreview) || 480, Number(datos.calidadPreview) || 0.55],
      [320, 0.45],
      [240, 0.35],
    ];
    let preview = '';
    for (const [ladoPrev, calidadPrev] of intentos) {
      const factor = Math.min(1, ladoPrev / Math.max(ancho, alto));
      const w = Math.max(1, Math.round(ancho * factor));
      const h = Math.max(1, Math.round(alto * factor));
      const url = await jpegDeLienzo(bitmap, w, h, calidadPrev);
      if (typeof url === 'string' && /^data:image\/jpeg;base64,/.test(url) &&
          url.length <= tope && url.length < original.length) {
        preview = url;
        break;
      }
    }

    bitmap.close();
    bitmap = null;
    self.postMessage({ ok: true, recortada, preview });
  } catch (err) {
    try { if (bitmap) bitmap.close(); } catch (_) { /* ya cerrado */ }
    self.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
};
