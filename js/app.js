import { openMicrophone, record, decode, toWav } from './audio.js';
import { buildReport, interpret } from './interpret.js';
import { drawSpectrogram } from './spectrogram.js';
import { ISSUES, LEVEL, NO_NOISE, QUALITY, khz, mechanicSummary, num, rhythm } from './text.js';

const $ = (id) => document.getElementById(id);
const DELAY = 10, MAX_FILE_MB = 60, MAX_FILE_SECONDS = 300;
let analysis = null, session = null, urls = [];

const show = (id) => { for (const p of ['idle', 'live', 'busy']) $(p).hidden = p !== id; };
const fail = (msg) => { show('idle'); $('error').textContent = msg; $('error').hidden = false; };

// ── Grabar ─────────────────────────────────────────────────────────────
$('record').onclick = async () => {
  if (session) return;
  const s = (session = { cancelled: false });
  $('error').hidden = true;
  let meter;
  try {
    s.stream = await openMicrophone();
    show('live');
    meter = startMeter(s.stream);
    s.lock = await navigator.wakeLock?.request('screen').catch(() => null);
    $('stop').textContent = 'Cancelar';
    $('phase').textContent = 'Deja el teléfono sujeto. Empieza en';
    await countdown(DELAY, s);
    if (s.cancelled) return show('idle');
    const rec = record(s.stream);
    s.stream.getAudioTracks()[0].addEventListener('ended', $('stop').onclick);
    $('stop').textContent = 'Terminar';
    $('phase').textContent = 'Grabando';
    s.cancelled = false;
    await countdown(Number($('length').value), s);
    rec.stop();
    const blob = await rec.done;
    release(s, meter);
    await process(blob);
  } catch (e) {
    fail({
      NotAllowedError: 'El micrófono está bloqueado. En Safari, toca el botón de la página junto a la dirección, abre los ajustes del sitio web y permite el micrófono. También puedes importar una grabación.',
      NotFoundError: 'No encontré ningún micrófono.',
      Unsupported: 'Este navegador no permite grabar. Importa una grabación.',
    }[e.name] || 'No se pudo grabar. Inténtalo otra vez o importa una grabación.');
  } finally { release(s, meter); session = null; }
};
$('stop').onclick = () => { if (session) { session.cancelled = true; session.wake?.(); } };

function release(s, meter) {
  meter?.(); s.stream?.getTracks().forEach((t) => t.stop()); s.lock?.release().catch(() => {});
}

// Se basa en el reloj real: si iOS congela la página, no alarga la cuenta.
function countdown(seconds, s) {
  const end = Date.now() + seconds * 1000;
  return new Promise((resolve) => {
    const tick = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      $('clock').textContent = Math.max(0, left);
      if (left <= 0 || s.cancelled) { clearInterval(id); resolve(); }
    };
    const id = setInterval(tick, 200);
    s.wake = tick; tick();
  });
}

function startMeter(stream) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx(), node = ctx.createAnalyser(), buf = new Float32Array(1024);
  node.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(node); ctx.resume();
  const id = setInterval(() => {
    node.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((a, v) => a + v * v, 0) / buf.length);
    $('meter').firstElementChild.style.transform = `scaleX(${Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 70) / 70))})`;
  }, 100);
  return () => { clearInterval(id); if (ctx.state !== 'closed') ctx.close(); };
}

// ── Importar ───────────────────────────────────────────────────────────
$('file').onchange = async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file || session) return;
  $('error').hidden = true;
  if (file.size > MAX_FILE_MB * 1e6) return fail(`El archivo pasa de ${MAX_FILE_MB} MB. Recórtalo a 2 minutos.`);
  await process(file);
};

