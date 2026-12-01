// Decode UE5 "unversioned" property data: the files hold no property names, only which
// properties of the class schema are present. The schemas (js/game/schemas.json) were read out of
// the game's own executable: research/game-files/reflect.py and gen_schemas.py.
//
// A property equal to its default is not written at all, so a missing key means "the class
// default", not zero.

/** FUnversionedHeader -> { present: [[schemaIndex, isZero]], o } */
export function readHeader(dv, o) {
  const frags = [];
  for (;;) {
    const v = dv.getUint16(o, true);
    o += 2;
    frags.push([v & 0x7f, (v & 0x80) !== 0, v >> 9]);
    if (v & 0x100) break;
  }
  const zeroBits = frags.reduce((s, [, hz, n]) => s + (hz ? n : 0), 0);
  let mask = 0n;
  if (zeroBits) {
    const nbytes = zeroBits <= 8 ? 1 : zeroBits <= 16 ? 2 : Math.ceil(zeroBits / 32) * 4;
    for (let i = 0; i < nbytes; i++) mask |= BigInt(dv.getUint8(o + i)) << BigInt(8 * i);
    o += nbytes;
  }
  const present = [];
  let zi = 0, schema = 0;
  for (const [skip, hz, num] of frags) {
    schema += skip;
    for (let k = 0; k < num; k++, schema++) {
      let zero = false;
      if (hz) zero = ((mask >> BigInt(zi++)) & 1n) === 1n;
      present.push([schema, zero]);
    }
  }
  return { present, o };
}

const NATIVE = {
  Vector: ['f64', 3], Vector2D: ['f64', 2], Vector4: ['f64', 4], Rotator: ['f64', 3],
  Quat: ['f64', 4], LinearColor: ['f32', 4], Color: ['u8', 4], Guid: ['u32', 4],
  IntPoint: ['i32', 2], Vector3f: ['f32', 3],
};
const SIZE = { f64: 8, f32: 4, u8: 1, u32: 4, i32: 4 };
const ENUM_SIZE = { Int: 4, Byte: 1, UInt8: 1, Int8: 1, UInt32: 4, Int64: 8, UInt16: 2, Int16: 2 };

export class Decoder {
  constructor(pkg, schemas) {
    this.u8 = pkg.u8;
    this.dv = pkg.dv;
    this.names = pkg.names;
    this.schemas = schemas;
  }

  name(o) {
    const i = this.dv.getUint32(o, true), num = this.dv.getUint32(o + 4, true);
    const base = this.names[i] ?? `#${i}`;
    return num ? `${base}_${num - 1}` : base;
  }

  fstr(o) {
    const n = this.dv.getInt32(o, true);
    o += 4;
    if (n === 0) return ['', o];
    if (n > 0) return [new TextDecoder('utf-8').decode(this.u8.subarray(o, o + n - 1)), o + n];
    const m = -n;
    return [new TextDecoder('utf-16le').decode(this.u8.subarray(o, o + 2 * m - 2)), o + 2 * m];
  }

  native(kind, count, o) {
    const out = [];
    for (let i = 0; i < count; i++, o += SIZE[kind]) {
      out.push(kind === 'f64' ? this.dv.getFloat64(o, true) : kind === 'f32' ? this.dv.getFloat32(o, true)
        : kind === 'u8' ? this.dv.getUint8(o) : kind === 'u32' ? this.dv.getUint32(o, true)
          : this.dv.getInt32(o, true));
    }
    return [out, o];
  }

