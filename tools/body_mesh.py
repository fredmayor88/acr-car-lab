"""The underside of a car's body, read from the game's own body mesh (ACR 0.7, Unreal 5.5).

Standard library only; pure functions; no game paths. tools/build_setups_data.py pulls the meshes
out of the game's containers and places them (see underside_of there); this module reads one
cooked SkeletalMesh export and turns placed vertices into the numbers the Setups page gets.

The SkeletalMesh export is not walked field by field. Three things are found by pattern, and each
is checked, so a mesh read wrongly stops the build with the mesh's name:
- ImportedBounds: 7 doubles (origin, box extent, sphere radius), right after the export's
  properties, the object's int32 0 and the strip flags 05 00 (BOUNDS_PREFIX): the first place
  after the property header where those 6 bytes precede 7 finite doubles whose radius lies between
  the largest half extent and the extent's length (a sphere about the box's centre that holds every
  vertex). Byte 181 of the export on most car meshes, later where the properties hold more (up to
  357 on ACR 0.7). Checked: origin +- extent equals LOD 0's vertex box within BOUNDS_TOLERANCE_CM.
- the reference skeleton, after the bounds: an int32 count N, N FMeshBoneInfo (an FName: index
  into the name table and number; the parent's index: the first -1, every other below its own
  index), the count N again, then N FTransform (quaternion, translation, scale: 10 doubles).
  Checked: every quaternion has length 1 within QUAT_TOLERANCE.
- LOD 0's positions: the first FPositionVertexBuffer after the skeleton: stride 12, count, then
  the bulk array's element size 12 and the same count, then count x 3 float32 (cm, the mesh's own
  frame: x left/right, y forward, z up). Both counts are part of the pattern (stride 12 and size 12
  alone also match bone-index data on 9 meshes). Checked: the vertex buffer that follows it
  (FStaticMeshVertexBuffer: strip flags 05 00, the number of UV channels, then its vertex count)
  counts the same vertices.
"""
import array
import math
import struct

BOUNDS_PREFIX = b'\x00\x00\x00\x00\x05\x00'
BOUNDS_SEARCH = 2000
BOUNDS_TOLERANCE_CM = 0.05
QUAT_TOLERANCE = 1e-3
MAX_BONES = 2000
MAX_VERTICES = 5_000_000
# the underside's stations along the car (m) and the half width of its centre strip (m)
STEP = 0.1
STRIP = 0.3


def _fail(label, message):
    raise AssertionError(f'{label}: {message}')


def _name(names, index, number):
    base = names[index]
    return base if number == 0 else f'{base}_{number - 1}'


def header_end(blob):
    """Where the values of an unversioned property block start: after its fragments (uint16 each,
    0x100 marks the last; 0x80: some values are zeros, listed in a bit mask that follows)."""
    o, zeros = 0, 0
    while True:
        if o + 2 > len(blob):
            raise AssertionError('no end to the property header')
        f = struct.unpack_from('<H', blob, o)[0]
        o += 2
        if f & 0x80:
            zeros += f >> 9
        if f & 0x100:
            break
    if zeros:
        o += 1 if zeros <= 8 else 2 if zeros <= 16 else (zeros + 31) // 32 * 4
    return o


def _is_bounds(v):
    if not all(math.isfinite(x) for x in v):
        return False
    extent, radius = v[3:6], v[6]
    if not all(0 < e < 1e5 for e in extent) or not all(abs(c) < 1e5 for c in v[:3]):
        return False
    return max(extent) * (1 - 1e-6) <= radius <= math.sqrt(sum(e * e for e in extent)) * (1 + 1e-6)


def read_bounds(blob, label):
    """ImportedBounds: (offset, (origin, box extent, sphere radius)), cm (see the module's notes)."""
    start = header_end(blob)
    k = start
    while True:
        k = blob.find(BOUNDS_PREFIX, k, start + BOUNDS_SEARCH)
        if k < 0 or k + 6 + 56 > len(blob):
            _fail(label, f'no bounds within {BOUNDS_SEARCH} bytes of the property header')
        v = struct.unpack_from('<7d', blob, k + 6)
        if _is_bounds(v):
            return k + 6, (v[:3], v[3:6], v[6])
        k += 1


