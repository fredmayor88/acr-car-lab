import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layout, readout } from '../js/charts/powerTorque.js';

const car = {
  engine: {
    redline: 8750,
    peak_torque_rpm: 6000,
    peak_power_rpm: 7750,
    curve: [[3000, 198, 198 * 3000 / 9549], [5000, 248, 248 * 5000 / 9549],
            [6000, 260, 260 * 6000 / 9549], [7750, 240, 240 * 7750 / 9549],
            [8750, 192, 192 * 8750 / 9549]],
  },
};

test('layout carries the peaks as values, not labels', () => {
  const l = layout(car);
  assert.equal(l.peakTorque.rpm, 6000);
  assert.equal(l.peakTorque.nm, 260);
  assert.equal(l.peakPower.rpm, 7750);
  assert.equal(Math.round(l.peakPower.kw), 195);
});

test('layout exposes the redline', () => {
  assert.equal(layout(car).redline, 8750);
});

test('readout gives both values as a percentage of peak', () => {
  const r = readout(car, 5000);
  assert.equal(r.nm, 248);
  assert.equal(r.nmPct, Math.round(248 / 260 * 100));
  assert.equal(r.kwPct, Math.round((248 * 5000 / 9549) / (240 * 7750 / 9549) * 100));
});

test('readout is continuous: it reads the pointer rpm, not the nearest sampled one', () => {
  assert.equal(readout(car, 5900).rpm, 5900);
  assert.equal(readout(car, 3100).rpm, 3100);
  assert.notEqual(readout(car, 5010).nm, readout(car, 5020).nm);
});

test('halfway between two curve points reads the average of both values', async () => {
  const { curveAt } = await import('../js/charts/powerTorque.js');
  const mid = curveAt(car.engine.curve, 5500);
  assert.equal(mid.rpm, 5500);
  assert.ok(Math.abs(mid.nm - (248 + 260) / 2) < 1e-9);
  assert.ok(Math.abs(mid.kw - (248 * 5000 / 9549 + 260 * 6000 / 9549) / 2) < 1e-9);
  // a quarter of the way is a quarter of the difference
  assert.ok(Math.abs(curveAt(car.engine.curve, 5250).nm - 251) < 1e-9);
});

test('exact curve points read the stored values', async () => {
  const { curveAt } = await import('../js/charts/powerTorque.js');
  for (const [rpm, nm, kw] of car.engine.curve) {
    assert.deepEqual(curveAt(car.engine.curve, rpm), { rpm, nm, kw });
  }
});

test('the readout is held to the curve extent at both ends', async () => {
  const { curveAt } = await import('../js/charts/powerTorque.js');
  assert.deepEqual(curveAt(car.engine.curve, 0), { rpm: 3000, nm: 198, kw: 198 * 3000 / 9549 });
  assert.deepEqual(curveAt(car.engine.curve, 9250),
    { rpm: 8750, nm: 192, kw: 192 * 8750 / 9549 });
});

test('percentages follow the interpolated values', () => {
  const r = readout(car, 5500);
  assert.equal(r.nmPct, Math.round(254 / 260 * 100));
  assert.equal(r.kwPct, Math.round(r.kw / (240 * 7750 / 9549) * 100));
});

test('the tooltip text rounds rpm, Nm and kW to whole numbers, as the other charts do', async () => {
  const { readoutLines } = await import('../js/charts/powerTorque.js');
  const lines = readoutLines(readout(car, 5512.7));
  assert.equal(lines[0], '5513 rpm');
  assert.match(lines[1], /^\d+ Nm {4}\d+% of peak$/);
  assert.match(lines[2], /^\d+ kW {4}\d+% of peak$/);
  assert.equal(lines[1], `${(248 + 0.5127 * 12).toFixed(0)} Nm    98% of peak`);
});

test('at peak torque the torque percentage is exactly 100', () => {
  assert.equal(readout(car, 6000).nmPct, 100);
});

