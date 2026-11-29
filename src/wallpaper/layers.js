'use strict';

(function () {
  /**
   * Cut a picture into a background and a foreground, without any model:
   * plain image heuristics that suit wallpapers, which are mostly landscapes,
   * skylines and space.
   *
   *   auto     grow the background down from the top edge through pixels that
   *            look like the sky (smooth, and close to the top's colours),
   *            falling back to the horizon when that finds too little or too much
   *   horizon  split at the strongest brightness change across the middle
   *   none     one layer
   *
   * Also finds the picture's bright points (stars, city lights) to sparkle,
   * and the brightest soft area (the sun, the moon, a glow) for the light to
   * bloom from. Everything comes back in 0..1 picture coordinates, and the
   * mask as a small canvas meant to be stretched (which feathers it).
   *
   * Shared by the wallpaper and the dashboard's preview.
   */

  const WIDTH = 160;

  function sample(image) {
    const aspect = image.naturalHeight / image.naturalWidth || 9 / 16;
    const w = WIDTH;
    const h = Math.max(8, Math.round(WIDTH * aspect));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      lum[i] = (data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722) / 255;
    }
    return { w, h, data, lum };
  }

  function distance(data, a, b) {
    const dr = data[a * 4] - data[b * 4];
    const dg = data[a * 4 + 1] - data[b * 4 + 1];
    const db = data[a * 4 + 2] - data[b * 4 + 2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  /** Background = 1, grown from the top row. */
  function growSky({ w, h, data }) {
    const sky = new Uint8Array(w * h);
    const mean = [0, 0, 0];
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) mean[c] += data[x * 4 + c] / w;
    const fromMean = (i) => Math.hypot(data[i * 4] - mean[0], data[i * 4 + 1] - mean[1], data[i * 4 + 2] - mean[2]);

    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    for (let x = 0; x < w; x++) {
      if (fromMean(x) < 90) {
        sky[x] = 1;
        queue[tail++] = x;
      }
    }
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      const y = (i - x) / w;
      const near = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of near) {
        if (j < 0 || sky[j]) continue;
        // Smooth from its neighbour, and still sky-coloured overall.
        if (distance(data, i, j) < 16 && fromMean(j) < 110) {
          sky[j] = 1;
          queue[tail++] = j;
        }
      }
    }
    return { sky, coverage: tail / (w * h) };
  }

  /** Background above the row where brightness changes most, around the middle. */
  function splitHorizon({ w, h, lum }) {
    const rows = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let x = 0; x < w; x++) sum += lum[y * w + x];
      rows[y] = sum / w;
    }
    let best = Math.round(h * 0.55);
    let bestJump = 0;
    for (let y = Math.round(h * 0.3); y < Math.round(h * 0.85); y++) {
      const jump = Math.abs(rows[y + 2] - rows[y - 2]);
      if (jump > bestJump) {
        bestJump = jump;
        best = y;
      }
    }
    const sky = new Uint8Array(w * h);
    for (let y = 0; y < best; y++) sky.fill(1, y * w, (y + 1) * w);
    return { sky, coverage: best / h };
  }

  /** Soften a 0/1 grid so the stretched mask has a feathered edge, not a cut-out. */
  function blur(values, w, h, passes) {
    let src = Float32Array.from(values);
    let dst = new Float32Array(src.length);
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let sum = 0;
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              sum += src[yy * w + xx];
              n++;
            }
          }
          dst[y * w + x] = sum / n;
        }
      }
      [src, dst] = [dst, src];
    }
    return src;
  }

  function maskCanvas(foreground, w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      image.data[i * 4] = 255;
      image.data[i * 4 + 1] = 255;
      image.data[i * 4 + 2] = 255;
      image.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, foreground[i])) * 255);
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /** Small points much brighter than what surrounds them, in the background. */
  function findSparkles({ w, h, lum }, background) {
    const local = blur(lum, w, h, 3);
    const found = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const lift = lum[i] - local[i];
        if (lum[i] < 0.42 || lift < 0.09) continue;
        if (lum[i] < lum[i - 1] || lum[i] < lum[i + 1] || lum[i] < lum[i - w] || lum[i] < lum[i + w]) continue;
        found.push({ x: (x + 0.5) / w, y: (y + 0.5) / h, size: 0.6 + lift * 4, weight: lift, sky: background[i] });
      }
    }
    found.sort((a, b) => b.weight - a.weight);
    return found.slice(0, 180).map((point, n) => ({ ...point, phase: (n * 2.399) % (Math.PI * 2), rate: 0.6 + ((n * 7) % 10) / 10 }));
  }

  /** The brightest soft area, as where light would come from. */
  function findLight({ w, h, lum }) {
    const soft = blur(lum, w, h, 6);
    let best = 0;
    let at = { x: 0.5, y: 0.25 };
    for (let i = 0; i < soft.length; i++) {
      if (soft[i] > best) {
        best = soft[i];
        at = { x: ((i % w) + 0.5) / w, y: (Math.floor(i / w) + 0.5) / h };
      }
    }
    return { ...at, strength: best };
  }

  function split(image, mode) {
    const picture = sample(image);
    const { w, h } = picture;
    let background;
    if (mode === 'none') {
      background = new Uint8Array(w * h);
    } else {
      let result = mode === 'horizon' ? splitHorizon(picture) : growSky(picture);
      // Too little sky and the picture didn't split; too much and it leaked.
      if (mode !== 'horizon' && (result.coverage < 0.06 || result.coverage > 0.82)) result = splitHorizon(picture);
      background = result.sky;
    }

    const foreground = blur(Array.from(background, (v) => 1 - v), w, h, mode === 'none' ? 0 : 2);
    return {
      layered: mode !== 'none',
      mask: maskCanvas(foreground, w, h),
      sparkles: findSparkles(picture, background),
      light: findLight(picture),
      coverage: 1 - foreground.reduce((a, b) => a + b, 0) / foreground.length,
    };
  }

  window.WeyvLayers = { split };
})();