def read_skeleton(blob, names, start, label):
    """The reference skeleton: (offset after it, [(name, parent, quaternion xyzw, translation cm,
    scale)]). Found as the first run of bone infos after `start` whose names are in the name table,
    whose first parent is -1 and every other parent below its own index, followed by the same count."""
    nn = len(names)
    for k in range(start, len(blob) - 20):
        n = struct.unpack_from('<i', blob, k)[0]
        if not 1 <= n <= MAX_BONES or k + 8 + 92 * n > len(blob):
            continue
        ni, nnum, par = struct.unpack_from('<IIi', blob, k + 4)
        if par != -1 or ni >= nn or nnum > 1000:
            continue
        bones, o = [], k + 4
        for j in range(n):
            ni, nnum, par = struct.unpack_from('<IIi', blob, o)
            if ni >= nn or nnum > 1000 or not -1 <= par < j or (j > 0 and par < 0):
                break
            bones.append((_name(names, ni, nnum), par))
            o += 12
        if len(bones) != n or struct.unpack_from('<i', blob, o)[0] != n:
            continue
        o += 4
        out = []
        for name, par in bones:
            q = struct.unpack_from('<4d', blob, o)
            t = struct.unpack_from('<3d', blob, o + 32)
            s = struct.unpack_from('<3d', blob, o + 56)
            o += 80
            length = math.sqrt(sum(x * x for x in q))
            if not abs(length - 1) < QUAT_TOLERANCE:
                _fail(label, f'the bone {name} has a quaternion of length {length:.6f}, not 1 '
                             f'(skeleton at byte {k})')
            out.append((name, par, q, t, s))
        return o, out
    _fail(label, f'no reference skeleton after byte {start}')


def read_positions(blob, start, label):
    """LOD 0's vertex positions: the first FPositionVertexBuffer after `start`, as a flat
    array('f') x, y, z, x, y, z, ... (cm)."""
    k = start
    while True:
        k = blob.find(b'\x0c\x00\x00\x00', k)
        if k < 0 or k + 16 > len(blob):
            _fail(label, f'no position buffer (stride 12, a count, size 12, the same count) after byte {start}')
        stride, n, size, n2 = struct.unpack_from('<4I', blob, k)
        if stride == 12 and size == 12 and n == n2 and 3 <= n < MAX_VERTICES and k + 16 + 12 * n <= len(blob):
            break
        k += 1
    end = k + 16 + 12 * n
    if end + 10 > len(blob):
        _fail(label, f'nothing after the position buffer at byte {k}')
    flags, uvs, after = struct.unpack_from('<HII', blob, end)
    if flags != 5 or not 1 <= uvs <= 8 or after != n:
        _fail(label, f'the position buffer at byte {k} counts {n} vertices, the vertex buffer after it '
                     f'{after} (strip flags {flags}, {uvs} UV channels)')
    positions = array.array('f')
    positions.frombytes(blob[k + 16:end])
    if positions.itemsize != 4:
        _fail(label, 'float32 is not 4 bytes here')
    return positions


def vertex_box(positions):
    """(lowest x, y, z), (highest x, y, z) of a flat position array."""
    lo = tuple(min(positions[i::3]) for i in range(3))
    hi = tuple(max(positions[i::3]) for i in range(3))
    return lo, hi


def read_mesh(blob, names, label):
    """One cooked SkeletalMesh export (`blob`, its bytes; `names`, its package's name table):
    {'bounds': (origin, extent, radius), 'bones': [(name, parent, q, t, s)], 'positions':
    array('f')}. `label` names the mesh in every failure."""
    at, (origin, extent, radius) = read_bounds(blob, label)
    after, bones = read_skeleton(blob, names, at + 56, label)
    positions = read_positions(blob, after, label)
    lo, hi = vertex_box(positions)
    for i, axis in enumerate('xyz'):
        for got, want in ((origin[i] - extent[i], lo[i]), (origin[i] + extent[i], hi[i])):
            if not abs(got - want) <= BOUNDS_TOLERANCE_CM:
                _fail(label, f'the bounds ({got:.3f} cm in {axis}) and LOD 0\'s vertex box ({want:.3f} cm) '
                             f'differ by more than {BOUNDS_TOLERANCE_CM * 10} mm')
    return {'boundsAt': at, 'bounds': (origin, extent, radius), 'bones': bones, 'positions': positions}


def qrot(q, v):
    """v rotated by the unit quaternion q (x, y, z, w)."""
    x, y, z, w = q
    ux = (y * v[2] - z * v[1], z * v[0] - x * v[2], x * v[1] - y * v[0])
    uux = (y * ux[2] - z * ux[1], z * ux[0] - x * ux[2], x * ux[1] - y * ux[0])
    return (v[0] + 2 * (w * ux[0] + uux[0]), v[1] + 2 * (w * ux[1] + uux[1]), v[2] + 2 * (w * ux[2] + uux[2]))


def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz)


def bone_transform(bones, name, label):
    """A bone's reference pose in the mesh's own frame: (quaternion, translation cm), its parents'
    transforms composed. Scale is not composed: a bone on the way whose scale is not 1 (within 1e-4)
    stops the build (a collider skin has bones scaled -1, none of them carries a panel)."""
    index = {b[0]: i for i, b in enumerate(bones)}
    if name not in index:
        _fail(label, f'no bone {name}')
    chain, i = [], index[name]
    while i >= 0:
        chain.append(bones[i])
        i = bones[i][1]
    q, t = (0.0, 0.0, 0.0, 1.0), (0.0, 0.0, 0.0)
    for bone, _, bq, bt, bs in reversed(chain):
        if not all(abs(x - 1) < 1e-4 for x in bs):
            _fail(label, f'the bone {bone} (on the way to {name}) is scaled {bs}')
        r = qrot(q, bt)
        q, t = qmul(q, bq), (t[0] + r[0], t[1] + r[1], t[2] + r[2])
    return q, t


