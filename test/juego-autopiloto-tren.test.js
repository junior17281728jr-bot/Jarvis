// 0.14.132: el piloto automático (AP), el tren retráctil (TREN) y «Reiniciar» (pedido del dueño: «pon piloto automático: si lo
// dejo en una velocidad debe seguir avanzando sin parar en la velocidad que dejé, y el tren debe ser físico: debo poder subirlo…
// seleccionar a un botón»).
import './ayuda.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearAvion, pasoVuelo, TREN, trenAbajo, juzgarAterrizaje, VUELO } from '../public/clase/vuelo-modelo.js';
import { AUTOPILOTO, noConecta, conectarAutopiloto, ajustarAutopiloto, motivoCorte, pasoAutopiloto } from '../public/clase/juego-autopiloto.js';
import { listaDanos, clasificarImpacto, sinDanos } from '../public/clase/juego-danos.js';
import { crearMotor } from '../public/clase/motor-piston.js';
import { primitivasAvion } from '../public/clase/motor3d.js';

const leer = r => readFileSync(new URL(`../public/${r}`, import.meta.url), 'utf8');
const DT = 1 / 60;
const enVuelo = (o = {}) => ({ ...crearAvion({ ft: 3000, kt: 100, potencia: 0.6, enSuelo: false, rumbo: 90, ...o }), pist: crearMotor() });
const difRumbo = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
// Vuela con el AP: devuelve el avión, lo que sostiene y el motivo si se desconectó.
function conAP(a, ap, seg, { opts = {}, mandos = {}, tren } = {}) {
  for (let i = 0; i < seg * 60; i++) {
    const r = pasoAutopiloto(ap, a, DT, mandos);
    if (r.corte) return { a, ap, corte: r.corte, t: i * DT };
    ap = r.ap; a = { ...a, trim: r.trim };
    a = pasoVuelo(a, { ...r.mandos, flaps: a.flaps, ...(tren == null ? {} : { tren }) }, DT, opts);
  }
  return { a, ap, corte: null };
}

test('AP: sostiene la velocidad, la altitud y el rumbo de cuando se conecta (sin parar)', () => {
  const a0 = enVuelo();
  assert.equal(noConecta(a0), null);
  const ap = conectarAutopiloto(a0);
  assert.deepEqual([ap.kt, ap.ft, ap.rumbo], [100, 3000, 90]);
  const r = conAP(a0, ap, 90);
  assert.equal(r.corte, null);
  assert.ok(Math.abs(r.a.kt - 100) < 2, `kt ${r.a.kt}`);
  assert.ok(Math.abs(r.a.ft - 3000) < 30, `ft ${r.a.ft}`);
  assert.ok(difRumbo(r.a.rumbo, 90) < 2, `rumbo ${r.a.rumbo}`);
  assert.ok(Math.abs(r.a.alabeo) < 3);
  // Y sigue igual mucho rato (no se frena ni se cae): otros 3 minutos.
  const r2 = conAP(r.a, r.ap, 180);
  assert.equal(r2.corte, null);
  assert.ok(Math.abs(r2.a.kt - 100) < 2 && Math.abs(r2.a.ft - 3000) < 30, `${r2.a.kt} ${r2.a.ft}`);
});

test('AP: llega a otra velocidad, altitud y rumbo con suavidad (y con viento de costado)', () => {
  const r0 = conAP(enVuelo(), conectarAutopiloto(enVuelo()), 20);
  const ap = { ...ajustarAutopiloto(r0.ap, { ft: 500, kt: 10 }), rumbo: 180 };
  assert.deepEqual([ap.kt, ap.ft], [110, 3500]);
  let a = r0.a, apx = ap, maxBanco = 0;
  for (let i = 0; i < 160 * 60; i++) {
    const r = pasoAutopiloto(apx, a, DT, {});
    assert.equal(r.corte, null, `corte ${r.corte} a los ${i * DT}s`);
    apx = r.ap; a = pasoVuelo({ ...a, trim: r.trim }, { ...r.mandos }, DT, { ambiente: { viento: { desde: 270, kt: 15 } } });
    maxBanco = Math.max(maxBanco, Math.abs(a.alabeo));
  }
  assert.ok(Math.abs(a.kt - 110) < 3, `kt ${a.kt}`);
  assert.ok(Math.abs(a.ft - 3500) < 40, `ft ${a.ft}`);
  assert.ok(difRumbo(a.rumbo, 180) < 3, `rumbo ${a.rumbo}`);
  assert.ok(maxBanco <= AUTOPILOTO.bancoMax + 4, `banco ${maxBanco}`); // vira suave
});

