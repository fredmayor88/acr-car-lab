// A rotatable wireframe of the car's running gear, drawn on a canvas. No library: every part
// is a set of 3D line segments projected by a perspective camera that orbits the car.
//
// World: metres, ground at y = 0, x to the car's left, y up, z forward; origin under the
// centre of gravity. Each corner is built from its solved kinematic state (kinematics.js) in
// the suspension's own frame (x inboard), mirrored for the left side.

import { tr } from '../i18n.js';
import { Corner, add, len, rotation, scale, sub } from './kinematics.js';
import { floorProfileAt } from './derived.js';

const TAU = Math.PI * 2;
// the press and lift words drawn over the view (with their numbers): monospace, with the fonts app.css gives Japanese
// before the generic family, as a monospace font has no Japanese characters
const WORD_FONT = '12px "SF Mono",Menlo,Consolas,"Hiragino Sans","Yu Gothic UI","Meiryo",monospace';
const rotate = (R, v) => [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
  R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]];
const VIEWS = {
  three: { yaw: -0.75, pitch: 0.32 },
  front: { yaw: 0, pitch: 0.06 }, // yaw 0: the camera ahead of the car, looking back at it
  side: { yaw: -Math.PI / 2, pitch: 0.04 },
  top: { yaw: Math.PI, pitch: Math.PI / 2 - 0.001 }, // front of the car at the top
  rear: { yaw: Math.PI, pitch: 0.06 },
};

const DIST = 5.6; // the camera's distance when the view opens and after 3D, Front and Side (m)
const DIST_TOP = 12; // the Top view looks from further, so that the whole car with its brake lights fits with a margin
// the camera's limits, the same for a drag, the wheel and the keys
const clampPitch = p => Math.max(-0.2, Math.min(Math.PI / 2 - 0.001, p));
const clampDist = d => Math.max(1.4, Math.min(14, d));

// The camera keys, by event.code (the same place on every keyboard layout): W A S D turn the view as a
// drag does, Q zooms out and E zooms in. Per key: what it changes and the sign (a drag to the left raises
// the yaw, a drag up lowers the pitch; zoom + is further away).
export const ORBIT_KEYS = { KeyA: ['yaw', 1], KeyD: ['yaw', -1], KeyW: ['pitch', -1], KeyS: ['pitch', 1], KeyQ: ['zoom', 1], KeyE: ['zoom', -1] };
export const KEY_TURN = 1.6; // turning while a key is held (rad per second)
export const KEY_ZOOM = 2; // zooming while a key is held: the distance changes by this factor per second
export const KEY_TAP_TURN = 2 * Math.PI / 180; // the least turn of one press, however short (rad)
export const KEY_TAP_ZOOM = 0.04; // the least zoom of one press: the distance changes by 4 %

/**
 * The camera after one step of the camera keys. cam: { yaw, pitch, dist }. keys: Map from a key's code
 * to { moved, down }: moved, the seconds it has moved the camera so far in this press; down false once
 * it was let go. A key that is down moves the camera for dt seconds at its speed; a key let go moves it
 * only by what its press still lacks of the least step (KEY_TAP_TURN, KEY_TAP_ZOOM), so a short tap is
 * seen. Opposite keys cancel; other codes do nothing. -> a new { yaw, pitch, dist }, the pitch and the
 * distance within the limits of the drag and the wheel.
 */
export function orbitKeys(cam, keys, dt) {
  let yaw = cam.yaw, pitch = cam.pitch, zoom = 0; // zoom: the power of KEY_ZOOM the distance is multiplied by
  for (const [code, { moved, down }] of keys) {
    const k = ORBIT_KEYS[code];
    if (!k) continue;
    const [what, sign] = k;
    // the least press in seconds at the key's speed
    const tap = what === 'zoom' ? Math.log(1 + KEY_TAP_ZOOM) / Math.log(KEY_ZOOM) : KEY_TAP_TURN / KEY_TURN;
    const s = down ? Math.max(0, dt) : Math.max(0, tap - moved);
    if (what === 'yaw') yaw += sign * KEY_TURN * s;
    else if (what === 'pitch') pitch += sign * KEY_TURN * s;
    else zoom += sign * s;
  }
  return { yaw, pitch: clampPitch(pitch), dist: clampDist(cam.dist * KEY_ZOOM ** zoom) };
}

function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return p => [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]]; }
function rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return p => [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]]; }

/** A left press of the mouse that stays within this many CSS pixels of where it went down, and ends with a pointerup, is a click (View3D.onClick). */
export const CLICK_SLOP_PX = 4;

/**
 * The hand moves less than the mouse, so a force takes more travel. The mouse's travel is first divided by HAND_TRAVEL
 * (the hand needs 1.4 times the travel); then at the very start the hand moves HAND_FINE_START (a quarter) as far as
 * that, and over about HAND_FINE_SPAN metres the rate rises towards one to one. So at the very start the hand moves
 * 0.25 / 1.4 as far as the mouse, and far out 1 / 1.4 as far. The same both ways.
 */
export const HAND_FINE_START = 0.25;
export const HAND_FINE_SPAN = 0.3; // m
export const HAND_TRAVEL = 1.4;
/** The hand's lift (m, up positive) for the mouse's travel m (m at the car's scale, up positive). */
export function handLift(m) {
  const a = Math.abs(m) / HAND_TRAVEL;
  return Math.sign(m) * (a - (1 - HAND_FINE_START) * HAND_FINE_SPAN * (1 - Math.exp(-a / HAND_FINE_SPAN)));
}

export class View3D {
  constructor(canvas, { onChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { ...VIEWS.three, dist: DIST };
    this.scene = null;
    this.showTyres = true; // false: the tyres are left out (rims, discs and the rest stay)
    this.showParts = true; // false: the fuel tank, the engine and the gearbox are left out (boxes and pictograms; the crew stays)
    this.showCrew = true; // drive round 129 fix 1: false: the driver and the co-driver are left out (the drawing only; the parts follow showParts)
    this.showFloor = true; // drive round 129: false: the floor's lines (segments marked `floor`) are left out (fix 1: the page then also leaves the floor out of press and lift)
    this.cgZ = 0; // where the whole car's centre of mass is along it (m, forward +)
    this.onChange = onChange;
    this.pointers = new Map();
    // push mode: grab a lift point and drag it down (press) or up (lift)
    this.mode = 'orbit';
    this.onGrab = null; this.onPull = null; this.onRelease = null; this.onSlide = null;
    this.onClick = null; // called with the release event for one left click of the mouse that turned nothing and took no handle
    this.click = null; // the press that can still become a click: { id, x, y } where it went down; null once it cannot
    this.grab = null;
    this.handForce = 0; // the hand's force on the body (N, up), from the simulation
    this.pan = [0, 0, 0]; // right-button drag moves the view; added to the car-centred target
    this.panning = null;
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(t, e => this.up(e));
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    canvas.addEventListener('dblclick', () => this.setView('three'));
    canvas.addEventListener('contextmenu', e => e.preventDefault()); // the right button pans
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  setView(name) {
    Object.assign(this.cam, VIEWS[name]);
    this.cam.dist = name === 'top' ? DIST_TOP : DIST;
    this.pan = [0, 0, 0];
    this.draw();
  }
  zoom(f) { this.cam.dist = clampDist(this.cam.dist * f); this.draw(); }
  /** One step of the camera keys (orbitKeys): the camera moves, not drawn here (the page draws it once a frame). */
  turnByKeys(keys, dt) { Object.assign(this.cam, orbitKeys(this.cam, keys, dt)); }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.click = null; // another press while one is down: neither is a click
    if (e.button === 2) { // right button: pan
      this.panning = { id: e.pointerId, last: [e.clientX, e.clientY] };
      return;
    }
    this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.mode === 'push' && this.pointers.size === 1) {
      const r = this.canvas.getBoundingClientRect();
      const h = this.nearestHandle(e.clientX - r.left, e.clientY - r.top);
      if (h) {
        // metres per pixel at the grabbed point, straight up: how far a drag lifts it
        const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
        const a = this.project(h.at, W, H), b = this.project([h.at[0], h.at[1] + 0.1, h.at[2]], W, H);
        const ppm = a && b ? Math.max(40, Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.1) : 300;
        this.grab = { x: h.x, z: h.z, y0: e.clientY, ppm, id: e.pointerId, line: h.line ?? null, held: !!h.cg };
        this.onGrab?.(h.x, h.z);
      }
    }
    if (e.button === 0 && e.pointerType === 'mouse' && this.pointers.size === 1 && !this.grab) {
      this.click = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }
  up(e) {
    if (this.panning && this.panning.id === e.pointerId) { this.panning = null; return; }
    this.pointers.delete(e.pointerId);
    const click = this.click;
    this.click = null;
    if (click && click.id === e.pointerId && e.type === 'pointerup') this.onClick?.(e);
    if (this.grab && this.grab.id === e.pointerId) { this.grab = null; this.onRelease?.(); this.draw(); }
  }
  move(e) {
    if (this.panning && this.panning.id === e.pointerId) {
      const [x0, y0] = this.panning.last;
      this.panning.last = [e.clientX, e.clientY];
      this.panBy(e.clientX - x0, e.clientY - y0);
      return;
    }
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = [e.clientX, e.clientY];
    // a press that can still be a click does not turn the view inside the slop circle; past it the turning goes on
    // from the pointer's last place inside (this.pointers is kept up to date, nothing is turned)
    if (this.click && this.click.id === e.pointerId) {
      if (Math.hypot(cur[0] - this.click.x, cur[1] - this.click.y) <= CLICK_SLOP_PX) { this.pointers.set(e.pointerId, cur); return; }
      this.click = null;
    }
    if (this.grab && this.grab.id === e.pointerId) {
      // taken on a dashed line, left and right slides the hand along it
      if (this.grab.line) this.slideAlongLine(cur[0] - this.canvas.getBoundingClientRect().left);
      // down the screen presses, up lifts: the point is pulled towards where the hand is
      this.onPull?.(handLift(-(cur[1] - this.grab.y0) / this.grab.ppm));
      this.pointers.set(e.pointerId, cur);
      return;
    }
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const other = a === prev ? b : a;
      const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      const d1 = Math.hypot(cur[0] - other[0], cur[1] - other[1]);
      if (d0 > 0 && d1 > 0) this.zoom(d0 / d1);
    } else {
      this.cam.yaw -= (cur[0] - prev[0]) * 0.008;
      this.cam.pitch = clampPitch(this.cam.pitch + (cur[1] - prev[1]) * 0.008);
      this.draw();
    }
    this.pointers.set(e.pointerId, cur);
  }