test('at peak power the power percentage is exactly 100', () => {
  assert.equal(readout(car, 7750).kwPct, 100);
});

// --- the page-wide rev ceiling ----------------------------------------------------------

test('no ceiling marker at the rev limit, or with no ceiling given', async () => {
  const { ceilingMarker } = await import('../js/charts/powerTorque.js');
  assert.equal(ceilingMarker(8750, 8750), null);
  assert.equal(ceilingMarker(8750, undefined), null);
  assert.equal(layout(car).ceilMarker, null);
  assert.equal(layout(car, 8750).ceilMarker, null);
});

test('a lowered ceiling gets a marker at its rpm, and the curves do not change', async () => {
  const { ceilingMarker } = await import('../js/charts/powerTorque.js');
  assert.deepEqual(ceilingMarker(8750, 7000), { rpm: 7000, label: 'rev ceiling' });
  const low = layout(car, 7000);
  assert.deepEqual(low.ceilMarker, { rpm: 7000, label: 'rev ceiling' });
  assert.deepEqual(low.points, layout(car).points);
  assert.equal(low.redline, 8750);
  const { ceilMarker: _a, ...lowRest } = low;
  const { ceilMarker: _b, ...fullRest } = layout(car);
  assert.deepEqual(lowRest, fullRest, 'peaks, maxima and the redline are untouched');
});

test('revLimitLabel: over the top left of its line alone, bottom right of it beside a ceiling', async () => {
  const { revLimitLabel } = await import('../js/charts/powerTorque.js');
  assert.deepEqual(revLimitLabel(800, 46, 292, false), { x: 793, y: 58, anchor: 'end' });
  // with a ceiling marker, the ceiling label takes bottom left of its own line, so the rev
  // limit label goes bottom right of the rev limit line, where no line or curve reaches
  assert.deepEqual(revLimitLabel(800, 46, 292, true), { x: 807, y: 284, anchor: 'start' });
});

// --- rev limit and curve end ------------------------------------------------------------

test('the axis runs to the end of the curve when the rev limit is short of it', async () => {
  const { rpmAxisMax } = await import('../js/charts/powerTorque.js');
  assert.equal(rpmAxisMax(car), 9250);
  const measured = { engine: { ...car.engine, redline: 8450 } };
  assert.equal(rpmAxisMax(measured), 9250, 'the curve still ends at 8750');
  const raised = { engine: { ...car.engine, redline: 9600 } };
  assert.equal(rpmAxisMax(raised), 10250);
});

test('the rev limit marker sits at the rev limit, not the curve end', () => {
  const measured = { engine: { ...car.engine, redline: 8450 } };
  const l = layout(measured);
  assert.equal(l.redline, 8450);
  assert.equal(l.points[l.points.length - 1][0], 8750);
});

test('a borrowed curve gets a caption line naming its owner without the year', async () => {
  const { borrowedCurveNote } = await import('../js/charts/powerTorque.js');
  const p206 = { slug: 'peugeot-206-wrc-1999', engine: { curve_source: 'CitroenXsaraWRC',
    curve_from: { slug: 'citroen-xsara-wrc-2003', name: 'Citroen Xsara WRC 2003' } } };
  assert.equal(borrowedCurveNote(p206),
    'This car uses the Citroen Xsara WRC engine curve in the game files.');
  assert.equal(borrowedCurveNote({ slug: 'x', engine: { curve_from: null } }), '');
  assert.equal(borrowedCurveNote({ slug: 'x', engine: {} }), '');
});

test('revLimitLabel: a crowded label takes the bottom right of its line, like a lowered one', async () => {
  const { revLimitLabel } = await import('../js/charts/powerTorque.js');
  assert.deepEqual(revLimitLabel(800, 46, 292, false, true), { x: 807, y: 284, anchor: 'start' });
  assert.deepEqual(revLimitLabel(800, 46, 292, false, false), revLimitLabel(800, 46, 292, false));
});