test('AP: funciona con el asistente y los límites, y nivela si se conecta inclinado', () => {
  const r = conAP(enVuelo(), conectarAutopiloto(enVuelo()), 40, { opts: { asistente: true, limites: true } });
  assert.equal(r.corte, null);
  assert.ok(Math.abs(r.a.kt - 100) < 2 && Math.abs(r.a.ft - 3000) < 30);
  const inclinado = { ...enVuelo({ rumbo: 10, kt: 110, potencia: 0.8 }), alabeo: 25 };
  const r2 = conAP(inclinado, conectarAutopiloto(inclinado), 60);
  assert.equal(r2.corte, null);
  assert.ok(Math.abs(r2.a.alabeo) < 3 && difRumbo(r2.a.rumbo, r2.ap.rumbo) < 3, `${r2.a.alabeo} ${r2.a.rumbo}`);
});

test('AP: no conecta en el suelo, sin motor ni lento; se desconecta solo (yugo, suelo, motor, pérdida, actitud, velocidad)', () => {
  assert.equal(noConecta(crearAvion({})), 'suelo');
  assert.equal(noConecta({ ...enVuelo(), pist: crearMotor({ enMarcha: false }) }), 'motor');
  assert.equal(noConecta({ ...enVuelo(), combustible: 0 }), 'motor');
  assert.equal(noConecta(enVuelo({ kt: VUELO.perdidaKt + 2 })), 'lento');
  assert.equal(noConecta({ ...enVuelo(), choque: true }), 'choque');
  const a = enVuelo();
  // Mover el yugo mucho lo apaga; un roce no.
  assert.equal(motivoCorte(a, { cabeceo: 0.1, alabeo: -0.1 }), null);
  assert.equal(conAP(a, conectarAutopiloto(a), 2, { mandos: { cabeceo: 0.6 } }).corte, 'mandos');
  assert.equal(conAP(a, conectarAutopiloto(a), 2, { mandos: { alabeo: -0.5 } }).corte, 'mandos');
  assert.equal(motivoCorte({ ...a, enSuelo: true }), 'suelo');
  assert.equal(motivoCorte({ ...a, pist: crearMotor({ enMarcha: false }) }), 'motor');
  assert.equal(motivoCorte({ ...a, kt: VUELO.perdidaKt + 2 }), 'perdida');
  assert.equal(motivoCorte({ ...a, alabeo: 70 }), 'actitud');
  // Una velocidad que el motor no da (a fondo y nivelado no llega): se desconecta con «velocidad» (y no se queda lento).
  const imposible = { ...conectarAutopiloto(a), kt: 150 };
  const r = conAP(a, imposible, 60);
  assert.equal(r.corte, 'velocidad');
  assert.ok(r.t > AUTOPILOTO.sinVelocidadS - 1, `t ${r.t}`);
  assert.ok(r.a.kt > VUELO.perdidaKt + 20);
  // Se para el motor en vuelo: se desconecta («motor»).
  const sinMotor = conAP({ ...a, combustible: 0 }, conectarAutopiloto(a), 2);
  assert.equal(sinMotor.corte, 'motor');
});

test('Tren: abajo frena más (más resistencia): con el tren arriba vuela más rápido a la misma potencia', () => {
  const vmax = tren => {
    let a = enVuelo({ potencia: 1 }), ap = { ...conectarAutopiloto(enVuelo()), kt: 200 };
    for (let i = 0; i < 200 * 60; i++) { const r = pasoAutopiloto({ ...ap, sinVel: 0 }, a, DT, {}); ap = r.ap; a = pasoVuelo({ ...a, trim: r.trim }, { ...r.mandos, potencia: 1, tren }, DT); }
    return a;
  };
  const abajo = vmax(true), arriba = vmax(false);
  assert.equal(abajo.trenPos, 1); assert.equal(arriba.trenPos, 0);
  assert.ok(arriba.kt - abajo.kt > 8, `abajo ${abajo.kt} arriba ${arriba.kt}`);
  assert.ok(Math.abs(arriba.ft - abajo.ft) < 60);
});

