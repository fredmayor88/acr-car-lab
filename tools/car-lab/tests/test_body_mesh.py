"""tools/body_mesh.py: the SkeletalMesh reader on a small synthetic export, and the underside."""
import os
import random
import struct
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(HERE, '..', '..')))
import body_mesh as BM  # noqa: E402

NAMES = ['Root', 'Root_Boot', 'Root_Hood']
IDENTITY = (0.0, 0.0, 0.0, 1.0)
# three vertices (cm): their box is x -10..10, y -20..30, z -5..5
VERTICES = [(-10.0, -20.0, 0.0), (10.0, 30.0, 5.0), (0.0, 0.0, -5.0)]


def export(vertices=VERTICES, quaternions=(IDENTITY,) * 3, counts=None, after=None,
           indices=(0, 1, 2), index_size=4, element_size=None, index=True):
    """A SkeletalMesh export cut down to what the reader looks for: an unversioned property header
    and some property bytes, the bounds (box of VERTICES, prefixed by the object's int32 0 and the
    strip flags 05 00), a three-bone skeleton (Root, Root_Boot under Root, Root_Hood under
    Root_Boot), other bytes, LOD 0's index buffer (the index size, uint8; the bulk array's element
    size and count, int32; the indices), right before LOD 0's position buffer, and the vertex
    buffer's header after it. `counts`: the position buffer's two counts; `after`: the following
    buffer's vertex count; `index`: False leaves the index buffer out."""
    n = len(VERTICES)
    b = struct.pack('<H', 0x100) + b'\xff' * 40
    b += BM.BOUNDS_PREFIX + struct.pack('<7d', 0.0, 5.0, 0.0, 10.0, 25.0, 5.0, 27.0)
    b += b'\x00' * 9                                  # the materials, in a real export
    b += struct.pack('<i', 3)
    for i, parent in enumerate((-1, 0, 1)):
        b += struct.pack('<IIi', i, 0, parent)
    b += struct.pack('<i', 3)
    for q, t in zip(quaternions, ((0, 0, 0), (0, -150, 35), (0, 10, 0))):
        b += struct.pack('<4d', *q) + struct.pack('<3d', *t) + struct.pack('<3d', 1, 1, 1)
    b += b'\x01\x00\x00\x00' * 5                      # the LOD's other buffers
    if index:
        es = element_size or index_size
        b += struct.pack('<Bii', index_size, es, len(indices))
        b += struct.pack(f'<{len(indices)}{"H" if es == 2 else "I"}', *indices)
    c1, c2 = counts or (n, n)
    b += struct.pack('<4I', 12, c1, 12, c2)
    for v in vertices:
        b += struct.pack('<3f', *v)
    b += struct.pack('<HII', 5, 1, n if after is None else after) + b'\x00' * 8
    return b


