// Señales sintéticas: motor + viento + ruido objetivo. No sustituyen una grabación real.
import { RATE } from '../js/analysis.js';
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 31 - 1; };
export function synth({ seconds = 30, engine = 0.15, wind = 0.1, gusts = false, squeal = 0, squealHz = 4200, scrape = 0, rate = 3, jitter = 0, continuous = false, random = false, revs = false, gain = 1 }) {
  seed = 7;
  const n = seconds * RATE, x = new Float32Array(n);
  let w1 = 0, w2 = 0, ph = 0, sp = 0, cyc = 0, b1 = 0, hp = 0;
  const events = random ? Array.from({ length: Math.round(seconds * rate) }, () => ((rnd() + 1) / 2) * seconds) : null;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const rv = revs ? 1 + 0.6 * Math.sin(2 * Math.PI * 0.21 * t) + 0.3 * Math.sin(2 * Math.PI * 0.083 * t) : 1;
    ph += (30 * rv) / RATE;
    let e = 0; for (let h = 1; h <= 40; h++) e += Math.sin(2 * Math.PI * h * ph + h * h) / h ** 1.1;
    const white = rnd();
    w1 += 0.02 * (white - w1); w2 += 0.02 * (w1 - w2);
    const g = gusts ? 0.2 + Math.abs(Math.sin(2 * Math.PI * 0.13 * t) * Math.sin(2 * Math.PI * 0.31 * t)) * 2.5 : 1;
    let v = engine * e * 0.3 * (revs ? rv ** 2 : 1) + wind * g * (w2 * 14 + 0.02 * white) + 0.0008 * white + (revs ? 0.01 * rv ** 3 * white : 0);
    cyc += (rate * (1 + jitter * Math.sin(2 * Math.PI * 0.05 * t))) / RATE;
    let env;
    if (continuous) env = 1;
    else if (events) env = events.some((s) => Math.abs(t - s) < 0.04) ? 1 : 0;
    else { const p = cyc % 1; env = p < 0.25 ? Math.sin((Math.PI * p) / 0.25) : 0; }
    sp += squealHz / RATE;
    v += squeal * env * Math.sin(2 * Math.PI * sp);
    const w = rnd(); b1 += 0.5 * (w - b1); hp = b1 - hp * 0.6; v += scrape * env * hp;
    x[i] = Math.max(-1, Math.min(1, v * gain));
  }
  return x;
}