test('boxesOverlap: touching within the padding counts, clear boxes do not', async () => {
  const { boxesOverlap } = await import('../js/charts/powerTorque.js');
  const a = { x: 0, y: 0, width: 10, height: 10 };
  assert.equal(boxesOverlap(a, { x: 5, y: 5, width: 10, height: 10 }), true);
  assert.equal(boxesOverlap(a, { x: 12, y: 0, width: 10, height: 10 }), false);
  assert.equal(boxesOverlap(a, { x: 12, y: 0, width: 10, height: 10 }, 4), true);
  assert.equal(boxesOverlap(a, { x: 0, y: 20, width: 10, height: 10 }, 4), false);
});

// --- power in hp (the car catalogue's unit) ---------------------------------------------

test('hp is the catalogue\'s metric hp: kW × 1.35962, so 195 kW is 265 hp', async () => {
  const { HP_PER_KW, powerIn, POWER_UNITS } = await import('../js/charts/powerTorque.js');
  assert.equal(HP_PER_KW, 1.35962);
  assert.deepEqual([...POWER_UNITS], ['kW', 'hp']);
  assert.equal(Math.round(powerIn(195, 'hp')), 265);
  assert.equal(powerIn(195, 'kW'), 195);
  assert.equal(powerIn(195, undefined), 195);
  // the fixture's peak: 240 Nm at 7750 rpm is 195 kW
  assert.equal(Math.round(powerIn(layout(car).peakPower.kw, 'hp')), 265);
});

test('powerTicks: kW keeps its 70 grid; hp takes round 50s up to the axis top, placed at their kW', async () => {
  const { powerTicks, HP_PER_KW } = await import('../js/charts/powerTorque.js');
  assert.deepEqual(powerTicks(210, 'kW'), [0, 70, 140, 210].map(v => ({ value: v, kw: v })));
  assert.deepEqual(powerTicks(210, 'hp').map(t => t.value), [0, 50, 100, 150, 200, 250]);
  assert.deepEqual(powerTicks(140, 'hp').map(t => t.value), [0, 50, 100, 150]);
  for (const t of powerTicks(280, 'hp')) {
    assert.ok(Math.abs(t.kw * HP_PER_KW - t.value) < 1e-9);
    assert.ok(t.kw <= 280 + 1e-9);
  }
  // past ten 50s the step is 100
  assert.deepEqual(powerTicks(420, 'hp').map(t => t.value), [0, 100, 200, 300, 400, 500]);
});

test('the peak power label and the readout say hp when asked; percentages do not change', async () => {
  const { peakPowerLabel, readoutLines } = await import('../js/charts/powerTorque.js');
  const peak = layout(car).peakPower;
  assert.equal(peakPowerLabel(peak), '195 kW  ·  7750 rpm');
  assert.equal(peakPowerLabel(peak, 'hp'), '265 hp  ·  7750 rpm');
  const r = readout(car, 5000);
  const kw = readoutLines(r);
  const hp = readoutLines(r, 'hp');
  assert.deepEqual(hp.slice(0, 2), kw.slice(0, 2));
  assert.equal(kw[2], `${r.kw.toFixed(0)} kW    ${r.kwPct}% of peak`);
  assert.equal(hp[2], `${(r.kw * 1.35962).toFixed(0)} hp    ${r.kwPct}% of peak`);
});

test('every car\'s peak power in hp is the car template\'s peak_power, from the same curve', async (t) => {
  const { peakPowerLabel } = await import('../js/charts/powerTorque.js');
  const { readFileSync, existsSync } = await import('node:fs');
  const templates = new URL('../../acr-setup-engineer/.claude/skills/acr-setup-engineer/car-templates/',
    import.meta.url);
  if (!existsSync(templates)) { t.skip('no ../acr-setup-engineer checkout next to this repo'); return; }
  const peakOf = slug => readFileSync(new URL(`${slug}.yaml`, templates), 'utf8')
    .match(/^\s+peak_power: "(\d+) hp at (\d+) rpm"/m);
  const { cars } = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url), 'utf8'));
  assert.equal(cars.length, 20);
  for (const { slug } of cars) {
    const data = JSON.parse(readFileSync(new URL(`../data/${slug}.json`, import.meta.url), 'utf8'));
    // the 206 WRC has no curve (and no peak_power) of its own: it runs on the Xsara WRC's
    const owner = data.engine.curve_from?.slug ?? slug;
    if (owner !== slug) assert.equal(peakOf(slug), null, `${slug} has no peak_power of its own`);
    const m = peakOf(owner);
    assert.ok(m, `${owner} template has a peak_power`);
    assert.equal(peakPowerLabel(layout(data).peakPower, 'hp'), `${m[1]} hp  ·  ${m[2]} rpm`, slug);
  }
});

