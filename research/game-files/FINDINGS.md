# Setups tab — what the game files hold (ACR 0.7; the Lancia Stratos first, then every car)

Analysis notes for the Setups tab. Scripts here are scratch tools, run on a machine with the game
installed; nothing here ships in the site.

What the site's code takes for true from all of this, and how to check each point after a game
update, is in [`../game-assumptions.md`](../game-assumptions.md). These notes say how each thing
was found.

## How the files decode

- Assets are IoStore (`.utoc`/`.ucas`, Oodle). `extract.py` reuses acr-setup-engineer's
  `iostore.py` + `ooz_unpack.mjs` (read-only use; nothing there is changed).
- Properties are **unversioned**: the files hold no property names. The schemas come from
  `acr.exe` itself: UE codegen leaves every struct's and class's property table in `.rdata`
  (name, type, offset, order). `reflect.py` dumps all of them (~24,600 lists) to
  `reflect.json`; `udecode.py` decodes any asset with them.
- Schema order is **derived class first, then its parent** (UE's `TFieldIterator`).
- A property equal to its default is not written. Missing ≠ zero: it is the class default.

## Where each thing lives

| What | Asset | Class / struct |
|---|---|---|
| Mass, wheelbase, track, CG, spring K, adjuster ring, static camber, dampers, ARBs, brakes | `Data/Vehicles/LanciaStratosHF/DA_LanciaStratosHF` | car class = wheels/brakes/gears class (`0x149e4c150`) + physics class (`0x1497b1340`), see `decode_car.py` |
| Suspension hardpoints | `DA_LanciaStratosHF_Suspension_Front` / `_Rear` | custom suspension (`0x1497a9fb0`) |
| Tyre width, radius, mass | `Data/Vehicles/Common/Tires/**/DA_Pirelli*` | `TyreCompoundData.Data` = `TyreData` |
| Disc diameter, thickness, effective radius | `Data/Vehicles/Common/Discs/DA_*` | `BrakeDiscData` |
| Setup ranges and default presets | `Data/CarSetups/DA_LanciaStratosHFPresets` | already decoded by acr-setup-engineer |
| Player setups | `%LOCALAPPDATA%\acr\Saved\SaveGames\CarSetupsDataSaveSlot.sav` | GVAS; parser in acr-setup-engineer `scripts/parse_acr_save.py` |

## Stratos numbers (decoded, `stratos/*.json`)

- Mass 822.1 kg · wheelbase 2.180 m · track F 1.423 / R 1.447 m · CgLocation 0.412
- `BaseYFront` −0.183 · `BaseYRear` −0.184 (m): the hubs' height in the body's frame, whose origin is the centre of gravity (acr.exe puts hub i at (±track/2, BaseY, axle z)); so the CG is 183 mm above the wheel centres
- Hub front: spring 65000 N/m, helper 200000 N/m, adjuster ring 0.050, static camber −2.1°
- Hub rear: spring 42500 N/m, helper 20000 N/m, adjuster ring 0.065, static camber −1.9°
- ARB F 3250 / R 2500 N/m · steer lock 598° · brake bias 0.53

Coordinates: metres, relative to the wheel centre; x inboard, y up, z along the car.

**Front — double wishbone.** Upper arm: two rods, inner (0.365, 0.13, 0.124) and (0.365, 0.12, −0.056),
outer ball (0.145, 0.17, −0.011). Lower arm: a body hinged on the car about
(0.4535, −0.0985, 0.317)–(0.4535, −0.1155, −0.033), ball at (0.095, −0.105, 0.0085). Steering rod
(0.32, 0.011, 0.0925) → (0.12, 0.025, 0.115). Coilover car (0.365, 0.125, 0) → lower arm
(0.185, −0.0975, 0). Bump stop gaps 15 mm up / 50 mm down.

**Rear — strut.** Strut top (0.2145, 0.532, 0), sliding on the hub at (0.155, 0.0575, 0). Lower links
(0.3875, −0.13, 0.546) and (0.436, −0.13, 0) → ball (0.135, −0.14, 0.135). Toe link
(0.436, −0.13, 0) → (0.135, −0.14, −0.135). Bump stop gaps 55 mm up / 80 mm down.

**Tyres** (width / radius): tarmac T00 237/296 mm, T03 315/296 mm; gravel G00 203/320 mm;
snow TM00 146/313.5 mm. Every Pirelli in the game is listed by `extract.py` + the TyreData read.

**Discs:** 267 mm (ATE 9.5 mm, APLockheed 28 mm, Brembo 11 mm), Girling 271 × 22 / 271 × 20 mm.

## Open: what the setup values mean physically

- **Toe (m, ±0.001).** Most likely a change of steering-rod length. Through the front geometry, 1 mm
  turns the wheel about 0.5° (steering arm ≈ 0.11 m). The kinematic solve gives the exact figure;
  the sign (in or out) needs one check in game.
- **Adjuster ring (m): settled from acr.exe (see "Suspension code" below).** A spring seat: it adds
  to the spring's compression and nothing else. The stops and the damper do not move with it, so
  the total travel between the stops is the same for every ring; only the split changes.
- `RodLength`, `ToeOut` in the physics data are unset (default) on the Stratos.

## Suspension code (acr.exe, ACR 0.7), read with `xref.py` + capstone

The physics is Kunos' `ksPhysicsAC` (`dmkunosengine/src/ksPhysicsAC/CustomSuspension.cpp`).

- **Config layout** (from the JSON writer at `0x144ec75d0`, keys `mass`, `bumpStop.up/down`,
  `rodLength`, `adjusterRing`, `k`, `helperK`, ...): mass +0x00, bump stop up +0x04, down +0x24,
  rodLength +0x44, adjusterRing +0x48, k +0x4c, helperK +0x50, helperRange +0x54, progressiveK
  +0x58, toeOut +0x5c, staticCamber +0x60, packerRange +0x64, damper slow/fast bump/rebound
  +0x70..+0x7c, thresholds +0x80/+0x84. In the suspension object it sits at +0x7d8.
- **Spring** (`CustomSuspension::step`, `0x144ee4f80`, at `0x144ee56db`):
  `x = (restLength - length) + rodLength + adjusterRing`, `length` the distance between the
  spring's two points now; `F = (k + progressiveK * x * c) * x` for `x > 0`, nothing otherwise (a
  spring never pulls); past `packerRange` a stiff packer adds on. `restLength` (+0x650) is set at
  init (`0x144ee3120`) to the distance between the spring's points at the design position (all
  points shifted by one vector, so the distance is the design one). So the free length is the
  design length + rodLength, and the ring is the compression at the design position.
