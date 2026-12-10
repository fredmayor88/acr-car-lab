#!/usr/bin/env python3
"""Write setups-data/<slug>.json: every setup parameter of a car, its legal range or options,
and the game's default setups. Read by the Setups tab (js/setups/).

    python tools/build_setups_data.py [--car lancia-stratos ...] [--paks DIR]

With no --car, every car.

Needs a local Assetto Corsa Rally install and an acr-setup-engineer checkout next to this repo.
It only *imports* acr-setup-engineer's readers; nothing there is written or changed.

Geometry, tyre sizes and disc sizes are not in this file: the page reads them from the
player's own install (js/game/). The one exception is `body`: where the game measures ride
height and where the floor is, from the car's Blueprint (see body_from_blueprint), and where the
engine and the gearbox are, from the car's skeletons (see part_sockets), and the underside of the
body, from its meshes (see underside_of and tools/body_mesh.py). Beside it, `engine`: the
engine's type, size and induction from the game's car table, and its place (see engine_of).

Values use the game's own setting ids and raw values, the ones the save file holds:
`Suspensions.FrontLeft.AdjusterRing` = 0.05, `Brakes.FrontLeft.Disc` = an id from DT_Discs.
The page edits one value per axle and writes it to both corners.
"""
import argparse, json, math, os, re, struct, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
ASE = os.path.abspath(os.path.join(REPO, '..', 'acr-setup-engineer', 'tools', 'car-catalog'))
sys.path.insert(0, ASE)
sys.path.insert(0, os.path.join(REPO, 'research', 'game-files'))

import extract_car_catalog as ECC            # noqa: E402
import decode_setups as D                    # noqa: E402
import extract_default_setups as EDS         # noqa: E402
import mapping as M                          # noqa: E402
from acrpkg import Package                   # noqa: E402
from datatable import rows as dt_rows        # noqa: E402
from unversioned import read_header          # noqa: E402

import car_identity as CI                    # noqa: E402
import body_mesh as BM                       # noqa: E402
sys.path.insert(0, os.path.abspath(os.path.join(ASE, '..', 'gearing-charts')))
import make_gearing_chart as GC              # noqa: E402

# slug -> the car's id in the save file (its DT_Cars row)
SAVE_IDS = {slug: key for key, slug in CI.SLUGS.items()}
# slug -> the car's physics asset, DA_<name> (it names its two suspension assets itself)
CAR_ASSET = {slug: 'DA_' + names[2] for slug, names in GC.CARS.items()}
# slug -> the car's Blueprint (its ride-height pickup points and collision boxes): BC_<name>,
# spelled differently from the physics asset on one car
CAR_BLUEPRINTS = {slug: 'BC_' + names[2] for slug, names in GC.CARS.items()}
CAR_BLUEPRINTS['hyundai-i20-rally2-2021'] = 'BC_HyundaiI20NRally2'
DB_TABLES = ['DT_WheelsSets', 'DT_Wheels', 'DT_Discs', 'DT_Calipers', 'DT_CalipersLists', 'DT_Pads',
             'DT_PadsLists', 'DT_TireCompounds', 'DT_MasterCylinders', 'DT_MasterCylindersLists',
             'DT_MasterCylindersSets', 'DT_MasterCylindersSetsLists']
# The save's value wrapper per DB table: `(Discs:<row>)`.
WRAP = {'Discs': 'Discs', 'Calipers': 'Calipers', 'Pads': 'Pads', 'Gears': 'Gears',
        'LSDRampAngles': 'LSDRampAngles', 'GearsSets': 'GearsSets',
        'MasterCylinders': 'MasterCylinders', 'MasterCylindersSets': 'MasterCylindersSets'}
# The presets asset leaves camber's step unset; the setup screen moves it in 0.1° steps
# (every saved setup holds a multiple of 0.1).
STEP_FALLBACK = {'Camber': 0.1}
PADS = {'SETUP_PADS_SOFT': 'Soft', 'SETUP_PADS_MEDIUM': 'Medium', 'SETUP_PADS_HARD': 'Hard'}
COMPOUND_LABELS = {
    'TarmacSoft': 'Tarmac Soft', 'TarmacMedium': 'Tarmac Medium', 'TarmacHard': 'Tarmac Hard',
    'TarmacWet': 'Tarmac Wet', 'TarmacWinter': 'Tarmac Winter', 'TarmacSnow': 'Tarmac Snow',
    'GravelSoft': 'Gravel Soft', 'GravelMedium': 'Gravel Medium', 'GravelHard': 'Gravel Hard',
    'FullSnow': 'Snow (Studs)'}
SECTION_ORDER = ['Gearbox', 'Suspensions', 'Dampers', 'Axles', 'Differentials', 'Wheels',
                 'Brakes', 'Electronics']


def snap(v):
    return float(f'{v:.7g}')


def label_of(group, suffix, axle):
    for table in (M.SUSPENSION, M.DAMPERS, M.AXLES, M.WHEELS):
        if group in ('Suspensions', 'Dampers', 'Axles', 'Wheels') and suffix in table:
            stem, fo, ro, unit = table[suffix]
            return stem, (fo if axle == 'Front' else ro), unit
    if group == 'Differentials' and suffix in M.DIFFS:
        stem, unit, orders = M.DIFFS[suffix]
        return stem, orders.get(axle, 5000), unit
    if group == 'Gearbox' and suffix in M.GEARBOX:
        name, order, unit = M.GEARBOX[suffix]
        return name, order, unit
    if group == 'Brakes' and suffix in M.BRAKE_PARTS:
        stem, fo, ro, unit = M.BRAKE_PARTS[suffix]
        return stem, (fo if axle == 'Front' else ro), unit
    if group == 'Brakes' and suffix in M.BRAKES_MAIN:
        name, order, unit = M.BRAKES_MAIN[suffix]
        return name, order, unit
    if group == 'Other' and suffix in M.ELECTRONICS:
        name, order, unit = M.ELECTRONICS[suffix]
        return name, order, unit
    return None


def _fragments(b):
    """The unversioned-property header: [(first index, count)] of the values present, and where the
    values start. Raises on a zero mask (not handled; none of the exports read here use one)."""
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


