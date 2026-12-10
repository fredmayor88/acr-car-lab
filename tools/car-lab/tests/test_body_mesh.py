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
        u = BM.underside(body, [panel], self.at)
        self.assertEqual(u['step'], 0.1)
        self.assertEqual((u['zRear'], u['zFront']), (-0.19, 0.18))     # body and panels
        self.assertEqual(u['halfWidth'], 0.6)                          # the body alone
        self.assertEqual(u['profile'], [
            [-0.15, -0.33, -0.33],
            [-0.05, -0.2, -0.2],
            [0.05, -0.45, -0.35],        # |x| = 0.3 is outside the strip, 0.299 inside
            [0.15, -0.25, None],         # nothing on the strip
        ])

    def test_a_point_on_a_boundary_is_in_the_station_above(self):
        u = BM.underside([cm(0, -0.3, 0.1), cm(0, -0.2, 0.05)], [], self.at)
        self.assertEqual([r[0] for r in u['profile']], [0.05, 0.15])

    def test_the_pitch_and_the_offset(self):
        # (10, 100, 20) cm, pitched 1 degree, offset (1, 2, -3) cm: forward 100 cos 1 + 20 sin 1 =
        # 100.3338, up -100 sin 1 + 20 cos 1 = 18.2517; in the body x (10 + 1) / 100 = 0.11,
        # y (18.2517 - 3) / 100 = 0.1525, z (100.3338 + 2) / 100 = 1.0233
        u = BM.underside([(10.0, 100.0, 20.0)], [], BM.body_frame((1.0, 2.0, -3.0), 1.0))
        self.assertEqual((u['zRear'], u['zFront'], u['halfWidth']), (1.0233, 1.0233, 0.11))
        self.assertEqual(u['profile'], [[1.05, 0.1525, 0.1525]])

    def test_an_empty_station_inside_the_body_is_refused(self):
        with self.assertRaisesRegex(AssertionError, 'no vertex between z 0.10 and 0.20'):
            BM.underside([cm(0, -0.3, 0.05), cm(0, -0.3, 0.25)], [], self.at)

    def test_the_sanity_checks(self):
        rows = [[round(-1.95 + 0.1 * k, 4), -0.35, -0.35] for k in range(40)]
        good = {'zRear': -1.95, 'zFront': 1.95, 'halfWidth': 0.9, 'step': 0.1, 'profile': rows}
        BM.check_underside(good, 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the body is 2.000 m long'):
            BM.check_underside(dict(good, zRear=-1.0, zFront=1.0), 'car')
        with self.assertRaisesRegex(AssertionError, '^car: the lowest centre-strip y'):
            BM.check_underside(dict(good, profile=[[r[0], r[1], -0.6] for r in rows]), 'car')


if __name__ == '__main__':
    unittest.main()