- **Damper length** (same function): `(restLength - length) + rodLength` when it shares the spring's
  line, else its own rest length (+0x658) minus its length. No adjusterRing.
- **Stops** (init `0x144ee2673`, step calls `0x144ee67f0` with "[CustSusp] bumpstop up/down"): for
  a stop on the damper, the anchor is placed so the gap to contact is `gap + rodLength` (plus the
  rubber's length) from the design damper length. No adjusterRing.
- **Anti-roll bar** (`0x144eb80b0`, "[Car] anti roll"): the two hubs' heights in the body frame,
  `F = K * (y2 - y1)` along the body's up axis on one hub, the opposite on the other, the reactions
  on the body. At the wheel, no lever ratio.
- Consequence for the page: its spring calibration (car at the design position on the default
  setup) puts the free length 14.5 mm (front) / 18.5 mm (rear) short of the game's; with the game's
  the default Stratos sits about 25 mm (front) / 19 mm (rear) higher.

## Ride height and the floor (the car's Blueprint, `BC_LanciaStratosHF`)

- The car actor class (`ride_pickup_f_reference`, `ride_pickup_r_reference`,
  `p_box_colliders_manager`, `graphic_offset`) points at components of the Blueprint:
  `RidePickupPointF/R` (scene components) and `CentralBox`, `HoodBox`, `BootBox` (box colliders),
  in cm, Y forward, Z up, relative to the Blueprint's root.
- `graphic_offset` (class defaults) = (0, 19.3, -48.85) cm: the root sits 48.85 cm below the physics
  body's origin, i.e. about at the ground (the origin is 0.183 m above the wheel centres).
- The physics copies the pickup heights into its config (`ridePickupPointHeightF/R`, +0xc8/+0xcc)
  and a state pair `ridePickupPoint[2]` = (0, height, 0) (`0x144eb3e90`); the aero (`DownForce::step`)
  reads ride heights from them. Where along the car it measures them is not traced; the page uses the
  axles.
- In the body frame: pickup front y = -0.402 m, rear -0.367 m; floor (lowest box bottom, central and
  hood boxes, within 0.6 mm) y = -0.373 m. `tools/build_setups_data.py` reads all of it into
  `setups-data/<car>.json` `body`.

## Static camber (acr.exe)

- `0x144ee10d0` (wheel transform) and `0x144ee12b0` (wheel rotation, as a quaternion) read the wheel's
  `staticCamber` (config +0x60, suspension object `car + index * 0xe0 + 0x838`), times
  -pi/180 (`0x14950b964`), sign flipped for odd wheel indices, as a rotation about the car's
  forward axis (0, 0, 1), and multiply it onto the hub body's current orientation.
- The hub bodies start square to the car (the set-up only translates the points, `0x144ee3120`).
  So the setting is the camber at the design position; the suspension's rotation of the hub
  (camber gain) adds to it, and the setting does not change the geometry. The page's "camber at
  ride height" (setting + the kinematic change from the design position) is the game's.

## Toe (acr.exe)

- Setup apply (`0x144efe67d`), per wheel i, copies the physics setup into the wheel's config
  unchanged: rodLength <- setup +0x38, adjusterRing <- +0x48, k <- "wheelRate" +0x28, dampers,
  staticCamber <- camber +0x1b8, toeOut <- toe +0x1c8.
- `CustomSuspension::setSteerLengthOffset` (`0x144ee4420`) hands the steering rod joint (method
  +0xc0 of the table at `0x149785708`, `0x144f28af0`) its anchors (the inner one moved sideways by
  the steering) and its length: `design length + toeOut * s`, with `s = -sign(rod outer end z)`
  (the joint's attachment_outside z, +0x90; z forward from the wheel centre).
- Stratos: front rod ahead of the wheel (z +0.115) -> s = -1, rear rod behind (z -0.135) -> s = +1.
  Through the game's geometry (the page's solver, x inboard): +0.001 m Toe = front rod 1 mm shorter
  -> 0.49 deg toe-in per wheel; rear rod 1 mm longer -> 0.23 deg toe-in. So in the physics a
  positive Toe is toe-IN on both axles; the sign trick makes that hold whether the rod is ahead of
  or behind the wheel.
- Confirmed end to end (2026-11-30): with the Tarmac default and Front Toe -0.001 on the setup
  screen, the running game's memory holds toeOut = -0.00100 in both front configs (and toe-out is
  what shows and what the car does). So the screen's value reaches the physics unchanged and, in
  ACR 0.7, a positive Toe is toe-in. The setup engineer's rule (positive = toe-out, "inverted",
  added 2026-08-13) does not hold for this version; the page now uses the game's formula.

