'use strict';

(function () {
  /**
   * Colours read off an album cover, for "Album colours" in full screen. Shared
   * so the settings previews pick the same ones the stage will.
   */
  const { gradientTheme } = window.PulsePresets;

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(c * 255).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    return { h, s, l };
  }

  /**
   * Three colours that belong to the cover: the two strongest hues, lifted so
   * they glow over it. A mostly grey cover gets a pale, warm-or-cool white
   * instead of an invented colour.
   */
  function fromImage(image) {
    const size = 40;
    const sampler = document.createElement('canvas');
    sampler.width = size;
    sampler.height = size;
    const sctx = sampler.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(image, 0, 0, size, size);
    const { data } = sctx.getImageData(0, 0, size, size);

    const BUCKETS = 24;
    const weights = new Float32Array(BUCKETS);
    const sats = new Float32Array(BUCKETS);
    let chroma = 0;
    let r = 0;
    let g = 0;
    let b = 0;

    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      const { h, s, l } = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      // Vivid mid-tones count; near-black, near-white and grey barely do.
      const weight = s * s * (1 - Math.abs(l - 0.5) * 2);
      const bucket = Math.floor(h / (360 / BUCKETS)) % BUCKETS;
      weights[bucket] += weight;
      sats[bucket] += s * weight;
      chroma += weight;
    }

    const pixels = data.length / 4;
    const average = rgbToHsl(r / pixels, g / pixels, b / pixels);

    if (chroma / pixels < 0.035) {
      const h = average.h;
      const tint = Math.min(0.35, average.s * 1.5);
      return gradientTheme([hslToHex(h, tint, 0.96), hslToHex(h, tint, 0.86), hslToHex(h, tint, 0.74)]);
    }

    const order = [...weights.keys()].sort((a, c) => weights[c] - weights[a]);
    const first = order[0];
    const circular = (a, c) => Math.min(Math.abs(a - c), BUCKETS - Math.abs(a - c));
    const second = order.find((i) => i !== first && circular(i, first) >= 2 && weights[i] > weights[first] * 0.18);

    const hueOf = (i) => (i + 0.5) * (360 / BUCKETS);
    const satOf = (i) => Math.max(0.6, Math.min(0.95, sats[i] / Math.max(1e-6, weights[i]) + 0.15));
    const h1 = hueOf(first);
    const h2 = second === undefined ? h1 + 28 : hueOf(second);
    const s1 = satOf(first);
    const s2 = second === undefined ? s1 : satOf(second);

    // Halfway along the short arc: pink (340°) and orange (20°) meet at red, not cyan.
    const between = h1 + ((((h2 - h1) % 360) + 540) % 360 - 180) / 2;

    return gradientTheme([hslToHex(h1, s1, 0.76), hslToHex(between, (s1 + s2) / 2, 0.72), hslToHex(h2, s2, 0.7)]);
  }

  window.WeyvCoverPalette = { fromImage };
})();