  /**
   * Move the view by a drag of (dx, dy) pixels: what is under the pointer follows it, at the
   * depth of the point the camera looks at.
   */
  panBy(dx, dy) {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const f = scaleRef(W, H) / this.cam.dist; // pixels per metre at the target
    const { yaw, pitch } = this.cam;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const right = [cy, 0, -sy], up = [-sp * sy, cp, -sp * cy]; // the screen's axes in the world
    for (let k = 0; k < 3; k++) this.pan[k] += (-dx * right[k] + dy * up[k]) / f;
    this.draw();
  }

  /**
   * scene: { car, axles: { front: {axle, m, tyre, disc, camberSet}, rear: {...} } }, and for a moment
   * of a recorded drive pose, steer, under and ground (see buildScene). With a pose the view keeps where it
   * looks, so it does not jump while a drive plays.
   */
  set(scene) {
    this.scene = scene;
    if (scene && !(scene.pose && this.target)) { const L = layout(scene); this.target = [0, 0.3, (L.zf + L.zr) / 2]; }
    this.draw();
  }

  project(p, W, H) {
    const { yaw, pitch, dist } = this.cam;
    const base = this.target || [0, 0.3, 0];
    const c = [base[0] + this.pan[0], base[1] + this.pan[1], base[2] + this.pan[2]];
    const t = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // camera looks at the origin from yaw (around y) and pitch (above the ground)
    const x1 = cy * t[0] - sy * t[2];
    const z1 = sy * t[0] + cy * t[2];
    const y2 = cp * t[1] - sp * z1;
    const z2 = sp * t[1] + cp * z1;
    const depth = dist - z2;
    if (depth < 0.05) return null;
    const f = scaleRef(W, H) / depth;
    return [W / 2 + x1 * f, centreY(H) - y2 * f, depth];
  }

  draw() {
    const c = this.canvas, ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(c);
    const col = name => css.getPropertyValue(name).trim();
    const colours = { grid: col('--line'), chassis: col('--muted'), link: col('--data'), stop: col('--fg-strong'), arb: col('--fg-strong'),
      tyre: col('--fg'), crew: col('--muted-text'), disc: col('--warn'), spring: col('--accent'), text: col('--muted-text'), pill: col('--bg'),
      mark: col('--accent-text'), ground: col('--fg'), travel: col('--accent'), accel: col('--gforce'), brake: col('--brake'), alert: col('--brake'),
      air: col('--accent'), bump: col('--warn'), backdrop: backdropColour(col('--surface'), col('--bg')) };
    colours.spoke = colours.chassis; // the spokes are drawn like the rim circle
    colours.groundside = colours.ground; // the ground beside the tracks, fainter (KIND_ALPHA)
    colours.touch = colours.alert; // drive round 122: the floor where it is on the ground, red as a grounded label
    if (!this.scene) return;
    const segs = buildScene(this.scene);
    const lines = [];
    for (const s of segs) {
      if (s.kind === 'tyre' && !this.showTyres) continue;
      if (s.floor && !this.showFloor) continue; // drive round 129: the Floor checkbox (fix 1: the page also leaves the floor out of press and lift)
      const a = this.project(s.a, W, H), b = this.project(s.b, W, H);
      if (a && b) lines.push({ a, b, colour: colours[s.kind], alpha: KIND_ALPHA[s.kind], width: s.width ?? 1, depth: (a[2] + b[2]) / 2, dash: s.dash });
    }
    for (const s of crewSegs(this.scene, this.showParts, this.showCrew)) {
      const a = this.project(s.a, W, H), b = this.project(s.b, W, H);
      if (a && b) lines.push({ a, b, colour: colours.crew, width: s.width ?? 1.4, depth: (a[2] + b[2]) / 2, dash: s.dash });
    }
    lines.sort((x, y) => y.depth - x.depth);
    ctx.lineCap = 'round';
    for (const l of lines) {
      ctx.strokeStyle = l.colour;
      ctx.globalAlpha = l.alpha ?? 1;
      ctx.lineWidth = l.width;
      ctx.setLineDash(l.dash || []);
      ctx.beginPath();
      ctx.moveTo(l.a[0], l.a[1]);
      ctx.lineTo(l.b[0], l.b[1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    // the parts' pictograms (partIcons, PART_ICONS), over every line of the scene and under the
    // texts, flat on the screen at their boxes' centres: the unit is half the part's size at the
    // view's scale there (pixels per metre: scaleRef / depth); each on a disc of the view's
    // background, so the lines behind it do not cut through it
    ctx.save();
    ctx.lineWidth = 1.2; ctx.lineJoin = 'round'; ctx.setLineDash([]);
    for (const icon of partIcons(this.scene, this.showParts)) {
      const p = this.project(icon.at, W, H);
      if (!p) continue;
      const u = Math.min(16, Math.max(8, icon.size * scaleRef(W, H) / p[2] / 2));
      ctx.globalAlpha = 0.85; ctx.fillStyle = colours.backdrop;
      ctx.beginPath(); ctx.arc(p[0], p[1], 1.35 * u, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = colours.crew;
      for (const line of PART_ICONS[icon.kind]) {
        ctx.beginPath();
        line.forEach(([x, y], i) => (i ? ctx.lineTo(p[0] + x * u, p[1] - y * u) : ctx.moveTo(p[0] + x * u, p[1] - y * u)));
        ctx.closePath(); ctx.stroke();
      }
    }
    ctx.restore();
    // ride heights: for each axle, the label on the side nearer the camera, on a solid pill (none
    // with a pose, which has no ride-height markers)
    ctx.font = '600 12px "SF Mono",Menlo,Consolas,monospace';
    const near = new Map();
    for (const lab of this.scene.pose ? [] : rideLabels(this.scene)) {
      const p = this.project(lab.at, W, H);
      if (p && (!near.has(lab.axle) || p[2] < near.get(lab.axle).p[2])) near.set(lab.axle, { lab, p });
    }
    for (const { lab, p } of near.values()) {
      drawPill(ctx, colours, p[0] + 5, p[1] - 10, lab.text, lab.grounded ? colours.alert : colours.mark);
    }
    // the slide angle, beyond the arrow's tip, in the arrow's colour (on a halo of the ground's colour so lines do not cross it)
    const slide = travelLabel(this.scene);
    if (slide) {
      const p = this.project(slide.at, W, H);
      if (p) {
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = colours.pill;
        ctx.strokeText(slide.text, p[0], p[1] + 4);
        ctx.fillStyle = colours.travel;
        ctx.fillText(slide.text, p[0], p[1] + 4);
        ctx.textAlign = 'start';
      }
    }
    // the g beyond the g arrow's tip, in the arrow's colour, the same way
    const pull = accelLabel(this.scene);
    if (pull) {
      const p = this.project(pull.at, W, H);
      if (p) {
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = colours.pill;
        ctx.strokeText(pull.text, p[0], p[1] + 4);
        ctx.fillStyle = colours.accel;
        ctx.fillText(pull.text, p[0], p[1] + 4);
        ctx.textAlign = 'start';
      }
    }
    if (this.mode === 'push') this.drawHandles(ctx, W, H, colours);
  }

  /** Where the body is at (x, z), lift-point height: the body's top over its axles. */
  liftPoint(x, z) {
    const L = layout(this.scene);
    const b = this.scene.body || { y: 0, p: 0, r: 0 };
    return [x, L.bodyY(z) + b.y + b.p * z + b.r * x + LIFT_HEIGHT, z];
  }

  /**
   * Lift points: one over each wheel, and three dashed lines that can be taken anywhere along
   * their length: the centre line of the car from the front axle to the rear, and one across each
   * axle from wheel to wheel. A line runs from (x0, z0) to (x1, z1) on the body.
   */
  handles() {
    if (!this.scene) return { wheels: [], lines: [], line: null };
    const L = layout(this.scene);
    const wheels = [];
    const lines = [{ kind: 'centre', from: [0, L.zf], to: [0, L.zr] }];
    for (const [w, z] of [['front', L.zf], ['rear', L.zr]]) {
      const half = this.scene.car.track[w] / 2;
      for (const x of [-half, half]) wheels.push({ x, z, at: this.liftPoint(x, z) });
      lines.push({ kind: w, from: [half, z], to: [-half, z] });
    }
    for (const l of lines) l.ends = [this.liftPoint(...l.from), this.liftPoint(...l.to)];
    // on each line, the point over the whole car's centre of mass: lifted there, the weight left on
    // the wheels keeps its split, so they all come off the ground together (on an axle line, the
    // middle: both its wheels together)
    const cg = lines.map(l => {
      const z = l.kind === 'centre' ? this.cgZ : l.from[1];
      return { x: 0, z, at: this.liftPoint(0, z), line: l.kind, cg: true };
    });
    return { wheels, lines, cg, line: lines[0].ends, zf: L.zf, zr: L.zr };
  }

  nearestHandle(px, py) {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const { wheels, lines, cg } = this.handles();
    let best = null, bd = 26;
    for (const h of wheels) {
      const p = this.project(h.at, W, H);
      if (!p) continue;
      const d = Math.hypot(p[0] - px, p[1] - py);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) return best;
    // a centre-of-mass point snaps from a little further than the line itself takes a grab
    bd = CG_SNAP + 6;
    for (const h of cg) {
      const p = this.project(h.at, W, H);
      if (!p) continue;
      const d = Math.hypot(p[0] - px, p[1] - py);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) return best;
    // a dashed line: the nearest point of the nearest projected line, within reach
    bd = 16;
    for (const l of lines) {
      const a = this.project(l.ends[0], W, H), b = this.project(l.ends[1], W, H);
      if (!a || !b) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py);
      if (d < bd) {
        bd = d;
        const x = l.from[0] + (l.to[0] - l.from[0]) * t, z = l.from[1] + (l.to[1] - l.from[1]) * t;
        best = { x, z, at: this.liftPoint(x, z), line: l.kind };
      }
    }
    return best;
  }

  /**
   * The hand on a dashed line follows the pointer across the screen: the point of that line under
   * the pointer's x. Not when the line runs (almost) straight up the screen (the centre line seen
   * from the front, an axle seen from the side), where left and right has nothing to follow.
   */
  slideAlongLine(px) {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const l = this.handles().lines.find(x => x.kind === this.grab.line);
    if (!l) return;
    const a = this.project(l.ends[0], W, H), b = this.project(l.ends[1], W, H);
    if (!a || !b || Math.abs(b[0] - a[0]) < 24) return;
    let t = Math.max(0, Math.min(1, (px - a[0]) / (b[0] - a[0])));
    // sliding past the centre-of-mass point, it takes the hand within CG_SNAP pixels of it
    const c = this.handles().cg.find(h => h.line === l.kind);
    const pc = c && this.project(c.at, W, H);
    // and once on it, it keeps the hand until the pointer is CG_HOLD pixels away, so a long lift does not tip the car
    const dc = pc ? Math.abs(px - pc[0]) : Infinity;
    this.grab.held = dc <= CG_SNAP || (this.grab.held && dc <= CG_HOLD);
    if (this.grab.held) {
      t = Math.abs(l.to[0] - l.from[0]) > 1e-6 ? (c.x - l.from[0]) / (l.to[0] - l.from[0]) : (c.z - l.from[1]) / (l.to[1] - l.from[1]);
    }
    const x = l.from[0] + (l.to[0] - l.from[0]) * t, z = l.from[1] + (l.to[1] - l.from[1]) * t;
    if (Math.hypot(x - this.grab.x, z - this.grab.z) < 1e-4) return;
    this.grab.x = x; this.grab.z = z;
    this.onSlide?.(x, z);
  }

  drawHandles(ctx, W, H, colours) {
    const { wheels, lines } = this.handles();
    ctx.save();
    ctx.setLineDash([7, 6]); ctx.lineWidth = 2; ctx.strokeStyle = colours.spring; ctx.globalAlpha = 0.85;
    for (const l of lines) {
      const a = this.project(l.ends[0], W, H), b = this.project(l.ends[1], W, H);
      if (!a || !b) continue;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    ctx.restore();
    for (const h of wheels) {
      const p = this.project(h.at, W, H);
      if (!p) continue;
      ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, TAU);
      ctx.fillStyle = colours.spring; ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
    }
    // the centre-of-mass points: the usual symbol, a circle with two opposite quarters filled
    for (const h of this.handles().cg) {
      const p = this.project(h.at, W, H);
      if (!p) continue;
      const r = 7;
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, TAU); ctx.fillStyle = colours.pill; ctx.fill();
      ctx.fillStyle = colours.spring;
      for (const a0 of [0, Math.PI]) {
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.arc(p[0], p[1], r, a0, a0 + Math.PI / 2); ctx.closePath(); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, TAU); ctx.strokeStyle = colours.spring; ctx.lineWidth = 1.5; ctx.stroke();
    }
    if (!this.grab) return;
    const at = this.liftPoint(this.grab.x, this.grab.z);
    const p = this.project(at, W, H);
    if (!p) return;
    ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, TAU); ctx.fillStyle = colours.mark; ctx.fill();
    const F = this.handForce;
    if (Math.abs(F) < 5) return;
    // the hand's force as an arrow, the way it pushes the body, its length forceArrowLength(F): it grows with the square
    // root of the force, so a light touch is still an arrow you can see and the largest force stays on the screen; the
    // exact force is in the words beside it
    const lenM = forceArrowLength(F);
    const tip = this.project([at[0], at[1] + lenM, at[2]], W, H);
    if (!tip) return;
    ctx.strokeStyle = colours.mark; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
    const ang = Math.atan2(tip[1] - p[1], tip[0] - p[0]);
    ctx.beginPath(); ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(tip[0] - 10 * Math.cos(ang - 0.4), tip[1] - 10 * Math.sin(ang - 0.4));
    ctx.lineTo(tip[0] - 10 * Math.cos(ang + 0.4), tip[1] - 10 * Math.sin(ang + 0.4));
    ctx.closePath(); ctx.fillStyle = colours.mark; ctx.fill();
    // the hand's force in words, on a solid pill beside the dot, drawn last so no line runs through it
    ctx.font = WORD_FONT;
    const N = Math.round(Math.abs(F)), kg = Math.round(Math.abs(F) / 9.81);
    const words = F < 0 ? tr('press {0} N ({1} kg)', N, kg) : tr('lift {0} N ({1} kg)', N, kg);
    const at2 = pillPlace(p, ctx.measureText(words).width + 10, W, H);
    drawPill(ctx, colours, at2.x, at2.y, words, colours.mark);
  }
}

// The zoom follows the view's size up to ZOOM_REF_H; a taller view shows more around the car
// rather than a bigger car, and most of the extra height goes above the car, clear of the numbers in
// the top left (a third below it, clear of the options along the bottom).
const ZOOM_REF_H = 460;
const scaleRef = (W, H) => Math.min(W, Math.min(H, ZOOM_REF_H) * 1.6) * 1.15;
const centreY = H => H - 0.48 * Math.min(H, ZOOM_REF_H) - 0.35 * Math.max(0, H - ZOOM_REF_H); // a third of the extra below, for the options row

/** A CSS colour (#rgb, #rrggbb, rgb(), rgba()) as [r, g, b, a] (0 to 255, alpha 0 to 1), or null. */
function rgba(colour) {
  const s = String(colour).trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (m) {
    const hex = m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1];
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)).concat(1);
  }
  m = /^rgba?\(([^)]*)\)$/i.exec(s);
  const v = m ? m[1].split(/[\s,/]+/).filter(Boolean).map(Number) : [];
  return v.length >= 3 && v.every(Number.isFinite) ? [v[0], v[1], v[2], v[3] ?? 1] : null;
}