## The car at rest in the running game (2026-11-30, Tarmac default, Front Toe -0.001)

- Car object: `totalMassCache` +0x2ed8 = 1036.9 kg (data `MassKG` 822.1, fuel 46 L x 0.74 kg/L =
  34.0 kg at `fuelTankPos` (0, 0.1115, -0.507) = the Blueprint's FuelTank, `ballastKG` 0; the
  other 180.8 kg presumably driver and co-driver). Fuel block in the config at +0x98.
- Standing still (handbrake, slight uphill), every spring sits within half a millimetre of its
  design length on average (front -0.35, rear +0.3 mm; a +-5 mm diagonal from the road), i.e.
  x = ring: the car rests at the design position on its default setup. That needs 922 kg sprung,
  41.4 % front (the cgLocation split); 1036.9 kg less the 164.8 kg of hubs is 872 kg, so ~50 kg
  are unaccounted (motion ratio 5 % lower in the game, or mass counted differently: the body is
  two ODE bodies joined by the flex spring).
- The page takes each corner's sprung load as what the default spring and ring push with at the
  design position, which reproduces the measured rest.
- Crew: the driver's eyes = the first-person camera (Blueprint, camera RelativeLocation, property
  36): (0.249, 0.426, -0.063) m in the body frame, on the left (LHD). No co-driver position in the
  Blueprint (crew are placed by their animations); the page mirrors the driver.

## Every car's hub data (2026-12-01, `all_cars.mjs`)

All 20 car assets (`Data/Vehicles/<folder>/DA_<Car>`), ACR 0.7.