test('Tren: sube en unos segundos (y baja); nunca se guarda: siempre empieza abajo', () => {
  const a0 = enVuelo();
  assert.equal(a0.trenPos, 1); assert.equal(a0.trenMando, true); assert.ok(trenAbajo(a0));
  assert.equal(crearAvion({}).trenPos, 1);
  let a = a0, t = 0;
  while (a.trenPos > 0 && t < 20) { a = pasoVuelo(a, { tren: false, potencia: 0.7 }, DT); t += DT; }
  assert.ok(Math.abs(t - TREN.subirS) < 0.2, `sube en ${t}`);
  assert.equal(a.trenMando, false); assert.ok(!trenAbajo(a));
  // A mitad de camino no está «abajo y trabado».
  let m = a; for (let i = 0; i < 2 * 60; i++) m = pasoVuelo(m, { tren: true, potencia: 0.7 }, DT);
  assert.ok(m.trenPos > 0.2 && m.trenPos < 0.8 && !trenAbajo(m));
  t = 0; while (a.trenPos < 1 && t < 20) { a = pasoVuelo(a, { tren: true, potencia: 0.7 }, DT); t += DT; }
  assert.ok(Math.abs(t - TREN.bajarS) < 0.2, `baja en ${t}`);
  // Sin decir nada (m.tren sin poner), la palanca queda donde estaba.
  let b = pasoVuelo(a0, { tren: false }, DT); b = pasoVuelo(b, {}, DT);
  assert.equal(b.trenMando, false);
  // El tren no se guarda en el progreso.
  assert.doesNotMatch(leer('juego-vista.js'), /localStorage[^\n]*tren/i);
});