/**
 * The colour the page gives the view's area: the canvas is transparent over its panel's
 * background (--surface), laid over the page's (--bg) when it is see-through. Both themes' surfaces
 * are opaque now (drive round 98 fix 1), so it is the surface itself; an opaque surface, or one it
 * cannot read, is returned as given.
 */
export function backdropColour(surface, bg) {
  const s = rgba(surface), b = rgba(bg);
  if (!s || !b || s[3] >= 1) return surface;
  const mix = k => Math.round(s[k] * s[3] + b[k] * (1 - s[3]));
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

const LIFT_HEIGHT = 0.36; // above the body's reference: about the tops of the wheels
const CG_HOLD = 30; // pixels: a hand that is on a centre-of-mass point stays on it until the pointer is this far from it
const CG_SNAP = 9; // pixels: how close a grab or a slide comes to a centre-of-mass point to take it

/**
 * A body-frame point (x, y up from the centre of gravity, z forward) on the body as it sits now.
 * With a pose (scene.pose) the body's own small angles (scene.body) are not used: the point is
 * where it is at rest, placed by the pose unless `posed` is false.
 */
function bodyPoint(scene, posed = true) {
  const L = layout(scene);
  const b = (!scene.pose && scene.body) || { y: 0, p: 0, r: 0 };
  const baseY = z => scene.car.baseY.rear + (scene.car.baseY.front - scene.car.baseY.rear) * (z - L.zr) / (L.zf - L.zr);
  const at = (x, y, z) => [x, L.bodyY(z) - baseY(z) + y + b.y + b.p * z + b.r * x, z];
  if (!scene.pose || !posed) return at;
  const place = placer(scene.pose);
  return (x, y, z) => place(at(x, y, z));
}

/** The pose's map from the car's frame to the level frame: p -> R·p + t, as a new point. */
function placer(pose) {
  const [[r00, r01, r02], [r10, r11, r12], [r20, r21, r22]] = pose.R, [tx, ty, tz] = pose.t;
  return p => [r00 * p[0] + r01 * p[1] + r02 * p[2] + tx, r10 * p[0] + r11 * p[1] + r12 * p[2] + ty,
    r20 * p[0] + r21 * p[1] + r22 * p[2] + tz];
}

/**
 * The driver and co-driver as schematic seated figures, heads at their eyes (the game's first-person
 * camera, mirrored for the co-driver), the fuel tank as a box of its capacity at its position (dashed),
 * then, solid, the engine's box and the gearbox's (crew.engine, crew.gearbox), each only when given.
 * `parts` false: the figures only, none of the three boxes (the Heavy parts checkbox unticked). `people` false (drive
 * round 129 fix 1, the Crew checkbox unticked): no figures, the boxes as `parts` says.
 */
export function crewSegs(scene, parts = true, people = true) {
  const crew = scene?.car?.crew;
  if (!crew) return [];
  const P = bodyPoint(scene);
  const segs = [];
  const line = (a, b, width) => segs.push({ a: P(...a), b: P(...b), width });
  const add = (p, d) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
  for (const [eye, driving] of people ? [[crew.driverEye, true], [crew.coDriverEye, false]] : []) {
    if (!eye) continue;
    // head: two circles round the eye point
    const head = add(eye, [0, 0.02, -0.03]);
    for (const [u, v] of [[[1, 0, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 0]]]) {
      const pts = [];
      for (let i = 0; i <= 16; i++) {
        const a = (i / 16) * TAU;
        pts.push(add(head, [0.1 * (Math.cos(a) * u[0] + Math.sin(a) * v[0]), 0.1 * (Math.cos(a) * u[1] + Math.sin(a) * v[1]), 0.1 * (Math.cos(a) * u[2] + Math.sin(a) * v[2])]));
      }
      for (let i = 0; i < 16; i++) line(pts[i], pts[i + 1], 1.2);
    }
    // seated low, as in a rally car: hips just above the floor, heels on it
    const floor = crew.floorY ?? eye[1] - 0.8;
    const neck = add(eye, [0, -0.12, -0.06]);
    const shoulder = s => add(eye, [s * 0.19, -0.22, -0.1]);
    const hip = s => [eye[0] + s * 0.12, floor + 0.12, eye[2] - 0.25];
    const knee = s => add(hip(s), [0, 0.14, 0.42]);
    const foot = s => [eye[0] + s * 0.12, floor + 0.03, knee(s)[2] + 0.34];
    line(neck, [eye[0], floor + 0.12, eye[2] - 0.25], 1.6);
    line(shoulder(1), shoulder(-1), 1.6);
    line(hip(1), hip(-1), 1.6);
    for (const s of [1, -1]) {
      line(shoulder(s), hip(s), 1.4);
      line(hip(s), knee(s), 1.6); line(knee(s), foot(s), 1.6);
      // hands: on the wheel for the driver, on the lap for the co-driver
      const hand = driving ? add(eye, [s * 0.18, -0.28, 0.38]) : add(knee(s), [-s * 0.05, 0.08, -0.12]);
      const elbow = driving ? add(eye, [s * 0.24, -0.44, 0.12]) : add(shoulder(s), [s * 0.04, -0.3, 0.12]);
      line(shoulder(s), elbow, 1.2); line(elbow, hand, 1.2);
    }
  }
  // a box of half sizes h centred on a body-frame point: 12 edges, corners indexed by bits (x, y, z)
  const box = ([cx, cy, cz], h, dash) => {
    const c = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) c.push([cx + sx * h[0], cy + sy * h[1], cz + sz * h[2]]);
    for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) segs.push({ a: P(...c[i]), b: P(...c[i | bit]), width: 1.2, ...(dash ? { dash } : {}) });
  };
  if (!parts) return segs;
  if (crew.fuelTank) box(crew.fuelTank, PART_HALF.fuel, [2, 3]);
  // the engine and the gearbox, solid, at the places the game plays their sounds from
  if (crew.engine) box(crew.engine, PART_HALF.engine);
  if (crew.gearbox) box(crew.gearbox, PART_HALF.gearbox);
  return segs;
}

