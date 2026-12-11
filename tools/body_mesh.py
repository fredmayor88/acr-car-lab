"""The underside of a car's body, read from the game's own body mesh (ACR 0.7, Unreal 5.5).

Standard library only; pure functions; no game paths. tools/build_setups_data.py pulls the meshes
out of the game's containers and places them (see underside_of there); this module reads one
cooked SkeletalMesh export and turns placed vertices into the numbers the Setups page gets. It
also holds the checks of the placement that work on plain values (which meshes are taken, the
Blueprint's construction-script nodes, the components' own transforms), so the tests need neither
the game nor the neighbouring acr-setup-engineer checkout.

The SkeletalMesh export is not walked field by field. Four things are found by pattern, and each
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
- LOD 0's triangles: its index buffer (FMultiSizeIndexContainer) ends exactly where the position
  buffer starts: the index size (uint8), the bulk array's element size and count (int32 each), then
  count indices, three per triangle. Found as the header, 2 or 4 bytes per element, whose count of
  elements ends at the position buffer (on ACR 0.7, 4 bytes on all 352 meshes the build reads).
  Checked: the index size is 2 or 4 and equals the element size, the count is a multiple of 3, every
  index is under the vertex count.

What the underside reads from where: the extents, `halfWidth`, the full width's and the centre
strip's lowest points per station come from the meshes' corner points (their vertices); the board
and its lanes come from their surfaces (the triangles; see surface_cells).
"""
import array
import math
import re
import struct