test('Tren: con peso en las ruedas no sube (el interruptor de la pata); la vista avisa', () => {
  let g = crearAvion({});
  for (let i = 0; i < 300; i++) g = pasoVuelo(g, { tren: false, potencia: 0.5 }, DT);
  assert.ok(g.enSuelo); assert.equal(g.trenPos, 1); assert.ok(trenAbajo(g));
  const v = leer('juego-vista.js');
  assert.match(v, /if \(avion\.enSuelo\) \{\s*const k = mandos\.tren \? 'no_sube' : 'no_baja';/);
});

test('Tren: la bocina suena con el tren arriba, poca potencia o flaps', () => {
  let a = enVuelo({ potencia: 0.7 });
  for (let i = 0; i < 7 * 60; i++) a = pasoVuelo(a, { tren: false, potencia: 0.7 }, DT);
  assert.equal(a.avisoTren, false);
  assert.equal(pasoVuelo(a, { tren: false, potencia: 0.1 }, DT).avisoTren, true);
  assert.equal(pasoVuelo(a, { tren: false, potencia: 0.7, flaps: 2 }, DT).avisoTren, true);
  assert.equal(pasoVuelo(enVuelo({ potencia: 0.1 }), { potencia: 0.1 }, DT).avisoTren, false); // tren abajo: no suena
});

test('Tren: aterrizar con el tren arriba es de panza: raspa la panza y la hélice, no rebota y frena por el roce', () => {
  let b = { ...crearAvion({ x: 0, z: -1.2, ft: 20, kt: 65, enSuelo: false, potencia: 0.1 }), gamma: -0.05, trenPos: 0, trenMando: false };
  let toque = null, t = 0, rebote = false;
  for (let i = 0; i < 60 * 60; i++) {
    b = pasoVuelo(b, { potencia: 0.1, cabeceo: 0.1 }, DT); t += DT;
    if (toque && !b.enSuelo && b.ft > 1) rebote = true;
    toque ??= b.toque;
    if (toque && b.kt < 1) break;
  }
  assert.ok(toque?.sinTren, 'el toque sabe que fue sin tren');
  assert.ok(!rebote, 'no rebota');
  assert.ok(b.kt < 1 && t < 40, `se para (t ${t})`);
  assert.ok(b.danos.panza > 0 && b.danos.helice > 0);
  assert.ok(!b.choque);
  assert.ok(b.hundido > 1.5, 'apoyado en la panza (más bajo)');
  assert.deepEqual(listaDanos(b.danos).filter(x => x === 'panza' || x === 'helice').sort(), ['helice', 'panza']);
  assert.equal(juzgarAterrizaje({ ...toque, choque: false }).motivos[0], 'sin_tren');
  // El mismo toque con el tren abajo no raspa la panza.
  const normal = clasificarImpacto({ fpm: 200, kt: 60 }, sinDanos());
  assert.ok(!normal.danos.panza);
  const panza = clasificarImpacto({ fpm: 200, kt: 60, sinTren: true }, sinDanos());
  assert.ok(panza.danos.panza && panza.nuevos.includes('panza') && !panza.fatal);
});

test('Tren 3D: las ruedas se pliegan (sin romper la figura) y suben', () => {
  const base = { pos: [0, 0, 0], luces: false };
  const abajo = primitivasAvion({ ...base, tren: 1 }), arriba = primitivasAvion({ ...base, tren: 0 }), medio = primitivasAvion({ ...base, tren: 0.5 });
  assert.equal(arriba.length, abajo.length);
  const pts = l => l.flatMap(x => x.p ?? []).filter(Array.isArray);
  for (const l of [arriba, medio]) for (const p of pts(l)) assert.ok(p.every(Number.isFinite));
  // Lo más bajo del avión sin la hélice: con el tren arriba queda mucho más alto (las ruedas guardadas).
  const bajo = l => Math.min(...l.filter(x => !x.helice && x.capa !== 'calco').flatMap(x => (x.p ?? []).filter(Array.isArray).map(p => p[1])));
  assert.ok(bajo(arriba) > bajo(abajo) + 0.2, `${bajo(abajo)} → ${bajo(arriba)}`);
  assert.match(leer('clase/juego-mundo.js'), /tren: a\.trenPos \?\? 1/);
});

test('La vista: los botones AP, TREN y Reiniciar, conectados al vuelo; los textos en los dos idiomas', () => {
  const v = leer('juego-vista.js'), css = leer('juego.css');
  for (const x of ["boton(`juego-ap ${clase} juego-luz`", "boton(`juego-tren ${clase} juego-luz`", "boton('juego-reiniciar'", 'sistemas,\n      el(\'div\', { class: \'juego-atajos\'',
    'tren: mandos.tren }', 'pasoAutopiloto(autop, avion, dt, mandosAhora())', 'limitesOn && !autop', "e.code === 'KeyZ'", "e.code === 'KeyG'",
    "desconectarAP('potencia')", "desconectarAP('trim')", 'autop = null; mandos.tren = true;', 'repetirPasoClase()', 'reiniciar(modoActual)'])
    assert.ok(v.includes(x), x);
  assert.match(css, /\.juego-sistemas \{/);
  assert.match(css, /\.juego-tren\[data-alerta\]/);
  const es = JSON.parse(leer('i18n/es.json')), en = JSON.parse(leer('i18n/en.json'));
  const claves = ['juego.ap', 'juego.ap.corto', 'juego.ap.apagado', 'juego.ap.apagado_aviso', 'juego.ap.lectura', 'juego.ap.conectado', 'juego.ap.que', 'juego.ap.desconectado',
    'juego.ap.no.modo', ...['suelo', 'motor', 'lento', 'choque'].map(k => `juego.ap.no.${k}`),
    ...['mandos', 'potencia', 'trim', 'suelo', 'motor', 'perdida', 'actitud', 'velocidad'].flatMap(k => [`juego.ap.corte.${k}`, `juego.ap.corte.${k}.que`]),
    'juego.tren', 'juego.tren.corto', ...['abajo', 'arriba', 'bajando', 'subiendo'].map(k => `juego.tren.${k}`),
    'juego.tren.no_sube', 'juego.tren.no_sube.que', 'juego.tren.no_baja', 'juego.tren.no_baja.que', 'juego.tren.bocina', 'juego.tren.bocina_corto', 'juego.tren.bocina.que',
    'juego.sistemas', 'juego.reiniciar', 'juego.reiniciar.pregunta', 'juego.reiniciar.que', 'juego.reiniciar.si',
    'juego.dano.panza', 'juego.dano.panza.que', 'juego.res.consejo.sin_tren', 'juego.ayuda.ap_tactil', 'juego.ayuda.tren_tactil', 'juego.ayuda.ap_teclas', 'juego.ayuda.tren_teclas'];
  for (const k of claves) { assert.ok(es[k], `es ${k}`); assert.ok(en[k], `en ${k}`); }
  // Cada motivo que el piloto automático puede dar tiene su texto.
  const fuente = leer('clase/juego-autopiloto.js');
  for (const m of fuente.matchAll(/return '([a-z]+)'/g)) assert.ok(es[`juego.ap.corte.${m[1]}`] || es[`juego.ap.no.${m[1]}`], m[1]);
});