def _vec(b, o):
    return struct.unpack_from('<3d', b, o)


def graphic_frame(pkg):
    """The car Blueprint's class defaults: (graphic_offset, cm; graphic_pitch_rotation, degrees),
    where its root sits relative to the physics body (see body_from_blueprint)."""
    by = {e[2]: i for i, e in enumerate(pkg.exports)}
    cdo = bytes(pkg.export_bytes(by[next(n for n in by if n.startswith('Default__') and n.endswith('_C'))])[1])
    frs, o = _fragments(cdo)
    present = sorted(i for start, n in frs for i in range(start, start + n))
    bases = [b for b in present if all(b + k in present for k in (0, 1, 2, 3, 4, 7, 9))]
    assert len(bases) == 1, f'graphic_offset: {bases}'
    base = bases[0]
    before = [i for i in present if i < base + 7]
    assert all(-3 <= i - base <= 6 for i in before), before
    at_go = o + 4 * len(before)
    go = _vec(cdo, at_go)
    assert abs(go[0]) < 1 and all(abs(v) < 300 for v in go), go
    pitch = struct.unpack_from('<f', cdo, at_go + 24)[0] if base + 8 in present else 0.0
    assert abs(pitch) < 3, pitch
    return go, pitch


def body_from_blueprint(pkg, parts=None):
    """Where the game measures ride height, and where the floor is, in the physics body's frame
    (metres; x left/right, y up, z forward; origin at the body's centre of gravity, the hubs at
    y = BaseY below it, as acr.exe places them). `parts`: {name: a point in the Blueprint's frame,
    cm}, placed the same way (the engine and the gearbox, from part_sockets).

    The Blueprint holds, in centimetres with Y forward and Z up, relative to its own root:
    - RidePickupPointF/R: scene components; one value, RelativeLocation (property 5). Half the cars
      have none: the game then measures at the body's origin (acr.exe, 0x144fbdeaf: a missing
      component gives a zero vector), and `pickup` is None here.
    - CentralBox, HoodBox, BootBox: box colliders; BoxExtent first (property 0), RelativeLocation
      last (property 125), no rotation.
    - the class defaults' graphic_offset and graphic_pitch_rotation: where the root sits relative
      to the physics body. The car class's own properties start with five object pointers;
      graphic_offset is the 8th (base + 7), graphic_pitch_rotation the 9th, p_car_data the 10th,
      and everything stored before graphic_offset is a 4-byte value. Asserted, so a car laid out
      differently stops the build.

    A component at p in the Blueprint is, in the physics body (acr.exe, 0x144fb9730):
    rotate p about the Blueprint's X axis (left/right) by graphic_pitch_rotation degrees, the way
    Unreal rolls (a positive angle lowers what is ahead), then add graphic_offset.

    The engine and the gearbox are not in the Blueprint (nor in the physics, which has no engine
    position): they are the places the game plays their sounds from, sockets of the car's skeletons
    in the same frame (part_sockets). The gearbox is kept only where the body's skeleton (the one
    with the engine's socket) has it (build).
    """
    by = {e[2]: i for i, e in enumerate(pkg.exports)}
    blob = lambda name: bytes(pkg.export_bytes(by[name])[1])

    go, pitch = graphic_frame(pkg)
    at = BM.body_frame(go, pitch)       # Blueprint cm (x, y fwd, z up) -> body frame m (x, y up, z fwd)

    def scene(name):
        """A scene component's RelativeLocation, or None when the Blueprint has no such component."""
        if name not in by:
            return None
        b = blob(name)
        frs, o = _fragments(b)
        assert frs[0][0] == 5, (name, frs)
        return at(_vec(b, o))

    pickup = {'front': scene('RidePickupPointF_GEN_VARIABLE'), 'rear': scene('RidePickupPointR_GEN_VARIABLE')}
    assert (pickup['front'] is None) == (pickup['rear'] is None), pickup
    if pickup['front'] is None:
        pickup = None
    boxes = []
    for name in ('CentralBox_GEN_VARIABLE', 'HoodBox_GEN_VARIABLE', 'BootBox_GEN_VARIABLE'):
        b = blob(name)
        frs, o = _fragments(b)
        assert frs[0] == (0, 1) and frs[-1] == (125, 1) and len(b) - 32 > o + 24, (name, frs)
        ext = _vec(b, o)
        loc = _vec(b, len(b) - 32)      # the last value, before the export's 8-byte trailer
        assert all(0 < v < 400 for v in ext) and all(abs(v) < 400 for v in loc), (name, ext, loc)
        c = at(loc)
        boxes.append({'name': name.split('_GEN_')[0], 'centre': c,
                      'half': [round(ext[0] / 100, 5), round(ext[2] / 100, 5), round(ext[1] / 100, 5)]})
    # the lowest point of the boxes' bottoms (a pitched box's bottom is lower at one end)
    slope = -math.tan(math.radians(pitch))          # the floor's height gained per metre forward
    floor = min(b['centre'][1] - b['half'][1] - abs(slope) * b['half'][2] for b in boxes)
    # the fuel tank's position (a scene component, like the pickups); the driver's eyes: the
    # first-person camera (camera component: RelativeLocation is property 36, after zero to two
    # 4-byte settings). The co-driver has no position of their own in the Blueprint: the driver's,
    # mirrored.
    fuel_tank = scene('FuelTank_GEN_VARIABLE')
    assert fuel_tank, 'FuelTank'
    b = blob('FirstPerson_GEN_VARIABLE')
    frs, o = _fragments(b)
    early = [i for start, n in frs for i in range(start, start + n) if i < 36]
    assert all(i in (4, 5) for i in early) and any(start == 36 for start, _ in frs), ('FirstPerson', frs)
    eye = at(_vec(b, o + 4 * len(early)))
    assert 0.1 < abs(eye[0]) < 0.6 and 0 < eye[1] < 1 and abs(eye[2]) < 1.5, eye
    return {'pickup': pickup, 'floorY': round(floor, 5), 'floorSlope': round(slope, 6), 'boxes': boxes,
            'fuelTank': fuel_tank, **{name: at(cm) for name, cm in (parts or {}).items()},
            'driverEye': eye, 'coDriverEye': [round(-eye[0], 5), eye[1], eye[2]],
            'graphicOffsetCm': [round(v, 4) for v in go], 'graphicPitchDeg': round(pitch, 4)}