test('render draws hp on the right axis, the peak label and the readout, and the curves stay put', async () => {
  const { render } = await import('../js/charts/powerTorque.js');
  const draw = unit => {
    const svg = stubDocument();
    render(svg, car, 5000, car.engine.redline, unit);
    delete globalThis.document;
    return { paths: svg.children.filter(n => n.tag === 'path').map(n => n.attrs.d),
             texts: svg.children.filter(n => n.tag === 'text').map(n => String(n.textContent)) };
  };
  const kw = draw('kW');
  const hp = draw('hp');
  assert.deepEqual(hp.paths, kw.paths);
  assert.equal(kw.paths.length, 2);
  assert.ok(kw.texts.includes('kW') && !kw.texts.includes('hp'));
  assert.ok(hp.texts.includes('hp') && !hp.texts.includes('kW'));
  assert.ok(kw.texts.includes('195 kW  ·  7750 rpm'));
  assert.ok(hp.texts.includes('265 hp  ·  7750 rpm'));
  assert.ok(hp.texts.some(t => /^\d+ hp {4}\d+% of peak$/.test(t)));
  assert.ok(kw.texts.some(t => /^\d+ kW {4}\d+% of peak$/.test(t)));
  // the right axis: round 50s in hp (the fixture's axis top is 210 kW, 285 hp)
  for (const v of ['50', '100', '150', '200', '250']) assert.ok(hp.texts.includes(v), v);
});

test('the plot has its pre-switch margins again: viewBox 1100 × 340, top 46, bottom 292', async () => {
  const { render, PLOT } = await import('../js/charts/powerTorque.js');
  assert.deepEqual({ ...PLOT }, { L: 64, R: 1030, T: 46, B: 292, W: 1100, H: 340 });
  const svg = stubDocument();
  const map = render(svg, car, null, car.engine.redline, 'kW');
  delete globalThis.document;
  assert.equal(svg.attrs.viewBox, '0 0 1100 340');
  assert.deepEqual(map.plot, { L: 64, R: 1030, T: 46, B: 292 });
  // the axis unit labels sit 16 over the plot top, as before round 6
  const unit = svg.children.find(n => n.tag === 'text' && n.textContent === 'kW');
  assert.equal(unit.attrs.y, '30');
});

/** A minimal DOM for render(), as in test/speedRevs.test.js, with the bounding box it measures. */
function stubDocument() {
  const make = tag => ({
    tag, attrs: {}, style: {}, children: [], textContent: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    appendChild(n) { this.children.push(n); return n; },
    removeChild(n) { this.children.splice(this.children.indexOf(n), 1); return n; },
    getBBox() { return { x: 0, y: 0, width: 0, height: 0 }; },
    get firstChild() { return this.children[0] ?? null; },
  });
  globalThis.document = { createElementNS: (_, tag) => make(tag) };
  return make('svg');
}

test('the peaks for the line under the name are the ones the chart labels, in the unit in force', async () => {
  const { peakFacts, peakPowerLabel } = await import('../js/charts/powerTorque.js');
  const l = layout(car);
  assert.deepEqual(peakFacts(car, 'kW'), {
    power: `${l.peakPower.kw.toFixed(0)} kW at ${l.peakPower.rpm} rpm`,
    torque: `${l.peakTorque.nm.toFixed(0)} Nm at ${l.peakTorque.rpm} rpm`,
  });
  assert.equal(peakFacts(car, 'hp').power,
    peakPowerLabel(l.peakPower, 'hp').replace('  ·  ', ' at '));
});

