// 0.14.132 (pedido del dueño: «pon piloto automático: si lo dejo en una velocidad debe seguir avanzando sin parar en la
// velocidad que dejé»): el piloto automático del Vuelo libre (AP). Al conectarlo guarda la velocidad, la altitud y el rumbo
// de ese momento y los sostiene con los mismos mandos que el alumno, a través del modelo de vuelo de siempre (nada se
// congela ni salta):
//  - la velocidad, con la potencia (como un «autothrottle»): solo entre ralentí y a fondo, lo que da el motor de verdad;
//  - la altitud, con la compensación (el trim: el ángulo de ataque que el avión busca solo), como el piloto automático de
//    verdad mueve el compensador; el yugo queda suelto;
//  - el rumbo, con un alabeo suave (hasta 20°, menos que el viraje estándar de un entrenador a baja velocidad).
// Se desconecta solo (con su aviso) si el alumno mueve el yugo, si toca el suelo, si se para el motor o se acaba el
// combustible, si se acerca a la pérdida o si la velocidad no se puede sostener (a fondo y aun así lenta, o en ralentí y aun
// así rápida, por más de unos segundos). Como en el avión de verdad: el piloto sigue a cargo (AFH cap. 2: el piloto
// automático ayuda, no reemplaza al piloto; hay que saber desconectarlo).
// Sin estado global ni documento: objetos simples (las pruebas los usan tal cual).
import { VUELO, alfaParaCarga } from './vuelo-modelo.js';
import { efectosDanos } from './juego-danos.js';

export const AUTOPILOTO = Object.freeze({
  bancoMax: 20, // grados de alabeo para virar hacia el rumbo
  mandoCorte: 0.35, // el yugo movido más que esto (0..1) lo desconecta
  margenKt: 7, // kt sobre la pérdida: más cerca, se desconecta
  conectarKt: 10, // kt sobre la pérdida para poder conectarlo
  sinVelocidadS: 10, // segundos a fondo (o en ralentí) sin llegar a la velocidad: se desconecta
  vsMaxFpm: 700, // la subida o bajada más fuerte para volver a la altitud
  alabeoMax: 60, cabeceoMax: 30, // más inclinado que esto (una ráfaga, un daño): se desconecta
  fuente: 'AFH cap. 2',
});
const lim = (x, a, b) => Math.min(b, Math.max(a, x));
const n180 = g => ((((g % 360) + 540) % 360) - 180);
const rad = g => (g * Math.PI) / 180;
const perdidaDe = a => ((a.flapsPos ?? a.flaps ?? 0) > 0.05 ? VUELO.perdidaFlapsKt : VUELO.perdidaKt);
const motorAnda = a => (a.pist ? Boolean(a.pist.enMarcha) : true) && (a.combustible ?? 1) > 0 && (a.motor ?? 1) > 0.05 && !efectosDanos(a.danos).motorPara;

// ¿Se puede conectar ahora? → null (sí) o el motivo: 'suelo' | 'motor' | 'lento' | 'choque'.
export function noConecta(a) {
  if (!a || a.choque) return 'choque';
  if (a.enSuelo) return 'suelo';
  if (!motorAnda(a)) return 'motor';
  if (a.kt < perdidaDe(a) + AUTOPILOTO.conectarKt || a.perdida || a.aviso) return 'lento';
  return null;
}

// Conectar: lo que guarda (la velocidad al nudo, la altitud a los 10 ft, el rumbo al grado) y desde qué potencia empieza.
export function conectarAutopiloto(a) {
  return { kt: Math.round(a.kt), ft: Math.round(a.ft / 10) * 10, rumbo: ((Math.round(a.rumbo) % 360) + 360) % 360 || 360,
    pot: lim(a.potencia ?? 0.6, 0, 1), iVs: 0, sinVel: 0 };
}
// Cambiar lo que sostiene (los botones + y −): la velocidad de a 5 kt, la altitud de a 100 ft.
export function ajustarAutopiloto(ap, { kt = 0, ft = 0 } = {}) {
  if (!ap) return ap;
  return { ...ap, kt: lim(ap.kt + kt, Math.ceil(VUELO.perdidaKt + AUTOPILOTO.conectarKt), 160), ft: lim(ap.ft + ft, 0, 13000), sinVel: 0 };
}