function mediaSeconds(url) {
  return new Promise((resolve) => {
    const a = new Audio(), done = (v) => { clearTimeout(id); resolve(v); };
    const id = setTimeout(() => done(0), 3000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    a.src = url;
  });
}

// ── Analizar ───────────────────────────────────────────────────────────
async function process(blob) {
  show('busy'); $('results').hidden = true;
  urls.forEach(URL.revokeObjectURL); urls = [];
  const url = URL.createObjectURL(blob); urls.push(url);
  try {
    if (await mediaSeconds(url) > MAX_FILE_SECONDS) return fail('La grabación pasa de 5 minutos. Recórtala a la parte donde se oye el ruido.');
    let samples;
    try { samples = await decode(blob); } catch { return fail('No pude leer ese archivo. Prueba con una grabación de Notas de Voz (.m4a), MP3 o WAV.'); }
    analysis = await runWorker(samples);
    await render(url);
    show('idle');
    $('results').hidden = false;
    $('results').scrollIntoView({ behavior: 'smooth' });
  } catch { fail('El análisis falló. Prueba con una grabación más corta.'); }
}

function runWorker(samples) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { w.terminate(); data.error ? reject(new Error(data.error)) : resolve(data.result); };
    w.onerror = (e) => { w.terminate(); reject(e); };
    w.postMessage(samples, [samples.buffer]);
  });
}

// ── Mostrar ────────────────────────────────────────────────────────────
async function render(url) {
  const { quality, noise, spectrogram, isolated, duration, totalSeconds } = analysis;
  $('quality').textContent = QUALITY[quality.level];
  const issues = quality.issues.map((i) => ISSUES[i]);
  if (totalSeconds > duration + 1) issues.push(`Analicé solo los primeros ${num(Math.round(duration))} segundos.`);
  $('issues').replaceChildren(...issues.map((t) => el('li', t)));
  $('verdict').hidden = $('again').hidden = noise.detected;
  $('verdict').textContent = noise.detected ? '' : NO_NOISE[noise.reason];

  $('specBlock').hidden = !spectrogram;
  if (spectrogram) {
    drawSpectrogram($('spec'), spectrogram);
    $('endTime').textContent = `${num(Math.round(duration))} s`;
    $('marker').hidden = !noise.detected;
    if (noise.detected) $('marker').style.top = `${100 * (1 - noise.peakHz / spectrogram.maxHz)}%`;
    $('specCaption').textContent = 'Espectrograma: más claro es más intenso.' + (noise.detected ? ' La marca de la derecha señala la frecuencia principal del ruido.' : '');
  }
  $('original').src = url;
  $('isolatedBox').hidden = !isolated;
  if (isolated) { const u = URL.createObjectURL(toWav(isolated)); urls.push(u); $('isolated').src = u; }
  else $('isolated').removeAttribute('src');

  $('findings').hidden = !noise.detected;
  if (!noise.detected) return;
  $('character').textContent = noise.character === 'silbido' ? 'Encontré un tono agudo definido' : 'Encontré un roce agudo';
  $('freq').textContent = khz(noise.peakHz);
  $('rate').textContent = rhythm(noise);
  $('strength').textContent = `${noise.aboveBackgroundDb} dB`;
  $('presence').textContent = `${Math.round(noise.activeShare * 100)} % del tiempo`;
  await renderCauses();
}

let turn = 0;
async function renderCauses() {
  const mine = ++turn;
  const context = { speed: Number($('speed').value) || null, braking: $('braking').value || null, engineOff: $('engineOff').value || null };
  const report = buildReport(analysis, context);
  const out = await interpret(report);
  if (!out || mine !== turn) return;
  $('causes').replaceChildren(...out.causes.map((c) => {
    const li = el('li'), h = el('h3', c.title);
    li.className = c.level;
    h.append(el('span', LEVEL[c.level]));
    const check = el('p', `Revisar: ${c.check}`); check.className = 'check';
    li.append(h, ...c.reasons.map((r) => el('p', r)), check);
    return li;
  }));
  $('uncertainty').textContent = out.uncertainty;
  $('summary').textContent = mechanicSummary(report, out, new Date());
}
for (const id of ['speed', 'braking', 'engineOff']) $(id).onchange = renderCauses;

$('again').onclick = () => { $('results').hidden = true; scrollTo({ top: 0 }); };
$('share').hidden = !navigator.share;
$('share').onclick = () => navigator.share({ title: 'MotoNoise', text: $('summary').textContent }).catch(() => {});
$('copy').onclick = async () => {
  let ok = true;
  try { await navigator.clipboard.writeText($('summary').textContent); } catch { ok = false; getSelection().selectAllChildren($('summary')); }
  $('copy').textContent = ok ? 'Copiado' : 'Texto seleccionado';
  setTimeout(() => ($('copy').textContent = 'Copiar'), 2000);
};

function el(tag, text) { const e = document.createElement(tag); if (text) e.textContent = text; return e; }
