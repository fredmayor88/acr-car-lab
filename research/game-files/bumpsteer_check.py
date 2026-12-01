"""Independent check of the Stratos front suspension's toe and camber against wheel travel.

A different formulation from the site's solver (js/setups/kinematics.js): minimal coordinates.
The lower arm turns by one angle about its hinge; the hub hangs on the arm's ball joint and has
three rotations; the two upper rods, the steering rod and the wheel-centre height close it.
Points are the game's (metres from the wheel centre at design: x inboard, y up, z forward).
"""
import math

# the game's joints (DA_LanciaStratosHF_Suspension_Front)
ROD_IN, ROD_OUT = (0.32, 0.011, 0.0925), (0.12, 0.025, 0.115)
UCA_F_IN, UCA_R_IN, UCA_OUT = (0.365, 0.13, 0.124), (0.365, 0.12, -0.056), (0.145, 0.17, -0.011)
HINGE_A, HINGE_B = (0.4535, -0.0985, 0.317), (0.4535, -0.1155, -0.033)
BALL = (0.095, -0.105, 0.0085)

sub = lambda a, b: tuple(x - y for x, y in zip(a, b))
add = lambda a, b: tuple(x + y for x, y in zip(a, b))
dot = lambda a, b: sum(x * y for x, y in zip(a, b))
norm = lambda a: math.sqrt(dot(a, a))
scale = lambda a, k: tuple(x * k for x in a)
cross = lambda a, b: (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def rodrigues(v, axis, ang):
    """v turned by ang about the unit axis."""
    c, s = math.cos(ang), math.sin(ang)
    return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)))


def rot(rv, p):
    th = norm(rv)
    if th < 1e-14:
        return add(p, cross(rv, p))
    return rodrigues(p, scale(rv, 1 / th), th)


AXIS = scale(sub(HINGE_B, HINGE_A), 1 / norm(sub(HINGE_B, HINGE_A)))
L_F, L_R, L_S = norm(sub(UCA_F_IN, UCA_OUT)), norm(sub(UCA_R_IN, UCA_OUT)), norm(sub(ROD_IN, ROD_OUT))


def residuals(q, travel, rod_delta=0.0):
    theta, rv = q[0], q[1:4]
    ball = add(HINGE_A, rodrigues(sub(BALL, HINGE_A), AXIS, theta))      # the arm's ball joint now
    t = sub(ball, rot(rv, BALL))                                         # hub translation: its ball point sits there
    at = lambda p: add(rot(rv, p), t)
    return [norm(sub(at(UCA_OUT), UCA_F_IN)) - L_F,
            norm(sub(at(UCA_OUT), UCA_R_IN)) - L_R,
            norm(sub(at(ROD_OUT), ROD_IN)) - (L_S + rod_delta),
            t[1] - travel]


def solve_lin(A, b):
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c]))
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                M[r] = [x - f * y for x, y in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def solve(travel, rod_delta=0.0, q=None):
    q = list(q or [0.0, 0.0, 0.0, 0.0])
    for _ in range(60):
        r = residuals(q, travel, rod_delta)
        if max(abs(x) for x in r) < 1e-13:
            break
        J = [[0.0] * 4 for _ in range(4)]
        for i in range(4):
            h = 1e-7
            qp = q[:]; qp[i] += h
            qm = q[:]; qm[i] -= h
            rp, rm = residuals(qp, travel, rod_delta), residuals(qm, travel, rod_delta)
            for k in range(4):
                J[k][i] = (rp[k] - rm[k]) / (2 * h)
        step = solve_lin(J, [-x for x in r])
        q = [a + b for a, b in zip(q, step)]
    heading, up = rot(q[1:4], (0, 0, 1)), rot(q[1:4], (0, 1, 0))
    toe_in = math.degrees(math.atan2(heading[0], heading[2]))          # front of the wheel inboard = toe-in
    camber = -math.degrees(math.atan2(up[0], up[1]))                   # top inboard = negative
    return q, toe_in, camber


q0, toe0, cam0 = solve(0.0)
print('design: toe-in %.4f camber %.4f (both should be 0)' % (toe0, cam0))
print('car higher by (mm) -> toe-in per wheel (deg), camber change (deg, + = less negative)')
q = q0
for h in (10, 20, 30, 36.8, 40):
    q, toe, cam = solve(-h / 1000, q=q)
    print('  +%-5s toe-in %+.3f  camber %+.3f' % (h, toe - toe0, cam - cam0))
q = q0
for h in (10, 20):
    q, toe, cam = solve(h / 1000, q=q)
    print('  -%-5s toe-in %+.3f  camber %+.3f' % (h, toe - toe0, cam - cam0))
for d in (0.001, -0.001):
    _, toe, _ = solve(0.0, rod_delta=d, q=q0)
    print('rod %+.3f m at design height: toe-in %+.3f deg  (the game shortens the front rod for a positive Toe)' % (d, toe - toe0))
