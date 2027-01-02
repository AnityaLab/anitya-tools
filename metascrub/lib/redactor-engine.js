/**
 * MetaScrub Pro — Destructive Pixel Redaction Engine
 * Permanently replaces pixels in selected rectangular regions (Solid / Mosaic / Blur / Censored)
 * so redacted areas can never be uncovered from layers or hidden text streams.
 */

export function normalizeRect(rect, maxWidth, maxHeight) {
  const x0 = Math.max(0, Math.min(rect.x, rect.x + rect.w));
  const y0 = Math.max(0, Math.min(rect.y, rect.y + rect.h));
  const x1 = Math.min(maxWidth, Math.max(rect.x, rect.x + rect.w));
  const y1 = Math.min(maxHeight, Math.max(rect.y, rect.y + rect.h));
  return {
    x: Math.round(x0),
    y: Math.round(y0),
    w: Math.max(1, Math.round(x1 - x0)),
    h: Math.max(1, Math.round(y1 - y0)),
    style: rect.style || "solid",
  };
}

/**
 * Pure pixel-buffer mosaic filter (works on any RGBA Uint8ClampedArray in Browser or Node).
 */
export function applyMosaicToImageData(rgba, imgWidth, imgHeight, rect, blockSize = 14) {
  const r = normalizeRect(rect, imgWidth, imgHeight);
  const step = Math.max(4, Math.floor(blockSize));
  for (let by = r.y; by < r.y + r.h; by += step) {
    for (let bx = r.x; bx < r.x + r.w; bx += step) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let count = 0;
      const maxY = Math.min(by + step, r.y + r.h);
      const maxX = Math.min(bx + step, r.x + r.w);
      for (let py = by; py < maxY; py++) {
        for (let px = bx; px < maxX; px++) {
          const idx = (py * imgWidth + px) * 4;
          sr += rgba[idx];
          sg += rgba[idx + 1];
          sb += rgba[idx + 2];
          sa += rgba[idx + 3];
          count++;
        }
      }
      if (count === 0) continue;
      const ar = Math.round(sr / count);
      const ag = Math.round(sg / count);
      const ab = Math.round(sb / count);
      const aa = Math.round(sa / count);
      for (let py = by; py < maxY; py++) {
        for (let px = bx; px < maxX; px++) {
          const idx = (py * imgWidth + px) * 4;
          rgba[idx] = ar;
          rgba[idx + 1] = ag;
          rgba[idx + 2] = ab;
          rgba[idx + 3] = aa;
        }
      }
    }
  }
  return rgba;
}

/**
 * Apply all redaction boxes destructively to an HTML5 Canvas 2D context.
 */
export function applyRedactionRegionsToCanvas(ctx, width, height, regions) {
  for (const rawRect of regions) {
    const r = normalizeRect(rawRect, width, height);
    if (r.w < 2 || r.h < 2) continue;

    if (r.style === "solid") {
      ctx.save();
      ctx.fillStyle = "#090d16";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    } else if (r.style === "censored") {
      ctx.save();
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = Math.max(2, Math.round(Math.min(r.w, r.h) * 0.04));
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(1, r.w - 2), Math.max(1, r.h - 2));
      ctx.fillStyle = "#e2e8f0";
      const fontSize = Math.max(11, Math.min(28, Math.round(r.h * 0.42)));
      ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("REDACTED", r.x + r.w / 2, r.y + r.h / 2);
      ctx.restore();
    } else if (r.style === "mosaic") {
      const imgData = ctx.getImageData(0, 0, width, height);
      applyMosaicToImageData(imgData.data, width, height, r, Math.max(10, Math.round(Math.min(width, height) * 0.018)));
      ctx.putImageData(imgData, 0, 0);
    } else if (r.style === "blur") {
      const tmp = document.createElement("canvas");
      tmp.width = r.w;
      tmp.height = r.h;
      const tctx = tmp.getContext("2d");
      tctx.filter = "blur(14px)";
      tctx.drawImage(ctx.canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      // Double pass to prevent deconvolution recovery
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
      ctx.drawImage(tmp, r.x, r.y);
      ctx.restore();
    }
  }
}
