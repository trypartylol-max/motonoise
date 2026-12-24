// Motor acústico: funciones puras (Float32Array mono → medidas). Se ejecuta en un Worker.
import { FFT } from './fft.js';

export const RATE = 48000;
export const MAX_SECONDS = 120;
const N = 2048, HOP = 512, BINS = N / 2 + 1;
const HZ = RATE / N, FPS = RATE / HOP;
const K0 = Math.round(1500 / HZ), K1 = Math.round(12000 / HZ), NB = K1 - K0 + 1;
const SPEC_ROWS = 256, SPEC_MAX_COLS = 900; // 0–12 kHz, 2 bins por fila
const db = (p) => 10 * Math.log10(p + 1e-20);

const quantile = (values, q) => {
  if (!values.length) return 0;
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

export function analyze(input) {
  const totalSeconds = input.length / RATE;
  const x = input.length > MAX_SECONDS * RATE ? input.subarray(0, MAX_SECONDS * RATE) : input;
  const duration = x.length / RATE;
  if (x.length < N * 8) {
    return { duration, totalSeconds, quality: { level: 'insuficiente', issues: ['corta'] }, noise: { detected: false, reason: 'calidad' } };
  }

  const frames = 1 + Math.floor((x.length - N) / HOP);
  const fft = new FFT(N), re = new Float64Array(N), im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

  // ── 1. FFT por ventanas ──────────────────────────────────────────────
  const raw = new Float32Array(frames * NB);
  const low = new Float32Array(frames);     // 60–1000 Hz: motor y viento
  const rumble = new Float32Array(frames);  // <150 Hz
  const total = new Float32Array(frames);
  const mean = new Float64Array(BINS);
  const cols = Math.min(SPEC_MAX_COLS, frames);
  const spec = new Float32Array(cols * SPEC_ROWS).fill(-200);
  const scale = 1 / (N * N / 16); // seno a fondo de escala ≈ 0 dB
  for (let t = 0; t < frames; t++) {
    const o = t * HOP;
    for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft.forward(re, im);
    const col = Math.floor((t * cols) / frames);
    for (let k = 1; k < BINS; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * scale;
      const f = k * HZ;
      mean[k] += p; total[t] += p;
      if (f < 150) rumble[t] += p;
      if (f >= 60 && f < 1000) low[t] += p;
      if (k >= K0 && k <= K1) raw[t * NB + k - K0] = p;
      const row = (k - 1) >> 1;
      if (row < SPEC_ROWS) {
        const d = db(p), i = row * cols + col;
        if (d > spec[i]) spec[i] = d;
      }
    }
  }
  for (let k = 0; k < BINS; k++) mean[k] /= frames;

  const quality = assessQuality(x, duration, mean, rumble, total);

  // ── 2. Separación: lo que sobresale del fondo entre 1,5 y 12 kHz ─────
  // Dos fondos: el de las frecuencias vecinas (descubre silbidos) y el habitual
  // de cada frecuencia en el tiempo (descubre roces intermitentes).
  const P = smooth3x3(raw, frames);
  const timeFloor = new Float32Array(NB);
  const every = Math.max(1, Math.floor(frames / 1500));
  for (let b = 0; b < NB; b++) {
    const v = [];
    for (let t = 0; t < frames; t += every) v.push(P[t * NB + b]);
    timeFloor[b] = quantile(v, 0.3);
  }
  const mask = new Uint8Array(frames * NB);
  const excess = new Float32Array(frames);
  const ratio = new Float32Array(frames);
  const peakDb = new Float32Array(frames);
  const tonal = new Uint8Array(frames);
  const high = new Float32Array(frames);
  const profile = new Float64Array(NB);
  const near = new Float32Array(NB), buf = new Float32Array(21);
  for (let t = 0; t < frames; t++) {
    const o = t * NB;
    for (let b = 0; b < NB; b += 4) {
      let n = 0;
      for (let j = Math.max(0, b - 20); j <= Math.min(NB - 1, b + 20); j += 2) buf[n++] = P[o + j];
      const s = buf.subarray(0, n).sort();
      near.fill(s[n >> 1], b, Math.min(NB, b + 4));
    }
    let ex = 0, fl = 0, best = 0, hi = 0, tonalBest = 0;
    for (let b = 0; b < NB; b++) {
      const p = P[o + b];
      const floor = Math.min(near[b], timeFloor[b]) + 1e-13;
      hi += p; fl += floor;
      const r = p / floor;
      if (r > 4) {
        ex += p - floor;
        mask[o + b] = Math.round(255 * (1 - 4 / r) ** 0.5);
        if (r > best) best = r;
        const tr = p / (near[b] + 1e-13);
        if (tr > tonalBest) tonalBest = tr;
      }
    }
    excess[t] = ex; ratio[t] = ex / fl; high[t] = hi;
    peakDb[t] = best ? db(best) : 0;
    tonal[t] = tonalBest > 16 ? 1 : 0; // ≥12 dB sobre sus vecinas
  }

  const active = Array.from(ratio, (r, t) => (r > 0.05 && peakDb[t] >= 10) || r > 1);
  const activeIdx = active.flatMap((a, i) => (a ? [i] : []));
  const activeShare = activeIdx.length / frames;
  const tonalShare = activeIdx.length ? activeIdx.filter((i) => tonal[i]).length / activeIdx.length : 0;
  for (const t of activeIdx) {
    const o = t * NB;
    for (let b = 0; b < NB; b++) if (mask[o + b]) profile[b] += (P[o + b] * mask[o + b]) / 255;
  }
  const engineLink = correlation(high.map((v) => db(v)), low.map((v) => db(v)));

  const enough = activeShare >= 0.04 && activeIdx.length / FPS >= 0.5;
  const isTonal = tonalShare >= 0.4;
  let reason = null;
  if (quality.level === 'insuficiente') reason = 'calidad';
  else if (!enough) reason = 'nada';
  else if (!isTonal && engineLink > 0.6) reason = 'motor';
  const noise = { detected: !reason, reason, engineLink: round(engineLink, 2) };

  if (noise.detected) {
    const band = peakBand(profile);
    Object.assign(noise, band, {
      character: isTonal ? 'silbido' : 'roce',
      aboveBackgroundDb: Math.round(quantile(activeIdx.map((i) => peakDb[i]), 0.5)),
      activeShare: round(activeShare, 2),
      continuous: activeShare > 0.7,
      ...periodicity(excess),
    });
  }

  return {
    duration: round(duration, 1), totalSeconds: round(totalSeconds, 1), quality, noise,
    spectrogram: { cols, rows: SPEC_ROWS, maxHz: SPEC_ROWS * 2 * HZ, data: spec },
    isolated: noise.detected ? resynthesize(x, mask, frames, fft, win) : null,
  };
}

// ── Calidad ────────────────────────────────────────────────────────────
function assessQuality(x, duration, mean, rumble, total) {
  let sum = 0, clip = 0, silent = 0, blocks = 0;
  for (let i = 0; i < x.length; i += 1024) {
    let e = 0; const end = Math.min(x.length, i + 1024);
    for (let j = i; j < end; j++) { const a = Math.abs(x[j]); e += a * a; if (a >= 0.985) clip++; }
    sum += e; blocks++;
    if (e / (end - i) < 1e-9) silent++;
  }
  const levelDb = db(sum / x.length), clipShare = clip / x.length, silentShare = silent / blocks;
  let cutoff = 0;
  for (let k = BINS - 1; k > 0; k--) if (db(mean[k]) > -110) { cutoff = k * HZ; break; }
  const rumbleShare = rumble.reduce((a, b) => a + b, 0) / (total.reduce((a, b) => a + b, 0) + 1e-20);
  const rDb = Array.from(rumble, db);
  const gusts = quantile(rDb, 0.9) - quantile(rDb, 0.1);

  const bad = [], warn = [];
  if (duration < 8) bad.push('corta'); else if (duration < 15) warn.push('algo_corta');
  if (silentShare > 0.3) bad.push('silencio'); else if (silentShare > 0.02) warn.push('cortes');
  if (levelDb < -60 && silentShare <= 0.3) bad.push('muy_baja'); else if (levelDb < -45 && silentShare <= 0.3) warn.push('baja');
  if (clipShare > 0.02) bad.push('saturada'); else if (clipShare > 0.001) warn.push('algo_saturada');
  if (silentShare <= 0.3) { if (cutoff < 4500) bad.push('sin_agudos'); else if (cutoff < 8000) warn.push('agudos_recortados'); }
  if (rumbleShare > 0.85 && gusts > 15) warn.push('viento');
  return {
    level: bad.length ? 'insuficiente' : warn.length ? 'aceptable' : 'buena',
    issues: [...bad, ...warn], levelDb: Math.round(levelDb), clipShare: round(clipShare, 4), cutoffHz: Math.round(cutoff),
  };
}

// ── Periodicidad: autocorrelación por tramos de 8 s ────────────────────
export function periodicity(env) {
  const y = env.map((v) => Math.sqrt(v));
  const W = Math.min(y.length, Math.round(8 * FPS)), hop = W >> 1;
  const minLag = Math.round(FPS / 12), maxLag = Math.min(Math.round(2 * FPS), Math.floor(W / 3));
  const found = []; let windows = 0;
  for (let s = 0; s + W <= y.length; s += hop) {
    const d = detrend(y.subarray(s, s + W), Math.round(FPS));
    let e0 = 0; for (const v of d) e0 += v * v;
    windows++;
    if (e0 < 1e-16) continue;
    const r = new Float64Array(2 * maxLag + 2);
    for (let l = minLag - 1; l < r.length && l < W - 10; l++) {
      let c = 0; for (let i = 0; i + l < W; i++) c += d[i] * d[i + l];
      r[l] = (c / (W - l)) / (e0 / W);
    }
    const peaks = [];
    for (let l = minLag; l <= maxLag; l++) if (r[l] >= r[l - 1] && r[l] > r[l + 1] && r[l] > 0.4) peaks.push(l);
    if (!peaks.length) continue;
    const top = Math.max(...peaks.map((l) => r[l]));
    const l = peaks.find((p) => r[p] >= 0.8 * top);
    let again = 0; // debe repetirse también al doble del intervalo
    for (let j = Math.floor(2 * l * 0.95); j <= Math.ceil(2 * l * 1.05); j++) again = Math.max(again, r[j] || 0);
    if (again > 0.25) found.push(FPS / l);
  }
  if (!found.length) return { repetitive: false };
  const mid = quantile(found, 0.5);
  const close = found.filter((f) => Math.abs(f / mid - 1) < 0.3);
  // La velocidad cambia durante la marcha: basta con que un tercio de los tramos coincida.
  if (close.length / windows < 0.34) return { repetitive: false };
  return { repetitive: true, rateHz: round(mid, 1), rateMin: round(Math.min(...close), 1), rateMax: round(Math.max(...close), 1) };
}

function detrend(v, w) {
  const n = v.length, c = new Float64Array(n + 1), out = new Float64Array(n);
  for (let i = 0; i < n; i++) c[i + 1] = c[i] + v[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    out[i] = v[i] - (c[b] - c[a]) / (b - a);
  }
  return out;
}

function smooth3x3(a, frames) {
  const h = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let t = 0; t < frames; t++) for (let b = 0, o = t * NB; b < NB; b++) {
    h[o + b] = (a[o + Math.max(0, b - 1)] + a[o + b] + a[o + Math.min(NB - 1, b + 1)]) / 3;
  }
  for (let t = 0; t < frames; t++) {
    const p = Math.max(0, t - 1) * NB, o = t * NB, n = Math.min(frames - 1, t + 1) * NB;
    for (let b = 0; b < NB; b++) out[o + b] = (h[p + b] + h[o + b] + h[n + b]) / 3;
  }
  return out;
}

