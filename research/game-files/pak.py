"""Classic UE pak (v11) reader: index, full directory, encoded entries; extraction via ooz_unpack.mjs."""
import struct, os, json, subprocess, sys
PAKS = "C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks"
def fstr(d, o):
    n = struct.unpack_from('<i', d, o)[0]; o += 4
    if n == 0: return '', o
    if n > 0: return d[o:o+n-1].decode('utf-8', 'replace'), o + n
    n = -n; return d[o:o+2*n-2].decode('utf-16-le', 'replace'), o + 2*n
class Pak:
    def __init__(self, path):
        self.path = path; f = open(path, 'rb'); f.seek(0, 2); size = f.tell()
        FOOT = 16 + 1 + 4 + 4 + 8 + 8 + 20 + 32 * 5
        f.seek(size - FOOT); ft = f.read(FOOT)
        enc = ft[16]; magic, ver, ioff, isz = struct.unpack_from('<IIQQ', ft, 17)
        assert magic == 0x5A6F12E1, hex(magic)
        self.version = ver; self.methods = [ft[61 + 32*i:61 + 32*i + 32].rstrip(b'\0').decode() for i in range(5)]
        assert not enc, 'encrypted index'
        f.seek(ioff); idx = f.read(isz)
        mount, o = fstr(idx, 0); self.mount = mount
        n, seed = struct.unpack_from('<IQ', idx, o); o += 12
        hasph = struct.unpack_from('<I', idx, o)[0]; o += 4
        if hasph: o += 8 + 8 + 20
        hasfd = struct.unpack_from('<I', idx, o)[0]; o += 4
        fdo, fds = struct.unpack_from('<QQ', idx, o); o += 8 + 8 + 20
        esz = struct.unpack_from('<I', idx, o)[0]; o += 4
        self.enc = idx[o:o+esz]
        f.seek(fdo); fd = f.read(fds)
        self.files = {}
        nd = struct.unpack_from('<I', fd, 0)[0]; p = 4
        for _ in range(nd):
            dn, p = fstr(fd, p); nf = struct.unpack_from('<I', fd, p)[0]; p += 4
            for _ in range(nf):
                fn, p = fstr(fd, p); loc = struct.unpack_from('<i', fd, p)[0]; p += 4
                self.files[mount + dn + fn] = loc
    def entry(self, loc):
        d, o = self.enc, loc
        v = struct.unpack_from('<I', d, o)[0]; o += 4
        bs = (v & 0x3f) << 11
        if (v & 0x3f) == 0x3f: bs = struct.unpack_from('<I', d, o)[0]; o += 4
        nb = (v >> 6) & 0xffff; encd = (v >> 22) & 1; meth = (v >> 23) & 0x3f
        def rd(safe):
            nonlocal o
            if safe: x = struct.unpack_from('<I', d, o)[0]; o += 4
            else: x = struct.unpack_from('<Q', d, o)[0]; o += 8
            return x
        off = rd(v & (1 << 31)); usz = rd(v & (1 << 30)); sz = rd(v & (1 << 29)) if meth else usz
        hdr = 8 + 8 + 8 + 4 + 20 + (4 + 16 * nb if meth else 0) + 1 + 4
        blocks = []
        if meth:
            start = off + hdr
            if nb == 1 and not encd: sizes = [sz]
            else:
                sizes = list(struct.unpack_from(f'<{nb}I', d, o)); o += 4 * nb
            for i, s in enumerate(sizes):
                u = min(bs, usz - i * bs); blocks.append([start, s, u, meth]); start += s
        else:
            blocks.append([off + hdr, usz, usz, 0])
        return dict(offset=off, usize=usz, size=sz, method=meth, blocks=blocks, encrypted=encd)
    def extract(self, names, outdir):
        os.makedirs(outdir, exist_ok=True); jobs = []
        for n in names:
            e = self.entry(self.files[n])
            out = os.path.join(outdir, n.replace('../../../', '').replace('/', '__'))
            jobs.append(dict(cas=self.path, blocks=e['blocks'], start=0, len=e['usize'], out=out))
        jf = os.path.join(outdir, '_pakjobs.json'); json.dump(jobs, open(jf, 'w'))
        subprocess.run(['node', 'C:/Users/fred/w/acr-setup-engineer/tools/torque-curves/ooz_unpack.mjs', jf], check=True)
        return [j['out'] for j in jobs]
if __name__ == '__main__':
    import glob, collections
    allf = {}
    for pk in sorted(glob.glob(PAKS + '/*.pak')):
        try:
            p = Pak(pk)
            for f in p.files: allf[f] = os.path.basename(pk)
        except Exception as e: print('skip', pk, e)
    json.dump(allf, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pakindex.json'), 'w'))
    ext = collections.Counter(os.path.splitext(f)[1] for f in allf)
    print(len(allf), ext.most_common(20))
