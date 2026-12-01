import sys, struct, math
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/car-catalog')
from acrpkg import Package
from unversioned import read_header
f = sys.argv[1]
d = open(f, 'rb').read(); p = Package(d)
a, blob = p.export_bytes(0); pres, o = read_header(d, a)
body = d[o:a+len(blob)]
print('body', len(body))
def ok(x): return x == 0 or (1e-4 < abs(x) < 1e6 and math.isfinite(x))
for k in range(len(body)-7):
    x = struct.unpack_from('<d', body, k)[0]
    if x != 0 and ok(x) and abs(x) > 1e-3: print(f'd@{k:4d} {x:.6g}')
print('--- f32 nice')
for k in range(len(body)-3):
    x = struct.unpack_from('<f', body, k)[0]
    if x != 0 and 1e-3 < abs(x) < 1e6 and abs(x*1000 - round(x*1000)) < 1e-3 : print(f'f@{k:4d} {x:.6g}')