function peakBand(profile) {
  let pk = 0, sum = 0;
  for (let b = 0; b < NB; b++) { sum += profile[b]; if (profile[b] > profile[pk]) pk = b; }
  const edge = (q) => { let c = 0; for (let b = 0; b < NB; b++) { c += profile[b]; if (c >= q * sum) return b; } return NB - 1; };
  const hz = (b) => Math.round(((b + K0) * HZ) / 50) * 50;
  return { peakHz: hz(pk), lowHz: hz(edge(0.1)), highHz: hz(edge(0.9)) };
}

function correlation(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n; }
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { const p = a[i] - ma, q = b[i] - mb; ab += p * q; aa += p * p; bb += q * q; }
  return ab / Math.sqrt(aa * bb + 1e-20);
}

function resynthesize(x, mask, frames, fft, win) {
  const out = new Float32Array(x.length), re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < frames; t++) {
    const o = t * HOP;
    for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft.forward(re, im);
    for (let k = 0; k <= N / 2; k++) {
      const g = k >= K0 && k <= K1 ? mask[t * NB + k - K0] / 255 : 0;
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < N / 2) { re[N - k] *= g; im[N - k] *= g; }
    }
    fft.inverse(re, im);
    for (let i = 0; i < N; i++) out[o + i] += (re[i] * win[i]) / 1.5;
  }
  let peak = 0; for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? Math.min(30, 0.7 / peak) : 1;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

function round(v, d) { const m = 10 ** d; return Math.round(v * m) / m; }
