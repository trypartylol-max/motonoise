// Textos derivados de las medidas y resumen para el mecánico.
import { VEHICLE } from './interpret.js';
export const num = (n) => String(n).replace('.', ',');
export const khz = (hz) => `${num((hz / 1000).toFixed(1))} kHz`;

export const ISSUES = {
  corta: 'Dura muy poco. Hacen falta al menos 15 segundos.',
  algo_corta: 'Es algo corta. Con 30 segundos se ve mejor el ritmo.',
  silencio: 'Casi todo es silencio. Puede que el iPhone se bloqueara o el micrófono estuviera cortado.',
  cortes: 'Tiene cortes de sonido.',
  muy_baja: 'El volumen es demasiado bajo.',
  baja: 'El volumen es bajo. Conviene acercar el teléfono al ruido.',
  saturada: 'El sonido está saturado. Aleja el teléfono del motor o protégelo del viento.',
  algo_saturada: 'Tiene picos saturados.',
  sin_agudos: 'Faltan los sonidos agudos. Suele pasar con audios reenviados por mensajería.',
  agudos_recortados: 'Los agudos más altos están recortados por la compresión.',
  viento: 'Parece haber ráfagas de viento sobre el micrófono.',
};
export const QUALITY = { buena: 'Buena', aceptable: 'Aceptable', insuficiente: 'Insuficiente' };
export const LEVEL = { indicios: 'Con indicios', posible: 'Posible', menos: 'Con menos indicios' };

export const NO_NOISE = {
  calidad: 'Con esta grabación no puedo sacar conclusiones. Haz otra.',
  nada: 'No encontré un ruido agudo que destaque sobre el fondo. Graba otra vez cuando el ruido se oiga claramente.',
  motor: 'Los agudos suben y bajan junto con el motor o el viento, y no pude separarlos. Graba otra vez a velocidad baja y constante, con el micrófono protegido.',
};

export function rhythm(n) {
  if (!n.repetitive) return n.continuous ? 'Casi continuo' : 'Sin ritmo estable';
  if (n.rateMax - n.rateMin >= 0.3) return `${num(n.rateMin)}–${num(n.rateMax)} veces por segundo`;
  return `${num(n.rateHz)} veces por segundo`;
}

export function mechanicSummary({ duration, quality, noise, context }, interpretation, date) {
  const L = [
    `${VEHICLE.name} (${VEHICLE.year}) · ${date.toLocaleDateString('es')}`, '',
    'Síntoma: ruido agudo y repetitivo, parecido a una fricción, a baja velocidad, también sin accionar los frenos.', '',
    'Medido en la grabación:',
    `- Tipo: ${noise.character === 'silbido' ? 'tono agudo definido (chirrido)' : 'roce de banda ancha'}`,
    `- Frecuencia principal: ${khz(noise.peakHz)} (la mayor parte entre ${khz(noise.lowHz)} y ${khz(noise.highHz)})`,
    `- Repetición: ${rhythm(noise)}`,
    `- Intensidad: unos ${noise.aboveBackgroundDb} dB sobre el fondo en esas frecuencias`,
    `- Presente en el ${Math.round(noise.activeShare * 100)} % del tiempo`,
    `- Grabación: ${num(Math.round(duration))} s, calidad ${QUALITY[quality.level].toLowerCase()}`,
  ];
  const obs = [];
  if (context.speed) obs.push(`- Velocidad aproximada: ${context.speed} km/h`);
  if (context.braking) obs.push(`- Al frenar suavemente: ${context.braking === 'cambia' ? 'cambia' : 'sigue igual'}`);
  if (context.engineOff) obs.push(`- Empujándola con el motor apagado: ${context.engineOff === 'si' ? 'se oye' : 'no se oye'}`);
  if (obs.length) L.push('', 'Observado por el conductor:', ...obs);
  L.push('', 'A revisar (orientativo, no es un diagnóstico):');
  for (const c of interpretation.causes) L.push(`- ${c.title} (${LEVEL[c.level].toLowerCase()}): ${c.check}`);
  L.push('', `Incertidumbre: ${interpretation.uncertainty}`, '', 'Generado con MotoNoise 1.0');
  return L.join('\n');
}