// The three parts' boxes, half sizes in metres (x, y, z), for crewSegs and partIcons: the tank
// 0.6 x 0.3 x 0.45 m, about its 80 litres; the game has no size for the engine or the gearbox:
// 0.5 m and 0.3 m on each side. PART_KEY: where crew holds each part's point.
const PART_HALF = { fuel: [0.3, 0.15, 0.225], engine: [0.25, 0.25, 0.25], gearbox: [0.15, 0.15, 0.15] };
const PART_KEY = { fuel: 'fuelTank', engine: 'engine', gearbox: 'gearbox' };

// The parts' pictograms: closed polylines in unit coordinates (x to the right, y up, within -1..1),
// drawn flat on the screen at each box's centre.
// 19 x 14 grid, centred and divided by 9.5: the dashboard's engine symbol
const ENGINE_GRID = [[3,2],[13,2],[15,4],[17,4],[17,3],[19,3],[19,10],[17,10],[17,9],[15,9],[15,11],[11,11],[11,12.5],[13,12.5],[13,14],[6,14],[6,12.5],[8,12.5],[8,11],[5,11],[3,9],[3,8],[1.5,8],[1.5,10],[0,10],[0,4],[1.5,4],[1.5,6],[3,6]];
const engineIcon = ENGINE_GRID.map(([x, y]) => [(x - 9.5) / 9.5, (y - 7) / 9.5]);
const drop = [[0,1],[0.35,0.45],[0.6,0],[0.62,-0.35],[0.45,-0.7],[0.15,-0.92],[-0.15,-0.92],[-0.45,-0.7],[-0.62,-0.35],[-0.6,0],[-0.35,0.45]];
// a cog of 8 teeth: per tooth four points, at -13° and +13° on the root circle (0.72) and at -8° and +8° on the tip circle (1)
const cog = [];
for (let k = 0; k < 8; k++) for (const [d, r] of [[-13, 0.72], [-8, 1], [8, 1], [13, 0.72]]) { const a = (k * 45 + d) * Math.PI / 180; cog.push([r * Math.cos(a), r * Math.sin(a)]); }
const hole = Array.from({ length: 12 }, (_, i) => [0.3 * Math.cos(i * Math.PI / 6), 0.3 * Math.sin(i * Math.PI / 6)]);
const frozen = lines => Object.freeze(lines.map(l => Object.freeze(l.map(p => Object.freeze(p)))));
export const PART_ICONS = Object.freeze({ fuel: frozen([drop]), engine: frozen([engineIcon]), gearbox: frozen([cog, hole]) });

/**
 * Where the view draws the parts' pictograms: [{ kind: 'fuel' | 'engine' | 'gearbox', at, size }], in
 * that order, only the parts the car has (crew.fuelTank, crew.engine, crew.gearbox). `at` is the box's
 * centre placed as crewSegs places its points (the pose included); `size` the box's smallest half size, m.
 * `parts` false: none (the Heavy parts checkbox unticked).
 */
export function partIcons(scene, parts = true) {
  const crew = scene?.car?.crew;
  if (!crew || !parts) return [];
  const P = bodyPoint(scene);
  return Object.entries(PART_KEY).filter(([, key]) => crew[key])
    .map(([kind, key]) => ({ kind, at: P(...crew[key]), size: Math.min(...PART_HALF[kind]) }));
}

const circle = (centre, u, v, r, n = 28, phase = 0) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU + phase;
    pts.push([centre[0] + r * (Math.cos(a) * u[0] + Math.sin(a) * v[0]),
      centre[1] + r * (Math.cos(a) * u[1] + Math.sin(a) * v[1]),
      centre[2] + r * (Math.cos(a) * u[2] + Math.sin(a) * v[2])]);
  }
  return pts;
};
const polyline = (pts, kind, width) => pts.slice(1).map((b, i) => ({ a: pts[i], b, kind, width }));

/** World layout: axle z positions and the body height at each axle. */
export function layout(scene) {
  const { car, axles } = scene;
  const wb = car.wheelbase;
  const zf = wb * (1 - car.frontWeight), zr = -wb * car.frontWeight;
  // the wheel centre sits at the tyre's loaded radius: its radius less its squash
  const yf = (axles.front.loadedRadius ?? axles.front.tyre.radius) - axles.front.m.travel;
  const yr = (axles.rear.loadedRadius ?? axles.rear.tyre.radius) - axles.rear.m.travel;
  // the body is rigid: its frame height varies linearly from the rear axle to the front
  const bodyY = z => yr + (yf - yr) * (z - zr) / (zf - zr);
  return { zf, zr, bodyY };
}

