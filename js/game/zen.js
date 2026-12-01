// A cooked UE 5.5 package as IoStore stores it ("zen"): the name map and the export map.
// Ported from acr-setup-engineer's tools/car-catalog/zen.py and acrpkg.py.

const EXPORT_ENTRY = 72;

export function parsePackage(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = o => dv.getUint32(o, true);
  const i32 = o => dv.getInt32(o, true);
  const headerSize = u32(4);
  // bHasVersioning, HeaderSize, Name (8), PackageFlags, CookedHeaderSize, then seven offsets:
  // ImportedPublicExportHashes, ImportMap, ExportMap, ExportBundleEntries, DependencyBundleHeaders,
  // DependencyBundleEntries, ImportedPackageNames
  const importMapOff = i32(28), exportMapOff = i32(32), exportBundleEntriesOff = i32(36);
  const importedNamesOff = i32(48);
  // UE 5.5 added CellImportMapOffset / CellExportMapOffset: the name map starts at 60, not 52.
  const [names] = nameBatch(u8, dv, 60);
  const exports = [];
  for (let e = exportMapOff; e + EXPORT_ENTRY <= exportBundleEntriesOff; e += EXPORT_ENTRY) {
    const offset = Number(dv.getBigUint64(e, true));
    const size = Number(dv.getBigUint64(e + 8, true));
    exports.push({ offset: headerSize + offset, size, name: names[u32(e + 16)] });
  }
  const imports = [];
  for (let o = importMapOff; o + 8 <= exportMapOff; o += 8) imports.push(dv.getBigUint64(o, true));
  // the packages this one imports from, by name: a name batch, then one FName number each
  let importedPackages = [];
  if (importedNamesOff > 0 && importedNamesOff < headerSize) {
    const [bases, o] = nameBatch(u8, dv, importedNamesOff);
    importedPackages = bases.map((b, i) => {
      const n = dv.getUint32(o + 4 * i, true);
      return n ? `${b}_${n - 1}` : b;
    });
  }
  return { u8, dv, names, exports, imports, importedPackages };
}

/** An FNameBatch at `o` -> [names, offset after it]. */
function nameBatch(u8, dv, o) {
  const num = dv.getUint32(o, true);
  o += 8;
  const names = [];
  if (!num) return [names, o];
  o += 8 + 8 * num; // hash version, then one hash per name
  const hdrs = [];
  for (let i = 0; i < num; i++, o += 2) {
    const hi = u8[o], lo = u8[o + 1]; // big-endian: bit 15 = UTF-16, low 15 bits = length
    hdrs.push([(hi & 0x80) !== 0, ((hi & 0x7f) << 8) | lo]);
  }
  for (const [wide, len] of hdrs) {
    if (wide) {
      names.push(new TextDecoder('utf-16le').decode(u8.subarray(o, o + 2 * len)));
      o += 2 * len;
    } else {
      names.push(new TextDecoder('utf-8').decode(u8.subarray(o, o + len)));
      o += len;
    }
  }
  return [names, o];
}

/**
 * The package an object reference (an FPackageIndex, negative for imports) points into, e.g.
 * '/Game/Data/Vehicles/Common/Bumpstops/DA_Bumpstop_17'; null when it is not a package import.
 */
export function importedPackage(pkg, ref) {
  if (typeof ref !== 'number' || ref >= 0) return null;
  const v = pkg.imports[-ref - 1];
  if (v === undefined || (v >> 62n) !== 2n) return null; // 2: FPackageObjectIndex::PackageImport
  return pkg.importedPackages[Number((v >> 32n) & 0x3fffffffn)] ?? null;
}
