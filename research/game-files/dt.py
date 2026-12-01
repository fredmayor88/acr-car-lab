"""dt.py TABLE.uasset STRUCTNAME : decode a UDataTable's rows with the exe schemas."""
import sys, json, struct
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/car-catalog')
from acrpkg import Package
from udecode import Dec, BY_NAME
from unversioned import read_header
def rows(path, struct_name):
    d = open(path, 'rb').read(); p = Package(d); a, blob = p.export_bytes(0)
    pres, o = read_header(d, a)           # UDataTable's own properties (RowStruct ...)
    dec = Dec(d, p.names)
    for idx, zero in pres:                # skip them: one object ref each
        if not zero: o += 4
    o += 4                                # UObject trailer: no GUID
    n = struct.unpack_from("<i", d, o)[0]; o += 4
    out = {}
    for _ in range(n):
        i, num = struct.unpack_from('<II', d, o); o += 8
        key = p.names[i] + (f'_{num-1}' if num else '')
        v, o = dec.struct(BY_NAME[struct_name], o); out[key] = v
    return out, (o - a, len(blob))
if __name__ == '__main__':
    r, used = rows(sys.argv[1], sys.argv[2]); print(used, file=sys.stderr)
    keys = sys.argv[3:] or list(r)[:3]
    print(json.dumps({k: r[k] for k in keys if k in r}, indent=1, default=str))
