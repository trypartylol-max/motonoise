// Dibuja el espectrograma (0–12 kHz). Más claro = más intenso.
const STOPS = [[16, 20, 26], [24, 58, 84], [38, 122, 140], [150, 190, 150], [255, 236, 190]];
const LUT = Array.from({ length: 256 }, (_, i) => {
  const p = (i / 255) * (STOPS.length - 1), k = Math.min(STOPS.length - 2, Math.floor(p)), f = p - k;
  return STOPS[k].map((v, c) => v + (STOPS[k + 1][c] - v) * f);
});

export function drawSpectrogram(canvas, { cols, rows, data }) {
  canvas.width = cols; canvas.height = rows;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(cols, rows);
  const sorted = Float32Array.from(data).sort();
  const hi = sorted[Math.floor(sorted.length * 0.998)], lo = Math.max(sorted[Math.floor(sorted.length * 0.2)], hi - 80);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const v = Math.max(0, Math.min(1, (data[r * cols + c] - lo) / (hi - lo || 1)));
    const [R, G, B] = LUT[Math.round(v * 255)], o = ((rows - 1 - r) * cols + c) * 4;
    img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
