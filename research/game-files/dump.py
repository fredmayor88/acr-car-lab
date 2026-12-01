import sys, struct
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/car-catalog')
from acrpkg import Package
from unversioned import read_header
for f in sys.argv[1:]:
    d = open(f, 'rb').read(); p = Package(d)
    print('=====', f.split('/')[-1], 'names:', p.names)
    for i, (so, ss, n) in enumerate(p.exports):
        a, blob = p.export_bytes(i)
        try:
            pres, o = read_header(d, a)
        except Exception as e:
            pres, o = None, a
        print(f'-- export {i} {n} size={ss} hdr_end={o-a} present={pres}')
        body = d[o:a+ss]
        fl = [struct.unpack_from('<f', body, k)[0] for k in range(0, len(body)-3, 4)]
        print('   f32:', ' '.join(f'{x:.4g}' for x in fl[:80]))