/**
 * The scene as line segments. Optional, for a moment of a recorded drive:
 *   scene.pose   { R, t }: every part of the car is placed by p -> R·p + t, from the car's frame at
 *                rest into the level frame. Then there is no ground grid, no ride-height marker,
 *                no tyre flattened at y = 0, and scene.body is not used.
 *   scene.under  { front: { 1: y, [-1]: y }, rear: { 1: y, [-1]: y } }: with a pose, the height of
 *                the ground under each wheel in the level frame. A wheel's tyre, once placed by the
 *                pose, is flattened at that height (every point below it raised to it). A wheel
 *                without one (null or missing: in the air) keeps its round tyre. Without a pose it
 *                is not used.
 *   scene.steer  { front: { 1: rad, [-1]: rad } }: each front hub, and everything on it, turned about
 *                its steering axis (SteerRefBottom to SteerRefUpper), positive to the left.
 *   scene.spin   { front: { 1: rad, [-1]: rad }, rear: { 1: rad, [-1]: rad } }: how far each wheel has turned
 *                (the shape of scene.under). A wheel with a finite value gets five spokes from the centre of
 *                its rim circle (the first at that angle from straight up, its top towards the front) and
 *                its tread lines turned about its axle by it; one without is drawn as without a spin.
 *                Not flattened at the ground.
 *   scene.ground { lines: [left, right], cross: [[a, b], ...], kinds }: one polyline per side of the
 *                car and the cross lines between them, in the level frame, drawn as they are (the pose
 *                does not move them). kinds (optional): per line one value per point, 0 plain, 1 a
 *                wheel in the air (accent), 2 on its bump stop (warn); a segment takes its second
 *                point's, and a coloured one is drawn 2 wide. outer: [left, right] (optional, what
 *                ground() gives with `beside`): the ground beside each line, a polyline each, drawn in the
 *                ground's colour, thinner and fainter (kind 'groundside', GROUNDSIDE_WIDTH wide at
 *                KIND_ALPHA.groundside), never in the air or bump stop colours. crossOuter: [[left, right],
 *                ...] (optional, one per cross line): each cross line continued from its two ends to these,
 *                drawn as the cross lines are. With outer, also the middle line: the polyline through the
 *                midpoints of the cross lines, drawn as they are. Without outer and crossOuter, nothing more.
 *                crossShape: [[nine points], ...] (optional, drive round 125, one per cross line, what ground()
 *                gives with `beside`): the ground across the car from the cross line's left end to its right
 *                end, bent with the slope under each tyre; each cross line is then drawn through its points
 *                (eight segments) instead of straight, and the middle line goes through each one's middle
 *                (fifth) point. The pieces out to crossOuter still start at the cross line's own ends.
 *   scene.brake  0 to 1, the brake pedal: with a pose, two bars at the body's rear end: at the car's floor
 *                (car.floor, from the body mesh) z at its rear end and x from 0.45 to 0.85 of its half width
 *                each side of the centre line, without a floor on the rear face of the rearmost collision
 *                box (x from 0.45 to 0.85 of its half width each side of its centre); always at 0.2 of that
 *                box's half height above its middle. Placed with the body, `--brake` coloured, 2 + 3 brake px
 *                wide; none under 0.02, for a value that is not a number, or without boxes.
 *   scene.accel { lat, long } | null: with a pose, the g the car feels (what gAt gives: lat positive to the
 *                car's left, long positive accelerating): an arrow flat on the ground from the frame's
 *                origin, 1.5 m per g (x to the left, z forward), with a two-stroke head, `--gforce` coloured and
 *                2 wide, its size written beyond the tip (accelLabel); none under 0.05 g
 *                or for values that are not numbers. Not moved by the pose.
 *   scene.travel { dir: [x, 0, z], angle } | null: with a pose, the car's direction of travel (a level unit
 *                vector in the level frame): an arrow flat on the ground (y = 0) from the frame's
 *                origin, 1.5 m long, with a two-stroke head. The pose does not move it. Without a pose it is
 *                not used. angle (degrees, optional): the slide angle, drawn as a label beyond the tip
 *                (travelLabel).
 *   scene.arrows true: the two arrows above (scene.travel and scene.accel) and their labels are drawn; false or
 *                missing: neither arrow nor label (drive round 117: the Arrows checkbox, off at first).
 * And for the car's floor and its ride heights (drive round 121), at rest, in press and lift and in a replay:
 *   scene.car.floorLanes [{ x, profile: [{ z, y }] }] | null: the floor, five lanes between the wheels (derived.js
 *                floorLanes, drive round 129; the page gives every car them), each drawn as a line along the car at its
 *                x through its points, and lines across at the first row with a point, the last and every fifth between,
 *                each through the lanes with a point at that row, in lane order. A lane without a point is not drawn.
 *                Every segment of the floor carries `floor: true` (the view leaves them out with showFloor false). Only
 *                with car.floor; null or missing: no floor drawn.
 *   scene.axles[w].grounded { 1: bool, [-1]: bool }: per side, whether that ride-height label is on the ground (red);
 *                missing: not (rideLabels).
 *   scene.axles[w].give { 1: m, [-1]: m }: per side, how far that label is raised: the ground's give where the floor
 *                touches it (round 121 fix 1, page.js floorContact); missing: 0 (rideLabels).
 *   scene.touching [{ x, z, side, lane }] (drive round 122; round 129 per lane): the floor points on the ground (page.js
 *                floorContact), body frame: that lane's line drawn red (kind `touch`) within 0.1 m along the car each way,
 *                and a line across's piece between two neighbouring lanes red where both lanes are red at its row. Empty
 *                or missing: none (a replay hands over none). The red takes the place of the grey line there (round 122
 *                fix 1).
 */
