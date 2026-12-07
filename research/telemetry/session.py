"""What the game sent during a recorded session: the checks of "The shared memory" in
../game-assumptions.md.

    python session.py <folder with packets.bin and pages.bin>

Needs numpy. Prints the runs of live and empty packets (rate, packet numbers, what happens across
each empty run), the packets with only a few bytes filled, and when the static and graphics pages
change. Compare with the expected lines in game-assumptions.md.
"""
import os, sys, time
import numpy as np

folder = sys.argv[1]
a = np.fromfile(os.path.join(folder, 'packets.bin'), dtype=np.uint8).reshape(-1, 808)
t = np.ascontiguousarray(a[:, :8]).view('<i8').ravel() / 1e6
raw = np.ascontiguousarray(a[:, 8:])
i32 = lambda off: raw[:, off:off + 4].copy().view('<i4').ravel()
f32 = lambda off, n=1: raw[:, off:off + 4 * n].copy().view('<f4').reshape(-1, n)
pid, speed = i32(0), f32(28).ravel()
pos = f32(420, 12).reshape(-1, 4, 3).mean(axis=1)
filled = (raw[:, 4:] != 0).sum(axis=1)
empty = filled == 0
print('%d packets over %.1f s; empty (every byte after the packet number zero): %d' % (len(t), t[-1] - t[0], empty.sum()))
print('filled bytes in the live packets: least %d, median %d (expected: never under about 370)' % (filled[~empty].min(), np.median(filled[~empty])))

edges = np.where(np.diff(empty.astype(int)) != 0)[0] + 1
starts, ends = np.concatenate([[0], edges]), np.concatenate([edges, [len(t)]])
prev = None
print('\nruns (expected: live at 333.3/s with steps of 1; empty in a pause, on the result screen and in the game\'s replay at 600-800/s):')
for s, e in zip(starts, ends):
    n, span = e - s, t[e - 1] - t[s]
    line = '%s  records %7d..%7d  %7.2f s  %7.1f/s  packetId %7d..%7d' % ('empty' if empty[s] else 'LIVE ', s, e - 1, span, (n - 1) / span if span > 0 else 0, pid[s], pid[e - 1])
    if not empty[s]:
        steps = np.diff(pid[s:e])
        line += '  speed %3.0f..%3.0f km/h  skipped ids %d' % (speed[s], speed[e - 1], (steps[steps > 1] - 1).sum() if n > 1 else 0)
        if prev is not None:
            line += '  | from the last live packet: %.2f m, packetId %+d, %.2f s' % (np.linalg.norm(pos[s] - pos[prev]), pid[s] - pid[prev], t[s] - t[prev])
        prev = e - 1
    print(line)

R = 16 + 800 + 1400 + 200
p = np.fromfile(os.path.join(folder, 'pages.bin'), dtype=np.uint8).reshape(-1, R)
pt = np.ascontiguousarray(p[:, :8]).view('<f8').ravel()
G, S = np.ascontiguousarray(p[:, 816:2216]), np.ascontiguousarray(p[:, 2216:])
text = lambda b, off, n: bytes(b[off:off + 2 * n]).decode('utf-16le', 'replace').split('\0')[0]
gi = lambda off: G[:, off:off + 4].copy().view('<i4').ravel()
status = gi(4)
print('\nstatic and graphics pages, at each change (expected: car and track appear with the stage and go with it; graphics status stays 0):')
last = None
for k in range(len(pt)):
    key = (text(S[k], 68, 33), text(S[k], 134, 33), int(status[k]), bool(G[k].any()))
    if key != last:
        print('  %8.1f s  carModel %r  track %r  graphics status %d  graphics filled %s  stage clock %r' % ((pt[k],) + key + (text(G[k], 12, 15),)))
        last = key