  value(p, o) {
    const dv = this.dv;
    switch (p.t) {
      case 'Str': return this.fstr(o);
      case 'Name': return [this.name(o), o + 8];
      case 'Float': return [dv.getFloat32(o, true), o + 4];
      case 'Double': case 'LWCReal': return [dv.getFloat64(o, true), o + 8];
      case 'Int': return [dv.getInt32(o, true), o + 4];
      case 'UInt32': return [dv.getUint32(o, true), o + 4];
      case 'Int64': return [Number(dv.getBigInt64(o, true)), o + 8];
      case 'UInt64': return [Number(dv.getBigUint64(o, true)), o + 8];
      case 'Int16': return [dv.getInt16(o, true), o + 2];
      case 'UInt16': return [dv.getUint16(o, true), o + 2];
      case 'Int8': return [dv.getInt8(o), o + 1];
      case 'Byte': return [dv.getUint8(o), o + 1];
      case 'Bool': return [dv.getUint8(o) !== 0, o + 1];
      case 'Object': case 'Class': case 'Interface': case 'WeakObject': case 'LazyObject':
        return [dv.getInt32(o, true), o + 4];
      case 'Enum': {
        const n = ENUM_SIZE[p.under?.t] ?? 1;
        let v = 0;
        for (let i = n - 1; i >= 0; i--) v = v * 256 + dv.getUint8(o + i);
        return [v, o + n];
      }
      case 'SoftObject': case 'SoftClass': {
        const pkgName = this.name(o), asset = this.name(o + 8);
        const [sub, o2] = this.fstr(o + 16);
        return [`${pkgName}.${asset}${sub ? ':' + sub : ''}`, o2];
      }
      case 'Text': {
        const hist = dv.getInt8(o + 4);
        o += 5;
        if (hist === -1) {
          const has = dv.getInt32(o, true);
          o += 4;
          return has ? this.fstr(o) : ['', o];
        }
        if (hist === 0) {
          [, o] = this.fstr(o);
          [, o] = this.fstr(o);
          return this.fstr(o);
        }
        if (hist === 11) { // string table entry: table FName + key
          const table = this.name(o);
          const [key, o2] = this.fstr(o + 8);
          return [{ stringTable: table, key }, o2];
        }
        throw new Error(`text history ${hist}`);
      }
      case 'Struct': {
        if (NATIVE[p.s]) return this.native(...NATIVE[p.s], o);
        return this.struct(p.s, o);
      }
      case 'Array': case 'Set': {
        if (p.t === 'Set') o += 4; // elements to remove
        const n = dv.getInt32(o, true);
        o += 4;
        const out = [];
        for (let i = 0; i < n; i++) {
          let v;
          [v, o] = this.value(p.inner, o);
          out.push(v);
        }
        return [out, o];
      }
      case 'Map': {
        o += 4; // elements to remove
        const n = dv.getInt32(o, true);
        o += 4;
        const out = [];
        for (let i = 0; i < n; i++) {
          let k, v;
          [k, o] = this.value(p.key, o);
          [v, o] = this.value(p.value, o);
          out.push([k, v]);
        }
        return [out, o];
      }
      case 'Optional': { // TOptional: a bool (4 bytes, as FArchive writes one), then the value if set
        const set = dv.getUint32(o, true);
        o += 4;
        return set ? this.value(p.inner, o) : [null, o];
      }
      default: throw new Error(`property type ${p.t} not supported (${p.n})`);
    }
  }

  /** Decode one struct (or class body) by schema name. -> [object, offset after it] */
  struct(name, o) {
    const props = this.schemas[name];
    if (!props) throw new Error(`no schema for ${name}`);
    const h = readHeader(this.dv, o);
    o = h.o;
    const out = {};
    for (const [idx, zero] of h.present) {
      const p = props[idx];
      if (!p) throw new Error(`${name}: property ${idx} not in the schema`);
      if (zero) {
        out[p.n] = 0;
        continue;
      }
      let v;
      [v, o] = this.value(p, o);
      out[p.n] = v;
    }
    return [out, o];
  }
}

/** A UStringTable's entries: { key: source text } (the game's own, English, text). After the
 *  (empty) property header and the UObject trailer: the namespace, then count x (key, text). */
export function stringTable(pkg) {
  const dec = new Decoder(pkg, {});
  const ex = pkg.exports[0];
  let o = readHeader(pkg.dv, ex.offset).o + 4;
  [, o] = dec.fstr(o); // namespace
  const n = pkg.dv.getInt32(o, true);
  o += 4;
  const out = {};
  for (let i = 0; i < n; i++) {
    let key, text;
    [key, o] = dec.fstr(o);
    [text, o] = dec.fstr(o);
    out[key] = text;
  }
  return out;
}

/** A UDataTable's rows: { rowName: object }. */
export function dataTableRows(pkg, schemas, rowStruct) {
  const dec = new Decoder(pkg, schemas);
  const ex = pkg.exports[0];
  const h = readHeader(pkg.dv, ex.offset);
  let o = h.o;
  for (const [, zero] of h.present) if (!zero) o += 4; // RowStruct: one object reference
  o += 4; // UObject trailer: no GUID
  const n = pkg.dv.getInt32(o, true);
  o += 4;
  const rows = {};
  for (let i = 0; i < n; i++) {
    const key = dec.name(o);
    o += 8;
    let v;
    [v, o] = dec.struct(rowStruct, o);
    rows[key] = v;
  }
  if (o !== ex.offset + ex.size) throw new Error(`${ex.name}: decoded ${o - ex.offset} of ${ex.size} bytes`);
  return rows;
}

/** The main export of a data asset decoded with `schema`; throws unless every byte is read
 *  (bar the 4-byte trailer every export ends with). */
export function decodeAsset(pkg, schemas, schema) {
  const ex = pkg.exports[0];
  const [v, o] = new Decoder(pkg, schemas).struct(schema, ex.offset);
  if (o !== ex.offset + ex.size - 4) throw new Error(`${ex.name}: decoded ${o - ex.offset} of ${ex.size} bytes`);
  return v;
}