test('the readout sits a gap above the pointer, right of the line, and flips or slides when it must', async () => {
  const { tipPlacement } = await import('../js/charts/powerTorque.js');
  // room above: right of the line by 14, its bottom `gap` over the pointer
  assert.deepEqual(tipPlacement(500, 250, 200, 58, 90), { x: 514, y: 250 - 90 - 58 });
  // near the right edge it goes left of the line
  assert.deepEqual(tipPlacement(1000, 250, 200, 58, 90), { x: 1000 - 14 - 200, y: 102 });
  // no room above: at the top, `gap` to the side, so the finger still does not cover it
  assert.deepEqual(tipPlacement(500, 100, 200, 58, 90), { x: 590, y: 4 });
  assert.deepEqual(tipPlacement(1000, 100, 200, 58, 90), { x: 1000 - 90 - 200, y: 4 });
  // never outside the viewBox
  const far = tipPlacement(80, 300, 200, 58, 300);
  assert.ok(far.x >= 4 && far.x + 200 <= 1096);
});

test('render puts the readout where the pointer is, and top-left without one', async () => {
  const { render } = await import('../js/charts/powerTorque.js');
  const boxAt = pointer => {
    const svg = stubDocument();
    render(svg, car, 5000, car.engine.redline, 'kW', pointer);
    delete globalThis.document;
    const rects = svg.children.filter(n => n.tag === 'rect');
    return { x: Number(rects.at(-1).attrs.x), y: Number(rects.at(-1).attrs.y) };
  };
  const lineX = 64 + 5000 / (Math.ceil(Math.max(car.engine.redline, ...car.engine.curve.map(r => r[0]))
    / 1000) * 1000 + 250) * (1030 - 64);
  const near = boxAt({ y: 260, gap: 40 });
  assert.ok(Math.abs(near.x - (lineX + 14)) < 1e-9);
  assert.equal(near.y, 260 - 40 - 58);
  assert.deepEqual(boxAt(null), { x: 80, y: 52 });
});

// Drive round 83: the engine on the Gearing page's second line under the name, from the car's
// engine.layout (the game's type, displacement and induction; its place from the car's data).
test('engineText: size, type, induction and place, word for word', async () => {
  const { engineText } = await import('../js/charts/powerTorque.js');
  assert.equal(engineText({ type: 'V6', displacementCc: 2418, induction: 'Natural', position: 'mid' }), '2.4 L V6, mid-mounted');
  assert.equal(engineText({ type: 'Inline5', displacementCc: 2144, induction: 'Turbo', position: 'front' }),
    '2.1 L inline-5 turbo, front-mounted');
  assert.equal(engineText({ type: 'Inline4', displacementCc: 1759, induction: 'Volumetric&Turbo', position: 'mid' }),
    '1.8 L inline-4, supercharger and turbo, mid-mounted');
  assert.equal(engineText({ type: 'Inline4', displacementCc: 1774, induction: 'Natural', position: 'rear' }),
    '1.8 L inline-4, rear-mounted');
  assert.equal(engineText({ type: 'Boxer4', displacementCc: 1998, induction: 'Turbo', position: 'front' }),
    '2.0 L boxer-4 turbo, front-mounted');
  // litres with one decimal; the other types
  assert.equal(engineText({ type: 'Inline4', displacementCc: 1298, induction: 'Natural', position: 'front' }), '1.3 L inline-4, front-mounted');
  assert.equal(engineText({ type: 'Inline3', displacementCc: 1199, induction: 'Turbo', position: 'front' }), '1.2 L inline-3 turbo, front-mounted');
  assert.equal(engineText({ type: 'V4', displacementCc: 1584, induction: 'Natural', position: 'front' }), '1.6 L V4, front-mounted');
});

