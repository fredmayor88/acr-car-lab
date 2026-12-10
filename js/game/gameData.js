// Everything the Setups tab needs from the player's own game install, for one car:
// mass, wheelbase, track, the hub data, the suspension hardpoints, and for every tyre type the
// tyre (width, radius, size code), rim and default disc; plus the size of every disc option.
//
// `source` abstracts the Paks folder: { names(): string[], file(name): Promise<Blob> }.
// In the browser it wraps a FileSystemDirectoryHandle; in the tests, the local install.

import { parseToc, readChunk } from './iostore.js';
import { importedPackage, parsePackage } from './zen.js';
import { dataTableRows, decodeAsset, stringTable } from './unversioned.js';

const MOUNT = '../../../acr/Content/';

/** '/Game/Data/x/DA_Y.DA_Y' -> '../../../acr/Content/Data/x/DA_Y.uasset' */
export const assetPath = soft => MOUNT + soft.replace(/^\/Game\//, '').replace(/\.[^/]*$/, '') + '.uasset';

export class Paks {
  constructor(source, decompress) {
    this.source = source;
    this.decompress = decompress;
    this.index = null;
  }

  /** Parse every container's directory index once: path -> { toc, idx, ucas name }. */
  async load() {
    if (this.index) return;
    this.index = new Map();
    const names = (await this.source.names()).filter(n => n.endsWith('.utoc')).sort();
    if (!names.length) throw new Error('No .utoc files: pick the Assetto Corsa Rally folder.');
    for (const name of names) {
      let toc;
      try {
        toc = parseToc(new Uint8Array(await (await this.source.file(name)).arrayBuffer()));
      } catch {
        continue; // a few containers use formats this reader does not know; none holds car data
      }
      const ucas = name.slice(0, -5) + '.ucas';
      for (const [path, idx] of toc.files) if (!this.index.has(path)) this.index.set(path, { toc, idx, ucas });
    }
  }

  has(path) { return this.index.has(path); }

  find(suffix) {
    for (const path of this.index.keys()) if (path.endsWith(suffix)) return path;
    return null;
  }

  async package(path) {
    const hit = this.index.get(path);
    if (!hit) throw new Error(`Not in the game files: ${path}`);
    const ucas = await this.source.file(hit.ucas);
    return parsePackage(await readChunk(ucas, hit.toc.plan(hit.idx), this.decompress));
  }
}

const TABLES = {
  WheelsSets: ['DT_WheelsSets', 'DBWheelsSet'], Wheels: ['DT_Wheels', 'DBWheel'],
  Tires: ['DT_Tires', 'DBTire'], Discs: ['DT_Discs', 'DBDisc'],
  Tracks: ['DT_Tracks', 'DBTrack'], TracksVariants: ['DT_TracksVariants', 'DBTrackVariant'],
  TracksLocations: ['DT_TracksLocations', 'DBTrackLocation'],
};

// schemas.json gives DBNamedValue (one Text) as the element of DBTrackLocation's SurfaceTypesData,
// but each element in DT_TracksLocations holds a surface reference and a float (read off the
// file's bytes, ACR 0.7). With that element a row decodes to its end.
const SCHEMA_FIXES = {
  DBTrackLocation: schemas => ({
    ...schemas,
    DBTrackLocation: schemas.DBTrackLocation.map(p => (p.n === 'SurfaceTypesData'
      ? { ...p, inner: { ...p.inner, s: 'DBTrackLocationSurface' } } : p)),
    DBTrackLocationSurface: [{ n: 'Surface', s: 'DBReference', t: 'Struct' }, { n: 'Value', t: 'Float' }],
  }),
};

async function table(paks, schemas, key) {
  const [file, struct] = TABLES[key];
  const path = paks.find(`/Database/Main/Customization/${file}.uasset`)
    ?? paks.find(`/${file}.uasset`);
  if (!path) throw new Error(`Not in the game files: ${file}`);
  return dataTableRows(await paks.package(path), SCHEMA_FIXES[struct]?.(schemas) ?? schemas, struct);
}

/** A tyre physics asset: its TyreData, and the pressure data from its tyre model. */
function tyreData(pkg, schemas) {
  const c = decodeAsset(pkg, schemas, 'TyreCompoundAsset').Data;
  return { ...TYRE_DEFAULTS, ...c.Data, pressure: c.ModelData?.PressureData ?? {} };
}

/** '271x20' / '267x9dot5' / '280x9.6' in a disc id -> metres. */
export function discSize(id) {
  const m = /_(\d+(?:(?:dot|\.)\d+)?)x(\d+(?:(?:dot|\.)\d+)?)_/.exec(id || '');
  const n = x => Number(x.replace('dot', '.')) / 1000;
  return m ? { diameter: n(m[1]), thickness: n(m[2]) } : null;
}

/** '195/60R14' -> { width, radius } in metres (unloaded). */
export function tyreSize(code) {
  const m = /(\d+)\/(\d+)\s*R\s*(\d+)/.exec(code || '');
  if (!m) return null;
  const w = Number(m[1]) / 1000;
  return { width: w, radius: (Number(m[3]) * 0.0254) / 2 + w * Number(m[2]) / 100 };
}

// A value equal to its class default is not stored in an asset. These are the defaults the page's
// numbers need, read out of the classes' constructors in acr.exe (ACR 0.7; FINDINGS.md, "Class
// defaults"): the rubber stop (0x144f853e0), the tyre (0x144f90a00), the hub's damper knee speeds
// (0x144f907a0).
const BUMPSTOP_DEFAULTS = { Length: 0.05, BaseArea: 0.0005, AreaReduction: 0.25, C1Coeff: 0.45, C2Coeff: 0.15, DampingBump: 0, DampingRebound: 500 };
const TYRE_DEFAULTS = { Width: 0.15, VerticalStiffnessDeflated: 50000, DamperRate0: 400 };
const DAMPER_KNEE_DEFAULT = 0.2;

/**
 * A suspension asset (a Content path, no extension), with its bump stops (bump and droop)
 * resolved to their rubber data.
 */
async function suspension(paks, schemas, path) {
  const pkg = await paks.package(MOUNT + path + '.uasset');
  const susp = decodeAsset(pkg, schemas, 'CustomSuspension');
  for (const key of ['BpUpDef', 'BpDnDef']) {
    const def = susp[key];
    const ref = importedPackage(pkg, def?.Bumpstop);
    if (!ref) continue;
    const stop = decodeAsset(await paks.package(MOUNT + ref.replace(/^\/Game\//, '') + '.uasset'), schemas, 'Bumpstop');
    def.stop = { asset: ref.split('/').pop(), ...BUMPSTOP_DEFAULTS, ...stop };
  }
  return susp;
}

/**
 * cfg = { asset: the car's physics asset, 'DA_<Car>', wheelsSet: DT row, discs: [disc ids to size] }
 * The car names its two suspension assets itself (three cars use another car's).
 */
export async function loadCar(paks, schemas, cfg) {
  await paks.load();
  const carPath = paks.find(`/${cfg.asset}.uasset`);
  if (!carPath) throw new Error(`Not in the game files: ${cfg.asset}`);
  const carPkg = await paks.package(carPath);
  const car = decodeAsset(carPkg, schemas, 'CarData');
  const suspOf = async key => {
    const ref = importedPackage(carPkg, car.Suspensions[key]);
    if (!ref) throw new Error(`${cfg.asset}: no ${key} suspension asset`);
    const path = ref.replace(/^\/Game\//, '');
    return { ...await suspension(paks, schemas, path), asset: path.split('/').pop() };
  };
  const front = await suspOf('CustomFront');
  const rear = await suspOf('CustomRear');

  const [wheelsSets, wheels, tires, discs] = await Promise.all(
    ['WheelsSets', 'Wheels', 'Tires', 'Discs'].map(k => table(paks, schemas, k)));

  const tyreCache = new Map();
  const tyre = async soft => {
    if (!tyreCache.has(soft)) {
      const d = tyreData(await paks.package(assetPath(soft)), schemas);
      // vertical stiffness: the deflated carcass plus a gain per psi of pressure; its own damping
      tyreCache.set(soft, { width: d.Width, radius: d.Radius, mass: d.Mass,
        stiffnessDeflated: d.VerticalStiffnessDeflated, stiffnessPerPsi: d.pressure.PressureStiffnessGain ?? 0,
        damping: d.DamperRate0, pressureIdeal: d.pressure.PressureIdeal });
    }
    return tyreCache.get(soft);
  };
  const discCache = new Map();
  const disc = async id => {
    if (!discCache.has(id)) {
      const row = discs[id];
      if (!row) throw new Error(`Disc ${id} is not in DT_Discs`);
      const d = decodeAsset(await paks.package(assetPath(row.PhysicsData)), schemas, 'BrakeDiscAsset').DiscData;
      // a value equal to the class default is not stored; the part id spells the size: 271x20
      const named = discSize(id);
      discCache.set(id, { id, label: row.Name, diameter: d.Diameter ?? named?.diameter,
        thickness: d.Thickness ?? named?.thickness, effRadius: d.EffRadius });
    }
    return discCache.get(id);
  };

  const compounds = {};
  for (const [comp, set] of wheelsSets[cfg.wheelsSet].Wheels) {
    const axles = {};
    for (const axle of ['Front', 'Rear']) {
      const w = wheels[set[axle].Row];
      const t = tires[w.Tire.Row];
      const phys = (t.PhysicsData || []).find(([k]) => k.Row === comp.Row) ?? t.PhysicsData?.[0];
      const size = { ...await tyre(phys[1]) };
      // a value equal to the class default is not stored: fall back to the size code
      const coded = tyreSize(t.DimensionCode);
      if (!size.width && coded) size.width = coded.width;
      if (!size.radius && coded) size.radius = coded.radius;
      const rimInch = Number(/R(\d+)/.exec(t.DimensionCode || '')?.[1]) || null;
      axles[axle.toLowerCase()] = {
        tyre: { ...size, code: t.DimensionCode, model: t.ModelName, rimDiameter: rimInch ? rimInch * 0.0254 : null },
        disc: w.Disc?.Row ?? null,
      };
    }
    compounds[comp.Row] = axles;
  }
  const discSizes = {};
  for (const id of new Set([...(cfg.discs || []), ...Object.values(compounds).flatMap(c => [c.front.disc, c.rear.disc])])) {
    if (id) discSizes[id] = await disc(id);
  }

  const s = car.Suspensions;
  for (const hub of [s.HubFront, s.HubRear]) {
    hub.Damper = { FastThresholdBump: DAMPER_KNEE_DEFAULT, FastThresholdRebound: DAMPER_KNEE_DEFAULT, ...hub.Damper };
  }
  return {
    name: car.ScreenName,
    mass: car.MassKG,
    // what is in the tank at the start (litres) and its density (kg/l): the class defaults where
    // the car's data holds none (acr.exe 0x144f910c0: density 0.74, no fuel)
    fuel: { litres: car.FuelData?.Fuel ?? 0, density: car.FuelData?.FuelDensity ?? 0.74 },
    inertia: car.Inertia, // kg·m², in the suspension's axes: x pitch, y yaw, z roll
    wheelbase: s.Wheelbase,
    frontWeight: s.CgLocation,
    track: { front: s.TrackFront, rear: s.TrackRear },
    baseY: { front: s.BaseYFront, rear: s.BaseYRear },
    hub: { front: s.HubFront, rear: s.HubRear },
    // the anti-roll bars of the car's own data: what a car with no such setting runs
    arb: { front: car.ARBFront?.K ?? 0, rear: car.ARBRear?.K ?? 0 },
    suspension: { front, rear },
    compounds,
    discs: discSizes,
  };
}

/**
 * The stages a setup can be saved for, as the save file names them: one per DT_Tracks row (a
 * setup belongs to a stage, not to one of its variants), with the game's English name, and the
 * surfaces its variants run on, the one the game's setup screen starts from first. The location's
 * name is the text its DT_TracksLocations row names (Greece's key is TRACK_LOCATION_GRECE, so no
 * rule on the row's id finds it); the row id where the row has none.
 * -> [{ id, name, location, surfaces: ['Tarmac', ...] }], in the table's order.
 */
export async function loadStages(paks, schemas) {
  await paks.load();
  const [tracks, variants, locations] = await Promise.all(['Tracks', 'TracksVariants', 'TracksLocations']
    .map(k => table(paks, schemas, k)));
  const st = paks.find('/ContentTexts/ST_Track.uasset');
  const strings = st ? stringTable(await paks.package(st)) : {};
  const text = t => (t && typeof t === 'object' ? strings[t.key] : t) || null;
  return Object.entries(tracks).map(([id, t]) => {
    const vs = (t.Variants || []).map(v => variants[v.Row]).filter(Boolean);
    const surfaces = [];
    const add = s => { if (s && !surfaces.includes(s)) surfaces.push(s); };
    for (const v of vs) add(v.CarSetupDefaultSurfaceType?.Row);
    for (const v of vs) for (const [s] of v.SurfaceTypes || []) add(s?.Row);
    const loc = t.Location?.Row ?? null;
    return { id, name: text(t.Name) ?? id, location: text(locations[loc]?.Name) ?? loc, surfaces };
  });
}
