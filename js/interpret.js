// Interpretación de las medidas. v1.0: reglas locales, sin porcentajes ni diagnóstico.
// Para usar después un modelo de OpenAI: poner aquí la URL del backend (ver docs/BACKEND.md).
// La clave de OpenAI vive SOLO en ese backend, nunca en esta web.
export const CONFIG = { endpoint: null };

export const VEHICLE = { name: 'Hyosung Beaver 125', year: 2014 };

// Contorno de rueda no confirmado para este modelo: rango típico de scooter (llanta 10–13").
const WHEEL_M = [1.25, 1.65];

/** Datos que recibe cualquier intérprete (local o remoto). Nunca incluye el audio. */
export function buildReport(analysis, context) {
  const { duration, quality, noise } = analysis;
  return { version: '1.0', vehicle: VEHICLE, duration, quality, noise, context };
}

/** @returns {Promise<{source:string, causes:{id,title,level,reasons:string[],check:string}[], uncertainty:string}|null>} */
export async function interpret(report, config = CONFIG) {
  if (!report.noise.detected) return null; // sin señal fiable no hay causas
  if (config.endpoint) {
    try {
      const res = await fetch(config.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report), signal: AbortSignal.timeout(20000),
      });
      const out = await res.json();
      if (res.ok && isValid(out)) return { ...out, source: 'remoto' };
    } catch { /* sin red o respuesta inválida: seguimos en local */ }
  }
  return interpretLocally(report);
}

const LEVELS = ['indicios', 'posible', 'menos'];
const isText = (v) => typeof v === 'string';
function isValid(o) {
  return Array.isArray(o?.causes) && o.causes.length > 0 && isText(o.uncertainty) &&
    o.causes.every((c) => isText(c.id) && isText(c.title) && LEVELS.includes(c.level) && Array.isArray(c.reasons) && c.reasons.every(isText) && isText(c.check));
}

export function wheelRate(kmh) {
  const v = kmh / 3.6; // ±20 % por la velocidad estimada a ojo
  return [(v * 0.8) / WHEEL_M[1], (v * 1.2) / WHEEL_M[0]];
}

export function interpretLocally({ noise, context }) {
  const c = {
    frenos: { title: 'Frenos', score: 0, reasons: [], check: 'Pastillas o zapatas, disco o tambor, y si la rueda gira libre sin frenar.' },
    ruedas: { title: 'Ruedas', score: 0, reasons: [], check: 'Rodamientos, eje, y si el neumático o el guardabarros rozan.' },
    transmision: { title: 'Transmisión', score: 0, reasons: [], check: 'Correa, variador, embrague y engranajes traseros.' },
  };
  const add = (id, score, why) => { c[id].score += score; c[id].reasons.push(why); };

  let compared = false;
  if (noise.repetitive && context.speed) {
    const [lo, hi] = wheelRate(context.speed);
    compared = true;
    if (noise.rateHz >= lo && noise.rateHz <= hi) {
      const why = `Se repite a un ritmo compatible con una vuelta de rueda a unos ${context.speed} km/h.`;
      add('frenos', 1, why); add('ruedas', 1, why);
      add('transmision', -1, 'La correa y el variador suelen girar más rápido que la rueda.');
    } else if (noise.rateHz > hi * 1.2) {
      add('transmision', 1, 'Se repite más rápido que la rueda: puede venir de una pieza que gira más deprisa.');
      const why = 'El ritmo no coincide con una vuelta de rueda, aunque puede haber varios roces por vuelta.';
      add('frenos', 0, why); add('ruedas', 0, why);
    }
  }
  if (context.braking === 'cambia') {
    add('frenos', 2, 'Dices que cambia al frenar suavemente.');
  } else if (context.braking === 'igual') {
    add('frenos', -1, 'Dices que no cambia al frenar. Eso no descarta un roce permanente.');
  }
  if (context.engineOff === 'si') {
    const why = 'Dices que se oye empujando la moto con el motor apagado.';
    add('frenos', 1, why); add('ruedas', 1, why);
    add('transmision', -1, 'Se oye sin motor. Los engranajes traseros siguen siendo posibles.');
  } else if (context.engineOff === 'no') {
    add('transmision', 1, 'Dices que no se oye empujándola con el motor apagado.');
    const why = 'No se oye al empujarla, aunque a mano se va mucho más despacio.';
    add('frenos', -1, why); add('ruedas', -1, why);
  }
  for (const id of Object.keys(c)) if (!c[id].reasons.length) c[id].reasons.push('Compatible con un ruido agudo, pero el audio no aporta nada específico.');

  const causes = Object.entries(c)
    .sort((a, b) => b[1].score - a[1].score)
    .map(([id, { score, ...rest }]) => ({ id, ...rest, level: score >= 2 ? 'indicios' : score >= 0 ? 'posible' : 'menos' }));

  const limits = [];
  if (!noise.repetitive) limits.push('No encontré un ritmo estable, así que no puedo relacionar el ruido con el giro de una pieza.');
  else if (!compared) limits.push('Sin la velocidad aproximada no puedo comparar el ritmo con el giro de la rueda.');
  limits.push('Frenos, ruedas y transmisión pueden sonar igual. El audio orienta la revisión, no la reemplaza.');
  return { source: 'local', causes, uncertainty: limits.join(' ') };
}