# The parts the Setups tab draws besides the crew and the fuel tank, by the skeleton socket the game
# plays their sound from. The game has no size for either.
PART_SOCKETS = {'engine': 'Socket_Audio_Engine', 'gearbox': 'Socket_Audio_Transmission'}
# where a container's listing puts /Game/
GAME_ROOT = '../../../acr/Content/'


def vehicle_folder(pkg):
    """The car's vehicle folder, /Game/Vehicles/<Group>/<Car>: the one folder of the skeletal meshes
    (SK_) its Blueprint uses. The Blueprint's name table also holds other cars' folders (materials
    and textures they share), never their meshes. Asserted: exactly one."""
    folders = {m.group(1) for n in pkg.names
               for m in [re.match(r'(/Game/Vehicles/[^/]+/[^/]+)/(?:[^/]+/)*SK_[^/]+$', n)] if m}
    assert len(folders) == 1, f'vehicle folder: {sorted(folders)}'
    return folders.pop()


def is_skeleton_path(path):
    """A skeleton asset by its name: S_<name>, or one that says Skeleton (S_Body_Skeleton)."""
    base = path.rsplit('/', 1)[-1]
    return base.startswith('S_') or 'Skeleton' in base


def extract_paths(paks, wanted, out_dir):
    """Pull each asset whose game path (/Game/..., no extension) `wanted` accepts out of the paks:
    ECC.extract's way (the same Toc reader and unpacker, the first container that lists a path gives
    it), by path, since a base name like S_Body is in every car's folder. Returns {game path: file}."""
    jobs, found = [], {}
    for entry in sorted(os.listdir(paks)):
        if not entry.endswith('.utoc'):
            continue
        try:
            toc = ECC.Toc(os.path.join(paks, entry))
            listing = toc.files()
        except Exception:
            continue          # the containers ECC.extract skips too
        cas = os.path.join(paks, entry[:-5] + '.ucas')
        for path, idx in listing.items():
            if not (path.startswith(GAME_ROOT) and path.endswith('.uasset')):
                continue
            game = '/Game/' + path[len(GAME_ROOT):-7]
            if game in found or not wanted(game):
                continue
            plan = toc.plan(idx, cas)
            plan['out'] = os.path.join(out_dir, f'{len(jobs)}_{os.path.basename(path)}')
            jobs.append(plan)
            found[game] = plan['out']
    if jobs:
        job_path = os.path.join(out_dir, '_jobs.json')
        with open(job_path, 'w') as fh:
            json.dump(jobs, fh)
        subprocess.run(['node', os.path.join(ECC.TORQUE, 'ooz_unpack.mjs'), job_path],
                       check=True, cwd=ECC.TORQUE, stdout=subprocess.DEVNULL)
    return found


def is_body_mesh_path(path, folder):
    """A mesh the body is drawn from, in a car's vehicle folder (`folder`, ending in /): every
    skeletal mesh of Deformable/ (the body and its panels; a skeleton asset there is not one) and
    DeformableCollider/SK_ColliderSkin (whose bones the panels hang from)."""
    rest = path[len(folder):] if path.startswith(folder) else None
    return rest is not None and (rest == 'DeformableCollider/SK_ColliderSkin' or (
        re.fullmatch(r'Deformable/SK_[^/]+', rest) is not None and not is_skeleton_path(path)))


# USCS_Node's properties by their unversioned index (the engine's schema) and how each is stored
SCS_NODE = {0: ('ComponentClass', 'object'), 1: ('ComponentTemplate', 'object'), 3: ('AttachToName', 'name'),
            4: ('ParentComponentOrVariableName', 'name'), 5: ('ParentComponentOwnerClassName', 'name'),
            6: ('bIsParentComponentNative', 'bool'), 7: ('ChildNodes', 'objects'), 9: ('VariableGuid', 'guid'),
            10: ('InternalVariableName', 'name')}


def scs_nodes(pkg, label):
    """A Blueprint's construction-script nodes: [{property: value}], ComponentTemplate as the name of
    the template's export. Asserted, naming `label`: only the properties of SCS_NODE, no zero mask,
    every value read up to the export's 4-byte trailer."""
    out = []
    for i, e in enumerate(pkg.exports):
        if e[2] != 'SCS_Node':
            continue
        b = bytes(pkg.export_bytes(i)[1])
        try:
            frs, o = _fragments(b)
        except ValueError as err:
            raise AssertionError(f'{label}: SCS_Node {i}: {err}')
        node = {}
        for idx in (k for start, n in frs for k in range(start, start + n)):
            assert idx in SCS_NODE, f'{label}: SCS_Node {i} has property {idx}'
            name, kind = SCS_NODE[idx]
            if kind == 'object':
                v = struct.unpack_from('<i', b, o)[0]
                node[name] = pkg.exports[v - 1][2] if v > 0 else v
                o += 4
            elif kind == 'name':
                node[name] = pkg.name(*struct.unpack_from('<II', b, o))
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
        assert o == len(b) - 4, f'{label}: SCS_Node {i}: read to {o} of {len(b)} bytes'
        out.append(node)
    return out


# A skeletal mesh component's properties, by their unversioned index: the classes from the most
# derived to UActorComponent (SkeletalMeshComponent, SkinnedMeshComponent, MeshComponent,
# PrimitiveComponent, SceneComponent, ActorComponent), as reflect.json has them out of acr.exe.
SKELETAL_COMPONENT = ['0x1492962d0', '0x149162390', '0x149279aa0', '0x1491ae910', '0x14915b7e0', '0x149254c00']
RELATIVE = {235: 'RelativeLocation', 236: 'RelativeRotation', 237: 'RelativeScale3D'}


