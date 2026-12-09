// Does the page's model still fit what the game records? The checks of "What the recorded numbers
// mean" in ../game-assumptions.md, on one piece of driving.
//
//   node fit.mjs <packets.bin> <first record> <last record + 1> <car slug> <setup name> <compound>
//   node fit.mjs session/packets.bin 6 15869 lancia-stratos Gravel GravelHard
//
// packets.bin is what record.py writes (the companion app's records). The record range is one
// LIVE run from session.py's list, starting with the car standing at the start line. <setup name>
// is the start of a preset's name in setups-data/<slug>.json (the setup that was driven);
// <compound> a key of the car's compounds (the tyres that were on the car).
import { readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = process.env.CAR_LAB_ROOT ? pathToFileURL(process.env.CAR_LAB_ROOT + '/') : new URL('../../', import.meta.url);
const { columns, RECORD_BYTES } = await import(new URL('js/setups/telemetry.js', ROOT));
const { Axle } = await import(new URL('js/setups/derived.js', ROOT));
const { buildReplay, checkSetup, standstill } = await import(new URL('js/setups/replay.js', ROOT));

const [file, from, to, slug, setupName, compound] = process.argv.slice(2);
if (!compound) { console.error('usage: node fit.mjs <packets.bin> <first record> <last record + 1> <car slug> <setup name> <compound>'); process.exit(2); }
const car = JSON.parse(readFileSync(new URL(`setups-data/${slug}.game.json`, ROOT), 'utf8')).car;
const data = JSON.parse(readFileSync(new URL(`setups-data/${slug}.json`, ROOT), 'utf8'));
const preset = data.setups.find(s => s.name.startsWith(setupName));
if (!preset) { console.error('no setup starting with', setupName, 'in', data.setups.map(s => s.name)); process.exit(2); }
if (!car.compounds[compound]) { console.error('no compound', compound, 'in', Object.keys(car.compounds)); process.exit(2); }

// the piece, without empty packets (a pause): every byte after the packet number zero
const fd = openSync(file, 'r');
let bytes = Buffer.alloc((to - from) * RECORD_BYTES);
readSync(fd, bytes, 0, bytes.length, from * RECORD_BYTES); closeSync(fd);
const live = [];
for (let r = 0; r < to - from; r++) { const rec = bytes.subarray(r * RECORD_BYTES, (r + 1) * RECORD_BYTES); if (rec.subarray(12).some(b => b)) live.push(rec); }
const cols = columns(Buffer.concat(live)), n = cols.n;

const axles = { front: new Axle(car, 'front'), rear: new Axle(car, 'rear') };
const v = preset.values, A = { front: 'Front', rear: 'Rear' };
const given = { car, axles, setup: {}, tyres: {}, pressure: {} };
for (const w of ['front', 'rear']) {
  const toe = v[`Wheels.${A[w]}.Toe`] ?? 0;
  // the ring and the spring rate as the page takes them: the setup's, else the car's own
  const ring = v[`Suspensions.${A[w]}.AdjusterRing`] ?? axles[w].ring0, k = v[`Suspensions.${A[w]}.SpringStiffness`] ?? axles[w].k0;
  const m = axles[w].measure({ ring, k, toe });
  // the anti-roll bar as the page takes it: the setup's, else the car's own
  given.setup[w] = { ring, k, rod: m.rod ?? 0,
    arb: v[`Axles.${A[w]}.ARBStiffness`] ?? car.arb?.[w] ?? 0 };
  given.tyres[w] = car.compounds[compound][w].tyre;
  given.pressure[w] = v[`Wheels.${A[w]}.TyrePressure`];
}
const q = (xs, p) => { const s = Float64Array.from(xs).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const mm = x => (x * 1000).toFixed(2), deg = x => (x * 180 / Math.PI).toFixed(2);
const fitLine = (a, b) => { const k = a.length, ma = a.reduce((s, x) => s + x, 0) / k, mb = b.reduce((s, x) => s + x, 0) / k; let sab = 0, saa = 0, sbb = 0;
  for (let j = 0; j < k; j++) { sab += (a[j] - ma) * (b[j] - mb); saa += (a[j] - ma) ** 2; sbb += (b[j] - mb) ** 2; } return { r: sab / Math.sqrt(saa * sbb), slope: sab / saa }; };

console.log(`${preset.name}, ${compound}: ${n} live records, ${cols.t[n - 1].toFixed(1)} s`);
console.log(`\n1. packet time: ${(cols.step * 1000).toFixed(4)} ms   (expected 3.000: 333.3 packets a second)`);

// standstill: the first record under 0.5 km/h with load on all four wheels
let s0 = -1; for (let i = 0; i < n && s0 < 0; i++) if (cols.speedKmh[i] < 0.5 && [0, 1, 2, 3].every(k => cols.wheelLoad[i * 4 + k] > 0)) s0 = i + Math.min(100, n - i - 1);
if (s0 >= 0) {
  const L = [0, 1, 2, 3].map(k => cols.wheelLoad[s0 * 4 + k]);
  console.log(`\n2. standing (record ${s0}): wheel loads ${L.map(x => x.toFixed(0)).join(' ')} N = ${(L.reduce((a, b) => a + b) / 9.81).toFixed(1)} kg on the tyres; anti-roll bars ${given.setup.front.arb} / ${given.setup.rear.arb} N/m (the setup check counts them)`);
  console.log(`   (expected: the car's mass ${car.mass.toFixed(1)} kg + its fuel + the crew, see game-files/FINDINGS.md "The car's weight"; order: front left, front right, rear left, rear right)`);
  console.log(`   spring compression ${[0, 1, 2, 3].map(k => mm(cols.suspensionTravel[s0 * 4 + k])).join(' ')} mm; tyre pressure ${[0, 1, 2, 3].map(k => cols.wheelsPressure[s0 * 4 + k].toFixed(1)).join(' ')} psi (expected: the setup's ${given.pressure.front} / ${given.pressure.rear})`);
  const P = k => [0, 1, 2].map(j => cols.tyreContactPoint[s0 * 12 + k * 3 + j]);
  const [fl, fr, rl, rr] = [0, 1, 2, 3].map(P), h = cols.heading[s0], fwd = [-Math.sin(h), Math.cos(h)], left = [Math.cos(h), Math.sin(h)];
  const along = p => p[0] * fwd[0] + p[2] * fwd[1], across = p => p[0] * left[0] + p[2] * left[1];
  const gPitch = Math.atan2((fl[1] + fr[1] - rl[1] - rr[1]) / 2, (along(fl) + along(fr) - along(rl) - along(rr)) / 2);
  const gRoll = Math.atan2((fr[1] + rr[1] - fl[1] - rl[1]) / 2, (across(fl) + across(rl) - across(fr) - across(rr)) / 2);
  console.log(`   pitch ${deg(cols.pitch[s0])} deg, the ground under the wheels ${deg(gPitch)} nose up; roll ${deg(cols.roll[s0])} deg, the ground ${deg(gRoll)} left side down`);
  console.log('   (expected: each pair equal within about 0.3 deg and of the same sign: pitch positive = nose up, roll positive = left side down)');
} else console.log('\n2. no standstill with load in this piece');

const chk = checkSetup(cols, given);
// no verdict: say why (no standstill, or one shorter than the time the car takes to settle)
const still = standstill(cols), settle = car.running?.settleSeconds ?? 0;
const why = !still ? 'no standstill of 0.5 s or more under 0.5 km/h in this piece'
  : `the standstill, ${(cols.t[still[1]] - cols.t[still[0]]).toFixed(1)} s, is shorter than the ${settle} s this car takes to settle (settleSeconds)`;
const verdict = chk.state === 'unchecked' ? `unchecked: ${why}` : chk.mm === null ? `${chk.state} (${why})` : `${chk.state}, ${chk.mm} mm`;
console.log(`\n3. the setup check: ${verdict}, held ${(chk.held * 100).toFixed(1)}%   (expected: fits, under 1.5 mm, held 0: suspensionTravel is the spring's compression)`);

function residuals(g) { const r = buildReplay(cols, g), res = [];
  for (let i = 0; i < n; i++) { if (cols.speedKmh[i] < 5) continue; const m = r.at(cols.t[i]); for (const x of m.residual) if (!Number.isNaN(x)) res.push(Math.abs(x)); }
  return { r, p50: q(res, .5), p95: q(res, .95), p99: q(res, .99), rms: Math.sqrt(res.reduce((a, x) => a + x * x, 0) / (res.length || 1)) }; }
const base = residuals(given);
console.log(`\n4. tyre against ground, loaded wheels above 5 km/h: half under ${mm(base.p50)} mm, 95% under ${mm(base.p95)}, 99% under ${mm(base.p99)}`);
console.log('   (ACR 0.7, Stratos: gravel default on Greece Loutraki 1.1 / 3.9 / 6.4; tarmac default on Alsace 1.5 / 5.5 / 7.8)');

// conventions, against the contact points
const r = base.r, dh = [], gp = [], rp = [], gr = [], rr = [], st = [], sa = [];
for (let i = 0; i < n; i += 3) { if (cols.speedKmh[i] < 5 || ![0, 1, 2, 3].every(k => cols.wheelLoad[i * 4 + k] > 0)) continue;
  const m = r.at(cols.t[i]), g = m.wheels.map(w => w.ground);
  const fz = (g[0][2] + g[1][2] - g[2][2] - g[3][2]) / 2, fx = (g[0][0] + g[1][0] - g[2][0] - g[3][0]) / 2;
  dh.push(Math.abs(Math.atan2(fx, fz)));                                  // the contact points' forward against the level frame's z
  gp.push(Math.atan2((g[0][1] + g[1][1] - g[2][1] - g[3][1]) / 2, fz)); rp.push(cols.pitch[i]);   // ground nose up
  const tr = (g[0][0] + g[2][0] - g[1][0] - g[3][0]) / 2;
  gr.push(Math.atan2((g[1][1] + g[3][1] - g[0][1] - g[2][1]) / 2, tr)); rr.push(cols.roll[i]);    // ground left side down
  st.push((m.wheels[0].steer + m.wheels[1].steer) / 2); sa.push(cols.steerAngle[i]); }
if (dh.length > 100) {
  const P = fitLine(gp, rp), R = fitLine(gr, rr), S = fitLine(sa, st);
  console.log(`\n5. conventions (${dh.length} records with four loaded wheels):`);
  console.log(`   heading against the contact points' forward: half within ${deg(q(dh, .5))} deg, 95% within ${deg(q(dh, .95))}   (expected under 0.5: heading = atan2(-forward.x, forward.z); a wrong formula gives 90 or 180)`);
  console.log(`   pitch against the ground's slope: r ${P.r.toFixed(2)}, slope ${P.slope.toFixed(2)}   (expected both positive, near 1 on a hilly stage: pitch positive = nose up)`);
  console.log(`   roll against the ground's side slope: r ${R.r.toFixed(2)}, slope ${R.slope.toFixed(2)}   (expected both positive: roll positive = left side down; near 1 on a cambered road, lower where the body rolls on its springs)`);
  console.log(`   front wheels' steering against steerAngle: r ${S.r.toFixed(3)}, ${deg(S.slope)} deg per unit   (expected r near -1 and between about -21 and -35 depending on the car: steerAngle positive = to the right; tyreContactHeading points backwards)`);
}

// the tyre: damping and stiffness, fitted
const tyres = f => ({ front: f(given.tyres.front), rear: f(given.tyres.rear) });
console.log('\n6. the tyre\'s damping (on a bumpy gravel stage the least rms is at 1 to 1.5 times the data\'s; a smooth stage shows nothing; 0 = no damping):');
for (const s of [0, 0.5, 1, 1.5, 2, 3]) { const x = residuals({ ...given, tyres: tyres(t => ({ ...t, damping: (t.damping ?? 0) * s })) });
  console.log(`   x${String(s).padEnd(3)} (${((given.tyres.front.damping ?? 0) * s).toFixed(0)} N s/m)  rms ${mm(x.rms)}  95% under ${mm(x.p95)} mm`); }
console.log('7. the tyre\'s stiffness (a shallow least somewhere between 0.85 and 1.2 times the data\'s):');
for (const s of [0.7, 0.85, 1, 1.1, 1.2, 1.4, 1.7]) { const x = residuals({ ...given, tyres: tyres(t => ({ ...t, stiffnessDeflated: t.stiffnessDeflated * s, stiffnessPerPsi: t.stiffnessPerPsi * s })) });
  console.log(`   x${String(s).padEnd(4)} rms ${mm(x.rms)}  95% under ${mm(x.p95)} mm`); }

// the ground's normal (tyreContactNormal): the slope it gives against the slope of the contact points, loaded wheels above 5 km/h
const unitNormal = (i, w) => { const N = cols.tyreContactNormal, q = i * 12 + w * 3, l = Math.hypot(N[q], N[q + 1], N[q + 2]);
  return Number.isFinite(l) && l >= 0.5 && N[q + 1] / l >= 0.2 ? [N[q] / l, N[q + 1] / l, N[q + 2] / l] : null; };
const slopeAlong = (nv, d) => -(nv[0] * d[0] + nv[2] * d[1]) / nv[1]; // d: a level unit direction [x, z]; rise per metre
const contact = (i, w) => [0, 1, 2].map(j => cols.tyreContactPoint[i * 12 + w * 3 + j]);
const SPAN = 10; // the slope along a wheel's path: from its contact point SPAN records before to SPAN after
const pathN = [], pathP = [], crossN = [], crossP = [], sides = [];
for (let i = SPAN; i < n - SPAN; i += 3) { if (cols.speedKmh[i] < 5 || ![0, 1, 2, 3].every(k => cols.wheelLoad[i * 4 + k] > 0)) continue;
  for (let w = 0; w < 4; w++) { const a = contact(i - SPAN, w), b = contact(i + SPAN, w), l = Math.hypot(b[0] - a[0], b[2] - a[2]), nv = unitNormal(i, w);
    if (l < 0.2 || !nv) continue;
    pathN.push(slopeAlong(nv, [(b[0] - a[0]) / l, (b[2] - a[2]) / l])); pathP.push((b[1] - a[1]) / l); }
  for (const [lw, rw] of [[0, 1], [2, 3]]) { const L = contact(i, lw), R = contact(i, rw), l = Math.hypot(L[0] - R[0], L[2] - R[2]), nl = unitNormal(i, lw), nr = unitNormal(i, rw);
    if (l < 0.5 || !nl || !nr) continue;
    const d = [(L[0] - R[0]) / l, (L[2] - R[2]) / l], sl = slopeAlong(nl, d), sr = slopeAlong(nr, d);
    crossN.push((sl + sr) / 2); crossP.push((L[1] - R[1]) / l); sides.push(Math.atan(sl) - Math.atan(sr)); } }
const rmsDeg = xs => (Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / (xs.length || 1)) * 180 / Math.PI).toFixed(1);
const against = (a, b) => { const F = fitLine(a, b); return `correlation ${F.r.toFixed(2)}, fitted factor ${F.slope.toFixed(2)}, ${rmsDeg(a.map((x, j) => Math.atan(x) - Math.atan(b[j])))} deg rms apart`; };
if (pathN.length > 100 && crossN.length > 100) {
  console.log(`\n8. the ground's normal against the contact points (${pathN.length} wheel samples, ${crossN.length} axle samples):`);
  console.log(`   along each wheel's path, the slope from its normal against the slope of its points: ${against(pathN, pathP)}`);
  console.log(`   across an axle, the mean side slope of its two normals against the slope between its two points: ${against(crossN, crossP)}`);
  console.log(`   the side slope under the left wheel against that under the right one: ${rmsDeg(sides)} deg rms apart`);
  console.log('   (ACR 0.7, five drives of one stage: along the path 0.92 to 0.99, 0.98 to 1.00, 0.4 to 0.9 deg; across 0.97 to 0.99, 0.97 to 1.02, 0.7 to 1.4 deg; left against right 2 to 4.6 deg: the ground is not one plane across the car)');
} else console.log('\n8. too few records with four loaded wheels above 5 km/h to compare the ground\'s normal');