BOUNDS_PREFIX = b'\x00\x00\x00\x00\x05\x00'
BOUNDS_SEARCH = 2000
BOUNDS_TOLERANCE_CM = 0.05
QUAT_TOLERANCE = 1e-3
MAX_BONES = 2000
MAX_VERTICES = 5_000_000
# the underside's stations along the car (m), the half width of its centre strip (m), and the
# number of lanes the board across the car is cut into
STEP = 0.1
STRIP = 0.3
LANES = 5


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
    array('f') x, y, z, x, y, z, ... (cm), and where the buffer starts."""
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
    return positions, k


INDEX_SIZES = (2, 4)


def read_indices(blob, start, end, vertices, label):
    """LOD 0's index buffer, which ends at `end` (where the position buffer starts), after `start`
    (the skeleton's end): array of indices, three per triangle. Located as a 9-byte header (index
    size, uint8; element size and count, int32) whose `count` elements of its element size (2 or 4)
    end exactly at `end`; then checked, naming `label`: the index size is 2 or 4 and equals the element
    size, the count is a multiple of 3, every index is under `vertices`. Several headers that pass
    stop the build too."""
    found = []
    for elem in INDEX_SIZES:
        for count in range(1, (end - start - 9) // elem + 1):
            o = end - 9 - count * elem
            if struct.unpack_from('<i', blob, o + 5)[0] == count and struct.unpack_from('<i', blob, o + 1)[0] == elem:
                found.append((o, blob[o], elem, count))
    if not found:
        _fail(label, f'no index buffer right before the position buffer at byte {end}')
    passed, failures = [], []
    for o, size, elem, count in found:
        where = f'the index buffer at byte {o}'
        if size not in INDEX_SIZES:
            failures.append(f'{where} has index size {size}, not 2 or 4')
            continue
        if size != elem:
            failures.append(f'{where} has element size {elem}, its index size {size}')
            continue
        if count % 3:
            failures.append(f'{where} has {count} indices, not a multiple of 3')
            continue
        indices = array.array('H' if elem == 2 else 'I')
        indices.frombytes(blob[o + 9:end])
        if indices.itemsize != elem:
            _fail(label, f'array {indices.typecode} is not {elem} bytes here')
        top = max(indices)
        if top >= vertices:
            failures.append(f'{where} has index {top}, not under the {vertices} vertices')
            continue
        passed.append((o, indices))
    if len(passed) > 1:
        _fail(label, f'{len(passed)} index buffers end at the position buffer (bytes {[o for o, _ in passed]})')
    if not passed:
        _fail(label, failures[0])
    return passed[0][1]


def vertex_box(positions):
    """(lowest x, y, z), (highest x, y, z) of a flat position array."""
    lo = tuple(min(positions[i::3]) for i in range(3))
    hi = tuple(max(positions[i::3]) for i in range(3))
    return lo, hi


def read_mesh(blob, names, label):
    """One cooked SkeletalMesh export (`blob`, its bytes; `names`, its package's name table):
    {'bounds': (origin, extent, radius), 'bones': [(name, parent, q, t, s)], 'positions':
    array('f'), 'indices': array of LOD 0's triangle corners, three per triangle}. `label` names the
    mesh in every failure."""
    at, (origin, extent, radius) = read_bounds(blob, label)
    after, bones = read_skeleton(blob, names, at + 56, label)
    positions, starts = read_positions(blob, after, label)
    indices = read_indices(blob, after, starts, len(positions) // 3, label)
    lo, hi = vertex_box(positions)
    for i, axis in enumerate('xyz'):
        for got, want in ((origin[i] - extent[i], lo[i]), (origin[i] + extent[i], hi[i])):
            if not abs(got - want) <= BOUNDS_TOLERANCE_CM:
                _fail(label, f'the bounds ({got:.3f} cm in {axis}) and LOD 0\'s vertex box ({want:.3f} cm) '
                             f'differ by more than {BOUNDS_TOLERANCE_CM * 10} mm')
    return {'boundsAt': at, 'bounds': (origin, extent, radius), 'bones': bones, 'positions': positions,
            'indices': indices}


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


# The tyre's width where its compound asset stores none (the class default: acr.exe, the tyre's
# constructor 0x144f90a00, ACR 0.7; js/game/gameData.js TYRE_DEFAULTS has the same).
TYRE_WIDTH_DEFAULT = 0.15


def tyre_widths(wheels, wheel_rows, tire_rows, asset_width):
    """Every tyre width a car can run, per axle (m), the way js/game/gameData.js loadCar takes them for
    setups-data/<slug>.game.json. `wheels`: the car's DT_WheelsSets row's Wheels, [(compound reference,
    {'Front': DT_Wheels reference, 'Rear': ...})]; `wheel_rows`: DT_Wheels; `tire_rows`: DT_Tires;
    `asset_width`: {a tyre compound asset's path: its stored Width, or None where it stores none}.
    A tyre's physics is the asset its PhysicsData gives for the compound, else its first; its width that
    asset's, TYRE_WIDTH_DEFAULT where none is stored, and the size code's (195/60R14: 0.195) where that
    is 0. -> {'front': [...], 'rear': [...]}, one per compound."""
    out = {'front': [], 'rear': []}
    for compound, axles in wheels:
        for axle in ('Front', 'Rear'):
            tire = tire_rows[wheel_rows[axles[axle]['Row']]['Tire']['Row']]
            physics = tire.get('PhysicsData') or []
            if not physics:
                raise AssertionError(f'the tyre of {compound["Row"]} {axle} has no PhysicsData')
            asset = next((a for c, a in physics if c['Row'] == compound['Row']), physics[0][1])
            width = asset_width[asset]
            width = TYRE_WIDTH_DEFAULT if width is None else width
            if not width:
                m = re.search(r'(\d+)/(\d+)\s*R\s*(\d+)', tire.get('DimensionCode') or '')
                width = int(m.group(1)) / 1000 if m else width
            out[axle.lower()].append(width)
    return out


def board_half_width(track, widths):
    """The half width of the board across the car (m, 4 decimals): the room between the left and the
    right wheels at the narrower axle, to the tyres' inner faces, no margin. `track`: {'front', 'rear'}:
    the distance between the wheel centres (m); `widths`: {'front', 'rear'}: the tyre widths of that
    axle over the car's compounds (m); the widest counts. -> min over the axles of track / 2 - widest / 2."""
    room = []
    for axle in ('front', 'rear'):
        if not widths[axle]:
            raise AssertionError(f'no tyre width for the {axle} axle')
        room.append(track[axle] / 2 - max(widths[axle]) / 2)
    return round(min(room), 4)


def lane_edges(board, lanes=LANES):
    """The edges of the lanes across the board (m, x to the left): -b + k 2b / lanes for k = 0 .. lanes,
    rounded to 6 decimals. The board has 4 decimals, so with 5 lanes every edge has at most 5 and the
    rounding gives it exactly; a vertex's x has 5 (body_frame), so a vertex on an edge compares equal."""
    return [round(-board + k * 2 * board / lanes, 6) for k in range(lanes + 1)]


def cell_bounds(k, step=STEP):
    """Station k's span along the car as a closed interval (m): [k step, (k + 1) step], rounded to 6
    decimals, so a point at z on the bound (5 decimals, body_frame) compares equal to it. The same
    bounds `station` puts a corner point between (it gives a point on a bound the station above; a
    surface on a bound is in both)."""
    return round(k * step, 6), round((k + 1) * step, 6)


def _clip(poly, axis, bound, keep_above):
    """A convex polygon ([(x, y, z)]) cut by the vertical plane `axis` (0: x, 2: z) = `bound`, keeping
    the side >= bound (keep_above) or <= bound; the plane itself is kept (closed)."""
    out = []
    n = len(poly)
    for i in range(n):
        p, q = poly[i], poly[(i + 1) % n]
        p_in = p[axis] >= bound if keep_above else p[axis] <= bound
        q_in = q[axis] >= bound if keep_above else q[axis] <= bound
        if p_in:
            out.append(p)
        if p_in != q_in:
            t = (bound - p[axis]) / (q[axis] - p[axis])
            r = [p[c] + (q[c] - p[c]) * t for c in range(3)]
            r[axis] = bound
            out.append(tuple(r))
    return out


def surface_cells(points, indices, edges, step=STEP):
    """The lowest point of a mesh's surface in every lane cell it reaches: {(station k, lane j): y}.
    `points`: the mesh's placed corner points [(x, y, z)] (m, body frame); `indices`: its triangles,
    three corners each; `edges`: lane_edges'. A cell is closed: station k's span along the car
    (cell_bounds) by lane j's across, edges[j] .. edges[j + 1], both ends included, so a surface on a
    shared edge counts for both cells and the board reaches x = +-b itself.

    Each triangle is clipped, in plan, to every cell its box meets (the four vertical planes of the
    cell, Sutherland-Hodgman on the triangle in 3D), and the clipped piece's lowest corner is its
    lowest point there (a plane piece is lowest at a corner). That holds for a triangle that is a
    line in plan (a vertical panel) and for one of zero area. A triangle whose box lies inside one
    cell gives its lowest corner without clipping."""
    out = {}
    lo_b, hi_b = edges[0], edges[-1]
    lanes = len(edges) - 1
    bounds = {}
    for t in range(0, len(indices) - 2, 3):
        a, b, c = points[indices[t]], points[indices[t + 1]], points[indices[t + 2]]
        x0, x1 = min(a[0], b[0], c[0]), max(a[0], b[0], c[0])
        if x1 < lo_b or x0 > hi_b:
            continue
        z0, z1 = min(a[2], b[2], c[2]), max(a[2], b[2], c[2])
        k0, k1 = station(z0, step), station(z1, step)
        if k0 not in bounds:
            bounds[k0] = cell_bounds(k0, step)
        if z0 == bounds[k0][0]:
            k0 -= 1                      # on the station's lower bound: the station below reaches it too
        js = [j for j in range(lanes) if edges[j] <= x1 and edges[j + 1] >= x0]
        for k in range(k0, k1 + 1):
            if k not in bounds:
                bounds[k] = cell_bounds(k, step)
            zl, zh = bounds[k]
            for j in js:
                xl, xh = edges[j], edges[j + 1]
                if xl <= x0 and x1 <= xh and zl <= z0 and z1 <= zh:
                    y = min(a[1], b[1], c[1])
                else:
                    poly = [a, b, c]
                    for axis, bound, above in ((0, xl, True), (0, xh, False), (2, zl, True), (2, zh, False)):
                        poly = _clip(poly, axis, bound, above)
                        if not poly:
                            break
                    if not poly:
                        continue
                    y = min(p[1] for p in poly)
                if (k, j) not in out or y < out[k, j]:
                    out[k, j] = y
    return out


def underside(body, panels, at, board, step=STEP, strip=STRIP, lanes=LANES):
    """The underside of a body from its placed meshes. `body`: the body mesh (SK_Body), `panels`: the
    panels', each (corner points in the Blueprint's frame, cm; triangle indices, three per triangle);
    `at`: body_frame's; `board`: the half width of the board across the car (board_half_width, m).

    -> {'zRear', 'zFront': the rear-most and front-most corner point of body and panels; 'halfWidth':
    the largest |x| of the body's corner points alone; 'boardHalfWidth': `board`; 'lanes'; 'step';
    'profile': [[z at the station's centre, the lowest corner point over the full width, the lowest
    corner point on the centre strip |x| < strip or None, the board's lowest point or None, [the
    lowest point of the surfaces in each lane, or None]]] for every station from the rear-most to the
    front-most, in rising z}, metres in the physics body's frame, 4 decimals.

    The first three values of a row are read from the corner points (a point in the station
    `station` gives it); the last two from the surfaces (surface_cells: a lane cell is closed, so
    the board now includes x = +-b itself and a surface on a station's bound counts for both
    stations). The board is what a plank as wide as the room between the wheels, held across the
    car, touches first: it leaves out what hangs outside the wheels (mud flaps, sills). Its lanes cut
    it into `lanes` equal strips (lane_edges), from the car's right (lane 0) to its left; the board's
    value is the least of its lanes. A surface that crosses a station without a corner point there
    can make the board lower than every corner point of its row."""
    edges = lane_edges(board, lanes)
    low, low_strip, low_lane = {}, {}, {}
    z_lo = z_hi = None
    half = 0.0
    for which, (points_cm, indices) in [(0, body)] + [(1, p) for p in panels]:
        placed = [at(cm) for cm in points_cm]
        for x, y, z in placed:
            if which == 0 and abs(x) > half:
                half = abs(x)
            if z_lo is None or z < z_lo:
                z_lo = z
            if z_hi is None or z > z_hi:
                z_hi = z
            # z is already rounded to 5 decimals by `at` (body_frame), and the station is chosen
            # from that rounded value: a vertex 1e-6 m short of a station's edge lands on the edge
            # and goes to the station above (two vertices of the Lancia 037's nose, against the
            # research's unrounded reading). The rule depends on that rounding.
            k = station(z, step)
            if k not in low or y < low[k]:
                low[k] = y
            if abs(x) < strip and (k not in low_strip or y < low_strip[k]):
                low_strip[k] = y
        for key, y in surface_cells(placed, indices, edges, step).items():
            if key not in low_lane or y < low_lane[key]:
                low_lane[key] = y
    if z_lo is None:
        raise AssertionError('no vertices')
    profile = []
    for k in range(station(z_lo, step), station(z_hi, step) + 1):
        if k not in low:
            raise AssertionError(f'no vertex between z {k * step:.2f} and {(k + 1) * step:.2f} m')
        cells = [round(low_lane[k, j], 4) if (k, j) in low_lane else None for j in range(lanes)]
        known = [y for y in cells if y is not None]
        profile.append([round((k + 0.5) * step, 4), round(low[k], 4),
                        round(low_strip[k], 4) if k in low_strip else None,
                        min(known) if known else None, cells])
    return {'zRear': round(z_lo, 4), 'zFront': round(z_hi, 4), 'halfWidth': round(half, 4),
            'boardHalfWidth': board, 'lanes': lanes, 'step': step, 'profile': profile}


def check_underside(u, label, step=STEP, strip=STRIP, lanes=LANES):
    """The sanity checks a car's underside must pass, naming the car: length 3.0 to 4.7 m, half width
    0.65 to 1.0 m, the board's half width between the centre strip's and the body's, the lowest
    centre-strip y between z -1 and +1 m in -0.50 .. -0.30 m, the profile's stations in rising z,
    `step` apart, none missing, five values each; on every row with a centre-strip y the board's y is
    there and not over the centre strip's (the board's surfaces hold the strip's corner points); `lanes`
    lanes, and the least of a row's lane values is its board y exactly (a row with a board y has a lane
    value, a row without one five None). The board's y may be under the full width's: that is read from
    the corner points, the board from the surfaces, which can reach lower inside a station."""
    length = u['zFront'] - u['zRear']
    if not 3.0 <= length <= 4.7:
        _fail(label, f'the body is {length:.3f} m long (zRear {u["zRear"]}, zFront {u["zFront"]})')
    if not 0.65 <= u['halfWidth'] <= 1.0:
        _fail(label, f'the body is {u["halfWidth"]} m wide each side')
    if not strip <= u['boardHalfWidth'] <= u['halfWidth']:
        _fail(label, f'the board is {u["boardHalfWidth"]} m wide each side (the centre strip {strip}, '
                     f'the body {u["halfWidth"]})')
    if u['lanes'] != lanes:
        _fail(label, f'{u["lanes"]} lanes where {lanes}')
    rows = u['profile']
    for r in rows:
        if len(r) != 5:
            _fail(label, f'the row at z {r[0]} has {len(r)} values')
        z, y_all, y_centre, y_board, y_lanes = r
        if len(y_lanes) != lanes:
            _fail(label, f'at z {z} the lanes {y_lanes} where {lanes}')
        least = min((y for y in y_lanes if y is not None), default=None)
        if least != y_board:
            _fail(label, f'at z {z} the least of the lanes is {least}, the board\'s y {y_board}')
        if y_centre is not None and y_board is None:
            _fail(label, f'at z {z} the board\'s y None where the centre strip has {y_centre}')
        if y_board is not None and y_centre is not None and y_board > y_centre:
            _fail(label, f'at z {z} the board\'s y {y_board} is over the centre strip\'s {y_centre}')
    for a, b in zip(rows, rows[1:]):
        if abs(b[0] - a[0] - step) > 1e-6:
            _fail(label, f'the profile goes from z {a[0]} to z {b[0]}')
    mid = [r[2] for r in rows if -1 <= r[0] <= 1 and r[2] is not None]
    if not mid or not -0.50 <= min(mid) <= -0.30:
        _fail(label, f'the lowest centre-strip y between z -1 and +1 m is {min(mid) if mid else None}')
    if not rows or rows[0][0] - step / 2 > u['zRear'] + 1e-6 or rows[-1][0] + step / 2 < u['zFront'] - 1e-6:
        _fail(label, f'the profile does not span the body ({u["zRear"]} .. {u["zFront"]})')


# ---------------------------------------------------------------- which meshes, and how they hang

def is_skeleton_path(path):
    """A skeleton asset by its name: S_<name>, or one that says Skeleton (S_Body_Skeleton)."""
    base = path.rsplit('/', 1)[-1]
    return base.startswith('S_') or 'Skeleton' in base


def is_body_mesh_path(path, folder):
    """A mesh the body is drawn from, in a car's vehicle folder (`folder`, ending in /): every
    skeletal mesh of Deformable/ (the body and its panels; a skeleton asset there is not one) and
    DeformableCollider/SK_ColliderSkin (whose bones the panels hang from)."""
    if not path.startswith(folder):
        return False
    rest = path[len(folder):]
    if rest == 'DeformableCollider/SK_ColliderSkin':
        return True
    return re.fullmatch(r'Deformable/SK_[^/]+', rest) is not None and not is_skeleton_path(path)


def body_mesh_path(paths, folder, label):
    """The one body mesh among a car's mesh paths: Deformable/SK_Body. Every mesh of Deformable/ whose
    name starts with SK_Body counts, so a second body under another name stops the build instead of
    being taken as a panel."""
    bodies = sorted(p for p in paths if p.startswith(folder + 'Deformable/SK_Body'))
    if bodies != [folder + 'Deformable/SK_Body']:
        _fail(label, f'{len(bodies)} body meshes (Deformable/SK_Body*) where exactly one, '
                     f'Deformable/SK_Body, was expected: {[p.rsplit("/", 1)[-1] for p in bodies]}')
    return bodies[0]


def fragments(b):
    """The unversioned-property header: [(first index, count)] of the values present, and where the
    values start. Raises ValueError on a zero mask (not handled; none of the exports read use one)."""
    o, idx, out = 0, 0, []
    while True:
        f = struct.unpack_from('<H', b, o)[0]
        o += 2
        idx += f & 0x7f
        if (f >> 7) & 1:
            raise ValueError('zero mask in an unversioned header')
        out.append((idx, f >> 9))
        idx += f >> 9
        if (f >> 8) & 1:
            return out, o


# USCS_Node's properties by their unversioned index (the engine's schema) and how each is stored
SCS_NODE = {0: ('ComponentClass', 'object'), 1: ('ComponentTemplate', 'object'), 3: ('AttachToName', 'name'),
            4: ('ParentComponentOrVariableName', 'name'), 5: ('ParentComponentOwnerClassName', 'name'),
            6: ('bIsParentComponentNative', 'bool'), 7: ('ChildNodes', 'objects'), 9: ('VariableGuid', 'guid'),
            10: ('InternalVariableName', 'name')}


def read_scs_node(b, name_of, export_name, label):
    """One construction-script node (an SCS_Node export's bytes `b`): {property: value}, an object
    reference as the name of the export it points at (`export_name(index)`, for index > 0), a name
    through `name_of(index, number)`. Stops, naming `label`, on a zero mask, a property not in
    SCS_NODE, or values that do not end at the export's 4-byte trailer."""
    try:
        frs, o = fragments(b)
    except ValueError as err:
        _fail(label, str(err))
    node = {}
    for idx in (k for start, n in frs for k in range(start, start + n)):
        if idx not in SCS_NODE:
            _fail(label, f'property {idx} is not one of an SCS_Node read here')
        name, kind = SCS_NODE[idx]
        if kind == 'object':
            v = struct.unpack_from('<i', b, o)[0]
            node[name] = export_name(v) if v > 0 else v
            o += 4
        elif kind == 'name':
            node[name] = name_of(*struct.unpack_from('<II', b, o))
            o += 8
        elif kind == 'bool':
            node[name] = bool(b[o])
            o += 1
        elif kind == 'guid':
            o += 16
        else:
            n = struct.unpack_from('<i', b, o)[0]
            node[name] = list(struct.unpack_from(f'<{n}i', b, o + 4))
            o += 4 + 4 * n
    if o != len(b) - 4:
        _fail(label, f'read to byte {o} of {len(b)}')
    return node


# The unversioned indices of SkeletalMesh and SkinnedAsset in a skeletal mesh component's template
# (the engine's schema, SkeletalMeshComponent first): a template that lists both is one.
SKELETAL_MESH_PROPS = {69, 70}


def is_skeletal_template(indices):
    """A component template whose header lists SkeletalMesh and SkinnedAsset: a skeletal mesh
    component (on 0.7 exactly the templates that decode as one; the others hanging from the skin's
    bones are glass, stickers, lights and constraint transforms)."""
    return SKELETAL_MESH_PROPS <= set(indices)


# The panel components that do carry a transform of their own (ACR 0.7), each left out of the
# placement as the wire-floor research left it: a light 0.7 mm sideways, the Fiat 131's rear lights
# 12.8 mm back and its mirror 0.5 mm out, the 206's doors turned by up to 3.2 degrees about their
# hinge bones. None of them moves any number of the underside: applied in Unreal's way, they leave
# every value of the three cars equal to 0.1 mm. Any other transform, or one of these changed or
# gone, stops the build (assert_unmoved, check_held, check_known_seen).
KNOWN_COMPONENT_OFFSETS = {
    ('fiat-131-abarth-1976', 'Lights_FL_Component_GEN_VARIABLE'): {'RelativeLocation': [-0.066627, 0.0, 0.0]},
    ('fiat-131-abarth-1976', 'Lights_RL_Component_GEN_VARIABLE'): {'RelativeLocation': [0.0, -1.282806, 0.0]},
    ('fiat-131-abarth-1976', 'Lights_RR_Component_GEN_VARIABLE'): {'RelativeLocation': [0.0, -1.282806, 0.0]},
    ('fiat-131-abarth-1976', 'Mirror_L_Component_GEN_VARIABLE'): {'RelativeLocation': [0.051016, 0.0, 0.0]},
    ('mini-cooper-s-1964', 'Lights_FL_Component_GEN_VARIABLE'): {'RelativeLocation': [-0.066627, 0.0, 0.0]},
    ('peugeot-206-wrc-1999', 'Door_FL_Component_GEN_VARIABLE'): {'RelativeRotation': [-1.798, 0.082, -3.191]},
    ('peugeot-206-wrc-1999', 'Door_FR_Component_GEN_VARIABLE'): {'RelativeRotation': [1.798, -0.082, -3.191]},
}


def assert_unmoved(component, where, known=None):
    """A component placed only by what it hangs from: no relative location or rotation (beyond
    1e-3 cm or degree, the float noise some templates hold), scale 1 (within 1e-6). `known`:
    {property: value} it is allowed instead (KNOWN_COMPONENT_OFFSETS), within 1e-5."""
    known = known or {}
    for name in ('RelativeLocation', 'RelativeRotation'):
        v = component.get(name, [0, 0, 0])
        want = known.get(name, [0, 0, 0])
        tolerance = 1e-5 if name in known else 1e-3
        if not all(abs(x - w) < tolerance for x, w in zip(v, want)):
            raise AssertionError(f'{where} has {name} {v}')
    s = component.get('RelativeScale3D', [1, 1, 1])
    if not all(abs(x - 1) < 1e-6 for x in s):
        raise AssertionError(f'{where} has RelativeScale3D {s}')


def check_held(slug, root, held, known=KNOWN_COMPONENT_OFFSETS):
    """The components hanging from a bone a taken mesh hangs from (`root`). `held`: [(template's
    export name, the property indices its header lists, the template decoded as a skeletal mesh
    component or None where it did not decode)]. Stops, naming the car and the component: a template
    that lists a skeletal mesh but does not decode; no skeletal mesh component on the bone; one that
    moves what it holds (assert_unmoved, with `known`). Returns the names of the components checked."""
    skeletal = [(name, c) for name, indices, c in held if is_skeletal_template(indices)]
    for name, c in skeletal:
        if c is None:
            raise AssertionError(f'{slug}: {name} (hanging from {root}) lists a skeletal mesh but does not '
                                 f'read as a skeletal mesh component')
    if not skeletal:
        raise AssertionError(f'{slug}: no skeletal mesh component hangs from {root}')
    for name, c in skeletal:
        assert_unmoved(c, f'{slug}: {name}', known.get((slug, name)))
    return {name for name, _ in skeletal}


def check_known_seen(slug, seen, known=KNOWN_COMPONENT_OFFSETS):
    """Every listed offset of the car belongs to a component that was checked (`seen`, names)."""
    missing = sorted(name for s, name in known if s == slug and name not in seen)
    if missing:
        raise AssertionError(f'{slug}: the known component offsets of {missing} are gone')