export function buildScene(scene) {
  const { car, axles, pose } = scene;
  const L = layout(scene);
  const segs = [];
  const carPoints = { front: [], rear: [] };
  const arbEnds = { front: [], rear: [] };
  const squashed = []; // with a pose: the tyres of the wheels with a ground height, and that height
  for (const which of ['front', 'rear']) {
    const ax = axles[which];
    const z0 = which === 'front' ? L.zf : L.zr;
    const half = car.track[which] / 2;
    for (const side of [1, -1]) {
      // the corner's own state when the body is being pushed, else the axle's static one
      const st = ax.states?.[side] ?? ax.m.state;
      // suspension frame -> world: the frame's origin is the design wheel centre, at the corner's
      // body height (tyre radius less the travel, so the wheel stays on the ground)
      const yc = ax.heights?.[side] ?? L.bodyY(z0);
      const W = p => [side * (half - p[0]), yc + p[1], z0 + p[2]];
      const susp = ax.axle.susp;
      // the steering: the hub turned about the line through its two steering points, in the view's
      // frame (x left, y up, z forward), where positive about an upward axis turns the front to the
      // left on either side (the suspension frame is mirrored on the left, the view's frame is not)
      const steer = which === 'front' ? scene.steer?.front?.[side] : 0;
      let turn = null, turned = null;
      if (steer) {
        const o = W(Corner.at(st, 'hub', susp.SteerRefBottom));
        const n = sub(W(Corner.at(st, 'hub', susp.SteerRefUpper)), o);
        turn = rotation(scale(n, steer / len(n)));
        turned = p => add(o, rotate(turn, sub(p, o)));
      }
      const at = turned
        ? (body, p) => (body === 'hub' ? turned(W(Corner.at(st, body, p))) : W(Corner.at(st, body, p)))
        : (body, p) => W(Corner.at(st, body, p));
      // links
      const live = ax.axle.corner.axle; // a live axle: { name, width }
      for (const j of susp.Joints) {
        // a link of a live axle that is not mirrored (a Panhard rod, a single top link) exists once
        if (live && !j.IsSymmetrical && side !== 1) continue;
        if (j.Type === 3) continue; // the hub fixed to its axle: nothing to draw
        const a = at(j.Body_1 || 'car', j.Attachment_Inside);
        const b = at(j.Body_2 || 'hub', j.Attachment_Outside);
        if (j.Type === 1) segs.push({ a, b, kind: 'link', width: j.IsSteeringRod ? 1.4 : 1.8 });
        if (j.Type === 2) {
          const moving = j.Body_2 || 'hub';
          const out = at(moving, j.Attachment_Outside);
          const inn = at(moving, j.Attachment_Inside);
          segs.push({ a: inn, b: out, kind: 'chassis', width: 1 });
          // the arm: from its hinge to its ball joint, or to the wheel centre when the hub itself is hinged
          const ball = susp.Joints.find(x => x.Body_1 === j.Body_2 && x.Type === 5);
          const tip = moving === 'hub' ? at('hub', [0, 0, 0]) : ball ? at(moving, ball.Attachment_Inside) : null;
          if (tip) segs.push({ a: inn, b: tip, kind: 'link', width: 1.8 }, { a: out, b: tip, kind: 'link', width: 1.8 });
        }
        if (j.Type === 4) segs.push({ a: at(j.Body_1, j.Attachment_Inside), b: at('hub', j.Attachment_Outside), kind: 'link', width: 2.2 });
        if (j.Body_1 === '' || j.Body_1 === undefined) carPoints[which].push(W(j.Attachment_Inside));
      }
      // the beam of a live axle, from this wheel to the middle of the car
      if (live) segs.push({ a: at(live.name, [0, 0, 0]), b: at(live.name, [live.width / 2, 0, 0]), kind: 'link', width: 3 });
      // the rubber stops. On the spring's or the damper's line: bump (above the damper body) and
      // droop (inside it). With mounting points of their own: a block between the two, or a strap.
      const { up: bumpDef, down: droopDef } = ax.axle.stops ?? {};
      const ends = st => [at(st.line.carBody, st.line.carPoint), at(st.line.hubBody, st.line.hubPoint)];
      let top = null, damperDrawn = false;
      for (const def of [bumpDef, droopDef]) {
        if (!def) continue;
        if (def.mount === 'own') {
          segs.push(...ownStop(at(def.b1, def.p1), at(def.b2, def.p2), def, ax.axle.compressionOf(def, st)));
        } else if (def === bumpDef) {
          const r = bumpStop(...ends(def), def); segs.push(...r.segs); top = { line: def.line, capAt: r.capAt };
          damperDrawn ||= def.mount === 'damper';
        } else {
          segs.push(...droopStop(...ends(def), def, top && top.line === def.line ? top.capAt : null));
          damperDrawn ||= def.mount === 'damper';
        }
      }
      // the damper, where no stop on it drew its body
      if (!damperDrawn) {
        segs.push({ a: at(ax.axle.damper.carBody, ax.axle.damper.carPoint), b: at(ax.axle.damper.hubBody, ax.axle.damper.hubPoint), kind: 'chassis', width: 2.4 });
      }
      // spring: a helix between its two points
      const s1 = at(ax.axle.spring.carBody, ax.axle.spring.carPoint);
      const s2 = at(ax.axle.spring.hubBody, ax.axle.spring.hubPoint);
      segs.push(...helix(s1, s2, 0.034, 7));
      // the upright: hub attachment points to the wheel centre
      const centre = at('hub', [0, 0, 0]);
      for (const j of susp.Joints) {
        if ((j.Body_2 || 'hub') === 'hub' && j.Type !== 2 && j.Type !== 3) segs.push({ a: centre, b: at('hub', j.Attachment_Outside), kind: 'chassis', width: 1.2 });
      }
      // wheel frame: spin axis and the wheel plane, from toe and camber
      const ang = ax.angles?.[side] ?? { toeOut: ax.m.toeOut, camber: ax.m.camber };
      const toeOut = ang.toeOut * Math.PI / 180;
      const camber = ang.camber * Math.PI / 180;
      // in the suspension frame: axis points inboard (+x); toe-out turns the front outboard
      let axis = [1, 0, 0], fwd = [0, 0, 1], up = [0, 1, 0];
      // toe-out turns the front of the wheel outboard: towards -x in this frame
      const rz = rotZ(camber), ry = rotY(-toeOut);
      axis = ry(rz(axis)); up = ry(rz(up)); fwd = ry(fwd);
      const mirror = p => [side * -p[0], p[1], p[2]];
      let A = mirror(axis), F = mirror(fwd), U = mirror(up);
      // steered, the wheel turns with its hub (its centre already has)
      if (turn) { A = rotate(turn, A); F = rotate(turn, F); U = rotate(turn, U); }
      const { width, radius, rimDiameter } = ax.tyre;
      const off = (c, d) => [c[0] + A[0] * d, c[1] + A[1] * d, c[2] + A[2] * d];
      // the tyre squashed flat where it meets the ground. With a pose it is flattened at the
      // wheel's own ground height (scene.under) after the pose has placed it (at the end); a wheel
      // without one (in the air) is drawn round, so its gap to the ground shows
      const ground = pose ? pts => pts : pts => pts.map(q => [q[0], Math.max(0, q[1]), q[2]]);
      const outer = ground(circle(off(centre, -width / 2), F, U, radius));
      const inner = ground(circle(off(centre, width / 2), F, U, radius));
      const tyre = [...polyline(outer, 'tyre', 1.4), ...polyline(inner, 'tyre', 1.4)];
      // the lines across the tread, turned about the axle by the wheel's spin (its top towards the front)
      const spin = scene.spin?.[which]?.[side], spun = Number.isFinite(spin);
      const treadOuter = spun ? ground(circle(off(centre, -width / 2), F, U, radius, 28, -spin)) : outer;
      const treadInner = spun ? ground(circle(off(centre, width / 2), F, U, radius, 28, -spin)) : inner;
      for (let i = 0; i < 28; i += 2) tyre.push({ a: treadOuter[i], b: treadInner[i], kind: 'tyre', width: 0.6 });
      segs.push(...tyre);
      const under = pose ? scene.under?.[which]?.[side] : null;
      if (under !== null && under !== undefined) squashed.push({ segs: tyre, y: under });
      if (rimDiameter) segs.push(...polyline(circle(off(centre, -width / 2), F, U, rimDiameter / 2, 24), 'chassis', 1));
      // five spokes from the rim circle's centre, the first at `spin` from straight up towards the front
      if (spun) {
        const rim = rimDiameter ? rimDiameter / 2 : 0.6 * radius, hub = off(centre, -width / 2);
        for (let s = 0; s < 5; s++) {
          const a = spin + s * TAU / 5, c = Math.cos(a), si = Math.sin(a);
          segs.push({ a: hub, b: [0, 1, 2].map(q => hub[q] + rim * (c * U[q] + si * F[q])), kind: 'spoke', width: 1 });
        }
      }
      if (ax.disc) {
        const dz = Math.min(width / 2, 0.07);
        for (const d of [dz, dz + ax.disc.thickness]) segs.push(...polyline(circle(off(centre, d), F, U, ax.disc.diameter / 2, 24), 'disc', 1.6));
      }
      // anti-roll bar (schematic: the game gives its stiffness, not its shape): a bar across the
      // car near the lower arms' inner pivots, an arm back from each end, a drop link down to the
      // lower ball joint, which moves with the wheel
      const arb = arbPoints(susp);
      if (arb) {
        const ball = at(arb.ballBody, arb.ball);
        const end = W(arb.end);
        const tip = [ball[0], ball[1] + 0.07, ball[2]];
        segs.push({ a: end, b: tip, kind: 'arb', width: 2.2 }, { a: tip, b: ball, kind: 'arb', width: 1.4 });
        arbEnds[which].push(end);
      }
      // ride-height marker, outboard of the tyre: ground to the floor's height at the axle (rideRef),
      // and a short tick in towards the body at the top (not with a pose: there is no flat ground)
      if (car.rideRef && !pose) {
        const xo = side * (half + ax.tyre.width / 2 + RH_OUT);
        const yRef = yc + car.rideRef[which];
        segs.push({ a: [xo, 0, z0], b: [xo, yRef, z0], kind: 'mark', width: 1.2, dash: [3, 3] },
          { a: [xo, yRef, z0], b: [xo - side * 0.06, yRef, z0], kind: 'mark', width: 1.2 });
      }
    }
  }
  for (const which of ['front', 'rear']) {
    if (arbEnds[which].length === 2) segs.push({ a: arbEnds[which][0], b: arbEnds[which][1], kind: 'arb', width: 3.4 });
  }
  // chassis: join the car-side points across the car and along each side
  for (const which of ['front', 'rear']) {
    const pts = carPoints[which];
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) segs.push({ a: pts[i], b: pts[i + n], kind: 'chassis', width: 0.8 });
  }
  // along the car: its floor, five lanes between the wheels (car.floorLanes, derived.js floorLanes; drive round 129): a line
  // along the car at each lane's x through its points, and lines across at the first row with a point, the last and every
  // fifth between. Press and lift stops the body on each lane's hull (page.js floorPoints). A car without a floor or lanes
  // has none drawn
  const floor = car.floor, lanes = (car.floorLanes ?? []).map((l, k) => ({ ...l, k })).filter(l => l.profile.length);
  if (floor && lanes.length) {
    const P = bodyPoint(scene, false); // placed by the pose below, with the rest of the car
    // drive round 122 fix 1 (round 129: per lane): where it is on the ground (scene.touching, the page's floor contact) a
    // lane's line is red within TOUCH_SPAN along the car of each of that lane's touching points: in place of the grey
    // line there, not over it (the view draws far to near, so a line on top is not reliably on top)
    const red = new Map();
    for (const { x, profile: pts, k } of lanes) {
      const spans = touchSpans(pts, scene.touching, k);
      red.set(k, spans);
      segs.push(...railSegs(pts, spans, z => P(x, floorProfileAt(pts, z), z)));
    }
    // the lines across, through the lanes with a point at that row, in lane order: a piece between two neighbouring lanes
    // red where both are red at that row (its z inside a red stretch of each, ends included)
    const isRed = (k, z) => red.get(k).some(s => z >= s.lo && z <= s.hi);
    const rows = [...new Set(lanes.flatMap(l => l.profile.map(q => q.z)))].sort((a, b) => a - b);
    rows.forEach((z, i) => {
      if (i % 5 && i !== rows.length - 1) return;
      const on = lanes.map(l => ({ k: l.k, x: l.x, q: l.profile.find(q => q.z === z) })).filter(o => o.q);
      for (let j = 1; j < on.length; j++) {
        const a = on[j - 1], b = on[j], hot = isRed(a.k, z) && isRed(b.k, z);
        segs.push({ a: P(a.x, a.q.y, z), b: P(b.x, b.q.y, z), kind: hot ? 'touch' : 'chassis', width: hot ? 2.4 : 0.8, floor: true });
      }
    });
  }
  if (pose) {
    // the whole car placed by the pose. Segments share end points (a polyline's, a wheel centre),
    // so each end gets a new point rather than being moved where it is.
    const place = placer(pose);
    for (const s of segs) { s.a = place(s.a); s.b = place(s.b); }
    // a loaded wheel's tyre, placed: squashed flat at its ground
    const flat = (p, y) => (p[1] < y ? [p[0], y, p[2]] : p);
    for (const { segs: tyre, y } of squashed) for (const s of tyre) { s.a = flat(s.a, y); s.b = flat(s.b, y); }
  } else {
    // ground grid
    for (let x = -1.5; x <= 1.5001; x += 0.5) segs.push({ a: [x, 0, -2.4], b: [x, 0, 2.4], kind: 'grid', width: 0.6 });
    for (let z = -2.4; z <= 2.4001; z += 0.4) segs.push({ a: [-1.5, 0, z], b: [1.5, 0, z], kind: 'grid', width: 0.6 });
  }
  // the ground the wheels ran on, already in the level frame
  if (scene.ground) {
    scene.ground.lines.forEach((pts, side) => {
      const kinds = scene.ground.kinds?.[side];
      for (let i = 1; i < pts.length; i++) {
        // a segment takes the state of its second point: a wheel in the air, or on its bump stop
        const k = kinds ? kinds[i] : 0;
        segs.push(k ? { a: pts[i - 1], b: pts[i], kind: k === 1 ? 'air' : 'bump', width: 2 } : { a: pts[i - 1], b: pts[i], kind: 'ground', width: 1.4 });
      }
    });
    // the cross lines: drive round 125, through their points bent with the ground's slope under each tyre where
    // crossShape gives them, else one straight segment each
    const { outer, crossOuter, cross, crossShape } = scene.ground;
    if (crossShape) {
      for (const pts of crossShape) for (let i = 1; i < pts.length; i++) segs.push({ a: pts[i - 1], b: pts[i], kind: 'grid', width: 0.6 });
    } else {
      for (const [a, b] of cross) segs.push({ a, b, kind: 'grid', width: 0.6 });
    }
    // the ground beside the tracks: a continuation, fainter than the tracks, and the cross lines carried out to it
    if (outer) {
      for (const pts of outer) for (let i = 1; i < pts.length; i++) segs.push({ a: pts[i - 1], b: pts[i], kind: 'groundside', width: GROUNDSIDE_WIDTH });
      // the middle of the strip: through each cross line's middle point (crossShape's fifth of nine), else its midpoint
      const mid = crossShape ? i => crossShape[i][(crossShape[i].length - 1) >> 1]
        : i => { const [a, b] = cross[i]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; };
      for (let i = 1; i < cross.length; i++) segs.push({ a: mid(i - 1), b: mid(i), kind: 'grid', width: 0.6 });
    }
    if (crossOuter) {
      crossOuter.forEach((ends, i) => ends.forEach((b, side) => segs.push({ a: cross[i][side], b, kind: 'grid', width: 0.6 })));
    }
  }
  // the direction of travel: an arrow flat on the ground from the middle of the car (with a pose only)
  if (pose && scene.arrows && scene.travel) {
    const [x, , z] = scene.travel.dir, tip = [TRAVEL_ARROW * x, 0, TRAVEL_ARROW * z];
    segs.push({ a: [0, 0, 0], b: tip, kind: 'travel', width: 2 });
    for (const t of [TRAVEL_HEAD_ANGLE, -TRAVEL_HEAD_ANGLE]) {
      // back along the shaft, turned by t about the vertical
      const c = Math.cos(t), s = Math.sin(t);
      segs.push({ a: tip, b: [tip[0] - TRAVEL_HEAD * (x * c + z * s), 0, tip[2] - TRAVEL_HEAD * (z * c - x * s)], kind: 'travel', width: 2 });
    }
  }
  // brake lights: two bars at the body's rear end, lit by the brake pedal (with a pose only). Height: the data has no
  // place for the lights on the body, so the rearmost collision box's centre plus 0.2 of its half height. With a floor
  // (the body mesh's own extent): z at its rear end and x from 0.45 to 0.85 of its half width each side of the car's
  // centre line, because the box's rear face is up to 26 cm off the body's (Stratos) and its sides narrower. Without
  // a floor: z and x from the box's rear face and centre, as before.
  if (pose && scene.brake >= BRAKE_MIN && car.boxes?.length) {
    const box = car.boxes.reduce((r, b) => (b.centre[2] - b.half[2] < r.centre[2] - r.half[2] ? b : r));
    const [cx, cy, cz] = box.centre, [hx, hy, hz] = box.half, P = bodyPoint(scene), y = cy + 0.2 * hy;
    const [x0, w, z] = car.floor ? [0, car.floor.halfWidth, car.floor.zRear] : [cx, hx, cz - hz];
    for (const s of [-1, 1]) {
      segs.push({ a: P(x0 + s * 0.45 * w, y, z), b: P(x0 + s * 0.85 * w, y, z), kind: 'brake', width: 2 + 3 * scene.brake });
    }
  }
  // the g: an arrow flat on the ground, 1.5 m per g, where the tyres push the car (with a pose only)
  if (pose && scene.arrows && scene.accel) {
    const { lat, long } = scene.accel, len = Math.hypot(lat, long) * ACCEL_M_PER_G;
    if (Number.isFinite(len) && len >= ACCEL_MIN_G * ACCEL_M_PER_G) {
      const x = lat * ACCEL_M_PER_G / len, z = long * ACCEL_M_PER_G / len, tip = [lat * ACCEL_M_PER_G, 0, long * ACCEL_M_PER_G];
      const head = len < 2 * ACCEL_HEAD ? len / 2 : ACCEL_HEAD;
      segs.push({ a: [0, 0, 0], b: tip, kind: 'accel', width: 2 });
      for (const t of [TRAVEL_HEAD_ANGLE, -TRAVEL_HEAD_ANGLE]) {
        const c = Math.cos(t), s = Math.sin(t);
        segs.push({ a: tip, b: [tip[0] - head * (x * c + z * s), 0, tip[2] - head * (z * c - x * s)], kind: 'accel', width: 2 });
      }
    }
  }
  return segs;
}
// the ground beside the tracks (scene.ground.outer): about half a track's strength, a track being 1.4 wide and opaque
const GROUNDSIDE_WIDTH = 0.8;
const KIND_ALPHA = { groundside: 0.5 }; // segment kinds drawn fainter (opacity); every other kind is opaque
const TOUCH_SPAN = 0.1; // drive round 122: how far along the car each way from a touching floor point its red stretch goes (m)