- Each car's hub data holds one spring and one adjuster ring per axle. On every car with a Spring
  Stiffness setting (17 of them) these are its **Tarmac default** setup's values, except the Alpine
  A110 and the Fiat 131 Abarth, where they are the **Gravel default**'s. (Fulvia and Mini: a ring
  setting only, the Tarmac default's. Alfa GTA: neither setting.) On the Stratos these are the
  values the running game rests at the design position with; whether that holds on the other cars
  is not measured.
- `spring x ring` of those values is the force the spring carries at the design position: Stratos
  3250 N front, 2762 N rear.
- No car has a rod length, a packer range or a helper range (0 or unset everywhere): the helper
  spring and the packer are unused. Only the Mini has a rising-rate term (`ProgressiveK` 15e6 on
  a 550000 N/m spring).
- Bump stop gap at the damper, front: Stratos 15 mm; on the eleven other cars whose suspension
  assets sit at the usual path, 40 to 110 mm (A110 40, Xsara 40, Delta 60, S4 60, Impreza 60,
  Quattro 65, Fulvia 65, 131 70, 037 80, 208 110, 306 110).

## Numbers handed to the setup engineer skill (2026-12-01)

The skill (acr-setup-engineer) now teaches these mechanics: the rules in
`references/setup-tuning-principles.md` (Suspension), what was checked in `game-versions/0.7.md`
(Suspension mechanics), the Stratos's own numbers in `car-troubleshooting/lancia-stratos.md`.

- `car_numbers.mjs` writes the *Suspension numbers* section of every other car's file in the
  skill's `car-troubleshooting/` folder, from the same model (2026-12-01, all 20 cars).
- `stratos_numbers.mjs` prints every Stratos number in that file from the site's model
  (`js/setups/derived.js`): the ring that puts each spring at the design height, wheel rates, ride
  frequencies, travel to the stops, how stiff the corner turns on them, camber and toe against
  height, where the two defaults sit. No game install needed.
- `bumpsteer_check.py` is an independent check of the front's camber and toe against travel
  (minimal coordinates instead of the site's solver). It agrees to three decimals: 36.8 mm higher
  = 1.267 deg of toe-in per wheel and 1.062 deg less negative camber; rod 1 mm shorter = 0.494 deg
  of toe-in.
- The Gravel default sits 36.8 mm (front) and 38.7 mm (rear) above the design height: floor level
  at about 132 mm, against about 95 mm on the Tarmac default. Front camber -1.44 deg with the
  setting at -2.5; front toe-in 1.27 deg per wheel with Toe at 0, more than the toe range
  (+-0.49 deg) can cancel. From the geometry: not checked in the running game.
- At the design height the front has 25.9 mm of wheel travel before its bump stop and reaches it
  with 589 N more load per wheel than at rest (rear: 55.8 mm, 2529 N). On the stop the front
  corner goes from 23 to 154 kN/m within 5 mm.

## Every car's Setups tab (2026-12-01): what the other 19 cars needed

Read from acr.exe (ACR 0.7) and from every car's assets. The page's model (`js/setups/`) follows
all of it; `test/setupsAllCars.test.js` holds it in place.

### Joints and bodies

- `ECustomSuspensionJointType`: 0 Disabled, 1 Distance, 2 Hinge, 3 Fixed, 4 Slider, 5 Ball (the
  enum's names are in the exe). Type 3 is new against the Stratos: the hub fixed to a live axle.
- A body flagged `IsAxle` (Alfa GTA rear, Fulvia rear) is one axle for both wheels: its
  `Position` is the middle of the car (half its `Size`, the rear track). Its joints marked
  `IsSymmetrical` exist on both sides; the unmarked ones (the Fulvia's Panhard rod and top link,
  the Alfa's two upper rods to one point) exist once. Both sides mirrored would leave the axle no
  freedom at all, so they cannot be.
- Each car's physics asset names its suspension assets (`Suspensions.CustomFront/CustomRear`).
  Three cars use another car's: Delta S4 Evo2 -> Delta S4, Peugeot 206 WRC -> Xsara WRC, VW Polo
  R5 -> Subaru Impreza. The Alfa's, the Fabia's and the Fiat 124's have a suffix (`_Road`,
  `_Tarmac`, `_Abarth`); there is one per axle, none per surface.
- Pitman steering data (Alfa, Fiat 124, Fulvia fronts) only moves the steering rod's inner end
  with the steering: nothing for a car standing straight.

### Bump stops (set up at `0x144ee2673`, worked at `0x144ee67f0`)

- The config's stop is eight floats: gap, then the rubber's length, base area, area reduction,
  C1, C2, damping in bump and in rebound.
- Set-up, per stop, from the design position:
  - `OnSpring` (1) / `OnDamper` (2): the two ends of that line. The car-side anchor is moved along
    the line so that the distance to the wheel-side point is gap + length + rod length (bump), or
    to that far beyond the wheel-side point (droop). A droop stop `OnSpring` asserts: not allowed.
  - `Custom` (0): `BpUp/BpDnCarAttachment` on `...CarAttachmentBody` (the car when empty) and
    `...HubAttachment` on `...HubAttachmentBody` (the hub when empty), as they are. The gap is not
    used, except by a droop stop with `BpDnRetainer`: its working distance is the gap.
  - working distance = the rubber's length otherwise (asserted).
- Each step: d = wheel-side point - car-side anchor. Not a retainer: distance = d along the
  direction the stop had at set-up, turned with its car-side body; compression = working distance
  - distance. A retainer: distance = |d|, compression = distance - working distance (a strap).
- Force, for compression x > 0: x' = min(x, 0.7 L), s = min(L / (L - x'), 3.333),
  F = 2 (C1 + C2 s) (s - s^-2) BaseArea (1 - AreaReduction / s) x 1e6, plus the stop's damping
  on the closing speed, never below zero. Past 85 % of L (a strap: 85 % of L past taut) a rigid
  contact joint is added. This replaces the page's earlier slice-by-slice Mooney-Rivlin guess:
  on the Stratos front the corner now goes from 23 to 123 kN/m 5 mm into the stop (154 before).
