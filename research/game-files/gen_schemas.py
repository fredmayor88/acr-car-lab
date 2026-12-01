"""Write js/game/schemas.json: the property schemas the Setups tab decodes, from reflect.json.

    python gen_schemas.py <reflect.json> <out.json>

reflect.json comes from reflect.py run on the installed acr.exe. Each schema is the ordered list
of serialised properties (derived class first, then its parent), inners folded into containers.
"""
import json, sys, os
sys.argv_reflect = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(sys.argv[1]))
BY_NAME = {}
for a, o in R.items():
    if o['kind'] == 'struct' and o['name'] and o['name'] not in BY_NAME: BY_NAME[o['name']] = a

def schema(props):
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
        # a fixed-size array (ArrayDim > 1) is one property per element in the unversioned schema
        out.extend([p] * max(1, p.get('arraydim') or 1) if t != 'Bool' else [p])
    return out

NATIVE = {'Vector', 'Vector2D', 'Vector4', 'Rotator', 'Quat', 'LinearColor', 'Color', 'Guid',
          'IntPoint', 'Vector3f'}
ROOTS = {
    'CarData': R['0x149e4c150']['props'] + R['0x1497b1340']['props'],
    'CustomSuspension': R['0x1497a9fb0']['props'],
    'BrakeDiscAsset': R['0x1497b4750']['props'],
    'Bumpstop': R['0x1497be2c8']['props'],
    'TyreCompoundAsset': R['0x1497bbb50']['props'],
    'DBWheelsSet': None, 'DBWheel': None, 'DBTire': None, 'TyreData': None, 'DBDisc': None,
    'DBCaliper': None, 'DBPad': None, 'DBReferencesList': None,
    # the stages a setup can be saved for (the Setups tab's save dialog)
    'DBTrack': None, 'DBTrackVariant': None, 'DBTrackLocation': None,
}
out, todo = {}, list(ROOTS)
def slim(p):
    q = {'n': p['name'], 't': p['type']}
    if p.get('struct'): q['s'] = p['struct']
    for k in ('inner', 'key', 'value', 'under'):
        if k in p: q[k] = slim(p[k])
    return q
def structs_in(p):
    if p['t'] == 'Struct' and p.get('s') and p['s'] not in NATIVE: yield p['s']
    for k in ('inner', 'key', 'value'):
        if k in p: yield from structs_in(p[k])
# TyreModelData.CombinedData's struct is misnamed by reflect.py's lookup; it is four floats
# (decoding every tyre asset to its last byte confirms it)
SYNTHETIC = {'TyreCombinedData': [{'n': f'F{i}', 't': 'Float'} for i in range(4)]}
out.update(SYNTHETIC)
while todo:
    n = todo.pop()
    if n in out: continue
    props = ROOTS.get(n) or R[BY_NAME[n]]['props']
    out[n] = [slim(p) for p in schema(props)]
    if n == 'TyreModelData':
        out[n] = [dict(q, s='TyreCombinedData') if q['n'] == 'CombinedData' else q for q in out[n]]
    for p in out[n]:
        for s in structs_in(p):
            if s not in out: todo.append(s)
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'), sort_keys=True)
print(len(out), 'schemas', os.path.getsize(sys.argv[2]), 'bytes')