test('engineText: what it does not know it shows as the game spells it, or leaves out', async () => {
  const { engineText } = await import('../js/charts/powerTorque.js');
  const base = { type: 'V6', displacementCc: 2418, induction: 'Natural', position: 'mid' };
  assert.equal(engineText({ ...base, type: 'W12' }), '2.4 L W12, mid-mounted');
  assert.equal(engineText({ ...base, type: 'toString' }), '2.4 L toString, mid-mounted');
  assert.equal(engineText({ ...base, induction: 'Electric' }), '2.4 L V6, Electric, mid-mounted');
  assert.equal(engineText({ ...base, induction: 'constructor' }), '2.4 L V6, constructor, mid-mounted');
  assert.equal(engineText({ ...base, position: 'Front' }), '2.4 L V6');
  assert.equal(engineText({ ...base, position: 'toString' }), '2.4 L V6');
  for (const displacementCc of [undefined, null, 0, -1, NaN, '2418']) {
    assert.equal(engineText({ ...base, displacementCc }), 'V6, mid-mounted', String(displacementCc));
  }
  assert.equal(engineText({ induction: 'Turbo', position: 'rear' }), 'turbo, rear-mounted');
  assert.equal(engineText({ position: 'front' }), 'front-mounted');
  assert.equal(engineText({}), '');
  assert.equal(engineText(undefined), '');
  assert.equal(engineText(null), '');
});

test('the Gearing page: with engine.layout the engine item comes first on the second line; without, the line is as it was', async () => {
  // the lines' facts are built in js/subtitle.js, which app.js draws, each figure where its {0} is
  const { subtitleFacts, subtitleText } = await import('../js/subtitle.js');
  const { engineText, peakFacts } = await import('../js/charts/powerTorque.js');
  const full = { ...car, gear_sets: [{ gears: [1, 2, 3, 4, 5] }], steering_lock: 900,
    engine: { ...car.engine, layout: { type: 'V6', displacementCc: 2418, induction: 'Natural', position: 'mid' } } };
  const peaks = peakFacts(full, 'hp');
  // the text is engineText's, of the car's layout, and its item comes first
  const [, second] = subtitleFacts(full, 'hp');
  assert.deepEqual(second.map(f => f.key), ['engine', 'power', 'torque', 'lock']);
  assert.equal(second[0].value, engineText(full.engine.layout));
  assert.equal(subtitleText(second),
    `engine 2.4 L V6, mid-mounted · peak power ${peaks.power} · peak torque ${peaks.torque} · steering lock 900°`);
  // no layout, or a layout that gives an empty text, gives no item: the line as it was
  for (const layout of [undefined, {}]) {
    const [, without] = subtitleFacts({ ...full, engine: { ...full.engine, layout } }, 'hp');
    assert.equal(subtitleText(without), `peak power ${peaks.power} · peak torque ${peaks.torque} · steering lock 900°`);
  }
  // the page draws these facts, in the unit in force, with its own element maker
  const src = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(src, /\nconst subtitle = \(\) => subtitleLines\(subtitleFacts\(car, powerUnitOf\(state\)\), h\);\n/);
  // no per-car test in the facts or the lines
  assert.doesNotMatch(readFileSync(new URL('../js/subtitle.js', import.meta.url), 'utf8'), /slug|lancia|alpine|audi/i);
});

// A stand-in for app.js's element maker h: an element is a plain object, a text is { text }, and
// textContent reads and replaces the kids as the DOM's does.
function standInH(tag, attrs = {}, ...kids) {
  const node = { tag, attrs, kids: kids.map(k => (typeof k === 'string' ? { text: k } : k)) };
  Object.defineProperty(node, 'textContent', {
    get: () => node.kids.map(k => k.text ?? k.textContent).join(''),
    set: v => { node.kids = [{ text: String(v) }]; },
  });
  return node;
}

const subtitleCar = layout => ({ ...car, gear_sets: [{ gears: [1, 2, 3, 4, 5] }, { gears: [1, 2, 3, 4] }],
  steering_lock: 900, engine: { ...car.engine, layout } });