/**
 * Drive round 122 fix 1: the red stretches of one line of the floor (pts, rear to front; round 129: one lane's): for each
 * touching point of that lane (touching, [{ z, lane }]), TOUCH_SPAN each way along the car, cut at the line's ends; an end
 * within 1e-9 m of a point of the line is that point (z ± 0.1 drifts a floating step from the rows); stretches that overlap
 * or meet merged, so no place is drawn twice. -> [{ lo, hi }], rear to front
 */
function touchSpans(pts, touching, lane) {
  const z0 = pts[0].z, z1 = pts.at(-1).z;
  const snap = z => pts.find(p => Math.abs(p.z - z) <= 1e-9)?.z ?? z;
  const spans = (touching ?? []).filter(q => q.lane === lane)
    .map(q => ({ lo: snap(Math.max(z0, q.z - TOUCH_SPAN)), hi: snap(Math.min(z1, q.z + TOUCH_SPAN)) })).sort((a, b) => a.lo - b.lo);
  const out = [];
  for (const s of spans) {
    if (out.length && s.lo <= out.at(-1).hi) out.at(-1).hi = Math.max(out.at(-1).hi, s.hi);
    else out.push({ ...s });
  }
  return out;
}

/**
 * Drive round 122 fix 1: one line of the floor (round 129: a lane's) from its first point to its last, through its points
 * and the ends of its red stretches (spans, touchSpans): each piece inside a stretch red (`touch`, 2.4 wide), every other
 * grey (`chassis`, 0.8), each place once, each marked `floor`. at(z) -> the line's point there, as drawn; without a
 * stretch the line as before.
 */
function railSegs(pts, spans, at) {
  const zs = [...new Set([...pts.map(p => p.z), ...spans.flatMap(s => [s.lo, s.hi])])].sort((a, b) => a - b);
  const points = zs.map(at), out = [];
  for (let i = 1; i < zs.length; i++) {
    const red = spans.some(s => zs[i - 1] >= s.lo && zs[i] <= s.hi);
    out.push({ a: points[i - 1], b: points[i], kind: red ? 'touch' : 'chassis', width: red ? 2.4 : 0.8, floor: true });
  }
  return out;
}
const BRAKE_MIN = 0.02; // the brake pedal (0 to 1) from which the brake lights show
const ACCEL_M_PER_G = 1.5, ACCEL_MIN_G = 0.05, ACCEL_HEAD = 0.2; // m per g, g, m
const TRAVEL_ARROW = 1.5, TRAVEL_HEAD = 0.25, TRAVEL_HEAD_ANGLE = 25 * Math.PI / 180; // m, m, rad
const TRAVEL_LABEL = 0.15; // the slide angle's label sits this far beyond the arrow's tip (m)

/** The g arrow's label: the size of the g, two decimals and the unit (`0.89 g`), on the ground 0.15 m
 *  beyond the arrow's tip along its direction. null without a pose, an arrow (scene.arrows, scene.accel) or a usable
 *  value. -> { text, at } */
export function accelLabel(scene) {
  if (!scene.pose || !scene.arrows || !scene.accel) return null;
  const { lat, long } = scene.accel, g = Math.hypot(lat, long);
  if (!Number.isFinite(g) || g < ACCEL_MIN_G) return null;
  const d = g * ACCEL_M_PER_G + TRAVEL_LABEL;
  return { text: `${g.toFixed(2)} g`, at: [lat / g * d, 0, long / g * d] };
}

/** The slide angle's label: the whole number of degrees, on the ground a little beyond the arrow's
 *  tip along its direction. null without a pose, the arrows (scene.arrows), a direction or an angle. -> { text, at } */
export function travelLabel(scene) {
  if (!scene.pose || !scene.arrows || !scene.travel || !Number.isFinite(scene.travel.angle)) return null;
  const [x, , z] = scene.travel.dir, d = TRAVEL_ARROW + TRAVEL_LABEL;
  return { text: `${Math.round(scene.travel.angle)}°`, at: [d * x, 0, d * z] };
}

/** Two unit vectors at right angles to n (a unit vector). */
function across(n) {
  const t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const ul = Math.hypot(...u); u = u.map(x => x / ul);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, v];
}

/**
 * A bump stop on the damper line from car end C to hub end H: the rubber block hangs from the
 * car end (a frustum, base and tip at their real areas) and the cap it closes on, the top of the
 * damper body, is fixed to the hub end, placed so they meet when the damper has shortened by the
 * gap. Squashed by however much shorter the damper is now, in the warning colour.
 * Returns the parts and where the body's top is (from the hub end).
 */
function bumpStop(C, H, stop) {
  const d = [C[0] - H[0], C[1] - H[1], C[2] - H[2]];
  const Ld = Math.hypot(...d);
  const n = d.map(x => x / Ld); // hub end -> car end
  const [u, v] = across(n);
  const Lc = stop.length0 - stop.gap; // damper length at first touch
  const Lr = stop.Length;
  const hang = Math.max(0.005, Math.min(0.035, Lc - Lr - 0.02)); // base below the car end
  const capAt = Lc - hang - Lr; // from the hub end
  const squash = Math.max(0, Lc - Ld);
  const rubber = Math.max(0.002, Lr - squash);
  const at = dist => [0, 1, 2].map(k => H[k] + n[k] * dist); // a point on the line, from the hub end
  const segs = frustum(at(Ld - hang), at(Ld - hang - rubber), u, v, stop, squash > 0);
  segs.push(...polyline(circle(at(capAt), u, v, Math.sqrt(stop.BaseArea / Math.PI) * 1.3, 16), 'chassis', 1.4));
  segs.push({ a: H, b: at(capAt), kind: 'chassis', width: 2.4 }); // the damper body up to its cap
  return { segs, capAt };
}

