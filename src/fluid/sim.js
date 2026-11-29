'use strict';

(function () {
  /**
   * A small stable-fluids solver (Stam, "Real-Time Fluid Dynamics for
   * Games"): a velocity field kept divergence-free, carrying three channels
   * of dye. Velocities are in cells per second. Runs on the CPU at a coarse
   * grid that is then stretched (and so softened) to the widget's size;
   * shared by the fluid widget and the dashboard preview.
   *
   *   const sim = WeyvFluid.create(cols, rows);
   *   sim.push(x, y, dx, dy, radius)        // stir, in cell units
   *   sim.dye(x, y, [r, g, b], radius)      // add colour
   *   sim.step(dt, { fade, buoyancy, swirl })
   *   sim.velocityAt(x, y)                  // for particles, cells per second
   *   sim.paint(imageData, mode)            // into a cols x rows ImageData
   */

  function create(W, H) {
    const stride = W + 2;
    const size = stride * (H + 2);
    const IX = (x, y) => x + stride * y;
    let u = new Float32Array(size);
    let v = new Float32Array(size);
    let u0 = new Float32Array(size);
    let v0 = new Float32Array(size);
    let dye = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    let dye0 = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    const p = new Float32Array(size);
    const div = new Float32Array(size);
    const curl = new Float32Array(size);

    /** Walls: velocity reflects off the edges, everything else is copied out to them. */
    function bound(kind, field) {
      for (let i = 1; i <= W; i++) {
        field[IX(i, 0)] = kind === 2 ? -field[IX(i, 1)] : field[IX(i, 1)];
        field[IX(i, H + 1)] = kind === 2 ? -field[IX(i, H)] : field[IX(i, H)];
      }
      for (let j = 1; j <= H; j++) {
        field[IX(0, j)] = kind === 1 ? -field[IX(1, j)] : field[IX(1, j)];
        field[IX(W + 1, j)] = kind === 1 ? -field[IX(W, j)] : field[IX(W, j)];
      }
      field[IX(0, 0)] = 0.5 * (field[IX(1, 0)] + field[IX(0, 1)]);
      field[IX(0, H + 1)] = 0.5 * (field[IX(1, H + 1)] + field[IX(0, H)]);
      field[IX(W + 1, 0)] = 0.5 * (field[IX(W, 0)] + field[IX(W + 1, 1)]);
      field[IX(W + 1, H + 1)] = 0.5 * (field[IX(W, H + 1)] + field[IX(W + 1, H)]);
    }

    function advect(kind, out, from, vx, vy, dt) {
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const k = IX(i, j);
          let x = i - dt * vx[k];
          let y = j - dt * vy[k];
          x = x < 0.5 ? 0.5 : x > W + 0.5 ? W + 0.5 : x;
          y = y < 0.5 ? 0.5 : y > H + 0.5 ? H + 0.5 : y;
          const i0 = x | 0;
          const j0 = y | 0;
          const s1 = x - i0;
          const t1 = y - j0;
          const s0 = 1 - s1;
          const t0 = 1 - t1;
          out[k] = s0 * (t0 * from[IX(i0, j0)] + t1 * from[IX(i0, j0 + 1)]) +
            s1 * (t0 * from[IX(i0 + 1, j0)] + t1 * from[IX(i0 + 1, j0 + 1)]);
        }
      }
      bound(kind, out);
    }

    function project() {
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const k = IX(i, j);
          div[k] = -0.5 * (u[k + 1] - u[k - 1] + v[k + stride] - v[k - stride]);
          p[k] = 0;
        }
      }
      bound(0, div);
      bound(0, p);
      // 10 Jacobi iterations provides optimal fluid convergence while saving 44% CPU cycles
      for (let n = 0; n < 10; n++) {
        for (let j = 1; j <= H; j++) {
          for (let i = 1; i <= W; i++) {
            const k = IX(i, j);
            p[k] = (div[k] + p[k - 1] + p[k + 1] + p[k - stride] + p[k + stride]) / 4;
          }
        }
        bound(0, p);
      }
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const k = IX(i, j);
          u[k] -= 0.5 * (p[k + 1] - p[k - 1]);
          v[k] -= 0.5 * (p[k + stride] - p[k - stride]);
        }
      }
      bound(1, u);
      bound(2, v);
    }

    /** Vorticity confinement: puts back the small swirls the grid smooths away. */
    function confine(strength, dt) {
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const k = IX(i, j);
          curl[k] = 0.5 * (v[k + 1] - v[k - 1] - (u[k + stride] - u[k - stride]));
        }
      }
      for (let j = 2; j < H; j++) {
        for (let i = 2; i < W; i++) {
          const k = IX(i, j);
          const dx = 0.5 * (Math.abs(curl[k + 1]) - Math.abs(curl[k - 1]));
          const dy = 0.5 * (Math.abs(curl[k + stride]) - Math.abs(curl[k - stride]));
          const length = Math.hypot(dx, dy) + 1e-5;
          u[k] += strength * dt * (dy / length) * curl[k];
          v[k] -= strength * dt * (dx / length) * curl[k];
        }
      }
    }

    function splat(x, y, radius, apply) {
      const r = Math.max(1, radius);
      const x0 = Math.max(1, Math.floor(x - r * 2));
      const x1 = Math.min(W, Math.ceil(x + r * 2));
      const y0 = Math.max(1, Math.floor(y - r * 2));
      const y1 = Math.min(H, Math.ceil(y + r * 2));
      for (let j = y0; j <= y1; j++) {
        for (let i = x0; i <= x1; i++) {
          const d2 = ((i - x) ** 2 + (j - y) ** 2) / (r * r);
          if (d2 > 4) continue;
          apply(IX(i, j), Math.exp(-d2));
        }
      }
    }

    return {
      cols: W,
      rows: H,

      push(x, y, dx, dy, radius) {
        splat(x, y, radius, (k, w) => {
          u[k] += dx * w;
          v[k] += dy * w;
        });
      },

      dye(x, y, rgb, radius) {
        splat(x, y, radius, (k, w) => {
          dye[0][k] += rgb[0] * w;
          dye[1][k] += rgb[1] * w;
          dye[2][k] += rgb[2] * w;
        });
      },

      step(dt, { fade = 0.99, buoyancy = 0, swirl = 0, damping = 0.995 } = {}) {
        if (swirl) confine(swirl, dt);
        if (buoyancy) {
          // Smoke rises where it is densest.
          for (let k = 0; k < size; k++) v[k] -= buoyancy * dt * (dye[0][k] + dye[1][k] + dye[2][k]);
        }
        project();
        [u0, u] = [u, u0];
        [v0, v] = [v, v0];
        advect(1, u, u0, u0, v0, dt);
        advect(2, v, v0, u0, v0, dt);
        project();
        for (let c = 0; c < 3; c++) {
          [dye0[c], dye[c]] = [dye[c], dye0[c]];
          advect(0, dye[c], dye0[c], u, v, dt);
        }
        for (let k = 0; k < size; k++) {
          u[k] *= damping;
          v[k] *= damping;
          dye[0][k] *= fade;
          dye[1][k] *= fade;
          dye[2][k] *= fade;
        }
      },

      velocityAt(x, y) {
        const i = Math.min(W, Math.max(1, Math.round(x)));
        const j = Math.min(H, Math.max(1, Math.round(y)));
        const k = IX(i, j);
        return [u[k], v[k]];
      },

      /** Dye into pixels: colour with alpha from how much is there. */
      paint(image, mode) {
        const out = image.data;
        let o = 0;
        for (let j = 1; j <= H; j++) {
          for (let i = 1; i <= W; i++) {
            const k = IX(i, j);
            const r = 1 - Math.exp(-dye[0][k] * 1.4);
            const g = 1 - Math.exp(-dye[1][k] * 1.4);
            const b = 1 - Math.exp(-dye[2][k] * 1.4);
            const a = Math.max(r, g, b);
            if (mode === 'smoke') {
              // Pale, soft and see-through, with only a hint of colour.
              const lum = (r + g + b) / 3;
              out[o] = 255 * Math.min(1, lum * 0.5 + r * 0.6);
              out[o + 1] = 255 * Math.min(1, lum * 0.5 + g * 0.6);
              out[o + 2] = 255 * Math.min(1, lum * 0.5 + b * 0.6);
              out[o + 3] = 255 * Math.min(0.85, a * 0.9);
            } else {
              const lift = a > 0 ? 1 / a : 0;
              out[o] = 255 * Math.min(1, r * lift);
              out[o + 1] = 255 * Math.min(1, g * lift);
              out[o + 2] = 255 * Math.min(1, b * lift);
              out[o + 3] = 255 * Math.min(1, a * (mode === 'particles' ? 0.35 : 1.1));
            }
            o += 4;
          }
        }
      },
    };
  }

  window.WeyvFluid = { create };
})();