const V6 = { type: 'V6', displacementCc: 2418, induction: 'Natural', position: 'mid' };

test('the lines under the name: the rev limit and peak power spans handed back are the ones in the lines, at their figure, and repaint them', async () => {
  // the spans were once read before the lines that make them were built, and the page stopped on load
  const { subtitleFacts, subtitleLines, subtitleText } = await import('../js/subtitle.js');
  for (const engineLayout of [V6, undefined]) {
    const c = subtitleCar(engineLayout);
    const facts = subtitleFacts(c, 'kW');
    const { node, limit, power } = subtitleLines(facts, standInH);
    assert.equal(node.attrs.class, 'subs');
    const [first, second] = node.kids;
    assert.deepEqual([first.tag, first.attrs.class, second.tag, second.attrs.class], ['p', 'sub', 'p', 'sub']);
    assert.equal(first.textContent, subtitleText(facts[0]));
    assert.equal(second.textContent, subtitleText(facts[1]));
    // the rev limit's span is the very one in the first line, between its fact's words
    const at = first.kids.indexOf(limit);
    assert.ok(at > 0, 'the limit span sits in the first line');
    assert.deepEqual([first.kids[at - 1].text, limit.attrs.class, limit.textContent, first.kids[at + 1].text],
      ['rev limit ', 'sublimit', '8750', ' rpm']);
    // peak power's is the very one in its fact on the second line
    const item = second.kids.find(k => k.kids?.includes(power));
    assert.ok(item, 'the power span sits in the second line');
    assert.deepEqual(item.kids.map(k => k.text ?? k), ['peak power ', power]);
    // repainting through them changes the lines, and nothing else in them
    limit.textContent = '6500';
    power.textContent = '999 kW at 7000 rpm';
    assert.equal(first.textContent, subtitleText(facts[0]).replace('rev limit 8750 rpm', 'rev limit 6500 rpm'));
    assert.equal(second.textContent,
      subtitleText(facts[1]).replace(`peak power ${facts[1].find(f => f.key === 'power').value}`, 'peak power 999 kW at 7000 rpm'));
  }
});

test('the lines under the name: a language that puts the figure first gets the span first', async () => {
  const { _useTable } = await import('../js/i18n.js');
  const { subtitleFacts, subtitleLines } = await import('../js/subtitle.js');
  _useTable('xx', { 'rev limit {0} rpm': '{0} rpm まで', 'peak power {0}': '{0} が最高出力' });
  try {
    const { node, limit, power } = subtitleLines(subtitleFacts(subtitleCar(V6), 'kW'), standInH);
    const [first, second] = node.kids;
    const at = first.kids.indexOf(limit);
    assert.deepEqual([first.kids[at - 1].text, first.kids[at + 1].text], [' · ', ' rpm まで']);
    assert.equal(second.kids.find(k => k.kids?.includes(power)).kids[0], power);
  } finally {
    _useTable(null);
  }
});

test('the lines under the name: on the second line each fact is kept whole (.nw), on the first none is', async () => {
  const { subtitleFacts, subtitleLines } = await import('../js/subtitle.js');
  for (const engineLayout of [V6, undefined]) {
    const facts = subtitleFacts(subtitleCar(engineLayout), 'hp');
    const [first, second] = subtitleLines(facts, standInH).node.kids;
    // the second line: a .nw span per fact, ' · ' between them, nothing else
    const items = second.kids.filter((k, i) => i % 2 === 0);
    assert.equal(items.length, facts[1].length);
    assert.ok(items.every(k => k.tag === 'span' && k.attrs.class === 'nw'));
    assert.ok(second.kids.filter((k, i) => i % 2 === 1).every(k => k.text === ' · '));
    assert.equal(second.kids.length, 2 * facts[1].length - 1);
    // the first line: no .nw anywhere, as before
    assert.ok(first.kids.every(k => k.attrs?.class !== 'nw'));
  }
});