- Which cars: custom stops on the Alfa GTA (all four, rear droop a strap), the Alpine A110 (front
  both, rear droop a strap), the Fiat 124 (front bump), the Fulvia (front bump, rear both, the
  droop a strap), the Mini (front both, rear bump). Every other stop is `OnDamper`.

### Spring (`CustomSuspension::step`, `0x144ee59a4`)

x = (rest length - length) + rod length + adjuster ring; F = (K + 0.5 ProgressiveK x) x for
x > 0, and K x otherwise (applied only when positive); past `PackerRange` (when not 0) another
500000 N/m. Only the Mini has a `ProgressiveK` (15e6 on 550000: its rubber cones).

### Class defaults

A value equal to its class default is not stored in an asset. Read out of the constructors:

- `UBumpstop` (`0x144f853e0`): Length 0.05, BaseArea 0.0005, AreaReduction 0.25, C1 0.45,
  C2 0.15, DampingBump 0, DampingRebound 500. Stops 03, 11 and 16 store no length, 15 no base
  area, 04 and 16 no area reduction: half the cars use one of them.
- Tyre data (`0x144f90a00`): Width 0.15, VerticalStiffnessDeflated 50000, DamperRate0 400. Most
  tyres store their own damping (350, 450 or 500 in the shipped data); the ones at 400 are this
  default. (An earlier version of this note said that no tyre stores a damping: that was wrong.)
  Seven cars' tyres store no deflated stiffness. (The page guessed 450 and 40000 before.)