// ¿Por qué se desconecta ahora? → null (sigue) o 'mandos' | 'suelo' | 'motor' | 'perdida' | 'actitud'.
// mandos: lo que pide el alumno (el yugo: cabeceo y alabeo, −1..1).
export function motivoCorte(a, mandos = {}) {
  if (a.choque || a.enSuelo || a.toque) return 'suelo';
  if (Math.abs(mandos.cabeceo ?? 0) > AUTOPILOTO.mandoCorte || Math.abs(mandos.alabeo ?? 0) > AUTOPILOTO.mandoCorte) return 'mandos';
  if (!motorAnda(a)) return 'motor';
  if (a.perdida || a.aviso || a.kt < perdidaDe(a) + AUTOPILOTO.margenKt) return 'perdida';
  if (Math.abs(a.alabeo ?? 0) > AUTOPILOTO.alabeoMax || Math.abs(a.cabeceo ?? 0) > AUTOPILOTO.cabeceoMax) return 'actitud';
  return null;
}

// Un paso: ap (lo que sostiene), a (el avión), dt (s), mandos (los del alumno, para ver si los movió).
// → { ap, mandos: { cabeceo, alabeo, potencia }, trim, corte } (corte: null o el motivo: también 'velocidad').
export function pasoAutopiloto(ap, a, dt, mandos = {}) {
  const corte = motivoCorte(a, mandos);
  if (corte) return { ap, mandos: null, trim: a.trim, corte };
  // -- el rumbo: un alabeo hacia el rumbo guardado, suave (y el yugo que lo lleva ahí, amortiguado) --
  const err = n180(ap.rumbo - a.rumbo);
  const banco = lim(err * 1.5, -AUTOPILOTO.bancoMax, AUTOPILOTO.bancoMax);
  const alabeo = lim((banco - (a.alabeo ?? 0)) * 0.05 - (a.p ?? 0) * 0.012, -0.5, 0.5);
  // -- la altitud: la subida o bajada que hace falta y la compensación que la da (la carga del viraje, más una corrección) --
  const ek = ap.kt - a.kt;
  let vsMeta = lim((ap.ft - a.ft) * 3, -AUTOPILOTO.vsMaxFpm, AUTOPILOTO.vsMaxFpm);
  // (subiendo a fondo y quedándose lento, sube más despacio; bajando en ralentí y pasándose, baja más despacio: primero la
  // velocidad, como pidió el dueño)
  if (vsMeta > 0 && (a.potencia ?? 0) > 0.98) vsMeta *= lim(1 - (ek - 2) / 6, 0.15, 1);
  if (vsMeta < 0 && (a.potencia ?? 0) < 0.02) vsMeta *= lim(1 - (-ek - 3) / 6, 0.15, 1);
  const ev = vsMeta - (a.vs ?? 0);
  const iVs = lim(ap.iVs + ev * 0.0006 * dt, -3, 3);
  const carga = 1 / Math.max(0.5, Math.cos(rad(a.alabeo ?? 0)));
  const flaps = a.flapsPos ?? a.flaps ?? 0;
  const trim = lim(alfaParaCarga(carga, Math.max(a.kt, 1), flaps) + ev * 0.0025 + iVs, -2, 12);
  // -- la velocidad: la potencia (subirla o bajarla de a poco, como una mano en la palanca), entre ralentí y a fondo --
  const meta = lim(ap.pot + ek * 0.05, 0, 1);
  const potencia = lim(a.potencia + lim(meta - (a.potencia ?? 0), -0.3 * dt, 0.3 * dt), 0, 1);
  const pot = lim(ap.pot + ek * 0.012 * dt, 0, 1);
  // (cerca de la altitud, a fondo y aun así lenta, o en ralentí y aun así rápida: no se puede sostener)
  const nivelado = Math.abs(ap.ft - a.ft) < 200;
  const sinVel = nivelado && ((potencia > 0.995 && ek > 5) || (potencia < 0.005 && ek < -8)) ? ap.sinVel + dt : 0;
  const nuevo = { ...ap, iVs, pot, sinVel };
  if (sinVel > AUTOPILOTO.sinVelocidadS) return { ap: nuevo, mandos: null, trim, corte: 'velocidad' };
  return { ap: nuevo, mandos: { cabeceo: 0, alabeo, potencia }, trim, corte: null };
}
