import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis.js';
import { buildReport, interpret, interpretLocally, wheelRate } from '../js/interpret.js';
import { mechanicSummary } from '../js/text.js';
import { synth } from './synth.js';

const run = (o) => analyze(synth({ seconds: 20, ...o }));
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('chirrido periódico: frecuencia y ritmo', () => {
  const { noise, quality } = run({ squeal: 0.02 });
  assert.equal(quality.level, 'buena');
  assert.ok(noise.detected && noise.repetitive);
  assert.equal(noise.character, 'silbido');
  near(noise.peakHz, 4200, 50); near(noise.rateHz, 3, 0.2);
});
test('chirrido con ráfagas de viento', () => {
  const { noise } = run({ squeal: 0.02, gusts: true, wind: 0.25 });
  assert.ok(noise.detected); near(noise.peakHz, 4200, 50); near(noise.rateHz, 3, 0.2);
});
test('chirrido con cambios de motor', () => {
  const { noise } = run({ squeal: 0.03, revs: true });
  assert.ok(noise.detected); near(noise.peakHz, 4200, 50); near(noise.rateHz, 3, 0.2);
});
test('roce de banda ancha periódico', () => {
  const { noise } = run({ scrape: 0.03, rate: 5 });
  assert.ok(noise.detected && noise.repetitive);
  assert.equal(noise.character, 'roce'); near(noise.rateHz, 5, 0.3);
});
test('tono continuo: no inventa ritmo', () => {
  const { noise } = run({ squeal: 0.01, continuous: true });
  assert.ok(noise.detected && noise.continuous && !noise.repetitive);
});
test('ruidos al azar: no inventa ritmo', () => {
  const { noise } = run({ squeal: 0.02, random: true, rate: 1.5, seconds: 30 });
  assert.equal(noise.repetitive, false);
});
for (const [name, o] of Object.entries({ 'solo motor': {}, 'motor acelerando': { revs: true }, 'solo viento': { engine: 0, gusts: true, wind: 0.3 }, 'ruido blanco': { engine: 0, wind: 0.5 } })) {
  test(`${name}: no detecta nada`, () => assert.equal(run(o).noise.detected, false));
}
for (const [issue, o] of Object.entries({ corta: { seconds: 4, squeal: 0.02 }, silencio: { gain: 0 }, muy_baja: { gain: 0.002 }, saturada: { gain: 20 } })) {
  test(`audio insuficiente (${issue}): pide otra grabación y no da causas`, async () => {
    const r = run(o);
    assert.equal(r.quality.level, 'insuficiente');
    assert.ok(r.quality.issues.includes(issue));
    assert.equal(await interpret(buildReport(r, {})), null);
  });
}
test('audio vacío no rompe', () => assert.equal(analyze(new Float32Array(100)).quality.level, 'insuficiente'));
test('el audio separado conserva el chirrido y reduce el motor', () => {
  const { isolated } = run({ squeal: 0.02 });
  let bad = 0; for (const v of isolated) if (!Number.isFinite(v) || Math.abs(v) > 1) bad++;
  assert.equal(bad, 0);
  const tone = (x, f) => { let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const w = (2 * Math.PI * f * i) / 48000; a += x[i] * Math.cos(w); b += x[i] * Math.sin(w); } return Math.hypot(a, b); };
  assert.ok(tone(isolated, 4200) > 100 * tone(isolated, 60));
});

const noise = { detected: true, repetitive: true, rateHz: 3.6, rateMin: 3.6, rateMax: 3.6, character: 'silbido', peakHz: 4200, lowHz: 4100, highHz: 4300, aboveBackgroundDb: 20, activeShare: 0.4 };
const level = (n, context) => Object.fromEntries(interpretLocally({ noise: n, context }).causes.map((c) => [c.id, c.level]));
test('sin contexto no favorece ninguna causa', () => assert.deepEqual(new Set(Object.values(level(noise, {}))), new Set(['posible'])));
test('ritmo de rueda + cambia al frenar → frenos', () => assert.deepEqual(level(noise, { speed: 20, braking: 'cambia' }), { frenos: 'indicios', ruedas: 'posible', transmision: 'menos' }));
test('ritmo rápido y solo con motor → transmisión', () => assert.equal(level({ ...noise, rateHz: 10 }, { speed: 20, engineOff: 'no' }).transmision, 'indicios'));
test('20 km/h ≈ 3,6 vueltas por segundo', () => { const [a, b] = wheelRate(20); assert.ok(a < 3.6 && b > 3.6); });
test('el resumen no contiene porcentajes de probabilidad ni undefined', () => {
  const r = { duration: 20, quality: { level: 'buena' }, noise, context: { speed: 20 } };
  const s = mechanicSummary(r, interpretLocally(r), new Date());
  assert.ok(!/undefined|NaN|probab/.test(s));
});
test('backend: usa respuesta válida; si falla o es inválida, reglas locales', async () => {
  const r = { noise, context: {} }, old = globalThis.fetch;
  const reply = (ok, body) => { globalThis.fetch = async () => ({ ok, json: async () => body }); };
  const good = { causes: [{ id: 'x', title: 'X', level: 'posible', reasons: ['a'], check: 'b' }], uncertainty: 'u' };
  try {
    reply(true, good); assert.equal((await interpret(r, { endpoint: 'https://x' })).source, 'remoto');
    reply(true, { causes: [{}] }); assert.equal((await interpret(r, { endpoint: 'https://x' })).source, 'local');
    globalThis.fetch = async () => { throw new Error(); }; assert.equal((await interpret(r, { endpoint: 'https://x' })).source, 'local');
  } finally { globalThis.fetch = old; }
});