- Suspension data (`0x144f907a0`): wheelbase 3.0, tracks 1.6, per hub HelperK 5000 and both
  damper knee speeds 0.2 (the Alfa's front stores none; its setups confirm 0.2). Everything else
  0, static camber included.
- Brake data (in the car data's constructor, `0x144f910c0`): PropValvePressure 2.75, its maximum
  5.0, its step 0.5, its minimum 0. The Peugeot 208's valve stores no step: 0.5.
- Fuel data (same): density 0.74, MaxFuel 100, no fuel. `Fuel` is what the car starts with (46 l
  on the Stratos, as read in the running game). Xsara, i20, Delta Integrale and Fabia store none.

### The car's weight (`Car::updateBodyMassImpl`, `0x144eb90c0`)

- The body is two masses that add up to the config's mass, plus the fuel (litres x density) at
  the tank; `totalMassCache` is their sum. On the Stratos that reads 1036.9 kg: 822.1 of data
  mass, 34.0 of fuel, so 180.8 kg are added to the data mass before this point (the crew; where
  is not traced). Two more masses are added to the body when set and are not in the total.
- What the springs hold at the design position with each car's own hub data, less (data mass
  + fuel - hubs): 196 to 310 kg on 17 cars (Stratos 230.7 by measurement), 154 on the Alfa GTA,
  54 on the Mini, -33 on the Fulvia. So the newer cars' data is set for the car with its crew
  aboard, and the Fulvia's and the Mini's for about the dry car.
- The page gives every car data mass + fuel + 230.7 kg, less the hubs, split by `CgLocation`
  (the Stratos's own springs split 41.4 % front against its 41.2 %). That leaves the Stratos
  where it was measured and puts the Fulvia 38 mm (front) and 26 mm (rear) below its design
  position on its Tarmac default, the Mini 28 mm (front), their front ends on the bump rubber.
  **Not checked in the running game on any car but the Stratos.**
- The Alpine A110 and the Fiat 131, whose hub data is their Gravel default: their Tarmac
  defaults rest 15 to 17 mm and 50 to 58 mm lower.

### Blueprints

- The class defaults' layout is the same on all 20: three 4-byte values, the car class's five
  object pointers, `graphic_offset`, on eight cars `graphic_pitch_rotation`, then `p_car_data`.
- `graphic_pitch_rotation` (A110 -0.15, Audi 0.1, Fiat 124 -0.35, both Delta S4s 1.0, Fulvia
  -0.25, 206 and Polo 0.05 degrees): a component at p is rotated about the Blueprint's X axis
  (`FRotator::MakeFromEuler((pitch, 0, 0))`, i.e. a roll in Unreal's terms, a pitch for a car
  that faces Y) and then moved by `graphic_offset` (`0x144fb9730`).
- `RidePickupPointF/R` exist on ten cars. The class names them by default
  (`ride_pickup_f/r_reference`, set in the constructor); a Blueprint without them gives the
  physics a zero vector (`0x144fbdeaf`), so the game measures those cars at the body's origin.
  Where they exist they sit at stock heights over the Blueprint's root: 86/122 mm (Stratos, Alfa,
  A110, 208), 100/135 (Xsara, 206), 200/200 (131, 306, Fabia, Polo).
- The root is the ground under the car at the design position, within 30 mm, on 18 cars; 62 mm
  below it on the 208 and 90 mm on the Fabia.
- The collision boxes are not a floor to measure from: the Impreza's central box reaches 0.47 m
  below the root, the Fabia's bottoms sit 20 mm over the ground. The game evidently does not
  rest the car on them. The page uses them for the floor only where they clear the ground by
  40 mm at the design position (18 cars), and never for ride height.

### Setup data

- A surface can narrow or move a range (`surface_variants`): Spring Stiffness on gravel, on the
  i20, 206, 306, Fabia, Impreza and Polo.
- A default setup holds only what it changes. Brake discs, calipers and pads then come from the
  wheel fitted for the surface (`DT_Wheels`), the master cylinder set from the car's
  `DefaultMasterCylindersSet`, Proportioning Preload from `BrakesData.PropValvePressure` (range
  `PropValvePressureMin/Max`, step `CockpitPropValvePressureAdjustStep`).
- Master cylinders: a bore per axle from `DT_MasterCylindersLists`, or one set for both from
  `DT_MasterCylindersSetsLists` (`<wheels row>_Sets`), named in `DT_MasterCylindersSets`.
- The game writes every setting that has a range, the page's and four it does not edit (ABS, TCS,
  lights, FFB). Xsara, 206 and 208 also have an engine and a throttle map: written from the
  default setup when the save holds no setup of that car to copy them from.

## Open: tyre pressure

- The tyre data has a `PressureIdeal` per tyre: 28 psi on all six of the Stratos's tarmac
  compounds, 32 psi on its gravel and snow tyres. 28 psi is the tarmac hot-pressure target the
  setup engineer found by driving (0.6). What the tyre code does with the value is not read, and
  only the Stratos's tyres were looked at.
- 2026-12-07: the tyre's vertical stiffness (`VerticalStiffnessDeflated` + `PressureStiffnessGain`
  per psi) and its damping (`DamperRate0`) fit a recorded drive of the Stratos; see "The tyres" in
  [`../game-assumptions.md`](../game-assumptions.md).