def skeletal_component(pkg, export, label):
    """A skeletal mesh component's template, decoded: {property: value}; None when the export does
    not read as one (another kind of component: no SkeletalMesh and SkinnedAsset, or values that do
    not end at the export's 8-byte trailer)."""
    from udecode import Dec, R, schema
    props = [p for a in SKELETAL_COMPONENT for p in schema(R[a]['props'])]
    assert all(props[i]['name'] == n for i, n in RELATIVE.items()), \
        [props[i]['name'] for i in RELATIVE]
    i = next(k for k, e in enumerate(pkg.exports) if e[2] == export)
    a, blob = pkg.export_bytes(i)
    pres, o = read_header(pkg.d, a)
    if not {69, 70} <= {idx for idx, _ in pres} or max(idx for idx, _ in pres) >= len(props):
        return None
    dec, got = Dec(pkg.d, pkg.names), {}
    try:
        for idx, zero in pres:
            if zero:
                got[props[idx]['name']] = 0
                continue
            got[props[idx]['name']], o = dec.value(props[idx], o)
    except (KeyError, IndexError, ValueError, NotImplementedError, struct.error):
        return None
    return got if o == a + len(blob) - 8 else None


# The panel components that do carry a transform of their own (ACR 0.7), each left out of the
# placement as the wire-floor research left it: a light 0.7 mm sideways, the Fiat 131's rear lights
# 12.8 mm back and its mirror 0.5 mm out, the 206's doors turned by up to 3.2 degrees about their
# hinge bones. None of them moves any number of the underside: applied in Unreal's way, they leave
# every value of the three cars equal to 0.1 mm. Any other transform, or one of these changed, stops
# the build (assert_unmoved).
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
    1e-3 cm or degree, the float noise some templates hold), scale 1 (within 1e-6); `known`:
    {property: value} it is allowed instead (KNOWN_COMPONENT_OFFSETS), within 1e-5."""
    known = known or {}
    for name in ('RelativeLocation', 'RelativeRotation'):
        v = component.get(name, [0, 0, 0])
        want = known.get(name, [0, 0, 0])
        tolerance = 1e-5 if name in known else 1e-3
        assert all(abs(x - w) < tolerance for x, w in zip(v, want)), f'{where} has {name} {v}'
    s = component.get('RelativeScale3D', [1, 1, 1])
    assert all(abs(x - 1) < 1e-6 for x in s), f'{where} has RelativeScale3D {s}'


def underside_of(slug, bc, avatar, folder, meshes):
    """The underside of the car's body (body_mesh.underside), from the game's own meshes.

    `bc`: the car's Blueprint; `avatar`: its parent Blueprint (BC_CarAvatar); `folder`: its vehicle
    folder (ending in /); `meshes`: {game path: file} of its body meshes (is_body_mesh_path).

    Placement, from the Blueprints' construction scripts: DeformableCollider (SK_ColliderSkin) hangs
    from the car's root; Deformable/SK_Body and every panel hang from that skin's bones, each from
    the bone of its own root bone's name. A panel's vertices are local to that bone (its reference
    pose in the skin, composed from the skin's root); SK_Body's root bone is the skin's root, so its
    vertices are in the Blueprint's frame. Then Blueprint cm -> the physics body, body_frame's way.

    Asserted, naming the car: exactly one SK_Body, hung like the panels; DeformableCollider under the
    root with no socket; neither it (in either Blueprint) nor the skeletal mesh components that hang
    from the panels' bones move what they hold (assert_unmoved), but for KNOWN_COMPONENT_OFFSETS,
    left out of the placement; every panel taken has such a component. A panel whose root bone is not a bone something hangs from under DeformableCollider is
    left out and printed (the Stratos' bonnet light pod, hung off the hood with an offset of its own)."""
    nodes = scs_nodes(bc, slug)
    under = [n for n in nodes if n.get('ParentComponentOrVariableName') == 'DeformableCollider']
    attach = {n['AttachToName'] for n in under if 'AttachToName' in n}
    collider = [n for n in scs_nodes(avatar, 'BC_CarAvatar') if n.get('InternalVariableName') == 'DeformableCollider']
    assert len(collider) == 1 and collider[0].get('ParentComponentOrVariableName') == 'Root' \
        and collider[0].get('bIsParentComponentNative') and 'AttachToName' not in collider[0], \
        f'{slug}: DeformableCollider in BC_CarAvatar: {collider}'
    for pkg, where in ((avatar, 'BC_CarAvatar'), (bc, slug)):
        if any(e[2] == 'DeformableCollider_GEN_VARIABLE' for e in pkg.exports):
            c = skeletal_component(pkg, 'DeformableCollider_GEN_VARIABLE', where)
            assert c is not None, f'{where}: DeformableCollider_GEN_VARIABLE does not read as a skeletal mesh component'
            assert_unmoved(c, f'{where}: DeformableCollider')
        else:
            assert where == slug, 'BC_CarAvatar has no DeformableCollider template'

    skin_path = folder + 'DeformableCollider/SK_ColliderSkin'
    assert skin_path in meshes, f'{slug}: no {skin_path}'
    skin = read_mesh(meshes[skin_path], skin_path, f'{slug} {skin_path}')
    bodies = [p for p in meshes if p == folder + 'Deformable/SK_Body']
    assert len(bodies) == 1, f'{slug}: {len(bodies)} SK_Body in {folder}Deformable'
    body, panels, roots = None, [], set()
    for path in sorted(p for p in meshes if p != skin_path):
        mesh = read_mesh(meshes[path], path, f'{slug} {path}')
        root = mesh['bones'][0][0]
        if root not in attach:
            print(f'{slug}: {path.rsplit("/", 1)[-1]} left out: its root bone {root} is not a bone '
                  f'anything hangs from under DeformableCollider')
            assert path != bodies[0], f'{slug}: SK_Body hangs from {root}, not a bone under DeformableCollider'
            continue
        q, t = BM.bone_transform(skin['bones'], root, f'{slug} {skin_path}')
        placed = BM.place(mesh['positions'], q, t)
        if path == bodies[0]:
            body = placed
        else:
            panels.append(placed)
        roots.add(root)
    seen = set()
    for root in sorted(roots):
        held = [n for n in under if n.get('AttachToName') == root and isinstance(n.get('ComponentTemplate'), str)]
        comps = [(n['ComponentTemplate'], skeletal_component(bc, n['ComponentTemplate'], slug)) for n in held]
        comps = [(name, c) for name, c in comps if c is not None]
        assert comps, f'{slug}: no skeletal mesh component hangs from {root}'
        for name, c in comps:
            assert_unmoved(c, f'{slug}: {name}', KNOWN_COMPONENT_OFFSETS.get((slug, name)))
            seen.add((slug, name))
    missing = sorted(k for k in KNOWN_COMPONENT_OFFSETS if k[0] == slug and k not in seen)
    assert not missing, f'{slug}: the known component offsets {missing} are gone'
    u = BM.underside(body, panels, BM.body_frame(*graphic_frame(bc)))
    BM.check_underside(u, slug)
    return u


def read_mesh(file, path, label):
    """body_mesh.read_mesh on a mesh asset's export of the asset's own name."""
    pkg = Package(open(file, 'rb').read())
    found = [i for i, e in enumerate(pkg.exports) if e[2] == path.rsplit('/', 1)[-1]]
    assert len(found) == 1, f'{label}: {len(found)} exports named as the asset'
    return BM.read_mesh(bytes(pkg.export_bytes(found[0])[1]), pkg.names, label)


def part_sockets(slug, skeletons):
    """Where the game plays the engine's and the gearbox's sounds: {part: (RelativeLocation, cm, in
    the Blueprint's frame; the skeleton's path; the bone)}. `skeletons`: {game path: file} of every
    skeleton asset in the car's vehicle folder.

    A SkeletalMeshSocket export is unversioned property data: SocketName (property 0, a name: an
    index into the name table, then a number), BoneName (1, a name), RelativeLocation (2, three
    doubles), RelativeRotation (3), RelativeScale (4). A socket's name is read with the zero-mask
    reader, so every socket's name is known (a name absent or zero is None, none of the two); a
    package with no sockets gives nothing. Asserted, naming the car: each of the two exactly once in
    the car, its header without a zero mask, properties 0 to 2 present, on a root bone (Root, or a
    name starting with root in any case: the root of another skeleton of the car, on two cars).
    """
    found = {part: [] for part in PART_SOCKETS}
    for path, file in sorted(skeletons.items()):
        pkg = Package(open(file, 'rb').read())
        for i, e in enumerate(pkg.exports):
            if e[2] != 'SkeletalMeshSocket':
                continue
            b = bytes(pkg.export_bytes(i)[1])
            present, o = read_header(b, 0)
            name = pkg.name(*struct.unpack_from('<II', b, o)) if present and present[0] == (0, False) else 'None'
            part = next((p for p, s in PART_SOCKETS.items() if s == name), None)
            if part is None:
                continue
            try:
                frs, o = _fragments(b)
            except ValueError as err:
                raise AssertionError(f'{slug}: {name} in {path}: {err}')
            have = {k for start, n in frs for k in range(start, start + n)}
            assert {0, 1, 2} <= have, f'{slug}: {name} in {path}: properties {sorted(have)}'
            bone = pkg.name(*struct.unpack_from('<II', b, o + 8))
            assert bone.lower().startswith('root'), f'{slug}: {name} in {path} is on the bone {bone}'
            found[part].append((list(_vec(b, o + 16)), path, bone))
    for part, got in found.items():
        assert len(got) == 1, f'{slug}: {len(got)} sockets {PART_SOCKETS[part]}: {[g[1] for g in got]}'
    return {part: got[0] for part, got in found.items()}


# An engine closer than this (m) to a boundary its place is decided by stops the build: the data
# would not say which side it is on.
PLACE_MARGIN = 0.02


def engine_place(slug, engine_z, eye_z, rear_axle_z):
    """Where the engine sits, from the body's frame (z forward): `front` when it is ahead of the
    driver's eye, otherwise `rear` when it is behind the rear axle, otherwise `mid`. Asserted,
    naming the car and the numbers: no engine within PLACE_MARGIN of a boundary it is compared
    against.

    The game's own EnginePosition label is not used: it says Front for the Alpine, whose engine is
    behind the rear axle."""
    def side(name, z):
        assert abs(engine_z - z) >= PLACE_MARGIN, \
            f'{slug}: the engine at z {engine_z} is within {PLACE_MARGIN} m of the {name} at z {z}'
        return engine_z > z
    if side("driver's eye", eye_z):
        return 'front'
    return 'mid' if side('rear axle', rear_axle_z) else 'rear'


def engine_of(slug, row, body, car):
    """The car's engine for the Gearing page's second line: {type, displacementCc, induction,
    position}. `row`: the car's DT_Cars row (struct DBCar): EngineType and Induction are references
    whose row names are the game's own spelling (Inline4, V6, Boxer4; Natural, Turbo,
    Volumetric&Turbo), Displacement an integer in cm³. `body`: body_from_blueprint's, with the
    engine. `car`: car_data's; the rear axle is Wheelbase x CgLocation (the front axle's share of
    the weight) behind the centre of gravity, the body's origin."""
    cc = row['Displacement']
    assert isinstance(cc, int) and 500 < cc < 5000, f'{slug}: displacement {cc}'
    assert (row['EngineType']['Table'], row['Induction']['Table']) == ('EngineTypes', 'Inductions'), (slug, row)
    s = car['Suspensions']
    return {'type': row['EngineType']['Row'], 'displacementCc': cc,
            'induction': row['Induction']['Row'],
            'position': engine_place(slug, body['engine'][2], body['driverEye'][2],
                                     round(-s['Wheelbase'] * s['CgLocation'], 5))}


# What a default setup's surface puts on the car when the game picks the tyres itself.
DEFAULT_COMPOUND = {'Tarmac': 'TarmacSoft', 'Gravel': 'GravelSoft', 'Snow': 'FullSnow'}
# Settings the game writes into a setup that the page does not edit; every car has these
# (js/setups/savefile.js UNEDITED). A car with more of them (engine and throttle maps) gets its
# own under `unedited`, per default setup.
COMMON_UNEDITED = {'Other.Electronic.ABS', 'Other.Electronic.TCS', 'Other.Lights.AdditionalLights'}


# The brake data's class defaults (a value equal to its default is not stored in the asset), read
# out of the car data's constructor in acr.exe (0x144f910c0, ACR 0.7).
BRAKES_DEFAULTS = {'PropValvePressure': 2.75, 'PropValvePressureMin': 0.0, 'PropValvePressureMax': 5.0,
                   'CockpitPropValvePressureAdjustStep': 0.5}


def car_data(path):
    """The car's physics asset (DA_<Car>), decoded with the schemas read out of acr.exe."""
    from udecode import Dec, R
    R.setdefault('car', dict(kind='class', name='CarData',
                             props=R['0x149e4c150']['props'] + R['0x1497b1340']['props']))
    d = open(path, 'rb').read()
    pkg = Package(d)
    a, blob = pkg.export_bytes(0)
    car, o = Dec(d, pkg.names).struct('car', a)
    assert 0 < o - a <= len(blob), (o - a, len(blob))
    return car


def build(slug, paths, tables, db, skeletons, car_row, folder, meshes, avatar):
    sockets = part_sockets(slug, skeletons)
    bc = Package(open(paths[CAR_BLUEPRINTS[slug]], 'rb').read())
    body = body_from_blueprint(bc, {part: s[0] for part, s in sockets.items()})
    # the engine and the gearbox inside the car: inside the box that encloses its collision boxes
    for part in PART_SOCKETS:
        for k in range(3):
            lo = min(b['centre'][k] - b['half'][k] for b in body['boxes'])
            hi = max(b['centre'][k] + b['half'][k] for b in body['boxes'])
            assert lo < body[part][k] < hi, f'{slug}: the {part} at {body[part]} is outside the car ({k}: {lo}..{hi})'
    # the gearbox only from the body's skeleton, the one that holds the engine's socket: elsewhere
    # (the i20's suspension skeleton, the 306's interior one) the socket is where the cabin hears the
    # gearbox, not where it is, and the car gets no body.gearbox
    if sockets['gearbox'][1] != sockets['engine'][1]:
        del body['gearbox']
        print(f'{slug}: no gearbox: {PART_SOCKETS["gearbox"]} is in {sockets["gearbox"][1]}, '
              f'not in the body\'s skeleton {sockets["engine"][1]}')
    # the underside of the body, from the game's own body mesh
    body['underside'] = underside_of(slug, bc, avatar, folder, meshes)
    pkg = Package(open(paths[ECC.CAR_MAP[slug]], 'rb').read())
    car = car_data(paths[CAR_ASSET[slug]])
    engine = engine_of(slug, car_row, body, car)
    brakes = {**BRAKES_DEFAULTS, **car['BrakesData']}

    decoded = D.decode_car(pkg, tables)
    keys = D.car_keys_from(pkg)
    ranges = ECC.collapse(pkg.overrides(pkg.main_export()), pkg)
    presets = D.surfaces_and_presets(decoded)
    composed = {(s, p): D.compose(decoded, s, p) for s, p in presets}
    # one corner of a preset that the game file has a typo in (the setup engineer's list, with its
    # evidence): the page edits one value per axle, so it takes the value meant for both sides
    for (tslug, surface, preset, key), (in_file, meant) in EDS.KNOWN_SIDE_TYPOS.items():
        if tslug == slug:
            assert composed[(surface, preset)][key] == in_file, (key, composed[(surface, preset)][key])
            composed[(surface, preset)][key] = meant
    for (surface, preset), values in composed.items():
        for k, v in values.items():
            other = k.replace('Left.', 'Right.')
            assert other == k or values.get(other, v) == v, f'{slug} {surface}: {k} {v} != {values[other]}'
    wheels = db['DT_WheelsSets'][keys['wheels']]['Wheels']
    wheel_rows = {c['Row']: w for c, w in wheels}

    def matching(values, group, axle, suffix):
        return sorted(k for k in values
                      if k.split('.')[0] == group and k.split('.')[2] == suffix
                      and k.split('.')[1].replace('Left', '').replace('Right', '') == axle)

    def car_default(group, axle, suffix, surface):
        """A setting the default setup leaves alone: (save keys, what the car's own data gives it)."""
        if group == 'Brakes' and suffix in ('Disc', 'Caliper', 'PadCompound'):
            # the brakes that come with the wheels the game fits for this surface
            w = db['DT_Wheels'][wheel_rows[DEFAULT_COMPOUND[surface]][axle]['Row']]
            field, table = {'Disc': ('Disc', 'Discs'), 'Caliper': ('Caliper', 'Calipers'),
                            'PadCompound': ('Pad', 'Pads')}[suffix]
            return ([f'Brakes.{axle}Left.{suffix}', f'Brakes.{axle}Right.{suffix}'],
                    ('db', table, w[field]['Row']))
        if (group, axle, suffix) == ('Brakes', 'BrakesMain', 'MasterCylinder'):
            ref = car['DefaultMasterCylindersSet']
            return ['Brakes.BrakesMain.MasterCylinder'], ('db', ref['Table'], ref['Row'])
        if (group, axle, suffix) == ('Brakes', 'BrakesMain', 'ProportioningPreload'):
            return ['Brakes.BrakesMain.ProportioningPreload'], snap(brakes['PropValvePressure'])
        raise KeyError(f'{slug}: no default for {group}.{axle}.{suffix}')

    # every setting the car has (it has a range) gets a value in every default setup
    for (group, axle, suffix) in sorted(ranges):
        if group == 'Other' or f'{group}.{axle}.{suffix}' in M.IGNORED or not label_of(group, suffix, axle):
            continue
        for (surface, _), values in composed.items():
            if not matching(values, group, axle, suffix):
                save_keys, v = car_default(group, axle, suffix, surface)
                for k in save_keys:
                    values[k] = v
    any_setup = composed[presets[0]]

    def calipers_for(disc):
        row = db['DT_Discs'][disc]['SupportedCalipers']['Row']
        return [r['Row'] for r in db['DT_CalipersLists'][row]['Values']]

    def pads_for(caliper):
        row = db['DT_Calipers'][caliper]['SupportedPads']['Row']
        return [r['Row'] for r in db['DT_PadsLists'][row]['Values']]

    # a surface can have its own range for a setting (gravel springs softer than the tarmac ones)
    by_surface = {}
    for surface, vi in pkg.surface_variants(pkg.main_export()).items():
        vr = pkg.variant_ranges(vi)
        for key, val in (ECC.collapse(vr, pkg).items() if vr else []):
            if val != ranges.get(key):
                assert val[0] in ('float', 'int') and key in ranges, (slug, surface, key, val)
                by_surface.setdefault(key, {})[surface] = val

    params = []
    for (group, axle, suffix), (kind, a, b, c) in sorted(ranges.items()):
        if f'{group}.{axle}.{suffix}' in M.IGNORED or group == 'Other':
            continue
        named = label_of(group, suffix, axle)
        if not named:
            continue
        stem, order, unit = named
        corners = matching(any_setup, group, axle, suffix)
        assert corners, f'{slug}: {group}.{axle}.{suffix} has a range and no value'
        section = M.SECTIONS.get(group, group)
        # the game's setup screen spells the middle differential "Center"; a name that already
        # says so ("Center Differential Ratio") gets no second one
        side = {'Front': 'Front', 'Rear': 'Rear', 'Centre': 'Center'}.get(axle, '')
        if side == 'Center' and 'Center' in stem:
            side = ''
        label = f'{stem} {side}'.strip() if group not in ('Gearbox', 'Other') and \
            not (group == 'Brakes' and suffix in M.BRAKES_MAIN) else stem
        p = {'id': f'{group}.{axle}.{suffix}', 'corners': corners, 'section': section,
             'label': label, 'axle': axle if axle in ('Front', 'Rear', 'Centre') else '',
             'suffix': suffix, 'order': order, 'unit': unit}
        if kind == 'db':
            v = any_setup[corners[0]]
            table = v[1]
            p['kind'] = 'option'
            p['wrap'] = WRAP[table]
            if suffix == 'Disc':
                opts = D.db_options(corners[0], v, tables, keys) or [v[2]]
                p['options'] = [{'id': o, 'label': db['DT_Discs'][o]['Name']} for o in opts]
            elif suffix == 'Caliper':
                p['dependsOn'] = f'Brakes.{axle}.Disc'
                p['optionsBy'] = {}
                disc_key = corners[0].replace('Caliper', 'Disc')
                for d in D.db_options(disc_key, any_setup[disc_key], tables, keys) or [any_setup[disc_key][2]]:
                    p['optionsBy'][d] = [{'id': o, 'label': db['DT_Calipers'][o]['Name']}
                                         for o in calipers_for(d)]
            elif suffix == 'PadCompound':
                p['dependsOn'] = f'Brakes.{axle}.Caliper'
                p['optionsBy'] = {}
                for cal in sorted({c for p2 in params if p2['id'] == f'Brakes.{axle}.Caliper'
                                   for lst in p2['optionsBy'].values() for c in (o['id'] for o in lst)}):
                    p['optionsBy'][cal] = [{'id': o, 'label': PADS.get(
                        db['DT_Pads'][o]['Name'].get('key'), o)} for o in pads_for(cal)]
            elif suffix == 'GearsSet':
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': str(i + 1)} for i, o in enumerate(opts)]
            elif suffix == 'LSDRamps':
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': o.replace('_', '/')} for o in opts]
            elif table == 'MasterCylinders':
                # a bore per axle, from the car's own list; a car with no list has the one it has
                rows = [r['Row'] for r in db['DT_MasterCylindersLists'].get(keys['wheels'], {}).get('Values', [])]
                p['options'] = [{'id': o, 'label': db['DT_MasterCylinders'][o]['Name']} for o in rows or [v[2]]]
            elif table == 'MasterCylindersSets':
                # front and rear bores as one choice, named as the game names the pair: 19.05_19.05
                rows = [r['Row'] for r in db['DT_MasterCylindersSetsLists'].get(keys['wheels'] + '_Sets', {}).get('Values', [])]
                p['options'] = [{'id': o, 'label': db['DT_MasterCylindersSets'][o]['Name']} for o in rows or [v[2]]]
            else:
                opts = D.db_options(corners[0], v, tables, keys)
                assert opts, f'{p["id"]}: no options for {v}'
                p['options'] = [{'id': o, 'label': o} for o in opts]
        elif kind == 'bool':
            p.update(kind='bool')
        else:
            mn, mx, step = a, b, c
            if kind == 'inherit' and suffix == 'ProportioningPreload':
                # the car's own valve: its lowest and highest pressure and the step between them.
                # The top of the range is the first step at or past the highest pressure (the
                # Fiat 124's 0.85 + 5 x 0.25 = 2.10, with 2.05 in the data).
                mn = brakes['PropValvePressureMin']
                step = brakes['CockpitPropValvePressureAdjustStep']
                mx = mn + math.ceil((brakes['PropValvePressureMax'] - mn) / step - 1e-4) * step
            elif kind == 'inherit':
                mn, mx = M.DEFINITION_RANGES[stem]
                step = 0.01
            if not step:
                step = STEP_FALLBACK.get(suffix, 0)
            p.update(kind='int' if kind == 'int' else 'float', min=snap(mn), max=snap(mx),
                     step=snap(step) if step else (1 if kind == 'int' else 0))
            if (group, axle, suffix) in by_surface:
                p['bySurface'] = {sf: {'min': snap(v[1]), 'max': snap(v[2]), 'step': snap(v[3])}
                                  for sf, v in by_surface[(group, axle, suffix)].items()}
        params.append(p)
    # caliper before pads is needed for optionsBy above; the page sorts by section and order
    params.sort(key=lambda p: (SECTION_ORDER.index(p['section']), p['order']))

    def raw(v):
        return v[2] if isinstance(v, tuple) and v and v[0] == 'db' else v

    # settings the game writes that the page does not edit, beyond the ones every car has
    extra = sorted(f'{g}.{ax}.{sx}' for (g, ax, sx) in ranges
                   if g == 'Other' and f'{g}.{ax}.{sx}' not in COMMON_UNEDITED)
    by_label = {p['label']: p for p in params}
    gearing = json.load(open(os.path.join(REPO, 'data', slug + '.json'), encoding='utf-8'))
    setups = []
    for (surface, preset), values in composed.items():
        vals = {p['id']: raw(values[p['corners'][0]]) for p in params}
        # a default the file stores differently from what the setup screen shows (the setup
        # engineer's list, with its evidence): the page shows what the screen shows
        for (tslug, tsurface, tpreset, label), (in_file, on_screen) in EDS.KNOWN_SCREEN_VALUES.items():
            if (tslug, tsurface, tpreset) == (slug, surface, preset):
                assert vals[by_label[label]['id']] == in_file, (label, vals[by_label[label]['id']])
                vals[by_label[label]['id']] = on_screen
        # a primary gear that is not one of the car's (the drivetrain struct's 25//25 filler, on
        # the Peugeot 206 WRC): the one its gear set comes with, as the gearing calculator has it
        prim = next((p for p in params if p['suffix'] == 'GearPrimary'), None)
        if prim and vals[prim['id']] not in [o['id'] for o in prim['options']]:
            sets = next(p for p in params if p['suffix'] == 'GearsSet')
            at = [o['id'] for o in sets['options']].index(vals[sets['id']])
            vals[prim['id']] = gearing['gear_sets'][at]['primary']['name']
            assert vals[prim['id']] in [o['id'] for o in prim['options']], (slug, vals[prim['id']])
        one = {'name': f'{surface} · {preset}', 'surface': surface, 'preset': preset, 'values': vals}
        if extra:
            one['unedited'] = {k: str(int(raw(values.get(k, 0)))) for k in extra}
        setups.append(one)

    compounds = [{'id': c['Row'], 'label': COMPOUND_LABELS.get(c['Row'], c['Row'])}
                 for c, _ in wheels]
    assert all(DEFAULT_COMPOUND[s['surface']] in wheel_rows for s in setups), slug

    out = {'slug': slug, 'saveId': SAVE_IDS[slug], 'gameVersion': ECC.GAME_VERSION,
           'asset': CAR_ASSET[slug], 'wheelsSet': keys['wheels'], 'compounds': compounds,
           'defaultCompound': DEFAULT_COMPOUND,
           'body': body, 'engine': engine, 'params': params, 'setups': setups}
    path = os.path.join(REPO, 'setups-data', slug + '.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, indent=1, ensure_ascii=False)
        fh.write('\n')
    print(f'{slug}: {len(params)} parameters, {len(setups)} default setups')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--car', action='append', help='a car slug (repeatable); default: every car')
    ap.add_argument('--paks', default=ECC.DEFAULT_PAKS)
    args = ap.parse_args()
    slugs = args.car or sorted(CAR_ASSET)
    import dt as DT                                    # research/game-files, exe schemas

    names = list(ECC.WANTED_TABLES) + EDS.SETUP_TABLES
    wanted = set(names) | set(DB_TABLES) | {'DT_Cars'}
    for slug in slugs:
        wanted |= {ECC.CAR_MAP[slug], CAR_BLUEPRINTS[slug], CAR_ASSET[slug]}
    with tempfile.TemporaryDirectory() as tmp:
        paths = ECC.extract(args.paks, wanted, tmp)
        tables = {n: dt_rows(Package(open(paths[n], 'rb').read())) for n in names if n in paths}
        db = {}
        for n, s in (('DT_WheelsSets', 'DBWheelsSet'), ('DT_Wheels', 'DBWheel'), ('DT_Discs', 'DBDisc'),
                     ('DT_Calipers', 'DBCaliper'), ('DT_CalipersLists', 'DBReferencesList'),
                     ('DT_Pads', 'DBPad'), ('DT_PadsLists', 'DBReferencesList'),
                     ('DT_MasterCylinders', 'DBMasterCylinder'),
                     ('DT_MasterCylindersLists', 'DBReferencesList'),
                     ('DT_MasterCylindersSets', 'DBMasterCylindersSet'),
                     ('DT_MasterCylindersSetsLists', 'DBReferencesList')):
            db[n], used = DT.rows(paths[n], s)
            assert used[0] == used[1], f'{n}: decoded {used[0]} of {used[1]} bytes'
        # the game's car table: each car's engine type, displacement and induction (engine_of)
        cars, used = DT.rows(paths['DT_Cars'], 'DBCar')
        assert used[0] == used[1], f'DT_Cars: decoded {used[0]} of {used[1]} bytes'
        # every skeleton in each car's vehicle folder (the folder named by its Blueprint), by path
        folders = {}
        for slug in slugs:
            try:
                folders[slug] = vehicle_folder(Package(open(paths[CAR_BLUEPRINTS[slug]], 'rb').read())) + '/'
            except AssertionError as err:
                raise AssertionError(f'{slug}: {err}')
        assert len(set(folders.values())) == len(folders), folders
        skel_dir = os.path.join(tmp, 'skeletons')
        os.makedirs(skel_dir)
        skel = extract_paths(args.paks, lambda p: is_skeleton_path(p) and any(p.startswith(f) for f in folders.values()),
                             skel_dir)
        # the meshes each body is drawn from, and the cars' parent Blueprint (where DeformableCollider
        # is added), as every car Blueprint's name table names it
        parents = {n for slug in slugs for n in Package(open(paths[CAR_BLUEPRINTS[slug]], 'rb').read()).names
                   if re.fullmatch(r'/Game/.*/BC_CarAvatar', n)}
        assert len(parents) == 1, f"the cars' parent Blueprint: {sorted(parents)}"
        parent = parents.pop()
        mesh_dir = os.path.join(tmp, 'meshes')
        os.makedirs(mesh_dir)
        meshes = extract_paths(args.paks, lambda p: p == parent or any(is_body_mesh_path(p, f) for f in folders.values()),
                               mesh_dir)
        assert parent in meshes, f'no {parent} in the game'
        avatar = Package(open(meshes.pop(parent), 'rb').read())
        for slug in slugs:
            build(slug, paths, tables, db, {p: f for p, f in skel.items() if p.startswith(folders[slug])},
                  cars[SAVE_IDS[slug]], folders[slug],
                  {p: f for p, f in meshes.items() if p.startswith(folders[slug])}, avatar)


if __name__ == '__main__':
    main()
