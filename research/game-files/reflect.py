"""Dump UE5 codegen reflection (struct/class property lists) out of acr.exe.
Output: reflect.json {owner_addr: {name, kind, size, props:[{name,type,offset,sub}]}}"""
import struct, json, re
import numpy as np
from pe import PE
p = PE()
sec = {n: (va, vsz, raw, rsz) for n, va, vsz, raw, rsz in p.secs}
def view(n):
    va, vsz, raw, rsz = sec[n]
    return p.base + va, np.frombuffer(p.d, dtype='<u8', count=rsz // 8, offset=raw)
RD0, rd = view('.rdata'); DA0, da = view('.data')
RD1 = RD0 + 8 * len(rd)
TYPES = {0:'Byte',1:'Int8',2:'Int16',3:'Int',4:'Int64',5:'UInt16',6:'UInt32',7:'UInt64',8:'UnsizedInt',9:'UnsizedUInt',
 0xA:'Float',0xB:'Double',0xC:'Bool',0xD:'SoftClass',0xE:'WeakObject',0xF:'LazyObject',0x10:'SoftObject',0x11:'Class',
 0x12:'Object',0x13:'Interface',0x14:'Name',0x15:'Str',0x16:'Array',0x17:'Map',0x18:'Set',0x19:'Struct',0x1A:'Delegate',
 0x1B:'InlineMulticastDelegate',0x1C:'SparseMulticastDelegate',0x1D:'Text',0x1E:'Enum',0x1F:'FieldPath',0x20:'LWCReal',0x21:'Optional'}
IDENT = re.compile(r'^[A-Za-z_][A-Za-z0-9_]{0,80}$')
_cs = {}
def ident(v):
    if v in _cs: return _cs[v]
    s = p.cstr(v, 90) if RD0 <= v < RD1 else None
    r = s if s and IDENT.match(s) else None
    _cs[v] = r; return r
def q(v): return p.q(v)
def u32(v): return struct.unpack_from('<I', p.d, p.va2off(v))[0]
def u16(v): return struct.unpack_from('<H', p.d, p.va2off(v))[0]
def is_record(v):
    if not (RD0 <= v < RD1 - 0x40) or v % 8: return False
    n = ident(q(v))
    if not n: return False
    rep = q(v + 8)
    if rep and not (RD0 <= rep < RD1): return False
    g = u32(v + 0x18)
    return (g & 0x3f) in TYPES and (g & ~0x7f) == 0 and (u32(v + 0x1c) & ~0xfff) == 0
# candidate pointers inside .rdata/.data that point into .rdata
inr = lambda a: (a >= RD0) & (a < RD1) & (a % 8 == 0)
recs = {}
def scan_arrays(base, arr):
    out = []
    idx = np.nonzero(inr(arr))[0]
    run = []
    prev = -2
    for i in idx:
        v = int(arr[i])
        if v in recs: ok = recs[v]
        else: ok = recs[v] = is_record(v)
        if ok:
            if i != prev + 1 and run: out.append(run); run = []
            run.append((base + 8 * int(i), v)); prev = i
        else:
            if run: out.append(run); run = []
            prev = -2
    if run: out.append(run)
    return out
arrays = scan_arrays(RD0, rd) + scan_arrays(DA0, da)
arrays = [a for a in arrays if a]
print('arrays', len(arrays))
# owners: FStructParams {Outer, Super, StructOps, Name, PropArray, u16 NumProps, u16 SizeOf, u16 Align ...}
# FClassParams {Noregister, ConfigName, CppClassInfo, DepArr, FuncArr, PropArray, IfaceArr, u32 NumDep,NumFunc,NumProps,NumIface ...}
arr_at = {a[0][0]: a for a in arrays}
owners = {}
idx = np.nonzero(np.isin(da, np.array(list(arr_at), dtype='<u8')))[0]
for i in idx:
    va = DA0 + 8 * int(i); A = int(da[i]); n = len(arr_at[A])
    name = ident(q(va - 8))
    if name and u16(va + 8) in (n,) :
        owners[A] = dict(kind='struct', name=name, size=u16(va + 10), params=va - 0x20, super=q(va - 0x18))
    else:
        # class params: PropArray at +0x28; counts after 7 pointers
        cnt = u32(va + 0x10 + 8 + 8)  # guess
        owners.setdefault(A, dict(kind='class?', name=None, params=va - 0x28))
def decode(v):
    g = u32(v + 0x18) & 0x3f; t = TYPES[g]
    d = dict(name=ident(q(v)), type=t, flags=q(v + 0x10))
    if t == 'Bool':
        d['offset'] = None
    else:
        d['offset'] = struct.unpack_from('<I', p.d, p.va2off(v + 0x32))[0] & 0xffffff
        d['arraydim'] = u16(v + 0x30)
        if t in ('Struct', 'Object', 'Class', 'SoftObject', 'SoftClass', 'WeakObject', 'Interface', 'Enum', 'Byte', 'LazyObject'):
            d['func'] = q(v + 0x38)
    return d
# struct name from ScriptStructFunc: rip-relative lea to a known FStructParams
params_name = {o['params']: o['name'] for o in owners.values() if o['kind'] == 'struct'}
def func_target_name(f):
    if not f: return None
    o = p.va2off(f)
    if o is None: return None
    code = p.d[o:o + 104]
    for m in re.finditer(rb'\x48\x8d[\x05\x0d\x15\x1d\x35\x3d]|\x4c\x8d[\x05\x0d\x15\x1d\x35\x3d]', code):
        k = m.start()
        if k + 7 > len(code): break
        disp = struct.unpack_from('<i', code, k + 3)[0]
        tgt = f + k + 7 + disp
        if tgt in params_name: return params_name[tgt]
    return None
out = {}
for A, run in arr_at.items():
    o = owners.get(A, dict(kind='unowned', name=None))
    props = [decode(v) for _, v in run]
    for pr in props:
        if pr.get('type') == 'Struct': pr['struct'] = func_target_name(pr.get('func'))
        pr.pop('func', None)
    out[hex(A)] = dict(kind=o['kind'], name=o['name'], size=o.get('size'), props=props)
json.dump(out, open('reflect.json', 'w'), indent=0)
print('owned structs', sum(1 for v in out.values() if v['kind'] == 'struct'))
