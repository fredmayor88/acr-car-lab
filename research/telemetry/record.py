"""Record the game's live data for the checks in ../game-assumptions.md.

    python record.py <output folder> [minutes, default 40]

Start it, then start the game and drive. It opens the game's shared memory (it never creates
it) and writes two files:
  packets.bin  one record per new physics packet: int64 microseconds, then the 800 bytes of the
               physics page. This is the companion app's own record format.
  pages.bin    every 100 ms: float64 seconds, float64 unix time, physics 800 bytes, graphics
               1400 bytes, static 200 bytes (the static page holds the player's name from byte
               200 on, which is why only 200 bytes are read).
It stops after the given minutes, or when a file named `stop` appears in the output folder.
"""
import ctypes, os, struct, sys, time
from ctypes import wintypes

k32 = ctypes.WinDLL('kernel32', use_last_error=True)
k32.OpenFileMappingW.restype = wintypes.HANDLE
k32.OpenFileMappingW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
k32.MapViewOfFile.restype = ctypes.c_void_p
k32.MapViewOfFile.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_size_t]
FILE_MAP_READ = 4


def view(name):
    h = k32.OpenFileMappingW(FILE_MAP_READ, False, 'Local' + chr(92) + name)
    return k32.MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0) if h else None


def main():
    out = sys.argv[1]
    limit = 60 * float(sys.argv[2]) if len(sys.argv) > 2 else 2400
    os.makedirs(out, exist_ok=True)
    stop = os.path.join(out, 'stop')
    t0 = time.perf_counter()
    print('waiting for the game')
    while True:
        P, G, S = view('acpmf_physics'), view('acpmf_graphics'), view('acpmf_static')
        if P and G and S:
            break
        if os.path.exists(stop) or time.perf_counter() - t0 > limit:
            return print('stopped before the game appeared')
        time.sleep(1)
    print('memory found')
    last, n, next_page, next_say = None, 0, 0.0, 0.0
    with open(os.path.join(out, 'packets.bin'), 'wb') as packets, open(os.path.join(out, 'pages.bin'), 'wb') as pages:
        while True:
            now = time.perf_counter() - t0
            buf = ctypes.string_at(P, 800)
            if buf[:4] != last:
                last = buf[:4]
                packets.write(struct.pack('<q', round(now * 1e6)) + buf)
                n += 1
            if now >= next_page:
                next_page = now + 0.1
                pages.write(struct.pack('<dd', now, time.time()) + buf + ctypes.string_at(G, 1400) + ctypes.string_at(S, 200))
                if now >= next_say:
                    next_say = now + 10
                    packets.flush(); pages.flush()
                    print('%s packets %d, packetId %d, speed %.0f km/h' % (time.strftime('%H:%M:%S'), n,
                          struct.unpack_from('<i', buf, 0)[0], struct.unpack_from('<f', buf, 28)[0]), flush=True)
                    if os.path.exists(stop) or now > limit:
                        break
            time.sleep(0.0005)
    print('done: %d packets' % n)


if __name__ == '__main__':
    main()
