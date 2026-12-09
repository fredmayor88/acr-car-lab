"""Decode UE5 unversioned property data using schemas dumped from acr.exe (reflect.json)."""
import json, struct, os, sys
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/car-catalog')
from unversioned import read_header
HERE = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(os.path.join(HERE, 'reflect.json')))
BY_NAME = {}
for a, o in R.items():
    if o['kind'] == 'struct' and o['name'] and o['name'] not in BY_NAME: BY_NAME[o['name']] = a

def schema(props):
    """Top-level properties with inners folded into their containers."""
    out = []
    for p in props:
        t = p['type']
        if t in ('Array', 'Set', 'Optional'):
            p = dict(p, inner=out.pop())
        elif t == 'Map':
            x = out.pop(); y = out.pop()
            k, v = (x, y) if x['name'].endswith('_Key') else (y, x)
            p = dict(p, key=k, value=v)
        elif t == 'Enum' and out and out[-1]['name'] == 'UnderlyingType':
            p = dict(p, under=out.pop())
        out.append(p)
    return out

NATIVE = {'Vector': ('<3d', 24), 'Vector2D': ('<2d', 16), 'Vector4': ('<4d', 32), 'Rotator': ('<3d', 24),
          'Quat': ('<4d', 32), 'LinearColor': ('<4f', 16), 'Color': ('<4B', 4), 'Guid': ('<4I', 16),
          'IntPoint': ('<2i', 8), 'Vector3f': ('<3f', 12)}
SCALAR = {'Float': ('<f', 4), 'Double': ('<d', 8), 'LWCReal': ('<d', 8), 'Int': ('<i', 4), 'UInt32': ('<I', 4),
          'Int64': ('<q', 8), 'UInt64': ('<Q', 8), 'Int16': ('<h', 2), 'UInt16': ('<H', 2), 'Int8': ('<b', 1),
          'Byte': ('<B', 1), 'Bool': ('<?', 1), 'Name': ('<II', 8), 'Object': ('<i', 4), 'Class': ('<i', 4),
          'Interface': ('<i', 4), 'WeakObject': ('<i', 4), 'LazyObject': ('<i', 4)}
ENUM_SIZE = {'Int': 4, 'Byte': 1, 'UInt8': 1, 'Int8': 1, 'UInt32': 4, 'Int64': 8, 'UInt16': 2, 'Int16': 2}

class Dec:
    def __init__(self, d, names=None):
        self.d = d; self.names = names or []
    def fstr(self, o):
        n = struct.unpack_from('<i', self.d, o)[0]; o += 4
        if n == 0: return '', o
        if n > 0: return self.d[o:o + n - 1].decode('utf-8', 'replace'), o + n
        n = -n; return self.d[o:o + 2 * n - 2].decode('utf-16-le', 'replace'), o + 2 * n
    def value(self, p, o):
        t = p['type']
        if t in ('Str',): return self.fstr(o)
        if t == 'Text':
            flags = struct.unpack_from('<I', self.d, o)[0]; hist = struct.unpack_from('<b', self.d, o + 4)[0]; o += 5
            if hist == -1:
                has = self.d[o]; o += 4
                if has: s, o = self.fstr(o); return s, o
                return '', o
            if hist == 0:
                ns, o = self.fstr(o); k, o = self.fstr(o); s, o = self.fstr(o); return s, o
            if hist == 11:                    # string table entry: table FName + key FString
                i, num = struct.unpack_from('<II', self.d, o); o += 8
                k, o = self.fstr(o)
                return {'stringTable': self.names[i] if i < len(self.names) else f'#{i}', 'key': k}, o
            raise ValueError(f'text history {hist}')
        if t == 'Enum':
            n = ENUM_SIZE.get(p.get('under', {}).get('type', 'Byte'), 1)
            return int.from_bytes(self.d[o:o + n], 'little', signed=True), o + n
        if t == 'Name':
            i, num = struct.unpack_from('<II', self.d, o)
            return (self.names[i] if i < len(self.names) else f'#{i}') + (f'_{num-1}' if num else ''), o + 8
        if t in SCALAR:
            f, n = SCALAR[t]; v = struct.unpack_from(f, self.d, o)[0]; return v, o + n
        if t in ('SoftObject', 'SoftClass'):
            # FSoftObjectPath: FTopLevelAssetPath (2 FName) + FString subpath
            a = struct.unpack_from('<IIII', self.d, o); o += 16; sub, o = self.fstr(o)
            nm = lambda i: self.names[i] if i < len(self.names) else f'#{i}'
            return f'{nm(a[0])}.{nm(a[2])}' + (f':{sub}' if sub else ''), o
        if t == 'Struct':
            sn = p.get('struct')
            if sn in NATIVE:
                f, n = NATIVE[sn]; return list(struct.unpack_from(f, self.d, o)), o + n
            if sn not in BY_NAME: raise KeyError(f'struct schema {sn} unknown (prop {p["name"]})')
            return self.struct(BY_NAME[sn], o)
        if t in ('Array', 'Set'):
            if t == 'Set':
                rm = struct.unpack_from('<i', self.d, o)[0]; o += 4
            n = struct.unpack_from('<i', self.d, o)[0]; o += 4
            out = []
            for _ in range(n):
                v, o = self.value(p['inner'], o); out.append(v)
            return out, o
        if t == 'Map':
            rm = struct.unpack_from('<i', self.d, o)[0]; o += 4
            n = struct.unpack_from('<i', self.d, o)[0]; o += 4
            # an enum inside a map is written as its name (an FName), not as its number
            # (DT_Cars' CarPerspectiveTextureMap: an enum key, 8 bytes)
            named = lambda q: dict(q, type='Name') if q['type'] == 'Enum' else q
            out = []
            for _ in range(n):
                k, o = self.value(named(p['key']), o); v, o = self.value(named(p['value']), o); out.append((k, v))
            return out, o
        raise NotImplementedError(t)
    def struct(self, addr, o):
        props = schema(R[addr]['props'])
        pres, o = read_header(self.d, o)
        out = {}
        for idx, zero in pres:
            p = props[idx]
            if zero: out[p['name']] = 0; continue
            v, o = self.value(p, o); out[p['name']] = v
        return out, o