/**
 * A droop stop on the damper line: the rubber sits on the rod inside the damper body, its tip up
 * towards the body's top, and meets it once the damper has lengthened by the gap. `capAt`: where
 * the body's top is (from the hub end), as the bump stop put it; without one on this line, the
 * body is drawn here.
 */
function droopStop(C, H, stop, capAt) {
  const d = [C[0] - H[0], C[1] - H[1], C[2] - H[2]];
  const Ld = Math.hypot(...d);
  const n = d.map(x => x / Ld);
  const [u, v] = across(n);
  const segs = [];
  const at = dist => [0, 1, 2].map(k => H[k] + n[k] * dist);
  if (capAt == null) {
    capAt = stop.length0 * 0.55;
    segs.push(...polyline(circle(at(capAt), u, v, Math.sqrt(stop.BaseArea / Math.PI) * 1.3, 16), 'chassis', 1.4));
    segs.push({ a: H, b: at(capAt), kind: 'chassis', width: 2.4 });
  }
  const free = stop.length0 + stop.gap - Ld; // how much further the damper can lengthen before it touches
  const squash = Math.max(0, -free);
  const tipAt = capAt - Math.max(0, free);
  const baseAt = Math.max(0.005, tipAt - Math.max(0.002, stop.Length - squash));
  segs.push(...frustum(at(baseAt), at(tipAt), u, v, stop, squash > 0));
  return segs;
}

/**
 * A stop with mounting points of its own, from its car-side point C to its wheel-side point H.
 * A rubber block: it sits on the car-side point, its tip towards the other, which carries the
 * pad it closes on; squashed by `comp` once they meet. A strap (a droop stop that holds by
 * pulling): a dashed line between the two, in the warning colour once it is taut.
 */
function ownStop(C, H, stop, comp) {
  if (stop.retainer) return [{ a: C, b: H, kind: comp > 0 ? 'disc' : 'stop', width: 1.6, dash: comp > 0 ? null : [4, 3] }];
  const d = [H[0] - C[0], H[1] - C[1], H[2] - C[2]];
  const Ld = Math.hypot(...d) || 1e-6;
  const n = d.map(x => x / Ld); // car side -> wheel side
  const [u, v] = across(n);
  const squash = Math.max(0, comp);
  const rubber = Math.max(0.002, stop.Length - squash);
  const at = dist => [0, 1, 2].map(k => C[k] + n[k] * dist);
  const segs = frustum(C, at(Math.min(rubber, Ld)), u, v, stop, squash > 0);
  segs.push(...polyline(circle(H, u, v, Math.sqrt(stop.BaseArea / Math.PI) * 1.3, 16), 'chassis', 1.4));
  return segs;
}

/** A rubber stop: base and tip rings at their real areas, joined; warning colour when squashed. */
function frustum(base, tip, u, v, stop, pressed) {
  const kind = pressed ? 'disc' : 'stop';
  const rBase = Math.sqrt(stop.BaseArea / Math.PI);
  const rTip = Math.sqrt(stop.BaseArea * (1 - (stop.AreaReduction || 0)) / Math.PI);
  const segs = [...polyline(circle(base, u, v, rBase, 16), kind, 1.3), ...polyline(circle(tip, u, v, rTip, 16), kind, 1.3)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU, cu = Math.cos(a), sv = Math.sin(a);
    segs.push({ a: [0, 1, 2].map(k => base[k] + rBase * (cu * u[k] + sv * v[k])),
      b: [0, 1, 2].map(k => tip[k] + rTip * (cu * u[k] + sv * v[k])), kind, width: 1 });
  }
  return segs;
}

/**
 * Where the schematic anti-roll bar goes on a corner: its end, on the car, inboard and level with
 * the lower ball joint, 18 cm towards the middle of the car; and that ball joint, which the drop
 * link reaches. None for a corner with no lower ball joint.
 */
function arbPoints(susp) {
  const balls = susp.Joints.filter(j => (j.Body_2 || 'hub') === 'hub' && j.Type !== 2)
    .map(j => ({ p: j.Attachment_Outside, body: 'hub' }));
  for (const j of susp.Joints) if (j.Type === 5 && j.Body_1 && !j.Body_2) balls.push({ p: j.Attachment_Inside, body: j.Body_1 });
  if (!balls.length) return null;
  const low = balls.reduce((a, b) => (b.p[1] < a.p[1] ? b : a));
  const zIn = low.p[2] > 0 ? -0.18 : 0.18;
  return { ball: low.p, ballBody: low.body, end: [low.p[0] + 0.2, low.p[1] + 0.07, low.p[2] + zIn] };
}

function helix(a, b, r, turns) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(...d);
  const n = d.map(v => v / L);
  const t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const ul = Math.hypot(...u); u = u.map(v => v / ul);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const pts = [];
  const steps = turns * 14;
  for (let i = 0; i <= steps; i++) {
    const s = 0.1 + 0.8 * i / steps, a2 = (i / 14) * TAU;
    pts.push([0, 1, 2].map(k => a[k] + d[k] * s + r * (Math.cos(a2) * u[k] + Math.sin(a2) * v[k])));
  }
  return [{ a, b: pts[0], kind: 'spring', width: 1.2 }, ...polyline(pts, 'spring', 1.2),
    { a: pts[pts.length - 1], b, kind: 'spring', width: 1.2 }];
}

/** A label on a solid pill: the view's background as fill, a 1 px border and the text in `colour`; (x, y) is the pill's top left corner, the text's width must be measured with the font already set. */
function drawPill(ctx, colours, x, y, text, colour) {
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = colours.pill;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, 19, 4);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = colour;
  ctx.fillText(text, x + 5, y + 14);
}

/** Where the force label's pill (w wide, 19 high) goes for the dot at `dot`: the text 12 px right of the dot with its
 *  baseline 10 px above it, the whole pill kept 4 px inside the W x H canvas. -> { x, y, tx, ty } (pill corner, text start) */
export function pillPlace(dot, w, W, H) {
  const x = Math.max(4, Math.min(dot[0] + 7, W - 4 - w)), y = Math.max(4, Math.min(dot[1] - 24, H - 4 - 19));
  return { x, y, tx: x + 5, ty: y + 14 };
}

const RH_OUT = 0.1; // the ride-height marker's distance outboard of the tyre

/** The hand's force arrow: FORCE_ARROW_M metres long (at the car's scale) at FORCE_ARROW_REF_N, the same on every car. */
export const FORCE_ARROW_M = 0.49;
export const FORCE_ARROW_REF_N = 10000;

/** The arrow's length in metres for the hand's force F (N), signed as F (up positive), the same pressing and lifting.
 *  It grows with the square root of the force: a scale in proportion to the force cannot be seen at 100 kg and still fit
 *  on the screen at 7600 kg. The exact force is in the words beside the arrow. */
export function forceArrowLength(F) {
  return Math.sign(F) * FORCE_ARROW_M * Math.sqrt(Math.abs(F) / FORCE_ARROW_REF_N);
}

/**
 * Ride-height labels: per axle, one on each side, beside the marker outboard of the tyre: the floor's height
 * above the ground there, in whole mm. Drive round 129 fix 1: the lowest, over the lanes of the label's own side and the
 * middle lane (car.rideLanes[axle], x of the side's sign or 0), of that lane's ride value (from the wheel centre) plus
 * the body's height at that lane's x: on the straight line between the axle's two wheels' heights (axles[w].heights, at
 * ± half the track), or L.bodyY at every x without them. So at rest the lower of an axle's two labels is its ride height
 * (car.rideRef, the lowest lane's), and a car whose lanes differ left and right reads two values. Without rideLanes (a
 * hand-made scene) each side reads car.rideRef at its own wheel's height. Drive round 121: it reads negative once that
 * floor is under the ground, with the minus sign page.js signed writes, never -0 mm; the page stops the body on the points
 * the labels read (page.js floorPoints), so a label there reads 0 mm or more. The ground's give does not show: the floor
 * pressed onto the ground sinks a few millimetres into it, and each label is raised by its own give (axles[w].give[side],
 * 0 when not given: since round 121 fix 1 the depth of the floor points counted for it, page.js floorContact), so a car
 * pressed flat onto its lowest point reads 0 mm. `at` keeps the real height. `grounded` is the scene's
 * (axles[w].grounded[side], the page's floor contact), false when not given. None for a car without rideRef.
 * -> [{ axle, side, at, text, grounded }]
 */
export function rideLabels(scene) {
  const L = layout(scene);
  const out = [];
  if (!scene.car.rideRef) return out;
  for (const which of ['front', 'rear']) {
    const z0 = which === 'front' ? L.zf : L.zr;
    const half = scene.car.track[which] / 2;
    const ax = scene.axles[which];
    // the body's height at x across this axle: between the wheels' heights, else the static one everywhere
    const bodyAt = x => (ax.heights ? ax.heights[-1] + (ax.heights[1] - ax.heights[-1]) * (x + half) / (2 * half) : L.bodyY(z0));
    const lanes = scene.car.rideLanes?.[which];
    for (const side of [1, -1]) {
      const own = lanes?.filter(l => l.x === 0 || Math.sign(l.x) === side);
      const y = own?.length ? Math.min(...own.map(l => l.y + bodyAt(l.x))) : (ax.heights?.[side] ?? L.bodyY(z0)) + scene.car.rideRef[which];
      const mm = Math.round((y + (ax.give?.[side] ?? 0)) * 1000);
      out.push({ axle: which, side, at: [side * (half + ax.tyre.width / 2 + RH_OUT), y / 2, z0],
        text: `${mm < 0 ? '−' : ''}${Math.abs(mm)} mm`, grounded: ax.grounded?.[side] === true });
    }
  }
  return out;
}