class ReadMesh(unittest.TestCase):
    def test_finds_the_bounds_the_skeleton_and_the_positions(self):
        m = BM.read_mesh(export(), NAMES, 'SK_Test')
        self.assertEqual(m['boundsAt'], 2 + 40 + 6)
        self.assertEqual(m['bounds'], ((0.0, 5.0, 0.0), (10.0, 25.0, 5.0), 27.0))
        self.assertEqual([(b[0], b[1]) for b in m['bones']], [('Root', -1), ('Root_Boot', 0), ('Root_Hood', 1)])
        self.assertEqual(m['bones'][1][3], (0.0, -150.0, 35.0))
        self.assertEqual(list(m['positions']), [x for v in VERTICES for x in v])
        self.assertEqual(list(m['indices']), [0, 1, 2])

    def test_reads_the_index_buffer_right_before_the_positions(self):
        self.assertEqual(list(BM.read_mesh(export(indices=(0, 1, 2, 2, 1, 0), index_size=2), NAMES, 'SK_Test')['indices']),
                         [0, 1, 2, 2, 1, 0])

    def test_the_index_buffer_checks_name_the_car_and_the_mesh(self):
        label = 'lancia-stratos /Game/Vehicles/Group4/LanciaStratos/Deformable/SK_Body'
        with self.assertRaisesRegex(AssertionError, '^lancia-stratos /Game/.*/SK_Body: the index buffer .* index size 3, not 2 or 4'):
            BM.read_mesh(export(index_size=3, element_size=4), NAMES, label)
        with self.assertRaisesRegex(AssertionError, '^lancia-stratos /Game/.*/SK_Body: the index buffer .* element size 4, its index size 2'):
            BM.read_mesh(export(index_size=2, element_size=4), NAMES, label)
        with self.assertRaisesRegex(AssertionError, '^lancia-stratos /Game/.*/SK_Body: the index buffer .* 4 indices, not a multiple of 3'):
            BM.read_mesh(export(indices=(0, 1, 2, 0)), NAMES, label)
        with self.assertRaisesRegex(AssertionError, '^lancia-stratos /Game/.*/SK_Body: the index buffer .* index 3, not under the 3 vertices'):
            BM.read_mesh(export(indices=(0, 1, 3)), NAMES, label)
        with self.assertRaisesRegex(AssertionError, '^lancia-stratos /Game/.*/SK_Body: no index buffer right before the position buffer'):
            BM.read_mesh(export(index=False), NAMES, label)

    def test_a_bone_hangs_from_its_parents(self):
        bones = BM.read_mesh(export(), NAMES, 'SK_Test')['bones']
        q, t = BM.bone_transform(bones, 'Root_Hood', 'SK_Test')
        self.assertEqual((q, t), (IDENTITY, (0.0, -140.0, 35.0)))
        self.assertEqual(BM.place([1.0, 2.0, 3.0], q, t), [(1.0, -138.0, 38.0)])

    def test_bounds_and_vertex_box_agree_within_half_a_millimetre(self):
        near = [(-10.04, -20.0, 0.0)] + VERTICES[1:]
        BM.read_mesh(export(near), NAMES, 'SK_Test')
        off = [(-10.06, -20.0, 0.0)] + VERTICES[1:]
        with self.assertRaisesRegex(AssertionError, r"^SK_Test: the bounds .* LOD 0's vertex box .* 0.5 mm"):
            BM.read_mesh(export(off), NAMES, 'SK_Test')

    def test_refuses_a_quaternion_that_is_not_of_length_one(self):
        bad = (IDENTITY, (0.0, 0.0, 0.0, 1.01), IDENTITY)
        with self.assertRaisesRegex(AssertionError, r'^SK_Test: the bone Root_Boot has a quaternion of length 1.01'):
            BM.read_mesh(export(quaternions=bad), NAMES, 'SK_Test')

    def test_refuses_a_position_buffer_whose_counts_disagree(self):
        with self.assertRaisesRegex(AssertionError, r'^SK_Test: no position buffer \(stride 12, a count, size 12, the same count\)'):
            BM.read_mesh(export(counts=(3, 4)), NAMES, 'SK_Test')
        with self.assertRaisesRegex(AssertionError, r'^SK_Test: the position buffer at byte \d+ counts 3 vertices, the vertex buffer after it 4'):
            BM.read_mesh(export(after=4), NAMES, 'SK_Test')


def cm(x, y, z):
    """A Blueprint point (cm: x left/right, y forward, z up) from body-frame metres (x, y up, z forward),
    for an unpitched frame with no offset."""
    return (x * 100, z * 100, y * 100)


def dots(points):
    """A mesh of points only: each point a zero-area triangle of its own (its surface is the point)."""
    return (list(points), [i for i in range(len(points)) for _ in range(3)])


def tris(*triangles):
    """A mesh of triangles, each three body-frame points (x, y, z m)."""
    pts = [cm(*p) for t in triangles for p in t]
    return (pts, list(range(len(pts))))


def spine(z0, z1, step=0.1):
    """A row of points outside the board (x 0.9, y 0.5), one per station from z0 to z1: every station
    has a corner point, so the rows exist; they reach no lane."""
    n = round((z1 - z0) / step)
    return dots([cm(0.9, 0.5, round(z0 + k * step, 4)) for k in range(n + 1)])