def place(positions, q, t):
    """A mesh's vertices moved by a bone's transform (the mesh hangs from that bone): [(x, y, z)] cm."""
    out = []
    for i in range(0, len(positions), 3):
        r = qrot(q, (positions[i], positions[i + 1], positions[i + 2]))
        out.append((r[0] + t[0], r[1] + t[1], r[2] + t[2]))
    return out


def body_frame(go, pitch):
    """Blueprint centimetres (x left/right, y forward, z up) -> the physics body's frame, metres
    (x left/right, y up, z forward; origin at the centre of gravity): rotate about the Blueprint's
    X axis by `pitch` degrees, the way Unreal rolls (a positive angle lowers what is ahead), then
    add `go` (graphic_offset, cm). The one conversion body_from_blueprint uses (acr.exe, 0x144fb9730)."""
    cr, sr = math.cos(math.radians(pitch)), math.sin(math.radians(pitch))

    def at(cm):
        y, z = cm[1] * cr + cm[2] * sr, -cm[1] * sr + cm[2] * cr
        return [round((cm[0] + go[0]) / 100, 5), round((z + go[2]) / 100, 5),
                round((y + go[1]) / 100, 5)]
    return at


def station(z, step=STEP):
    """The index of the station a point at z (m) is in: station k spans [k step, (k + 1) step); a
    point on a boundary is in the station above it."""
    return math.floor(round(z / step, 9))


def underside(body_cm, panels_cm, at, step=STEP, strip=STRIP):
    """The underside of a body from its placed vertices. `body_cm`: the body mesh (SK_Body), `panels_cm`:
    a list of the panels' vertex lists, all in the Blueprint's frame (cm); `at`: body_frame's.

    -> {'zRear', 'zFront': the rear-most and front-most vertex of body and panels; 'halfWidth': the
    largest |x| of the body alone; 'step'; 'profile': [[z at the station's centre, the lowest y over
    the full width, the lowest y on the centre strip |x| < strip, or None]] for every station from the
    rear-most to the front-most, in rising z}, metres in the physics body's frame, 4 decimals."""
    low, low_strip = {}, {}
    z_lo = z_hi = None
    half = 0.0
    for which, points in [(0, body_cm)] + [(1, p) for p in panels_cm]:
        for cm in points:
            x, y, z = at(cm)
            if which == 0 and abs(x) > half:
                half = abs(x)
            if z_lo is None or z < z_lo:
                z_lo = z
            if z_hi is None or z > z_hi:
                z_hi = z
            k = station(z, step)
            if k not in low or y < low[k]:
                low[k] = y
            if abs(x) < strip and (k not in low_strip or y < low_strip[k]):
                low_strip[k] = y
    if z_lo is None:
        raise AssertionError('no vertices')
    profile = []
    for k in range(station(z_lo, step), station(z_hi, step) + 1):
        if k not in low:
            raise AssertionError(f'no vertex between z {k * step:.2f} and {(k + 1) * step:.2f} m')
        profile.append([round((k + 0.5) * step, 4), round(low[k], 4),
                        round(low_strip[k], 4) if k in low_strip else None])
    return {'zRear': round(z_lo, 4), 'zFront': round(z_hi, 4), 'halfWidth': round(half, 4),
            'step': step, 'profile': profile}


def check_underside(u, label, step=STEP):
    """The sanity checks a car's underside must pass, naming the car: length 3.0 to 4.7 m, half width
    0.65 to 1.0 m, the lowest centre-strip y between z -1 and +1 m in -0.50 .. -0.30 m, the profile's
    stations in rising z, `step` apart, none missing."""
    length = u['zFront'] - u['zRear']
    if not 3.0 <= length <= 4.7:
        _fail(label, f'the body is {length:.3f} m long (zRear {u["zRear"]}, zFront {u["zFront"]})')
    if not 0.65 <= u['halfWidth'] <= 1.0:
        _fail(label, f'the body is {u["halfWidth"]} m wide each side')
    rows = u['profile']
    for a, b in zip(rows, rows[1:]):
        if abs(b[0] - a[0] - step) > 1e-6:
            _fail(label, f'the profile goes from z {a[0]} to z {b[0]}')
    mid = [r[2] for r in rows if -1 <= r[0] <= 1 and r[2] is not None]
    if not mid or not -0.50 <= min(mid) <= -0.30:
        _fail(label, f'the lowest centre-strip y between z -1 and +1 m is {min(mid) if mid else None}')
    if not rows or rows[0][0] - step / 2 > u['zRear'] + 1e-6 or rows[-1][0] + step / 2 < u['zFront'] - 1e-6:
        _fail(label, f'the profile does not span the body ({u["zRear"]} .. {u["zFront"]})')
