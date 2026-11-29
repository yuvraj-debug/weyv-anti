'use strict';

(function () {
  /**
   * A drop-in stand-in for AnalyserNode, fed by raw PCM instead of by an audio
   * graph.
   *
   * The loopback helper hands us float32 samples directly, and there is no
   * clean way to push those through Web Audio without an AudioWorklet. Since
   * everything downstream only ever calls getByteFrequencyData() and
   * getFloatTimeDomainData(), matching that surface keeps the rest of the
   * engine identical for both capture paths.
   *
   * Output is matched to AnalyserNode's documented behaviour: Blackman window,
   * magnitudes normalised by fftSize, exponential smoothing, then a linear map
   * from decibels onto 0..255.
   */

  class PcmAnalyser {
    constructor(fftSize = 2048) {
      this.fftSize = fftSize;
      this.frequencyBinCount = fftSize / 2;
      this.smoothingTimeConstant = 0.78;
      this.minDecibels = -92;
      this.maxDecibels = -16;

      // Ring buffer holding the most recent samples (power of 2 sized).
      this.ring = new Float32Array(fftSize * 2);
      this.writeIndex = 0;

      this.real = new Float32Array(fftSize);
      this.imag = new Float32Array(fftSize);
      this.smoothed = new Float32Array(this.frequencyBinCount);
      this.lastRead = 0;

      this.window = new Float32Array(fftSize);
      for (let i = 0; i < fftSize; i++) {
        // Blackman window
        const t = i / (fftSize - 1);
        this.window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
      }

      this.reverse = buildBitReversal(fftSize);
      this.cos = new Float32Array(fftSize / 2);
      this.sin = new Float32Array(fftSize / 2);
      for (let i = 0; i < fftSize / 2; i++) {
        this.cos[i] = Math.cos((-2 * Math.PI * i) / fftSize);
        this.sin[i] = Math.sin((-2 * Math.PI * i) / fftSize);
      }
    }

    /** Append mono float32 samples with fast memory copies instead of element loops. */
    push(samples) {
      this.lastPushTime = performance.now();
      const ring = this.ring;
      const rLen = ring.length;
      const sLen = samples.length;
      if (!sLen) return;
      if (sLen >= rLen) {
        ring.set(samples.subarray(sLen - rLen));
        this.writeIndex = 0;
        return;
      }
      const space = rLen - this.writeIndex;
      if (sLen <= space) {
        ring.set(samples, this.writeIndex);
        this.writeIndex = (this.writeIndex + sLen) & (rLen - 1);
      } else {
        ring.set(samples.subarray(0, space), this.writeIndex);
        ring.set(samples.subarray(space), 0);
        this.writeIndex = sLen - space;
      }
    }

    /** Most recent `out.length` samples, oldest first, using fast typed-array slices. */
    getFloatTimeDomainData(out) {
      const now = performance.now();
      const elapsedSincePush = now - (this.lastPushTime || 0);
      if (elapsedSincePush > 100) {
        const factor = elapsedSincePush > 250 ? 0 : Math.max(0, 1 - (elapsedSincePush - 100) / 150);
        if (factor === 0) {
          this.ring.fill(0);
          this.smoothed.fill(0);
        } else {
          for (let i = 0; i < this.ring.length; i++) this.ring[i] *= factor;
          for (let i = 0; i < this.frequencyBinCount; i++) this.smoothed[i] *= factor;
        }
      }

      const ring = this.ring;
      const rLen = ring.length;
      const oLen = out.length;
      const start = (this.writeIndex - oLen + rLen) & (rLen - 1);
      const space = rLen - start;
      if (oLen <= space) {
        out.set(ring.subarray(start, start + oLen));
      } else {
        out.set(ring.subarray(start, rLen), 0);
        out.set(ring.subarray(0, oLen - space), space);
      }
    }

    getByteFrequencyData(out) {
      const { fftSize, real, imag, window: win, reverse, cos, sin } = this;
      this.getFloatTimeDomainData(real);
      for (let i = 0; i < fftSize; i++) {
        real[i] *= win[i];
        imag[i] = 0;
      }
      transform(real, imag, reverse, cos, sin);

      const now = performance.now();
      const dt = this.lastRead ? Math.min(50, Math.max(4, now - this.lastRead)) : 16.667;
      this.lastRead = now;
      const base = Math.min(0.95, Math.max(0, this.smoothingTimeConstant));
      const tau = Math.pow(base, dt / 16.667);
      const oneMinusTau = 1 - tau;
      const range = this.maxDecibels - this.minDecibels;
      const invRange255 = 255 / range;
      const minDb = this.minDecibels;
      const invFft = 1 / fftSize;
      const count = this.frequencyBinCount;
      const smoothed = this.smoothed;

      for (let i = 0; i < count; i++) {
        const re = real[i];
        const im = imag[i];
        const magnitude = Math.sqrt(re * re + im * im) * invFft;
        const curSmoothed = (smoothed[i] = tau * smoothed[i] + oneMinusTau * magnitude);

        const db = 20 * Math.log10(curSmoothed || 1e-12);
        const scaled = ((db - minDb) * invRange255 + 0.5) | 0;
        out[i] = scaled < 0 ? 0 : scaled > 255 ? 255 : scaled;
      }
    }
  }

  function buildBitReversal(size) {
    const bits = Math.log2(size) | 0;
    const table = new Uint16Array(size);
    for (let i = 0; i < size; i++) {
      let reversed = 0;
      for (let bit = 0; bit < bits; bit++) {
        reversed = (reversed << 1) | ((i >> bit) & 1);
      }
      table[i] = reversed;
    }
    return table;
  }

  /** In-place iterative radix-2 Cooley-Tukey FFT. */
  function transform(real, imag, reverse, cosTable, sinTable) {
    const n = real.length;

    for (let i = 0; i < n; i++) {
      const j = reverse[i];
      if (j > i) {
        let swap = real[i];
        real[i] = real[j];
        real[j] = swap;
        swap = imag[i];
        imag[i] = imag[j];
        imag[j] = swap;
      }
    }

    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = real[l] * cosTable[k] - imag[l] * sinTable[k];
          const tim = real[l] * sinTable[k] + imag[l] * cosTable[k];
          real[l] = real[j] - tre;
          imag[l] = imag[j] - tim;
          real[j] += tre;
          imag[j] += tim;
        }
      }
    }
  }

  window.PulsePcmAnalyser = { PcmAnalyser };
})();
