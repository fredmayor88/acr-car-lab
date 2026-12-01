"""Cross-references in acr.exe: which code points at an address (RIP-relative), which function a
code address is in (from .pdata), and a disassembly of it (capstone).

  python xref.py refs 0x14977e108        # code that references this address
  python xref.py func 0x1412345678       # the function containing this address, disassembled
"""
import struct, sys
import numpy as np
from pe import PE

p = PE()
TEXT = next(s for s in p.secs if s[0] == '.text')
_, TVA, TVSZ, TRAW, TRSZ = TEXT
TBASE = p.base + TVA
text = np.frombuffer(p.d, dtype=np.uint8, count=min(TVSZ, TRSZ), offset=TRAW)


def refs(target, chunk=1 << 24):
    """Code offsets whose 4 bytes are a RIP-relative displacement to `target` (disp ends the
    instruction, the usual case for lea/mov/call)."""
    out = []
    n = len(text)
    for start in range(0, n - 4, chunk):
        end = min(n - 4, start + chunk)
        b = text[start:end + 4].astype(np.int64)
        disp = b[0:-4] | (b[1:-3] << 8) | (b[2:-2] << 16) | (b[3:-1] << 24)
        disp = np.where(disp >= 1 << 31, disp - (1 << 32), disp)
        idx = np.arange(start, end, dtype=np.int64)
        hit = np.nonzero(TBASE + idx + 4 + disp == target)[0]
        out.extend((start + hit).tolist())
    return [TBASE + o for o in out]


def _pdata():
    sec = next(s for s in p.secs if s[0] == '.pdata')
    raw = np.frombuffer(p.d, dtype=np.uint32, count=sec[2] // 4, offset=sec[3]).reshape(-1, 3)
    return raw[raw[:, 0] != 0]


PDATA = None


def func_of(va):
    """(start, end) of the function containing `va`, from the exception table."""
    global PDATA
    if PDATA is None: PDATA = _pdata()
    rva = va - p.base
    i = np.searchsorted(PDATA[:, 0], rva, side='right') - 1
    if i < 0: return None
    b, e, _ = PDATA[i]
    if not (b <= rva < e): return None
    # follow chained unwind info back to the primary entry is not needed for a listing
    return p.base + int(b), p.base + int(e)


def disasm(start, end, mark=()):
    from capstone import Cs, CS_ARCH_X86, CS_MODE_64
    md = Cs(CS_ARCH_X86, CS_MODE_64)
    off = p.va2off(start)
    code = bytes(p.d[off:off + (end - start)])
    lines = []
    for ins in md.disasm(code, start):
        note = ''
        if 'rip' in ins.op_str:
            # resolve rip-relative targets and show strings
            import re
            m = re.search(r'\[rip ([+-]) (0x[0-9a-f]+)\]', ins.op_str)
            if m:
                t = ins.address + ins.size + (int(m.group(2), 16) * (1 if m.group(1) == '+' else -1))
                s = p.cstr(t, 60)
                note = f'  ; {hex(t)}' + (f' "{s}"' if s and len(s) > 2 else '')
        star = '>>' if any(ins.address <= m < ins.address + ins.size for m in mark) else '  '
        lines.append(f'{star} {ins.address:x}: {ins.mnemonic:8} {ins.op_str}{note}')
    return lines


if __name__ == '__main__':
    cmd, a = sys.argv[1], int(sys.argv[2], 16)
    if cmd == 'refs':
        for r in refs(a):
            f = func_of(r)
            print(hex(r), 'in', f and (hex(f[0]), hex(f[1])))
    elif cmd == 'func':
        f = func_of(a)
        print('function', f and (hex(f[0]), hex(f[1])))
        lim = int(sys.argv[3]) if len(sys.argv) > 3 else 400
        print('\n'.join(disasm(*f, mark=[a])[:lim]))
