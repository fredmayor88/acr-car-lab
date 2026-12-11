"""tools/body_mesh.py: the SkeletalMesh reader on a small synthetic export, and the underside."""
import os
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


def export(vertices=VERTICES, quaternions=(IDENTITY,) * 3, counts=None, after=None):
    """A SkeletalMesh export cut down to what the reader looks for: an unversioned property header
    and some property bytes, the bounds (box of VERTICES, prefixed by the object's int32 0 and the
    strip flags 05 00), a three-bone skeleton (Root, Root_Boot under Root, Root_Hood under
    Root_Boot), other bytes, LOD 0's position buffer, and the vertex buffer's header after it.
    `counts`: the position buffer's two counts; `after`: the following buffer's vertex count."""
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


class Underside(unittest.TestCase):
    at = staticmethod(BM.body_frame((0, 0, 0), 0))

    def test_stations_strip_and_extents(self):
        body = [cm(0.299, -0.35, 0.05), cm(0.3, -0.40, 0.06), cm(-0.3, -0.41, 0.07), cm(0.5, -0.45, 0.08),
                cm(0.0, -0.30, -0.15), cm(0.1, -0.20, -0.05), cm(0.6, -0.25, 0.12)]
        panel = [cm(0.95, -0.10, 0.18), cm(0.0, -0.33, -0.19)]
        u = BM.underside(body, [panel], self.at, 0.5)
        self.assertEqual(u['step'], 0.1)
        self.assertEqual((u['zRear'], u['zFront']), (-0.19, 0.18))     # body and panels
        self.assertEqual(u['halfWidth'], 0.6)                          # the body alone
        self.assertEqual(u['boardHalfWidth'], 0.5)
        self.assertEqual(u['lanes'], 5)
        # lanes 0.2 m wide: edges -0.5, -0.3, -0.1, 0.1, 0.3, 0.5
        self.assertEqual(u['profile'], [
            [-0.15, -0.33, -0.33, -0.33, [None, None, -0.33, None, None]],
            [-0.05, -0.2, -0.2, -0.2, [None, None, None, -0.2, None]],   # x = 0.1: lane 3's lower edge
            # |x| = 0.3 is outside the strip, 0.299 inside; |x| = 0.5 outside the board
            [0.05, -0.45, -0.35, -0.41, [None, -0.41, None, -0.35, -0.4]],
            [0.15, -0.25, None, None, [None] * 5],     # nothing on the strip, nothing on the board
        ])

    def test_the_board(self):
        # one station each: a body vertex inside the board, a panel vertex inside it, one outside,
        # one exactly at its edge (|x| < width), and a station with nothing inside it
        body = [cm(0.69, -0.30, 0.05), cm(0.71, -0.40, 0.05),
                cm(-0.7, -0.45, 0.15), cm(0.2, -0.25, 0.15),
                cm(0.9, -0.35, 0.25), cm(-0.95, -0.10, 0.25)]
        panel = [cm(-0.6, -0.42, 0.06), cm(0.8, -0.50, 0.07)]
        u = BM.underside(body, [panel], self.at, 0.7)
        self.assertEqual([r[3] for r in u['profile']], [-0.42, -0.25, None])
        self.assertEqual([r[4] for r in u['profile']], [[-0.42, None, None, None, -0.3],
                                                         [None, None, None, -0.25, None], [None] * 5])
        self.assertEqual([r[1] for r in u['profile']], [-0.5, -0.45, -0.35])   # the full width is unchanged
        self.assertEqual(u['boardHalfWidth'], 0.7)

    def test_the_lanes(self):
        # board 0.5: lanes 0.2 m wide, edges -0.5, -0.3, -0.1, 0.1, 0.3, 0.5. A vertex exactly on a lane's
        # lower edge is in that lane; x = -b and x = +b are in none; an empty lane is None; the least of
        # the lanes is the board's value. Lane 0 is on the car's right (x < 0), lane 4 on its left.
        body = [cm(-0.5, -0.60, 0.05), cm(0.5, -0.61, 0.05),        # on the board's edges: in no lane
                cm(-0.3, -0.31, 0.05), cm(-0.30001, -0.32, 0.05),   # lane 1's lower edge; just under it: lane 0
                cm(-0.1, -0.33, 0.05), cm(0.1, -0.34, 0.05),         # lane 2's and lane 3's lower edges
                cm(0.3, -0.35, 0.05), cm(0.49999, -0.36, 0.05),      # lane 4's lower edge; the last point inside
                cm(0.2, -0.20, 0.15), cm(0.25, -0.21, 0.15)]         # one lane only, the others empty
        u = BM.underside(body, [], self.at, 0.5)
        self.assertEqual(u['lanes'], 5)
        self.assertEqual(u['profile'][0][3:], [-0.36, [-0.32, -0.31, -0.33, -0.34, -0.36]])
        self.assertEqual(u['profile'][1][3:], [-0.21, [None, None, None, -0.21, None]])
        self.assertEqual(u['profile'][0][1], -0.61)

    def test_the_lane_edges(self):
        # -b + k 2b / 5, exact to the decimals x has (the board has 4 decimals, so every edge has at most 5)
        self.assertEqual(BM.lane_edges(0.6895), [-0.6895, -0.4137, -0.1379, 0.1379, 0.4137, 0.6895])
        self.assertEqual(BM.lane_edges(0.603), [-0.603, -0.3618, -0.1206, 0.1206, 0.3618, 0.603])
        for b in (0.53, 0.549, 0.5925, 0.6245, 0.7125, 0.7395):
            e = BM.lane_edges(b)
            self.assertEqual([BM.lane_of(x, e) for x in e], [None, 1, 2, 3, 4, None], b)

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
        u = BM.underside([cm(0, -0.3, 0.1), cm(0, -0.2, 0.05)], [], self.at, 0.6)
        self.assertEqual([r[0] for r in u['profile']], [0.05, 0.15])

    def test_the_pitch_and_the_offset(self):
        # (10, 100, 20) cm, pitched 1 degree, offset (1, 2, -3) cm: forward 100 cos 1 + 20 sin 1 =
        # 100.3338, up -100 sin 1 + 20 cos 1 = 18.2517; in the body x (10 + 1) / 100 = 0.11,
        # y (18.2517 - 3) / 100 = 0.1525, z (100.3338 + 2) / 100 = 1.0233
        u = BM.underside([(10.0, 100.0, 20.0)], [], BM.body_frame((1.0, 2.0, -3.0), 1.0), 0.6)
        self.assertEqual((u['zRear'], u['zFront'], u['halfWidth']), (1.0233, 1.0233, 0.11))
        self.assertEqual(u['profile'], [[1.05, 0.1525, 0.1525, 0.1525, [None, None, 0.1525, None, None]]])

    def test_an_empty_station_inside_the_body_is_refused(self):
        with self.assertRaisesRegex(AssertionError, 'no vertex between z 0.10 and 0.20'):
            BM.underside([cm(0, -0.3, 0.05), cm(0, -0.3, 0.25)], [], self.at, 0.6)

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
        with self.assertRaisesRegex(AssertionError, r'^car: at z -1.65 the board\'s y -0.37 is under the full width\'s -0.36'):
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
