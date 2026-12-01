import struct, mmap
EXE = "C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Binaries/Win64/acr.exe"
class PE:
    def __init__(self, path=EXE):
        self.f = open(path, 'rb'); self.d = mmap.mmap(self.f.fileno(), 0, access=mmap.ACCESS_READ)
        d = self.d; e = struct.unpack_from('<I', d, 0x3c)[0]
        nsec = struct.unpack_from('<H', d, e + 6)[0]; optsz = struct.unpack_from('<H', d, e + 20)[0]
        opt = e + 24; self.base = struct.unpack_from('<Q', d, opt + 24)[0]
        self.secs = []
        for i in range(nsec):
            o = opt + optsz + 40 * i
            name = d[o:o+8].rstrip(b'\0').decode(); vsz, va, rsz, raw = struct.unpack_from('<IIII', d, o + 8)
            self.secs.append((name, va, vsz, raw, rsz))
    def off2va(self, off):
        for n, va, vsz, raw, rsz in self.secs:
            if raw <= off < raw + rsz: return self.base + va + off - raw
    def va2off(self, v):
        r = v - self.base
        for n, va, vsz, raw, rsz in self.secs:
            if va <= r < va + rsz: return raw + r - va
    def q(self, v): o = self.va2off(v); return None if o is None else struct.unpack_from('<Q', self.d, o)[0]
    def cstr(self, v, n=128):
        o = self.va2off(v)
        if o is None: return None
        e = self.d.find(b'\0', o, o + n); s = self.d[o:e]
        try: return s.decode('ascii')
        except: return None
    def find_all(self, pat):
        out, i = [], self.d.find(pat)
        while i != -1: out.append(i); i = self.d.find(pat, i + 1)
        return out
if __name__ == '__main__':
    p = PE(); print(hex(p.base)); [print(s[0], hex(s[1]), hex(s[2]), hex(s[3]), hex(s[4])) for s in p.secs]
    for off in p.find_all(b'\0AdjusterRing\0'):
        va = p.off2va(off + 1); print('str', hex(va))
        refs = p.find_all(struct.pack('<Q', va)); print(' refs', [hex(p.off2va(r)) for r in refs])