class Underside(unittest.TestCase):
    at = staticmethod(BM.body_frame((0, 0, 0), 0))

    def test_stations_strip_and_extents(self):
        body = [cm(0.299, -0.35, 0.05), cm(0.3, -0.40, 0.06), cm(-0.3, -0.41, 0.07), cm(0.5, -0.45, 0.08),
                cm(0.0, -0.30, -0.15), cm(0.1, -0.20, -0.05), cm(0.6, -0.25, 0.12)]
        panel = [cm(0.95, -0.10, 0.18), cm(0.0, -0.33, -0.19)]
        u = BM.underside(dots(body), [dots(panel)], self.at, 0.5)
        self.assertEqual(u['step'], 0.1)
        self.assertEqual((u['zRear'], u['zFront']), (-0.19, 0.18))     # body and panels
        self.assertEqual(u['halfWidth'], 0.6)                          # the body alone
        self.assertEqual(u['boardHalfWidth'], 0.5)
        self.assertEqual(u['lanes'], 5)
        # lanes 0.2 m wide: edges -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, each lane closed: a point on an
        # edge is in both lanes, x = +-0.5 on the board
        self.assertEqual(u['profile'], [
            [-0.15, -0.33, -0.33, -0.33, [None, None, -0.33, None, None]],
            [-0.05, -0.2, -0.2, -0.2, [None, None, -0.2, -0.2, None]],   # x = 0.1: lanes 2 and 3
            # |x| = 0.3 is outside the strip, 0.299 inside; |x| = 0.5 on the board, in lane 4
            [0.05, -0.45, -0.35, -0.45, [-0.41, -0.41, None, -0.4, -0.45]],
            [0.15, -0.25, None, None, [None] * 5],     # nothing on the strip, nothing on the board
        ])

    def test_the_board(self):
        # one station each: a body point inside the board, a panel point inside it, one outside,
        # one exactly at its edge (the cells are closed: on the board), and a station with nothing on it
        body = [cm(0.69, -0.30, 0.05), cm(0.71, -0.40, 0.05),
                cm(-0.7, -0.45, 0.15), cm(0.2, -0.25, 0.15),
                cm(0.9, -0.35, 0.25), cm(-0.95, -0.10, 0.25)]
        panel = [cm(-0.6, -0.42, 0.06), cm(0.8, -0.50, 0.07)]
        u = BM.underside(dots(body), [dots(panel)], self.at, 0.7)
        self.assertEqual([r[3] for r in u['profile']], [-0.42, -0.45, None])
        self.assertEqual([r[4] for r in u['profile']], [[-0.42, None, None, None, -0.3],
                                                         [-0.45, None, None, -0.25, None], [None] * 5])
        self.assertEqual([r[1] for r in u['profile']], [-0.5, -0.45, -0.35])   # the full width is unchanged
        self.assertEqual(u['boardHalfWidth'], 0.7)

    def test_the_lanes(self):
        # board 0.5: lanes 0.2 m wide, edges -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, each lane closed. A point
        # exactly on an edge between two lanes is in both; x = -b and x = +b are on the board (lanes 0
        # and 4); an empty lane is None; the least of the lanes is the board's value. Lane 0 is on the
        # car's right (x < 0), lane 4 on its left.
        body = [cm(-0.5, -0.60, 0.05), cm(0.5, -0.61, 0.05),        # on the board's edges: lanes 0 and 4
                cm(-0.3, -0.31, 0.05), cm(-0.30001, -0.32, 0.05),   # on lanes 0/1's edge; just under it: lane 0
                cm(-0.1, -0.33, 0.05), cm(0.1, -0.34, 0.05),         # on lanes 1/2's and 2/3's edges
                cm(0.3, -0.35, 0.05), cm(0.49999, -0.36, 0.05),      # on lanes 3/4's edge; inside lane 4
                cm(0.2, -0.20, 0.15), cm(0.25, -0.21, 0.15)]         # one lane only, the others empty
        u = BM.underside(dots(body), [], self.at, 0.5)
        self.assertEqual(u['lanes'], 5)
        self.assertEqual(u['profile'][0][3:], [-0.61, [-0.6, -0.33, -0.34, -0.35, -0.61]])
        self.assertEqual(u['profile'][1][3:], [-0.21, [None, None, None, -0.21, None]])
        self.assertEqual(u['profile'][0][1], -0.61)

    def test_the_lane_edges(self):
        # -b + k 2b / 5, exact to the decimals x has (the board has 4 decimals, so every edge has at most 5)
        self.assertEqual(BM.lane_edges(0.6895), [-0.6895, -0.4137, -0.1379, 0.1379, 0.4137, 0.6895])
        self.assertEqual(BM.lane_edges(0.603), [-0.603, -0.3618, -0.1206, 0.1206, 0.3618, 0.603])
        # on six of the cars' widths, each edge is the decimal it should be (exact equality with an x)
        for b in (0.53, 0.549, 0.5925, 0.6245, 0.7125, 0.7395):
            self.assertEqual(BM.lane_edges(b), [round(-b + k * 0.4 * b, 5) for k in range(6)], b)

    def test_the_board_half_width(self):
        # the narrower room between the wheels: track / 2 less the widest tyre / 2, per axle
        self.assertEqual(BM.board_half_width({'front': 1.6, 'rear': 1.5},
                                             {'front': [0.2, 0.25], 'rear': [0.3, 0.22]}), 0.6)
        self.assertEqual(BM.board_half_width({'front': 1.4229999780654907, 'rear': 1.4470000267028809},
                                             {'front': [0.2370000034570694, 0.1459999978542328],
                                              'rear': [0.3149999976158142, 0.19499999284744263]}), 0.5660)
        with self.assertRaisesRegex(AssertionError, 'no tyre'):
            BM.board_half_width({'front': 1.6, 'rear': 1.5}, {'front': [0.2], 'rear': []})

    def test_the_tyre_widths_of_a_car(self):
        # the compound's own physics where the tyre lists it, else its first; the class default where
        # the asset stores no width; the size code where it stores 0
        ref = lambda row: {'Row': row}
        wheel_rows = {'WF': {'Tire': ref('T1')}, 'WR': {'Tire': ref('T2')}, 'WS': {'Tire': ref('T3')}}
        tire_rows = {'T1': {'DimensionCode': '235/45R15', 'PhysicsData': [(ref('TarmacSoft'), '/a/S'), (ref('TarmacHard'), '/a/H')]},
                     'T2': {'DimensionCode': '315/35R15', 'PhysicsData': [(ref('TarmacSoft'), '/a/R')]},
                     'T3': {'DimensionCode': '145/80R15', 'PhysicsData': [(ref('FullSnow'), '/a/Z')]}}
        widths = {'/a/S': 0.237, '/a/H': 0.24, '/a/R': None, '/a/Z': 0.0}
        wheels = [(ref('TarmacSoft'), {'Front': ref('WF'), 'Rear': ref('WR')}),
                  (ref('TarmacHard'), {'Front': ref('WF'), 'Rear': ref('WR')}),
                  (ref('GravelSoft'), {'Front': ref('WS'), 'Rear': ref('WS')})]
        self.assertEqual(BM.tyre_widths(wheels, wheel_rows, tire_rows, widths),
                         {'front': [0.237, 0.24, 0.145], 'rear': [0.15, 0.15, 0.145]})

    def test_a_point_on_a_boundary_is_in_the_station_above(self):
        u = BM.underside(dots([cm(0, -0.3, 0.1), cm(0, -0.2, 0.05)]), [], self.at, 0.6)
        self.assertEqual([r[0] for r in u['profile']], [0.05, 0.15])
        # the corner-point readings put it in the station above; a lane cell is closed, so it is in both
        self.assertEqual([r[1:4] for r in u['profile']], [[-0.2, -0.2, -0.3], [-0.3, -0.3, -0.3]])

    def test_the_pitch_and_the_offset(self):
        # (10, 100, 20) cm, pitched 1 degree, offset (1, 2, -3) cm: forward 100 cos 1 + 20 sin 1 =
        # 100.3338, up -100 sin 1 + 20 cos 1 = 18.2517; in the body x (10 + 1) / 100 = 0.11,
        # y (18.2517 - 3) / 100 = 0.1525, z (100.3338 + 2) / 100 = 1.0233
        u = BM.underside(dots([(10.0, 100.0, 20.0)]), [], BM.body_frame((1.0, 2.0, -3.0), 1.0), 0.6)
        self.assertEqual((u['zRear'], u['zFront'], u['halfWidth']), (1.0233, 1.0233, 0.11))
        self.assertEqual(u['profile'], [[1.05, 0.1525, 0.1525, 0.1525, [None, None, 0.1525, None, None]]])

    def test_an_empty_station_inside_the_body_is_refused(self):
        with self.assertRaisesRegex(AssertionError, 'no vertex between z 0.10 and 0.20'):
            BM.underside(dots([cm(0, -0.3, 0.05), cm(0, -0.3, 0.25)]), [], self.at, 0.6)

    def test_the_sanity_checks(self):
        rows = [[round(-1.95 + 0.1 * k, 4), -0.36, -0.35, -0.355, [None, -0.3, -0.355, -0.35, None]]
                for k in range(40)]
        good = {'zRear': -1.95, 'zFront': 1.95, 'halfWidth': 0.9, 'boardHalfWidth': 0.6, 'lanes': 5, 'step': 0.1,
                'profile': rows}
        BM.check_underside(good, 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the body is 2.000 m long'):
            BM.check_underside(dict(good, zRear=-1.0, zFront=1.0), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the lowest centre-strip y'):
            BM.check_underside(dict(good, profile=[[r[0], -0.6, -0.6, -0.6, [-0.6] * 5] for r in rows]), 'car')

    def test_the_sanity_checks_of_the_board(self):
        rows = [[round(-1.95 + 0.1 * k, 4), -0.36, -0.35, -0.355, [-0.355, None, -0.35, None, None]]
                for k in range(40)]
        good = {'zRear': -1.95, 'zFront': 1.95, 'halfWidth': 0.9, 'boardHalfWidth': 0.6, 'lanes': 5, 'step': 0.1,
                'profile': rows}

        def row(at, value):
            lanes = [None] * 5 if value is None else [value, None, None, None, None]
            return [r[:3] + [value, lanes] if k == at else r for k, r in enumerate(rows)]
        # equal to either neighbour is fine; a row with no centre strip may have a board or not
        BM.check_underside(dict(good, profile=row(3, -0.36)), 'car')
        BM.check_underside(dict(good, profile=row(3, -0.35)), 'car')
        BM.check_underside(dict(good, profile=[[r[0], r[1], None, None, [None] * 5] if k == 3 else r
                                               for k, r in enumerate(rows)]), 'car')
        BM.check_underside(dict(good, boardHalfWidth=0.3), 'car')
        BM.check_underside(dict(good, boardHalfWidth=0.9), 'car')
        # read from the surfaces, the board can be under every corner point of its station (round 128)
        BM.check_underside(dict(good, profile=row(3, -0.37)), 'car')
        with self.assertRaisesRegex(AssertionError, r'^car: at z -1.65 the board\'s y -0.34 is over the centre strip\'s -0.35'):
            BM.check_underside(dict(good, profile=row(3, -0.34)), 'car')
        with self.assertRaisesRegex(AssertionError, r'^car: at z -1.65 the board\'s y None'):
            BM.check_underside(dict(good, profile=row(3, None)), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the row at z -1.65 has 4 values'):
            BM.check_underside(dict(good, profile=[r[:4] if k == 3 else r for k, r in enumerate(rows)]), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: 4 lanes'):
            BM.check_underside(dict(good, lanes=4), 'car')
        with self.assertRaisesRegex(AssertionError, r'^car: at z -1.65 the lanes \[-0.355, -0.35\] where 5'):
            BM.check_underside(dict(good, profile=[r[:4] + [[-0.355, -0.35]] if k == 3 else r
                                                   for k, r in enumerate(rows)]), 'car')
        with self.assertRaisesRegex(AssertionError, r"^car: at z -1.65 the least of the lanes is -0.35, the board's y -0.355"):
            BM.check_underside(dict(good, profile=[r[:4] + [[None, None, -0.35, None, -0.3]] if k == 3 else r
                                                   for k, r in enumerate(rows)]), 'car')
        with self.assertRaisesRegex(AssertionError, r"^car: at z -1.65 the least of the lanes is None, the board's y -0.355"):
            BM.check_underside(dict(good, profile=[r[:4] + [[None] * 5] if k == 3 else r
                                                   for k, r in enumerate(rows)]), 'car')
        with self.assertRaisesRegex(AssertionError, r"^car: at z -1.65 the least of the lanes is -0.4, the board's y None"):
            BM.check_underside(dict(good, profile=[[r[0], r[1], None, None, [None, -0.4, None, None, None]] if k == 3
                                                   else r for k, r in enumerate(rows)]), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the board is 0.29 m wide each side'):
            BM.check_underside(dict(good, boardHalfWidth=0.29), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the board is 0.91 m wide each side'):
            BM.check_underside(dict(good, boardHalfWidth=0.91), 'car')


class Surfaces(unittest.TestCase):
    """The board and the lanes from the triangles (round 128). Board 0.5: lane edges -0.5, -0.3, -0.1,
    0.1, 0.3, 0.5; stations 0.1 m. Every value below worked out by hand."""
    at = staticmethod(BM.body_frame((0, 0, 0), 0))

    def lanes_of(self, mesh, z0, z1, board=0.5):
        u = BM.underside(spine(z0, z1), [mesh], self.at, board)
        return {r[0]: r[3:] for r in u['profile']}

    def test_a_large_triangle_with_no_corner_in_a_cell(self):
        # corners (x, y, z) (-0.5, -0.35, -0.5), (0.5, -0.35, -0.5), (0, -0.25, 0.5): y = -0.3 + 0.1 z.
        # Station 0 (z 0 to 0.1): the triangle spans x -0.25 .. 0.25 at z 0, -0.2 .. 0.2 at z 0.1, so it
        # reaches lanes 1, 2, 3 and not 0 or 4; lowest at z 0: -0.3. No corner of it there.
        rows = self.lanes_of(tris([(-0.5, -0.35, -0.5), (0.5, -0.35, -0.5), (0, -0.25, 0.5)]), -0.45, 0.45)
        self.assertEqual(rows[0.05], [-0.3, [None, -0.3, -0.3, -0.3, None]])
        self.assertEqual(rows[-0.45], [-0.35, [-0.35] * 5])

    def test_a_triangle_sloping_across_a_station_gives_it_the_edge_s_height(self):
        # corners (0, -0.2, 0.05), (0.04, -0.2, 0.05), (0.02, -0.4, 0.25): y = -0.2 - (z - 0.05) along
        # the car. Station 0 is lowest at its edge z 0.1: -0.25; station 1, which the triangle only
        # crosses, at z 0.2: -0.35; station 2 at the corner: -0.4. All in lane 2.
        rows = self.lanes_of(tris([(0, -0.2, 0.05), (0.04, -0.2, 0.05), (0.02, -0.4, 0.25)]), 0.05, 0.25)
        self.assertEqual(rows[0.05], [-0.25, [None, None, -0.25, None, None]])
        self.assertEqual(rows[0.15], [-0.35, [None, None, -0.35, None, None]])
        self.assertEqual(rows[0.25], [-0.4, [None, None, -0.4, None, None]])

    def test_a_vertical_panel_counts(self):
        # in the plane x = 0, a line in plan: corners (0, -0.2, 0.05), (0, -0.45, 0.05), (0, -0.2, 0.15).
        # Station 0 holds its lowest corner, -0.45; station 1 its part from z 0.1, whose lowest point
        # is on the edge from (0, -0.45, 0.05) to (0, -0.2, 0.15) at z 0.1: -0.325.
        rows = self.lanes_of(tris([(0, -0.2, 0.05), (0, -0.45, 0.05), (0, -0.2, 0.15)]), 0.05, 0.15)
        self.assertEqual(rows[0.05], [-0.45, [None, None, -0.45, None, None]])
        self.assertEqual(rows[0.15], [-0.325, [None, None, -0.325, None, None]])

    def test_a_cell_no_triangle_reaches_is_null(self):
        rows = self.lanes_of(tris([(0.35, -0.3, 0.02), (0.45, -0.3, 0.02), (0.4, -0.3, 0.08)]), 0.05, 0.25)
        self.assertEqual(rows[0.05], [-0.3, [None, None, None, None, -0.3]])
        self.assertEqual(rows[0.15], [None, [None] * 5])

    def test_zero_area_triangles_do_not_stop_the_build(self):
        # a point (three equal corners), and three corners on one vertical line
        mesh = tris([(0, -0.3, 0.05)] * 3, [(0.2, -0.3, 0.05), (0.2, -0.4, 0.05), (0.2, -0.35, 0.05)])
        rows = self.lanes_of(mesh, 0.05, 0.05)
        self.assertEqual(rows[0.05], [-0.4, [None, None, -0.3, -0.4, None]])

    def test_the_cells_are_closed(self):
        # a corner exactly on station 0/1's edge (z 0.1) and on lanes 2/3's edge (x 0.1) is in all four
        # cells around it; one on x = +b is on the board
        mesh = tris([(0.1, -0.5, 0.1), (0.15, -0.2, 0.15), (0.12, -0.2, 0.12)],
                    [(0.5, -0.6, 0.25), (0.45, -0.3, 0.25), (0.48, -0.3, 0.28)])
        rows = self.lanes_of(mesh, 0.05, 0.25)
        self.assertEqual(rows[0.05], [-0.5, [None, None, -0.5, -0.5, None]])
        self.assertEqual(rows[0.15], [-0.5, [None, None, -0.5, -0.5, None]])
        self.assertEqual(rows[0.25], [-0.6, [None, None, None, None, -0.6]])

    def test_a_surface_is_never_above_the_corner_points_of_its_cell(self):
        # many small triangles; the corner-point reading of round 127 (each corner in the station
        # `station` gives it and the lane round 127's half-open rule gives it) worked out here, against the surfaces
        rng = random.Random(127)
        triangles = []
        for _ in range(400):
            x, z, y = rng.uniform(-0.6, 0.6), rng.uniform(-0.45, 0.45), rng.uniform(-0.5, -0.1)
            triangles.append([(round(x + rng.uniform(-0.15, 0.15), 5), round(y + rng.uniform(-0.1, 0.1), 5),
                               round(z + rng.uniform(-0.15, 0.15), 5)) for _ in range(3)])
        u = BM.underside(spine(-0.65, 0.65), [tris(*triangles)], self.at, 0.5)
        edges = BM.lane_edges(0.5)
        corner = {}
        for t in triangles:
            for p in t:
                x, y, z = self.at(cm(*p))
                # round 127's rule: edges[k] <= x < edges[k + 1], x = -b and x = +b in no lane
                lane = next((k for k in range(5) if edges[k] <= x < edges[k + 1] and x > edges[0]), None)
                if lane is not None:
                    key = (BM.station(z), lane)
                    corner[key] = min(corner.get(key, y), y)
        rows = {BM.station(r[0]): r for r in u['profile']}
        checked = 0
        for (k, lane), y in corner.items():
            got = rows[k][4][lane]
            self.assertIsNotNone(got)
            self.assertLessEqual(got, round(y, 4), (k, lane))
            checked += 1
        self.assertGreater(checked, 50)                 # nearly every cell of the 13 stations x 5 lanes
        for r in u['profile']:
            lanes = [y for y in r[4] if y is not None]
            self.assertEqual(r[3], min(lanes) if lanes else None)


FOLDER = '/Game/Vehicles/Group4/LanciaStratos/'


class WhichMeshes(unittest.TestCase):
    def test_the_body_its_panels_and_the_collider_skin_are_taken(self):
        for rest in ('Deformable/SK_Body', 'Deformable/SK_DoorFL', 'Deformable/SK_AuxLights',
                     'DeformableCollider/SK_ColliderSkin'):
            self.assertTrue(BM.is_body_mesh_path(FOLDER + rest, FOLDER), rest)

    def test_skeletons_other_folders_and_other_assets_are_not(self):
        for path in (FOLDER + 'Deformable/SK_AuxLights_Skeleton1', FOLDER + 'Deformable/S_Body',
                     FOLDER + 'DeformableCollider/SK_ColliderSkin_PhysicsAsset', FOLDER + 'Animated/SK_Suspension',
                     FOLDER + 'Deformable/Parts/SK_Door', '/Game/Vehicles/Group4/AlpineA110/Deformable/SK_Body'):
            self.assertFalse(BM.is_body_mesh_path(path, FOLDER), path)

    def test_exactly_one_body_mesh(self):
        paths = [FOLDER + 'Deformable/SK_Body', FOLDER + 'Deformable/SK_Hood', FOLDER + 'DeformableCollider/SK_ColliderSkin']
        self.assertEqual(BM.body_mesh_path(paths, FOLDER, 'car'), FOLDER + 'Deformable/SK_Body')
        with self.assertRaisesRegex(AssertionError, r"^car: 2 body meshes \(Deformable/SK_Body\*\) where exactly one, "
                                                    r"Deformable/SK_Body, was expected: \['SK_Body', 'SK_Body_LOD'\]"):
            BM.body_mesh_path(paths + [FOLDER + 'Deformable/SK_Body_LOD'], FOLDER, 'car')
        with self.assertRaisesRegex(AssertionError, r'^car: 0 body meshes'):
            BM.body_mesh_path(paths[1:], FOLDER, 'car')
        with self.assertRaisesRegex(AssertionError, r"^car: 1 body meshes .*\['SK_Body2'\]"):
            BM.body_mesh_path(paths[1:] + [FOLDER + 'Deformable/SK_Body2'], FOLDER, 'car')


SCS_NAMES = ['Root_Boot', 'DeformableCollider', 'BC_CarAvatar_C', 'Boot_Component']


def scs_node(fragments=(0x400, 0xa01, 0x501), values=None, trailer=4):
    """An SCS_Node export: the header's fragments (by default properties 0, 1; 3 to 7; 9, 10), the
    values, a 4-byte trailer."""
    if values is None:
        values = (struct.pack('<ii', -5, 7) + struct.pack('<II', 0, 0) + struct.pack('<II', 1, 0)
                  + struct.pack('<II', 2, 0) + b'\x01' + struct.pack('<iii', 2, 88, 99) + bytes(range(16))
                  + struct.pack('<II', 3, 0))
    return b''.join(struct.pack('<H', f) for f in fragments) + values + b'\x00' * trailer


class ScsNode(unittest.TestCase):
    name_of = staticmethod(lambda i, n: SCS_NAMES[i] if n == 0 else f'{SCS_NAMES[i]}_{n - 1}')
    export_name = staticmethod(lambda v: f'export {v}')

    def read(self, b):
        return BM.read_scs_node(b, self.name_of, self.export_name, 'BC_Car: SCS_Node 65')

    def test_reads_every_property(self):
        self.assertEqual(self.read(scs_node()), {
            'ComponentClass': -5, 'ComponentTemplate': 'export 7', 'AttachToName': 'Root_Boot',
            'ParentComponentOrVariableName': 'DeformableCollider', 'ParentComponentOwnerClassName': 'BC_CarAvatar_C',
            'bIsParentComponentNative': True, 'ChildNodes': [88, 99], 'InternalVariableName': 'Boot_Component'})

    def test_refuses_a_zero_mask_a_property_it_does_not_know_and_a_wrong_length(self):
        with self.assertRaisesRegex(AssertionError, '^BC_Car: SCS_Node 65: zero mask'):
            self.read(scs_node(fragments=(0x480, 0xa01, 0x501)))
        with self.assertRaisesRegex(AssertionError, '^BC_Car: SCS_Node 65: property 2 is not one of an SCS_Node'):
            self.read(scs_node(fragments=(0x600, 0x800, 0x501)))
        with self.assertRaisesRegex(AssertionError, r'^BC_Car: SCS_Node 65: read to byte \d+ of \d+'):
            self.read(scs_node(trailer=5))


FIAT = 'fiat-131-abarth-1976'
RL = 'Lights_RL_Component_GEN_VARIABLE'
SKELETAL = [69, 70, 87, 105, 144]


class Components(unittest.TestCase):
    def test_float_noise_is_not_a_transform(self):
        BM.assert_unmoved({'RelativeRotation': [0.0, 0.0, 2.3e-13], 'RelativeScale3D': [0.99999994, 1.0, 1.0]}, 'x')
        BM.assert_unmoved({}, 'x')
        with self.assertRaisesRegex(AssertionError, r'^car: Hood has RelativeLocation \[0.0, 0.002, 0.0\]'):
            BM.assert_unmoved({'RelativeLocation': [0.0, 0.002, 0.0]}, 'car: Hood')
        with self.assertRaisesRegex(AssertionError, r'^x has RelativeScale3D'):
            BM.assert_unmoved({'RelativeScale3D': [0.999, 1.0, 1.0]}, 'x')

    def test_a_listed_offset_that_is_still_there_is_accepted(self):
        got = BM.check_held(FIAT, 'Root_ExtLightsRL', [
            (RL, SKELETAL, {'RelativeLocation': [0.0, -1.282806280399711, -8.886308940997497e-08]}),
            ('LicensePlateLight_L_GEN_VARIABLE', [0, 1, 4, 6], None)])
        self.assertEqual(got, {RL})

    def test_a_listed_offset_that_changed_stops_the_build(self):
        with self.assertRaisesRegex(AssertionError, rf'^{FIAT}: {RL} has RelativeLocation \[0.0, -1.3, 0.0\]'):
            BM.check_held(FIAT, 'Root_ExtLightsRL', [(RL, SKELETAL, {'RelativeLocation': [0.0, -1.3, 0.0]})])

    def test_an_offset_that_is_not_listed_stops_the_build(self):
        with self.assertRaisesRegex(AssertionError, rf'^lancia-stratos: {RL} has RelativeLocation'):
            BM.check_held('lancia-stratos', 'Root_ExtLightsRL', [(RL, SKELETAL, {'RelativeLocation': [0.0, -1.282806, 0.0]})])

    def test_a_listed_offset_that_is_gone_stops_the_build(self):
        listed = {name for slug, name in BM.KNOWN_COMPONENT_OFFSETS if slug == FIAT}
        self.assertEqual(len(listed), 4)
        BM.check_known_seen(FIAT, listed | {'Body_Component_GEN_VARIABLE'})
        BM.check_known_seen('lancia-stratos', set())
        with self.assertRaisesRegex(AssertionError, rf"^{FIAT}: the known component offsets of \['{RL}'\] are gone"):
            BM.check_known_seen(FIAT, listed - {RL})

    def test_a_skeletal_mesh_template_that_does_not_decode_stops_the_build(self):
        with self.assertRaisesRegex(AssertionError, r'^car: Boot_Component_GEN_VARIABLE \(hanging from Root_Boot\) '
                                                    r'lists a skeletal mesh but does not read as a skeletal mesh component'):
            BM.check_held('car', 'Root_Boot', [('Boot_Component_GEN_VARIABLE', SKELETAL, None),
                                              ('Boot_Spoiler_Component_GEN_VARIABLE', SKELETAL, {})])

    def test_a_bone_without_a_skeletal_mesh_component_stops_the_build(self):
        with self.assertRaisesRegex(AssertionError, r'^car: no skeletal mesh component hangs from Root_Boot'):
            BM.check_held('car', 'Root_Boot', [('Boot_ConstraintTransform_GEN_VARIABLE', [6], None)])


if __name__ == '__main__':
    unittest.main()
