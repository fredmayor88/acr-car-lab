# What this site and the companion app assume about the game, and how to check it after a game update

Everything here was measured on **ACR 0.7** with the **Lancia Stratos**; what was also measured
with the **Skoda Fabia RS Rally2** says so in its row. The game is in early
access: an update can move a field, change a sign or change what the game sends in a pause, and
nothing in the site's own tests will notice, because the tests run on recordings made with 0.7.

This file lists each assumption, what was measured, which code leans on it, and how to check it
again. Read it when a new game version is out, before trusting the Setups tab's replay or the
companion app's recorder on it.

Where things are:

- **This file**: every assumption, in two halves. First the running game (its live data, what
  the recorded numbers mean), then the game's files and code (everything the Setups tab's model
  was built from). For each: the code that leans on it and how to check it.
- [`game-files/FINDINGS.md`](game-files/FINDINGS.md): the research notes behind the second half
  (how each thing was found, formulas, addresses in the 0.7 exe) and the scripts that read the
  files and the exe.
- [`telemetry/`](telemetry/): three scripts that redo the measurements of the first half on a
  new recording.
- The companion app: <https://github.com/fredmayor88/acr-car-lab-companion> (`internal/telemetry`
  is the recorder, `internal/game` finds the game and its save folder).

## The check after a game update

Two parts. Do both: the first sees what the game does, the second what its files hold.

- **Drive** (about 20 minutes): the session below.
- **Rebuild** (about 15 minutes): build the data again from the new install and compare. The
  steps are in "What comes from the game's files and code" → "Rebuild: the steps".

### Drive

You need the game, Python 3 with numpy, and Node. Use a car and setup whose values you know: the
Stratos on its default gravel setup (`Gravel · Balanced`) is the reference.

1. Start the recorder, then the game:
   `python research/telemetry/record.py <folder>`
2. Drive this session (it is the one of 2026-12-07; each step makes one of the cases below):
   1. Start a gravel stage. Stand at the start line through the countdown. Drive 20 s.
   2. Pause for 10 s, resume, drive 10 s.
   3. Restart the stage from the pause menu. Drive 20 s.
   4. Leave to the main menu. Wait 10 s.
   5. Start another stage, with another setup if you can (a tarmac one). Drive 20 s or more.
   6. Finish that stage if it is short. Stay on the result screen 10 s.
   7. Watch the game's own replay for 20 s.
3. Stop the recorder (create a file named `stop` in the folder, or wait for its time limit).
4. `python research/telemetry/session.py <folder>` and compare with "The shared memory" below.
5. For each stage driven, take its long LIVE run from that list and run
   `node research/telemetry/fit.mjs <folder>/packets.bin <first> <last + 1> lancia-stratos Gravel GravelHard`
   (the setup's name and the tyres as driven) and compare with "What the recorded numbers mean".
   Every line the script prints says what is expected.
6. If everything agrees: cut new test fixtures from the new recording if the old ones should be
   replaced (`tools/make_replay_fixture.mjs`), and note the game version here.
   If something differs: the section of that assumption names the code to change.

The recordings of 0.7 are kept by the owner outside the repositories (an 82 s gravel drive and
the 9-minute session above). The fixtures in `test/fixtures/replay-*.bin` are cut from the first,
except `replay-skoda-still.bin`, `replay-mini-still.bin`, `replay-alfa-still.bin`, `replay-fulvia-still.bin` and `replay-alpine-still.bin`, cut from the 2026-12-08 recordings of the Skoda Fabia RS Rally2, the Mini Cooper S, the Alfa Romeo GTA, the Lancia Fulvia (its second drive) and the Alpine A110: each a standstill at a start line.

## The shared memory

The game publishes live data the way Assetto Corsa and Assetto Corsa Competizione do: three
named pieces of shared memory, with the ACC layout.

| Assumption (ACR 0.7) | Code that leans on it | How to check |
|---|---|---|
| Names `Local\acpmf_physics`, `Local\acpmf_graphics`, `Local\acpmf_static`. The game's process is `acr.exe`. | App: `internal/telemetry` (names), `internal/game` (process name). | `record.py` prints "memory found" as soon as it can open all three mappings by these names, which can be before a stage loads (in the main menu they exist and are zero). |
| Physics page: 800 bytes used, little endian, `packetId` (int32) at byte 0. | App: `PacketBytes = 800`. Site: `PACKET_BYTES` in `js/setups/telemetry.js`. | `session.py`: the live packets have 370 or more filled bytes; `fit.mjs` reads sensible numbers. |
| While driving, a new packet every 3.000 ms (333.3 a second), `packetId` + 1 each time. | Site: time comes from packet numbers (`columns` in `telemetry.js`). App: ring of 400,800 records = 20 minutes (300,600 and 15 minutes in app 0.2.0). | `session.py`: LIVE runs at 333.3/s, skipped ids 0 (a few in the first seconds of a stage loading). `fit.mjs` line 1: 3.0000 ms. |
| Main menu, no stage loaded: all three pages are zero, no packets, `packetId` 0. A new stage starts counting from 1. | App: a packet number that does not go up starts a new stretch. Site: `drives` cuts there. | `session.py`: the empty run between two stages has almost no packets and the next LIVE run starts at a low `packetId`. |
| **Pause: "empty packets".** The game keeps sending packets with the next `packetId` and every other byte zero, 750 to 800 a second. On resume the car is where it was (one packet's travel) and `packetId` has moved on by the number of empty packets. | App: an empty packet (bytes 4..799 zero) is not kept, and it ends the stretch. Site: a pause joins two stretches into one drive and its time skips the pause (`drives`, `join`). | `session.py`: an `empty` run at 600 to 800/s between two LIVE runs; the second LIVE run says "from the last live packet: 0.05 m". |
| **Restart from the pause menu:** empty packets, about 10 live packets at the old place, about 100 empty ones, then live packets at the start line at speed 0. `packetId` goes on. | Site: a drive is cut where the next stretch starts more than 5 m from where the last ended. | `session.py`: after the pause's empty run a LIVE run of about 0.03 s, an empty run of about 0.3 s, then a LIVE run that starts hundreds of metres away at speed 0. |
| **Stage finish, result screen, the game's own replay:** the car is slowed to walking pace, then only empty packets. The game's replay publishes nothing. | The app never holds anything but the player's own driving; the page needs no rule to tell a replay from a drive. | `session.py`: the last run is `empty` and covers the result screen and the replay. If it shows LIVE packets during the game's replay, the page needs a rule to drop them. |
| No empty packet inside a piece of driving. | App: one empty packet ends the stretch. | `session.py`: the LIVE runs are long and few; a flood of short runs means this broke. |
| Static page: `carModel` is 33 UTF-16 units at byte 68, `track` 33 units at byte 134. The player's name starts at byte 200. `carModel` equals `car.name` in `setups-data/<slug>.game.json` (`Lancia Stratos HF`). `track` is the game's own name for the road (`Greece Loutraki - Aghii Theodori`, `Alsace Obersteigen`), not always the stage's title in the menu. | App: copies 200 bytes of the static page and never more. Site: `staticNames`, and `car.replay.carModel` decides which car's page may load a drive. | `session.py`: the last block prints `carModel` and `track` at each change. |
| The static page is written a little after a stage's first physics packets: at packet 6 it was still zero, by packet 14 it was filled. It goes back to zero when the stage is left. | App: a stretch's copy of the static page is taken again at each record until it is not all zero; after that it never changes. | Start the game, drive the first stage, open the page's list: the drive must show its stage name. A line with no stage and no car name means the names came later than the app waited for. |
| Graphics page: `status` is 0 all the time, also while driving. `currentTime` (text at byte 12) is the stage clock. Not used. | Nothing. | `session.py`: "graphics status 0". If it starts to tell driving from pause from replay, it could replace the empty-packet rule. |

### The physics page: the fields the site reads

One table in the site holds these: `FIELDS` in `js/setups/telemetry.js`. Offsets in bytes; float32
unless noted; four-valued fields in the order **front left, front right, rear left, rear right**.

`packetId` int32 @0 · `gas` @4 · `brake` @8 · `gear` int32 @16 · `rpms` int32 @20 · `steerAngle` @24 ·
`speedKmh` @28 · `velocity`[3] @32 · `accG`[3] @44 · `wheelLoad`[4] @72 · `wheelsPressure`[4] @88 ·
`wheelAngularSpeed`[4] @104 · `suspensionTravel`[4] @184 · `heading` @208 · `pitch` @212 ·
`roll` @216 · `localAngularVel`[3] @296 · `clutch` @364 · `tyreContactPoint`[4×3] @420 ·
`tyreContactNormal`[4×3] @468 · `tyreContactHeading`[4×3] @516 · `localVelocity`[3] @568.

Empty in 0.7 (zero while driving): `camberRAD`, `rideHeight`, `cgHeight`, and in the static page
`tyreRadius` and `suspensionMaxTravel`. If an update fills them, the body's height and the camber
could be read instead of worked out.

## What the recorded numbers mean

The world is in metres, Y up. Facing along +z, +x is to the left.

| Assumption (ACR 0.7) | Measured | Code that leans on it | `fit.mjs` line |
|---|---|---|---|
| `suspensionTravel` is the **spring's compression**: free length + adjuster ring − spring length. It is not the wheel's travel. | At standstill the page's own model (`Axle.forces(...).x` under the recorded wheel load) gives the recorded value within 0.7 mm (gravel default) and 1.3 mm (tarmac default). The other surface's default setup is 43 to 46 mm off. Skoda Fabia RS Rally2 (2026-12-08), with its anti-roll bars counted: within 0.8 mm (gravel default) and 0.3 mm (tarmac default). The check reads the **settled end** of the longest stretch under 0.5 km/h: the mean over its last 2 seconds (all of it when it is shorter), because a car can take many seconds to come to rest after the stage starts. A car measured to settle slowly has `settleSeconds` in its `running` numbers (Alpine A110 10, Lancia Fulvia 12): on a shorter standstill the check gives no verdict. Fiat 131 Abarth and Mini Cooper S (2026-12-08, tarmac default, the Mini with its own spring rate): `fit.mjs` says fits, 2 mm and 0.7 mm. Peugeot 306 Maxi, Peugeot 208 Rally4, Lancia 037 and Fiat 124 Abarth (2026-12-08, tarmac default): fits, 0.2 mm (306, first start; 0.1 mm on its second start), 0.2 mm, 0.6 mm and 0.7 mm. Lancia Delta S4, Audi Quattro, Lancia Delta Integrale, Subaru Impreza and Citroën Xsara WRC (2026-12-08, tarmac default): fits, 1.1 mm, 0.3 mm, 0.5 mm, 0.2 mm and 0.8 mm. Lancia Delta S4 Evo2, Hyundai i20 Rally2, Peugeot 206 WRC and VW Polo R5 (2026-12-08, tarmac default): fits, 1.2 mm, 0.4 mm, 0.2 mm and 0.4 mm. Alfa Romeo GTA, Lancia Fulvia (second drive) and Alpine A110 (2026-12-08, tarmac default, with their measured numbers, see "Known, not explained"): fits, 0.9 mm, 0.2 mm and 0.1 mm; the Fulvia's first drive, which stood 13.2 s, fits by 0.5 mm. (Before the settled end was read, the mean over the whole standstill gave 1.7 mm on the Mini, 0.3 and 2.5 mm on the 306, 0.4 mm on the 208 and 0.2 mm on the Audi.) | `js/setups/replay.js`: the travel table, `checkSetup`. | 3 |
| `wheelLoad` is in newtons, the force between tyre and ground. It holds the hub's weight too, and at impacts the tyre's damping force. | Standing: 2133, 2208, 3114, 3080 N = 1,074 kg on the four tyres (both stages). | `replay.js`: `checkSetup` takes the hub's weight off; the tyre's squash. | 2 |
| `wheelsPressure` is in psi and is the setup's pressure at the start (28/28 gravel default, 25/26 tarmac default). | Stratos: as set. Skoda Fabia RS Rally2: its gravel default read 29 / 29 as set. | `replay.js`: the tyre's stiffness. | 2 |
| The tyre is a spring with damping: `k·s + c·ds/dt = load`, `k = stiffnessDeflated + stiffnessPerPsi × psi` and `c = damping`, all from the game's tyre data. | Fitting `c` freely to a bumpy gravel drive gives the least mismatch at 500 to 750 N·s/m; the data says 500. Scaling `k` gives a shallow least between 0.85 and 1.2. | `replay.js`: the squash (`loaded radius = radius − s`). | 6, 7 |
| `tyreContactPoint` is the ground under the tyre, **also while the wheel is in the air**, and it lies **straight under the wheel centre** (world down), whatever the ground's slope or the wheel's lean. | The rear tyre's point matches the height the front tyre recorded at the same spot: median 0.2 mm, 90% within 2.7 mm. Taking the ground's slope (`tyreContactNormal`) or the wheel's lean into the height made the fit worse or changed nothing. | `replay.js`: the body's height; `telemetry.js`: the ground lines. | 4 |
| `tyreContactNormal` is the **ground's normal** under each tyre, in the world (Y up). Its length is about 1, but not always: normalise it. The slope it gives along a level unit direction d is −(n·d) / n.y. | Five drives of one stage (tarmac and gravel setups): the median length is 1, some are shorter, down to 0.66. Along each wheel's own path, the slope from its normal against the slope of its contact points: correlation 0.92 to 0.99, fitted factor 0.98 to 1.00, 0.4 to 0.9 degrees rms apart. Across an axle, the mean side slope of its two normals against the slope from one contact point to the other: correlation 0.97 to 0.99, factor 0.97 to 1.02, 0.7 to 1.4 degrees rms apart. The side slope under the left wheel differs from that under the right one by 2 to 4.6 degrees rms: the ground is not one plane across the car. | `telemetry.js`: the ground beside the tracks (`ground` with `beside`). | 8 |
| `tyreContactHeading` is a unit vector along the tyre on the ground, pointing **backwards**. | Front wheels follow `steerAngle`; rear wheels stay within 0.7° of the car's direction. | `replay.js`: the front wheels' steering. | 5 |
| `heading = atan2(−forward.x, forward.z)`, forward being the car's direction on the level. | Against the contact points: within 0.05° at standstill, 95% within 0.4° driving. | `replay.js`: `levelFrame`. | 5 |
| `pitch` positive is nose up; `roll` positive is left side down. The body's rotation is pitch about x after roll about z. | Standing on a slope: pitch 2.87° on ground 2.82° nose up; roll 2.84° on ground 2.78° left side down. Driving, they agree with the plane through the four wheels to about ±0.2° and ±0.3°. | `replay.js`: `rotation`. | 2, 5 |
| `steerAngle` is positive to the **right**; between 21° and 35° at the road wheels per unit, depending on the car (about 33° on the Stratos, 26° on the Skoda, 21° on the Citroën Xsara WRC). | r = −0.999 against the wheels' own direction. Skoda Fabia RS Rally2: about −26° of road wheel per unit (−26.4° on gravel, −25.1° on tarmac). Fiat 131 Abarth −26.7° and Mini Cooper S −26.6°. Peugeot 306 Maxi −25.0° (−24.8° on its second start), Peugeot 208 Rally4 −26.3°, Lancia 037 −25.8°, Fiat 124 Abarth −31.3° (2026-12-08, tarmac default). Lancia Delta S4 −27.0°, Audi Quattro −27.0°, Lancia Delta Integrale −27.2°, Subaru Impreza −32.7°, Citroën Xsara WRC −21.2° (2026-12-08, tarmac default). Lancia Delta S4 Evo2 −25.8°, Hyundai i20 Rally2 −22.4°, Peugeot 206 WRC −21.2°, VW Polo R5 −24.3° (2026-12-08, tarmac default). Alfa Romeo GTA −34.6°, Lancia Fulvia −31.7°, Alpine A110 −31.4° (2026-12-08, tarmac default). Over the 19 cars of the tarmac recordings of 2026-12-08 the road wheel turns −21.2° to −34.6° per unit. | Nothing reads it for drawing (the wheels' direction is recorded); a test compares. | 5 |
| `velocity` is in the world; its y is the body's vertical speed. | Used only while no wheel has load (a jump): the body's height follows it between the last and the next loaded moment. | `replay.js`: the stretch with no loaded wheel. | (in the tests) |
| **A wheel's spin and lock.** `wheelAngularSpeed` is in rad/s and **positive forward**; `tyreContactHeading` has **length 1** and points to the **wheel's rear**; the ground's speed along a wheel is its `tyreContactPoint`'s movement over ±0.025 s projected on that heading, and the wheel's rim speed uses the tyre's **free radius** (`free_radius` of the tyre data). | A 192 s gravel drive of the Stratos (332 records a second), sampled above 30 km/h: the heading's length 1.0000 (least to largest), its dot product with `velocity` negative in every sample, `wheelAngularSpeed` positive in all but the locked samples. With the brake off above 20 km/h the front wheels, which nothing drives, read −0.3% to +1.5% (1st to 99th percentile, radius 0.299 m), the rear wheels' median about +8.5%. | `telemetry.js`: `wheelSlip` (the spin and lock fill of the Stratos panel's wheels, their tooltip and the details' Spin / lock column). | (in the tests) |

### How well the model fits (the baseline to compare an update with)

Tyre against ground, loaded wheels, above 5 km/h (`fit.mjs` line 4): half the samples under /
95% under / 99% under.

| Drive (ACR 0.7) | Half | 95% | 99% |
|---|---|---|---|
| Stratos, Greece Loutraki, gravel default, gravel hard tyres | 1.1 mm | 3.9 mm | 6.4 mm |
| Stratos, Alsace Obersteigen, tarmac default, default tyres | 1.5 mm | 5.5 mm | 7.8 mm |
| Stratos, the hardest 2.4 s of a gravel drive (landings) | 1.7 mm | 6.8 mm | 10.1 mm |
| Skoda Fabia RS Rally2, Greece Loutraki, gravel default, gravel hard tyres | 1.0 mm | 3.7 mm | 5.3 mm |
| Skoda Fabia RS Rally2, an Alsace stage, tarmac default, tarmac hard tyres | 0.8 mm | 2.6 mm | 3.5 mm |
| Fiat 131 Abarth, an Alsace stage, tarmac default, soft tarmac tyres | 1.5 mm | 4.8 mm | 7.4 mm |
| Mini Cooper S, an Alsace stage, tarmac default, soft tarmac tyres | 0.6 mm | 2.6 mm | 4.4 mm |
| Peugeot 306 Maxi, an Alsace stage, tarmac default, soft tarmac tyres (first start) | 1.0 mm | 3.1 mm | 5.0 mm |
| Peugeot 306 Maxi, the same (second start) | 0.9 mm | 3.0 mm | 4.7 mm |
| Peugeot 208 Rally4, an Alsace stage, tarmac default, soft tarmac tyres | 0.7 mm | 2.9 mm | 5.8 mm |
| Lancia 037, an Alsace stage, tarmac default, soft tarmac tyres | 0.7 mm | 3.0 mm | 5.3 mm |
| Fiat 124 Abarth, an Alsace stage, tarmac default, soft tarmac tyres | 0.8 mm | 3.9 mm | 7.3 mm |
| Lancia Delta S4, an Alsace stage, tarmac default, soft tarmac tyres | 1.1 mm | 4.0 mm | 6.5 mm |
| Audi Quattro, an Alsace stage, tarmac default, soft tarmac tyres | 0.6 mm | 2.9 mm | 4.9 mm |
| Lancia Delta Integrale, an Alsace stage, tarmac default, soft tarmac tyres | 1.1 mm | 3.7 mm | 5.9 mm |
| Subaru Impreza, an Alsace stage, tarmac default, soft tarmac tyres | 0.5 mm | 2.4 mm | 4.5 mm |
| Citroën Xsara WRC, an Alsace stage, tarmac default, soft tarmac tyres | 1.1 mm | 3.6 mm | 6.3 mm |
| Lancia Delta S4 Evo2, an Alsace stage, tarmac default, soft tarmac tyres | 1.0 mm | 3.5 mm | 5.2 mm |
| Hyundai i20 Rally2, an Alsace stage, tarmac default, soft tarmac tyres | 0.9 mm | 2.7 mm | 5.7 mm |
| Peugeot 206 WRC, an Alsace stage, tarmac default, soft tarmac tyres | 0.7 mm | 2.3 mm | 4.6 mm |
| VW Polo R5, an Alsace stage, tarmac default, soft tarmac tyres | 1.0 mm | 3.2 mm | 6.0 mm |
| Alfa Romeo GTA, an Alsace stage, tarmac default, soft tarmac tyres | 0.5 mm | 2.1 mm | 4.0 mm |
| Lancia Fulvia, an Alsace stage, tarmac default, soft tarmac tyres (second drive) | 0.9 mm | 3.1 mm | 4.5 mm |
| Lancia Fulvia, the same (first drive) | 0.9 mm | 3.6 mm | 6.0 mm |
| Alpine A110, an Alsace stage, tarmac default, soft tarmac tyres, with its measured contact track (without it: 2.0 / 6.6 / 12.0 mm) | 1.5 mm | 3.8 mm | 6.2 mm |

At standstill every wheel is within 0.7 mm. The wheel's travel itself is not an estimate: it comes
from the recorded spring compression through the car's geometry, exact to 0.1 mm for the setup that
was driven.

### Known, not explained

- About half of the remaining mismatch goes away if pitch and roll may differ from the recorded
  values by 0.15 to 0.3°. Why the recorded angles are that far from the plane through the wheels
  is not known (tried: the order of the two rotations, a time offset of one or two packets).
- Sideways, the contact point sits 7.5 mm (median) from where the model puts the wheel centre on
  the Stratos. It does not follow the wheel's lean. On other cars the recorded contact points of an
  axle are further apart or closer together than the data's track (median while driving, per
  side): Alpine A110 44 / 59 mm wider (front / rear), Fiat 131 Abarth 31 / 46 mm wider, Fiat 124
  Abarth 8 / 15 mm wider, Mini 5 / 12 mm narrower, Peugeot 208 Rally4 17 / 18 mm narrower, the Alfa
  Romeo GTA, the Lancia Fulvia and the Audi Quattro within 7 mm. It does enter the heights: a wheel
  centre placed that far in or out rises and falls by that much times the body's roll. The Alpine's
  replay puts its wheel centres at the recorded width (`contactTrack`, below). On the other cars
  the data's track stays; with the recorded width their tyre-against-ground fit would be better
  too (Fiat 131 Abarth 1.5 / 4.8 / 7.4 mm to 0.6 / 2.7 / 4.4; Mini 0.6 / 2.6 / 4.4 to 0.6 / 2.3 /
  3.7; Peugeot 208 Rally4 0.7 / 2.9 / 5.8 to 0.5 / 2.0 / 3.7). Nothing found in the game's data
  says where the wheels run.
- The game's data does not say which tyres or which setup are on the car. The page asks the user
  and checks the springs, the rings and the anti-roll bars at the settled end of a standstill (the
  bars count when the car stands leaning); it cannot see dampers, camber or toe.
- The Stratos, the Skoda Fabia RS Rally2, the Fiat 131 Abarth, the Mini Cooper S, the Peugeot 306
  Maxi, the Peugeot 208 Rally4, the Lancia 037, the Fiat 124 Abarth, the Lancia Delta S4, the Audi
  Quattro, the Lancia Delta Integrale, the Subaru Impreza, the Citroën Xsara WRC, the Lancia Delta
  S4 Evo2, the Hyundai i20 Rally2, the Peugeot 206 WRC, the VW Polo R5, the Alfa Romeo GTA, the
  Lancia Fulvia and the Alpine A110 were recorded and pass: all 20 cars. The last three pass with
  numbers measured on their recording (their items below). Before the replay is offered for a new
  car, one recording of that car on a known setup must pass `fit.mjs` (lines 2 to 5 at least).
- The two Delta S4s (1986 and Evo2): the game sends `Lancia Delta S4` as `carModel` for both
  (recorded 2026-12-08), so each of the two pages accepts a drive of either car and cannot tell
  them apart. The page's reader finds the same data mass (870.1 kg) and the same `CgLocation`
  (43.0 % front) for both, and for the Lancia 037 as well. The running cars differ: both S4s put
  1,177.0 kg on their tyres, the 1986 car with 44.4 % of its sprung weight in front, the Evo2 with
  47.2 %. Why the Evo2's split differs from the 1986 car's with the same data is not known; each
  page uses its own measured numbers.
- A car needs time to settle after the stage starts: some are at rest within a second, the cars with
  struts front and rear and both Delta S4s within about 4 seconds, the two Peugeots with a
  single-joint rear in about 5, the Alpine A110 in about 10, the Lancia Fulvia to within 0.5 mm in
  about 12 (within 0.1 mm in about 20), while the tyres let go of the sideways and lengthways forces they held at the start (the game's
  per-tyre forces, physics page bytes 608 and 624, fall to about 0 by then). So the setup check
  reads the last 2 seconds of the standstill, and the Alpine and the Fulvia carry `settleSeconds`
  (10 and 12): a standstill shorter than that gets no verdict. Both are read on each axle's mean
  spring compression, averaged over a second: the Fulvia's 12 is when it stays within 0.5 mm of
  its settled rest; the Alpine's 10 is the stricter reading, within 0.1 mm (within 0.5 mm it is
  from about 6). The two Peugeots' rear springs read
  (306: 39.4 / 45.6 mm in the first second, 42.6 / 48.2 mm from the fifth on; 208: 56.3 / 60.5 mm,
  then 60.4 / 63.7 mm). On the 306's second start the car moved a few centimetres 8 seconds in: its
  rear springs read 61 / 67 mm in the second after that and were back at 43 / 48 mm a second later.
  The mean over that whole standstill was why the check read 2.5 mm there against 0.3 mm on the
  first start; at the settled end it reads 0.1 mm and 0.2 mm. On the Delta S4, the Audi Quattro,
  the Delta Integrale, the Impreza and the Xsara WRC the largest move after the first second is
  0.5 mm.
- Holding the standing car with the brake pedal or with the handbrake makes no difference to the
  check (306 Maxi, same place: 44.4 / 41.4 / 42.6 / 48.2 mm with the brake channel at 1.00,
  44.2 / 41.6 / 42.9 / 48.0 mm on the handbrake with the brake at 0).
- Alfa Romeo GTA (solved by a rule from the data): its rear is a live axle, a body flagged `IsAxle`
  in the data (50 kg), counted nowhere on the page before. Half of it now rides on each rear tyre,
  with the hub (`unsprungKg` in `derived.js`); its springs hold the rest. The two springs sit on the
  axle inboard of the wheels (18 % of the way to the other wheel), so the replay takes each wheel's
  travel from both springs, and the setup check holds the two springs' mean against the axle's mean
  load. With its measured weight (246.4 kg, 50.0 % front) the model rests 0.9 mm (front) and 0.4 mm
  (rear) from the recorded springs; `fit.mjs` says fits, 0.9 mm. Its front springs hold about 63 N
  a side less than the weight on them (about half its front arms' weight); under 1 mm, so not
  counted.
- Lancia Fulvia (measured, not explained): its rear is a live axle too (30 kg, counted the same way).
  On its second drive (2026-12-08) it stood 35 seconds; its axles came to within 0.5 mm of rest after about 12
  seconds and within 0.1 mm after about 20: its rear
  springs read 47.0 / 56.6 mm in the first second, 78.0 / 80.5 mm in the eighth and 79.8 / 80.8 mm
  from the twentieth on. Settled, it carries 220.5 kg over its data mass and fuel, 64.7 % of the
  weight on the springs in front (its data says 65.4 %). Its springs still hold 47 N a side less
  (front) and 90 N more (rear) than the weight on them; that is a measured number, `springExtraN`,
  in its `running` numbers: the force at the wheel the page's model needs for the recorded mean
  compression, less that weight, over the last 2 seconds before the car moves. The page takes it
  as the same force at every travel, so with the car lifted in press and lift a wheel hangs with
  that much less pull where it is positive and that much more where it is negative: the Alpine's
  rear wheels (367 N against their own weight of 382 N) hang as if they weighed almost nothing.
  With it the model rests within 0.1 mm of the recording; `fit.mjs` says fits, 0.2 mm. Not
  explained: what in the game
  makes that force; and why its rear wheels' loads differ by 130 N while its two springs differ by
  about 20 N (the check uses the axle's mean for that reason). Its first drive stood 13.2 seconds:
  with `settleSeconds` 12 the check reads its last 2 seconds and fits by 0.5 mm, a second recording
  that agrees with the numbers measured on the other one.
- Alpine A110 (measured, not explained): settled (after about 10 s), its rear springs (swing axles)
  hold 367 N a side more than the weight on them (5.8 mm more compression than that weight
  explains), measured as on the Fulvia (`springExtraN`); its front fits within 0.2 mm and has none.
  367 N is close to its rear hub's weight (38.9 kg, 382 N), as if the springs carried the hub too;
  not checked. The rear suspensions of the Peugeot 306 Maxi, the Peugeot 208 Rally4 and the Mini
  have a single joint in the data like the Alpine's, and those three fit without such a number. Its
  recorded contact points run 88 mm (front) and 118 mm (rear) wider than its data's track (1.276 and
  1.255 m): the replay puts its wheel centres at the recorded width, 1.364 and 1.373 m
  (`contactTrack`, the median over the drive's records with load on both wheels; 1.368 and 1.373
  standing); the rest of the page keeps the data's track. Without it the tyre-against-ground fit is
  2.0 / 6.6 / 12.0 mm; with it 1.5 / 3.8 / 6.2. Not explained: why the springs hold more, and why
  the wheels run wider than the data says. Its measured weight is 243.4 kg, 40.7 % front (its data
  says 37.5 %); at that weight its front rides at 0.999 Hz on its gravel and snow defaults.

## What comes from the game's files and code

The Setups tab's model (the wireframe, ride heights, press and lift, and through them the replay)
was read from the game's files and from `acr.exe`. [`game-files/FINDINGS.md`](game-files/FINDINGS.md)
says how each thing was found, with the formulas and the addresses. This section lists every one
of those findings as an assumption: what the site's code takes for true, where that code is, and
how to check it on a new game version. Nothing in FINDINGS.md is left out here; where a finding
is used by no code, the row says so.

There are three kinds of check. The last column of each table names the one that covers the row.

- **Rebuild**: build the data again from the new install and compare (15 minutes, no reverse
  engineering). The steps are below. It catches a changed file layout and every changed value.
- **Drive**: the session of "The check after a game update" above, with `fit.mjs`. It catches a
  change in what the game *does* with the values, for the things a recording can show.
- **Code**: read the function in `acr.exe` again (`game-files/xref.py`). Hours of work. Needed
  only for the rows marked "Code", and only when Rebuild or Drive disagree with 0.7, or when the
  patch notes name the physics, the suspension or the tyres.

Rows marked **never checked in the running game** were read from the code or the data and
nothing more. They are the weakest: check them first if a number on the page looks wrong.

### Rebuild: the steps

The scripts in `game-files/` carry the paths of the PC they were written on in their first lines
(the game's folder, and a second checkout with the readers they import; the README's "Updating
after a game patch" says which). Set them first.

1. `python research/game-files/reflect.py` (in an empty folder; 2 seconds). It reads the property
   tables out of `acr.exe` and writes `reflect.json`. On 0.7 it prints `arrays 24571` and
   `owned structs 19212`. Numbers far from these mean the scanner itself no longer fits the exe.
2. `python research/game-files/gen_schemas.py reflect.json schemas.json`, then compare with
   `js/game/schemas.json`. On 0.7: `88 schemas`, and the file is identical byte for byte.
   - **It will fail first.** `gen_schemas.py`, `decode_car.py` and `tools/build_setups_data.py`
     name twelve property tables by their address in the 0.7 exe, and a new build moves them. Find
     each again in the new `reflect.json` by its first property names (each is unique in 0.7):

     | Table | 0.7 address | Properties | It starts with |
     |---|---|---|---|
     | Car data: wheels, brakes, gears | `0x149e4c150` | 47 | `DefaultCompound`, `SupportedWheels`, `WheelSets` |
     | Car data: physics | `0x1497b1340` | 24 | `ScreenName`, `MassKG`, `TorsionalRigidity` |
     | Custom suspension | `0x1497a9fb0` | 47 | `WheelCentre`, `HubInertiaBox`, `UseHubInertiaCylinder` |
     | Brake disc asset | `0x1497b4750` | 2 | `BrakeDiscName`, `DiscData` |
     | Bump stop | `0x1497be2c8` | 7 | `Length`, `BaseArea`, `AreaReduction` |
     | Tyre compound asset | `0x1497bbb50` | 1 | `Data`, a struct `TyreCompoundData` |
     | Skeletal mesh component (the body's panels, `SKELETAL_COMPONENT`) | `0x1492962d0` | 76 | `AnimClass`, `AnimScriptInstance`, `OverridePostProcessAnimBP` |
     | Its parent: skinned mesh component | `0x149162390` | 49 | `SkeletalMesh`, `SkinnedAsset`, `LeaderPoseComponent` |
     | Its parent: mesh component | `0x149279aa0` | 7 | `OverrideMaterials`, `OverlayMaterial`, `OverlayMaterialMaxDrawDistance` |
     | Its parent: primitive component | `0x1491ae910` | 121 | `MinDrawDistance`, `LDMaxDrawDistance`, `CachedMaxDrawDistance` |
     | Its parent: scene component | `0x14915b7e0` | 31 | `PhysicsVolume`, `AttachParent`, `AttachSocketName` |
     | Its parent: actor component | `0x149254c00` | 18 | `PrimaryComponentTick`, `ComponentTags`, `AssetUserData` |

   - A difference in a schema: a property was added, removed or moved. The files hold no property
     names, so everything after it in that class would decode into wrong fields **without an
     error**. Ship the new `schemas.json` only together with rebuilt data.
3. `python tools/build_setups_data.py`, then `node tools/build_setups_game.mjs`, then
   `git diff --stat setups-data/` and read the diff. Changed values are the patch (springs, ranges,
   tyres). A missing key, a `null`, or a value of the wrong size (a mass of 1e-38, a track of
   40 m) is a layout that moved. `build_setups_data.py` stops with an assertion if a Blueprint or
   a body mesh is laid out differently.
4. `node tools/build_game_labels.mjs` (a few seconds; `--paks <the Paks folder>` for another
   install). It writes `lang/es.game.json`, the game's own Spanish for the labels the site shows
   from the game, and prints a report: the game's version and cultures, where the game's English
   now differs from the site's (not an error), and, as errors, a key the game no longer has, a
   label of the data with no entry in `tools/game-label-keys.json`, and a "same" mark the game no
   longer agrees with. Then `git diff lang/` and read it: a changed Spanish word is the game's
   own change and ships as it is. See "The game's own texts" below.
5. `npm test` and `npm run test:build` on the PC with the game: the tests that compare the
   shipped data with the install run there (they are skipped elsewhere).
6. The gearing pages have their own steps: the README's "Updating after a game patch".

Every `0x14…` address in FINDINGS.md and in the code's comments belongs to the 0.7 build. To find
a function again, search for a text it uses and ask which code points at it
(`python xref.py refs <address of the text>`): `[CustSusp] bumpstop up`, `[Car] anti roll`, the
JSON keys `adjusterRing`, `helperK`, `rodLength`, `bumpStop`. The source file names are in the exe
too (`ksPhysicsAC/CustomSuspension.cpp`).

### How the files are read

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| Assets are IoStore containers (`.utoc` / `.ucas`), compressed with Oodle. | `js/game/iostore.js`, `js/game/zen.js`, `vendor/ooz-wasm`; `game-files/extract.py`. | Rebuild step 3 fails at once if this changed. |
| Properties are unversioned: no names in the files. The layouts come from the property tables in `acr.exe`. Order: the class's own properties first, then its parent's. | `js/game/unversioned.js`, `js/game/schemas.json`. | Rebuild steps 1 and 2. |
| A property equal to its class default is not stored. Missing is not zero. | `js/game/gameData.js` fills the defaults in (see "Class defaults" below). | Code. |
| Where things are: the car in `Data/Vehicles/<folder>/DA_<Car>`, its suspension in the two assets it names (`Suspensions.CustomFront` / `CustomRear`), tyres in `Data/Vehicles/Common/Tires`, discs in `Data/Vehicles/Common/Discs`, setup ranges and defaults in `Data/CarSetups/DA_<Car>Presets`, the lists of parts in the `DT_*` tables. | `js/game/gameData.js` (`loadCar`), `tools/build_setups_data.py`. | Rebuild step 3. |
| Three cars use another car's suspension assets (Delta S4 Evo2: Delta S4; Peugeot 206 WRC: Xsara WRC; VW Polo R5: Subaru Impreza). Some asset names carry a suffix (`_Road`, `_Tarmac`, `_Abarth`). One asset per axle, none per surface. | Nothing by name: the reader follows the reference in the car's data. | Rebuild step 3. |
| `TyreModelData.CombinedData` is four floats (the scanner misnames its struct). | `gen_schemas.py` (`SYNTHETIC`). | Rebuild step 3: every tyre must decode to its last byte. |

### The suspension's parts and geometry

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| Hardpoints are in metres, relative to the wheel centre at the design position: x inboard, y up, z forward. | `js/setups/kinematics.js`, `js/setups/view3d.js`. | Drive: `fit.mjs` lines 3 and 4 (a changed frame breaks the travel and the heights). |
| Joint types: 0 disabled, 1 distance (a rod), 2 hinge, 3 fixed, 4 slider, 5 ball. An empty first body is the car, an empty second body the hub. | `kinematics.js` (`Corner`). | Rebuild (the enum's names are in the exe: `ECustomSuspensionJointType`), then `test/setupsAllCars.test.js`: every car's geometry must still solve. |
| A body flagged `IsAxle` is one live axle for both wheels (Alfa GTA rear, Fulvia rear). Its joints marked `IsSymmetrical` exist on both sides, the others once. Half its mass rides on each wheel's tyre, with the hub; its springs hold the rest. | `kinematics.js`; `derived.js` (`unsprungKg`); `replay.js` (each wheel's travel from both springs, the check against the axle's mean). | Drive: `fit.mjs` lines 3 and 4 on the Alfa GTA and the Fulvia (2026-12-08). |
| Pitman steering data (Alfa, Fiat 124, Fulvia fronts) only moves the steering rod's inner end with the steering. | Nothing (the page draws the car straight; the replay takes the wheels' direction from the recording). | Drive: `fit.mjs` line 5 (the front wheels' steering) on the three cars, 2026-12-08. |
| The hubs sit at (± track / 2, `BaseY`, the axle's z) in the body's frame, whose origin is the centre of gravity. | `js/setups/derived.js` (ride height), `view3d.js`, `js/setups/replay.js` (the body's pose; on the Alpine A110 the measured `contactTrack` in place of the track). | Drive: `fit.mjs` line 4. The recorded contact points do not always agree with the track ("Known, not explained"). |
| Bump stop gaps, the rubber's data and how each stop is mounted (`OnDamper`, `OnSpring`, `Custom`; a droop stop with `BpDnRetainer` is a strap). Which cars have custom stops: Alfa GTA, Alpine A110, Fiat 124, Fulvia, Mini. | `derived.js` (the stops), `js/setups/dynamics.js`. | Rebuild for the data. How they work: next table. |

### What the game does with the setup values (read from `acr.exe`)

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| **Spring.** Compression x = (design length − length now) + rod length + adjuster ring. Force = (K + 0.5 × ProgressiveK × x) × x, never a pull. So the free length is the design length + rod length, and the ring is a spring seat. | `derived.js` (`springForce`, `springRate`, `Axle.forces`, `Axle.staticTravel`), `replay.js` (the travel table, `checkSetup`). | **Drive**: `fit.mjs` line 3 on two setups with different rings and springs (gravel and tarmac default): both must say "fits". On 0.7: 0.7 mm and 1.3 mm. This is the best-checked row of the file. |
| No car has a rod length, a helper range or a packer range (all 0 or unset): helper spring and packer are unused. Only the Mini has a `ProgressiveK` (15e6 on 550,000 N/m). | `derived.js` (the packer is not modelled). | Rebuild: `node research/game-files/all_cars.mjs` lists every car's hub data. |
| **The adjuster ring moves neither the damper nor the stops.** The travel between the stops is the same for every ring; only where the car rests in it changes. | `derived.js` (stops against damper length), `replay.js` (the travel table ends at the stops). | Drive, weakly: `fit.mjs` line 3 says `held 0%` on a drive with landings (no recorded compression lies past the stops). Otherwise Code. |
| **Bump stops.** Force for compression x: x′ = min(x, 0.7 L), s = min(L / (L − x′), 3.333), F = 2 (C1 + C2 s)(s − s⁻²) × BaseArea × (1 − AreaReduction / s) × 1e6, plus damping. Past 85% of L a rigid contact. A stop on the damper touches at gap + rod length (+ the rubber's length) from the design damper length. | `derived.js` (`rubberForce`, `HARD_AT = 0.85`), `dynamics.js`, `replay.js` (the table's ends). | Code. **Never checked in the running game.** |
| **Damper.** Slow rate below the knee speed, fast rate above it, for bump and for rebound. Its length is the spring's line when it shares it. | `dynamics.js` (`damperForce`). | Code. Never checked in the running game. The replay does not use it. |
| **Anti-roll bar.** F = K × (difference of the two hubs' heights in the body's frame), at the wheel, no lever ratio. | `dynamics.js` (press and lift), `replay.js` (`checkSetup`). | Code. Its static force was checked in the running game on the Skoda Fabia RS Rally2 standing with roll (2026-12-08: −0.9° on gravel, −0.4° on tarmac). On gravel its rear bar (16,750 N/m) carried 60 to 95 N from one side to the other, 3 to 5 mm of spring. With the bar's force counted, the worst spring difference per standstill went from 3.5 / 5.5 / 5.0 mm to 0.8 / 1.6 / 1.6 mm on gravel and from 1.4 mm to 0.3 mm on tarmac. The replay's setup check uses it. How it works in motion was not checked. |
| **Toe** is a length change of the steering rod: design length + Toe × s, s = −sign(z of the rod's outer end). A positive Toe is toe-in on both axles. Stratos: +0.001 m is 0.49° of toe-in per front wheel, 0.23° per rear wheel. | `derived.js` (`Axle.measure`), `kinematics.js`, `replay.js` (the steering is the wheel's recorded direction less this toe). | Checked once in the running game (2026-11-30: Toe −0.001 on the screen gave toe-out). Again: record a standstill with front Toe at +0.001 and one at −0.001; the two front wheels' `tyreContactHeading` must turn towards each other for the positive value, by about 1° between the two recordings. Not scripted. |
| **Static camber** is the camber at the design position, a rotation of the hub about the car's forward axis; the geometry's camber change adds to it. | `derived.js` (camber at ride height), `view3d.js`. | Code. The game's `camberRAD` is empty in 0.7; if an update fills it, compare. Never checked in the running game. |
| The setup's values reach the physics unchanged (`wheelRate` → K, adjuster ring, camber, toe, dampers). | Everything that reads a setup. | Drive: `fit.mjs` lines 2 and 3 (springs, rings, pressures). |

### The car's weight and where it rests

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| The running car weighs its data mass + its fuel (litres × 0.74 kg/l) + **230.7 kg** more (crew and the rest; measured on the Stratos). The springs hold that less the four hubs, split by `CgLocation`. Stratos: 822.1 + 34.0 + 230.7 − 164.8 = 922 kg on the springs, 41.2% front. The Skoda Fabia RS Rally2 (it stores no fuel) runs at its data mass + **322.8 kg**, with 55.6% of the sprung weight in front (measured; its data says 56.7%): the recorded wheel loads at six standstills on two surfaces (2026-12-08), less the hubs, over the cosine of the slope, give 3,348.7 N on each front spring and 2,677.3 N on each rear one. The Fiat 131 Abarth runs at its data mass + **268.4 kg** with 52.0% in front (its data says 53.7%), the Mini Cooper S at its data mass + **193.8 kg** with 60.3% in front (its data says 62.6%), each from one standstill on an Alsace tarmac stage (2026-12-08). The page's own simulation puts the body's centre of gravity where the measured loads balance, not at the data's `CgLocation`, on a car with a measured split. The other cars in the table "Cars measured in the running game" below were measured the same way. Only the Stratos has no measured numbers of its own: it is taken at 230.7 kg and its data's split. On the Alfa Romeo GTA and the Lancia Fulvia the front share is of the weight on the springs, the hubs and half the live rear axle taken off. Two cars' springs hold a measured force more or less than the weight on them (`springExtraN`: the Fulvia, the Alpine A110; see "Known, not explained"). | `derived.js` (`CREW_KG`, `sprungLoads`); the measured numbers are `car.running` in each car's `setups-data/<slug>.game.json`, from the `RUNNING` table of `tools/build_setups_game.mjs`. | **Drive**: `fit.mjs` line 2. The page's model puts 1,086.8 kg on the Stratos's four tyres; the recorded wheel loads add up to 1,074 kg (1.2% less, not explained). A larger gap after an update means the mass, the fuel or the crew changed. |
| On its default setup the Stratos rests at the design position (springs compressed by exactly the ring). On its Tarmac default the Skoda Fabia RS Rally2 rests within 0.5 mm of the design position (recorded compression 63.2 / 56.2 mm, rings 63 / 56 mm). The Fiat 131 Abarth and the Mini Cooper S do not rest at the design position on their Tarmac default (Fiat: 71.5 / 97.6 mm of spring compression with rings of 17 / 45 mm; Mini: 16.3 / 10.9 mm). The Peugeot 306 Maxi, the Peugeot 208 Rally4, the Lancia 037 and the Fiat 124 Abarth were recorded at rest on their Tarmac default (2026-12-08), spring compression against the rings: 306 42.9 / 45.4 mm, rings 42.5 / 44.5; 208 66.4 / 62.1, rings 66 / 62; 037 43.9 / 67.4, rings 43 / 67; 124 35.1 / 45.9, rings 35 / 45. These four rest within 1 mm of the design position on their Tarmac default, like the Stratos and the Skoda. The Lancia Delta S4, the Audi Quattro, the Lancia Delta Integrale, the Subaru Impreza and the Citroën Xsara WRC were recorded the same way (2026-12-08, Tarmac default), spring compression against the rings: S4 43.2 / 60.8 mm, rings 43 / 60; Audi 71.9 / 48.9, rings 71 / 49; Integrale 55.9 / 48.6, rings 55 / 48; Impreza 62.4 / 51.7, rings 62 / 51; Xsara 76.7 / 57.7, rings 76 / 57. All five rest within 1 mm of the design position on their Tarmac default. The Lancia Delta S4 Evo2, the Hyundai i20 Rally2, the Peugeot 206 WRC and the VW Polo R5 were recorded the same way (2026-12-08, Tarmac default): Evo2 46.0 / 57.7 mm, rings 45 / 57; i20 73.2 / 59.6, rings 72 / 58; 206 61.3 / 61.2, rings 61 / 61; Polo 64.2 / 50.1, rings 63 / 49. These four rest within 1.6 mm of the design position on their Tarmac default. The Alfa Romeo GTA, the Lancia Fulvia and the Alpine A110 were recorded the same way (2026-12-08, Tarmac default; the Fulvia settled, on its second drive): Alfa 25.0 / 71.9 mm, rings 23.3 / 71.1; Fulvia 82.4 / 80.4, rings 61 / 52; Alpine 25.4 / 40.0, rings 19 / 25. So of the 20 measured cars, 16 rest within 1.7 mm of the design position on their Tarmac default (13 of them within 1 mm), not the Fiat 131, the Mini, the Fulvia and the Alpine. | The 230.7 kg above was worked out from this. | Drive: `fit.mjs` line 3 on the tarmac default. |
| Each car's hub data holds its Tarmac default's spring and ring, except the Alpine A110 and the Fiat 131 (their Gravel default's). | Nothing directly (the page reads each setup's own values). It explains why those two cars' pictures sit lower. | Rebuild: `all_cars.mjs`. |
| **The page's rest position against the recording, on the last three cars measured** (each on its Tarmac default, 2026-12-08; spring compression at rest, front / rear, the page's model against the recording): Alpine A110 25.6 / 40.0 mm against 25.4 / 40.0 mm; Alfa Romeo GTA 25.9 / 72.3 mm against 25.0 / 71.9 mm; Lancia Fulvia 82.4 / 80.4 mm against 82.4 / 80.4 mm. Before their measured numbers went in (230.7 kg, their data's split, no live axle counted) the model gave 23.0 / 35.3, 27.3 / 75.5 and 87.5 / 77.6 mm. The model now puts the Fulvia 30 / 29 mm of wheel travel below the design position on its Tarmac default, 6 mm clear of its front bump rubbers; the recording agrees that it sits far below it (its springs are compressed 21 / 28 mm more than their rings of 61 / 52 mm). The Mini was recorded: at rest on its Tarmac default its springs are compressed 16.3 mm in front and 10.9 mm at the rear (rings 12 and 10 mm), which the model puts at about 23 mm and about 5 mm of wheel travel past the design position, the front just touching its bump rubbers. | `derived.js`; the pages of those cars. | Drive that car on its default setup and run `fit.mjs` (lines 2 and 3). Recorded on all 20 cars (2026-12-08); all 20 offer the replay and fit. |
| The body is two masses joined by a flex spring; two more masses are added when set and are not in the total. | Nothing (the page's body is rigid). | Code. Could explain the 1.2% above. |

### Cars measured in the running game

The weight of each car over its data mass and its fuel, and the front axle's share of the sprung
weight, against the share its data gives.

| Car | Extra kg | Front share measured | Front share in the data | Measured from |
|---|---|---|---|---|
| Lancia Stratos | 230.7 | 41.2 % | 41.2 % | The car the model was built on; its data's split is used. |
| Skoda Fabia RS Rally2 | 322.8 | 55.6 % | 56.7 % | Six standstills on two surfaces. |
| Fiat 131 Abarth | 268.4 | 52.0 % | 53.7 % | One standstill on an Alsace tarmac stage, 2026-12-08, the untouched Tarmac default. |
| Mini Cooper S | 193.8 | 60.3 % | 62.6 % | The same. |
| Peugeot 306 Maxi | 290.0 | 62.8 % | 63.6 % | The same. |
| Peugeot 208 Rally4 | 254.7 | 54.3 % | 54.7 % | The same. |
| Lancia 037 | 263.8 | 44.5 % | 43.0 % | The same. |
| Fiat 124 Abarth | 203.0 | 57.1 % | 58.6 % | The same. |
| Lancia Delta S4 | 273.8 | 44.4 % | 43.0 % | The same. |
| Audi Quattro | 289.3 | 59.8 % | 60.7 % | The same. |
| Lancia Delta Integrale | 316.1 | 60.2 % | 62.3 % | The same. |
| Subaru Impreza | 295.1 | 58.7 % | 60.0 % | The same. |
| Citroën Xsara WRC | 288.6 | 56.0 % | 57.0 % | The same. |
| Lancia Delta S4 Evo2 | 273.8 | 47.2 % | 43.0 % | The same. |
| Hyundai i20 Rally2 | 316.9 | 55.1 % | 55.8 % | The same. |
| Peugeot 206 WRC | 286.8 | 57.5 % | 58.1 % | The same. |
| VW Polo R5 | 314.1 | 56.9 % | 57.7 % | The same. |
| Alfa Romeo GTA | 246.4 | 50.0 % | 50.2 % | The same. The share is of the weight on the springs, the hubs and half the live rear axle (50 kg) taken off. |
| Lancia Fulvia | 220.5 | 64.7 % | 65.4 % | Its second drive: the last 2 seconds of a 35-second standstill, once settled. The share as on the Alfa (live rear axle, 30 kg). Also `springExtraN` and `settleSeconds`. |
| Alpine A110 | 243.4 | 40.7 % | 37.5 % | The last 2 seconds of a 28-second standstill, once settled. Also `springExtraN`, `settleSeconds` and `contactTrack`. |

### Class defaults (written into the site's code by hand)

A value equal to its class default is not in the files, so these numbers were read out of the
constructors in `acr.exe` and typed into the code. **Rebuild does not see a change here**: the
data would come out the same, with the old default filled in.

| Default (ACR 0.7) | Where it is typed in | Check |
|---|---|---|
| Bump stop: Length 0.05, BaseArea 0.0005, AreaReduction 0.25, C1 0.45, C2 0.15, DampingBump 0, DampingRebound 500. | `js/game/gameData.js` (`BUMPSTOP_DEFAULTS`). | Code (constructor at `0x144f853e0` in 0.7). |
| Tyre: Width 0.15, VerticalStiffnessDeflated 50,000, DamperRate0 400. | `gameData.js` (`TYRE_DEFAULTS`). | Code (`0x144f90a00`). Drive, for the damping: `fit.mjs` line 6 on a tyre whose damping is the default (the Stratos's winter and snow tarmac tyres have 400). |
| Suspension data: wheelbase 3.0, tracks 1.6, HelperK 5000, both damper knee speeds 0.2, everything else 0. | `gameData.js` (`DAMPER_KNEE_DEFAULT`). | Code (`0x144f907a0`). |
| Brakes: PropValvePressure 2.75, maximum 5.0, step 0.5, minimum 0. | `tools/build_setups_data.py`. | Code (`0x144f910c0`). The setup screen shows the same values. |
| Fuel: density 0.74, no fuel. `Fuel` in the car's data is what the car starts with (46 l on the Stratos). | `gameData.js` (`fuel`). | Drive: `fit.mjs` line 2 (the weight). |

### The tyres

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| Per compound: `Radius`, `Width`, `VerticalStiffnessDeflated`, `PressureStiffnessGain` (N/m per psi), `DamperRate0` (N·s/m), `PressureIdeal`. | `gameData.js` → `car.compounds` in `setups-data/<slug>.game.json`; `replay.js` (the tyre's squash); `derived.js` (loaded radius). | Rebuild for the values. **Drive** for what they mean: `fit.mjs` lines 6 and 7 (on 0.7 the recorded drive is fitted best by the data's own damping and stiffness). |
| The tyre's vertical stiffness is `VerticalStiffnessDeflated + PressureStiffnessGain × psi`. | `replay.js`, `derived.js`. | Drive: `fit.mjs` line 7. |
| `PressureIdeal`: 28 psi on the Stratos's tarmac tyres, 32 on gravel and snow. What the tyre code does with it was not read. | Shown on the page only. | Code. |

### The body, ride height and the crew (the car's Blueprint)

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| The Blueprint (`BC_<Car>`) is in centimetres, Y forward, Z up. Its class defaults are laid out the same on all 20 cars: three 4-byte values, five object pointers, `graphic_offset`, on eight cars `graphic_pitch_rotation`, then `p_car_data`. | `tools/build_setups_data.py` (`body_from_blueprint`, with an assertion). | Rebuild step 3. |
| `graphic_offset` puts the Blueprint's root under the physics body's origin (Stratos: 48.85 cm below). A component is rotated about the Blueprint's X axis by `graphic_pitch_rotation` degrees, then moved by `graphic_offset`. | `body_from_blueprint` → `body` in `setups-data/<slug>.json`. | Rebuild for the values; Code for the formula. |
| The game measures ride height at `RidePickupPointF/R` (ten cars have them; a car without them is measured at the body's origin). Where along the car the game takes them is not traced. They sit at heights that do not compare between cars, so the page no longer leans on them (drive round 111): `body.pickup` stays in the data, unused; the page measures ride height at the floor from the body mesh (`body.underside`, below). | None on the page (`body_from_blueprint` still writes `body.pickup`). | Code. The game's `rideHeight` is empty in 0.7; if an update fills it, compare. **Never checked in the running game.** |
| The collision boxes (`CentralBox`, `HoodBox`, `BootBox`) are what the game uses for the body hitting things. The game does not rest the car on them, and on some cars they sit well below the body (the Fulvia, the Fabia) or reach below the ground (the Subaru's central box). The page only draws them (drive round 111: neither the floor nor ride height uses them). | `body_from_blueprint`, `view3d.js` (`boxSegs`, the Collision boxes drawing; the brake lights on the rearmost box in a replay). | Rebuild. A drawing only. |
| The driver's eyes are the first-person camera's place; the co-driver is the driver mirrored. The fuel tank is the Blueprint's `FuelTank`. | `body_from_blueprint` (`driverEye`, `coDriverEye`, `fuelTank`), `view3d.js` (`crewSegs`). | Rebuild. A drawing only. |
| The engine and the gearbox are where the game plays their sounds from: the sockets `Socket_Audio_Engine` and `Socket_Audio_Transmission`, exactly one each per car, on a root bone, in the skeletons of the car's vehicle folder (the folder of the skeletal meshes its Blueprint uses; on 18 cars both in the body's skeleton, on the i20 and the 306 Maxi the gearbox in another skeleton of the car), in the Blueprint's frame. The gearbox is drawn only where the body's skeleton (the one with the engine's socket) has its point, 18 of the 20 cars on game 0.7: elsewhere the socket is where the cabin hears the gearbox (the 306's lands mid-cabin), and the car has no `body.gearbox`. The game has no size for either. | `tools/build_setups_data.py` (`vehicle_folder`, `part_sockets`, `build`, placed by `body_from_blueprint`: `engine`, `gearbox`, with assertions), `view3d.js` (`crewSegs`: a 0.5 m box and a 0.3 m box; `partIcons`). | Rebuild. A drawing only. |
| The body's meshes are in the car's vehicle folder (`/Game/Vehicles/<Group>/<Car>/`): exactly one `Deformable/SK_Body` (floor pan, sills, roof, under-chassis), the deformable panels beside it in `Deformable/` (`SK_BumperF`/`R`, `SK_Hood`, `SK_Boot`, `SK_Door*`, `SK_Fender*`, lights, mirrors; a skeleton asset there, the 208's `SK_AuxLights_Skeleton1`, is not a mesh), and `DeformableCollider/SK_ColliderSkin`, a coarse crash hull whose bones the panels hang from. The wheels, tyres and suspension are not part of the body (they hang from `Animated/SK_Suspension`) and the underside leaves them out. | `tools/body_mesh.py` (`is_body_mesh_path`, `body_mesh_path`: a second mesh named `SK_Body…` stops the build), `tools/build_setups_data.py` (`underside_of`) → `body.underside` in `setups-data/<slug>.json`, which the page uses (drive round 111; since drive round 129 on every car the floor is the five lanes, see the `body.underside` row below): `floorLanes` and `floorHull` in `js/setups/derived.js` (the floor), `rideLanes` and `rideRefOfLanes` there (ride height, per lane and axle), `bodyFloor` there (the plane: rake), `view3d.js` (the floor's lines, the ride-height markers and labels), `floorPoints` in `js/setups/page.js` (each lane's hull at that lane's x and its ride points: in press and lift the body stops where the floor reaches the ground, nose and tail included). | Rebuild step 3. |
| How the meshes are placed, from the construction scripts (`SCS_Node`, read with the engine's property indices to its 4-byte trailer): `DeformableCollider` is added by the cars' parent Blueprint `BC_CarAvatar` under the root, with no socket; `SK_Body`'s component hangs from the skin's bone `Root` and each panel's from the skin's bone named as the panel's own root bone (`Root_Boot`, `Root_Hood`, `Root_DoorFL`, ...). A panel's vertices are local to that bone's reference pose; `Root` is the identity, so `SK_Body` is in the Blueprint's frame. Then the conversion every other point of `body` gets (`body_frame` in `tools/body_mesh.py`, which `body_from_blueprint` uses too). A panel whose root bone nothing hangs from under `DeformableCollider` is left out and printed: on 0.7 only the Stratos's bonnet light pod (`SK_AuxLights`, hung off the hood with an offset of its own). No component carries a location, rotation or scale of its own, but seven on 0.7: the Fiat 131's lights (front left 0.7 mm sideways, rear 12.8 mm back) and left mirror (0.5 mm), the Mini's front left light (0.7 mm), the Peugeot 206's doors (turned by up to 3.2°). They are left out of the placement; applied, none of them moves a number of the underside by 0.1 mm. Any other, or one of these changed, stops the build. | `tools/build_setups_data.py` (`underside_of`, `scs_nodes`, `skeletal_component`); `tools/body_mesh.py` (`read_scs_node`, `check_held`: a template that lists a skeletal mesh but does not decode as one stops the build, `assert_unmoved`, `KNOWN_COMPONENT_OFFSETS`, `check_known_seen`), tested in `tools/car-lab/tests/test_body_mesh.py`; through `body.underside`, the page's `floorLanes`, `rideLanes` and `bodyFloor`, `view3d.js` (the floor) and `floorPoints` (the lanes' hulls and ride points). | Rebuild step 3 (the assertions). |
| The SkeletalMesh export is read by pattern, not field by field: `ImportedBounds` (7 doubles right after the properties, the object's int32 0 and the strip flags `05 00`; byte 181 of the export on most meshes, up to 357 on 0.7), the reference skeleton after it (bone names and parents, then one transform per bone), and LOD 0's positions (the first `FPositionVertexBuffer` after the skeleton: stride 12, the count, size 12, the same count, then the vertices as float32), and, since drive round 128, LOD 0's triangles: the index buffer ends exactly where the position buffer starts (the index size, one byte; the bulk array's element size and count, int32 each; then the indices, three per triangle), found as the header, 2 or 4 bytes per element, whose count of elements ends there (on 0.7: 4 bytes on all 352 meshes the build reads, and every vertex used). Assertions stop the build, naming the mesh: the bounds' box equals LOD 0's vertex box within 0.5 mm; the first parent is −1 and every other below its own index; every quaternion has length 1 within 1e-3; the vertex buffer that follows counts the same vertices; the index buffer's index size is 2 or 4 and equals its element size, its count is a multiple of 3, every index is under the vertex count, and exactly one such header ends at the position buffer; a bone a panel hangs from, and its parents, has scale 1. | `tools/body_mesh.py` (`read_mesh`, `read_indices`, `bone_transform`); `tools/car-lab/tests/test_body_mesh.py`; through `body.underside`, the page's `floorLanes`, `rideLanes` and `bodyFloor`, `view3d.js` (the floor) and `floorPoints` (the lanes' hulls and ride points). | Rebuild step 3; `npm run test:build`. |
| `body.underside`: the rear-most and front-most vertex of the body with its panels (`zRear`, `zFront`), the largest \|x\| of `SK_Body` alone (`halfWidth`), and every 0.1 m of z the lowest corner point (vertex) over the full width and on the centre strip \|x\| < 0.3 m (`null` where nothing is there), and since drive round 126 a fourth value: the lowest y under a board held across the car, \|x\| <= `boardHalfWidth` (`null` where nothing is under it; until drive round 128 \|x\| < `boardHalfWidth`, from the corner points). The board is as wide as the room between the left and the right wheels at the narrower axle: half the track less half the widest tyre any of the car's tyre types fits on that axle, so up to the tyres' inner faces, no margin, 4 decimals (on 0.7 from 0.53 m, Alpine A110, to 0.7395 m, VW Polo R5). It is what would hit something under the car first, without the mud flaps and other parts that hang outside the wheels. The track (`TrackFront`, `TrackRear` of the car's physics asset) and the tyre widths (the `Width` of the tyre compound asset each tyre of the car's wheels set names for the tyre type in `DT_Tires`' `PhysicsData`, else its first; 0.15 m, the class default, where none is stored) are read by the same build step, the values `setups-data/<slug>.game.json` holds (built after it; the build reads no file built after it). Only the tyre asset's path down to `Width` is decoded. Since drive round 127 the board is cut into `lanes` = 5 lanes of equal width, and each row has a fifth value, the lowest y in each lane from lane 0 (the car's right, x < 0) to lane 4 (its left), `null` where nothing reaches a lane: lane k spans −b + k·2b/5 to −b + (k + 1)·2b/5 across, b = `boardHalfWidth` (the edges are taken to 6 decimals: with b at 4 decimals they are exact, so a point on an edge, x at 5 decimals, compares equal to it; round 127 read corner points with x on an edge in the lane above it and x = ±b in none). The least of a row's lanes is its board value, and the build stops if it is not. Since drive round 128 the board and the lanes are read from the meshes' surfaces, not their corner points: each triangle (LOD 0's index buffer, see the SkeletalMesh row above) is clipped in plan to every lane cell it reaches, and the clipped piece's lowest corner is its lowest point there. A cell is closed: its station's span along the car, both bounds included, by its lane's span across, both edges included, so a surface on a shared edge counts for both cells and the board includes x = ±b. Null only where no triangle reaches the cell (on 0.7 only at the nose and the tail, where the body is narrower than the board). A surface crossing a station with no corner in it can make the board lower than every corner point of its row, so `yBoard` may be under `yAll`; never over `yCentre`. On 0.7 no lane cell between the axles is more than 0.39 m above its row's board: the cells over 0.15 m above it are the wheel arches next to the axles (lanes 0 and 4) and a raised middle on five cars; round 127's cells that saw up to the roof are gone. A placed vertex's z is rounded to 5 decimals before its station is chosen, and a point on a station's edge goes to the station above: against the research's unrounded reading this moved two vertices on the Lancia 037's front-most station (3.7 mm there), and changed nothing else. Reference pose, LOD 0, undamaged: the game deforms the panels on impact. The build stops on a car 3.0 to 4.7 m long, 0.65 to 1.0 m wide each side, or with its lowest centre-strip y between z −1 and +1 m outside −0.50 to −0.30 m (on 0.7: −0.459 to −0.337); on a board narrower than the centre strip or wider than `halfWidth`; on a row whose board y is over its centre-strip y or missing where the centre strip has one; and on a row whose least lane value is not its board y, or that does not have five lanes. On 0.7 the centre strip between the axles clears the ground at the design position by 77 mm (306 Maxi) to 171 mm (Audi Quattro). Since drive round 129 the page's floor is, on all 20 cars, the five lanes: each lane a line along the car at its centre across, (k − 2) · 0.4 · b, through its values as they are (a null gives no point; nothing smoothed). It is drawn (a line per lane and lines across), stopped on in press and lift (each lane's lower hull at that lane's x, nose and tail included, and since its fix 1 one ride point per lane and axle, below) and turned red per lane where it touches the ground; a ride-height label turns red while a touching point of its side's lanes near its axle is on the ground, the middle lane counting for both sides. Ride height (round 129 fix 1) is per lane and axle: the lane's own values, each the least of its row and the rows next to it (on a car with a live rear axle the floor rises right over the axle line and is low again 0.1 m away; this reads the low part), on the line between the two rows around the axle; the table's is the least of the lanes, so the lowest lane within one station of the axle. Each label reads the lanes of its own side and the middle lane at their own heights, and the body also stops on those points, so a label never reads under 0 mm while the floor is in the contact. The ground's stiffness per point is shared as over twice the largest lane's points, as the two rails of rounds 124 to 128. The board's value (the fourth) is no longer read by the page; the build still checks it. Unticking the page's Floor checkbox leaves the floor out of press and lift. Round 129 before its fix 1 read the board's profile at each axle, flat across the car. A replay draws the floor with the car and never works out its contact with the road. The plane (tilted by `body.floorSlope`) that touches the lowest centre-strip y between the axles stays for the rake, the body's tilt between the axles (0 = level): the rake still reads the middle strip. The brake lights of a replay sit at the body's rear end, `zRear`, and take their width from `halfWidth`. (Drive rounds 111 to 123 drew the plane as a rectangle from `zRear` to `zFront`, measured ride height on it and, from round 113, stopped the body on it at the two axles only. Rounds 124 to 128 took the centre strip's values, the least of each row and its neighbours', as one profile flat across the width at ± `halfWidth`: drawn as two rails, stopped on at both sides and measured on for ride height.) | `body_mesh.py` (`underside`, `surface_cells`, `cell_bounds`, `check_underside`, `board_half_width`, `tyre_widths`, `lane_edges`), `build_setups_data.py` (`board_of`, `tyre_asset_width`); `floorLanes`, `floorHull` in `js/setups/derived.js` (the floor), `rideLanes`, `rideRefOfLanes` there (ride height), `bodyFloor` there (the plane: rake), `view3d.js` (the floor's lines, the ride-height markers and labels), `useGame`, `floorPoints` and `floorContact` in `js/setups/page.js` (the lanes and ride values each car gets; where the body stops in press and lift; which lane and label turn red), `floorShareCount` in `js/setups/dynamics.js`; `test/setupsAllCars.test.js` (drive rounds 110 to 129). | Rebuild. |
| On the Skoda Fabia RS Rally2 and the Peugeot 208 Rally4 the mesh's own modelled wheels (the tyre bones of `SK_Suspension`) sit about 9 and 7 cm below the physics hubs (the other 18 cars within 2.3 cm), so those two bodies are drawn lower against their wheels than they were modelled. No extra transform was found in either Blueprint. The page follows the game's placement. | `body.underside` of the two cars, so their floor (`floorLanes`, `rideLanes`, `bodyFloor`, `view3d.js`, `floorPoints`) and their ride heights. | **Never checked in the running game.** |
| The engine's type, size and induction are `DT_Cars`' `EngineType`, `Displacement` and `Induction` (row struct `DBCar`): the type and the induction as the game spells them (`Inline3`, `Inline4`, `Inline5`, `V4`, `V6`, `Boxer4`; `Natural`, `Turbo`, `Volumetric&Turbo`), the displacement in cm³ (the Stratos 2419). The table's one map, `CarPerspectiveTextureMap`, has an enum key, which a map stores as its name (8 bytes). The engine's place is front, mid or rear by the data, not by the table's own `EnginePosition` (it says `Front` for the Alpine A110, whose engine is behind its rear axle): `front` when the engine (the row above) is ahead of the driver's eye, otherwise `rear` when it is behind the rear axle (`Wheelbase` × `CgLocation` behind the centre of gravity), otherwise `mid`. On 0.7: rear for the Alpine A110 alone (0.045 m behind its rear axle), mid for the Stratos, the 037 and both Delta S4, front for the other 15. | `tools/build_setups_data.py` (`engine_of`, `engine_place`: it stops on an engine within 0.02 m of a boundary it is compared against) → `engine` in `setups-data/<slug>.json`; `research/game-files/udecode.py` (the enum in a map); `tools/car-lab/export_car_data.py` (`engine_layout`, `--engine-layout`) → `engine.layout` in `data/<slug>.json`, the Gearing page's second line under the name. | Rebuild (it stops if `DT_Cars` does not decode to its last byte), then `python tools/car-lab/export_car_data.py --engine-layout`, and compare the 20 lines (`git diff setups-data/ data/`). |

### Setup data and the save file's contents

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| A surface can narrow or move a range (`surface_variants`): Spring Stiffness on gravel on six cars. | `build_setups_data.py`, `js/setups/model.js`. | Rebuild. |
| A default setup holds only what it changes. The rest: discs, calipers and pads from the wheel fitted for the surface (`DT_Wheels`), the master cylinders from `DefaultMasterCylindersSet`, the proportioning valve from the brake data. | `build_setups_data.py`. | Rebuild, then compare one default setup with the game's setup screen. |
| The game writes every setting that has a range into a saved setup, also four the page does not edit (ABS, TCS, lights, FFB); three cars also have an engine map and a throttle map. | `js/setups/savefile.js`, `js/setups/page.js` (what a saved setup holds). | Save a setup in the new game version and load the file on the page (`node tools/devserver.mjs`, `?dev`): every key must be known. |
| The game may write a saved setup with no surface (an empty list); the page then takes the first surface of the setup's stage, and the stages' surface lists come from the game's data (`setups-data/<slug>.game.json`). A surface the save names is used as it is. | `setupSurface` in `js/setups/savefile.js`, `useSave` in `js/setups/page.js`. | Save setups in the new game version, some on a stage with two surfaces, and open the file on the page (`?dev`): the setups without a surface show their stage's first surface. |
| A drive file saved before that rule may hold a setup whose surface is the empty text (the page had no surface for it), with the tyres the page picked without one. The page finds the surface: the first same-named setup in its list that has one; else the first surface of the one stage whose name is in the drive's track text; else the surface of the car's first default setup. The tyres are then that surface's own. A file that names a surface is read as it is, its tyres included. | `driveSetupSurface` in `js/setups/drivesetup.js`, `loadedDriveChoice` in `js/setups/page.js`. | Open a drive file whose setup has the empty text as surface (hand-made, `?dev`): the setup is on screen with a surface. |
| The save file is a GVAS save with the layout written at the top of `js/setups/savefile.js`; it holds no checksum; values are text (`-2.800000`). Reading and writing back gives the same bytes. | `savefile.js`. | `test/savefile.test.js` on a save from the new version (it runs on the local save where there is one). |
| The game version in `setups-data/` (`gameVersion`, which the pages name and compare saved setups with) is **not read from the install**: it comes from a `GAME_VERSION` file in the second checkout. The gearing pages do read theirs from the install (`ProjectVersion`). | `build_setups_data.py` (`gameVersion`), `page.js`. | By hand: set that file before the rebuild. `test/setupsGame.test.js` checks that both data files of a car name the same version. |
| Known oddities in the game's data, kept as they are (the README's "Known oddities" lists them). | The data. | Rebuild: see whether an update fixed them. |

### The game's own texts

The Spanish pages show the labels that come from the game (the setup screen's settings, sections
and options, the tyre compounds, the surfaces, the default setups' names, the stages and their
locations) in the game's own Spanish. `tools/build_game_labels.mjs` copies them out of the install
(Rebuild step 4); the data and everything the pages store stay in English.

| Assumption (ACR 0.7) | Code that leans on it | Check |
|---|---|---|
| The game's texts are in `pakchunk0-Windows.pak`, a classic pak (not IoStore) of version 11 with an unencrypted index and a full directory index, its blocks compressed with Oodle. | `tools/game_strings.mjs` (`openPak`), `vendor/ooz-wasm`. | Rebuild step 4: the tool stops with the reason when no pak holds the texts or one cannot be read. |
| Each culture's texts are one string table at `acr/Content/Localization/Game/<culture>/Game.locres`, of format version 3 (a 16-byte magic, then a version byte; the strings in one array at the end). The keys are in the empty namespace. | `tools/game_strings.mjs` (`parseLocres`). | Rebuild step 4. |
| The cultures are `de`, `en`, `es`, `fr`, `it` and `zh-Hans`: no Japanese. A language of the site that the game ships has `game: true` in `LANGS`. | `js/i18n.js` (`LANGS`, `boot` loads `lang/<code>.game.json` only for such a language). | Rebuild step 4 fails when the game's list and `LANGS` disagree. |
| The keys of the labels: the setup screen's rows (`CARSETUP_*`), the panel heads a row stands under (`SETUP_FRONT`, `SETUP_REAR`, `SETUP_CENTER`), the brake pads' options (`SETUP_PADS_*`), the compounds (`COMPOUND_*`), the surfaces (`SURFACE_*`), the default setups' presets (`CARSETUP_BALANCED`, `CARSETUP_AGGRESSIVE`), the stages (`TRACK_STAGE_*`; the Ice Track is `TRACK_TEST_LIVIGNO_TRACK01`) and the locations (`TRACK_LOCATION_*`; Greece's is `TRACK_LOCATION_GRECE`). Each label's key is fixed by hand in `tools/game-label-keys.json`; two are spelt oddly in the game (`CARSETUP_CENTERATIOTOFRONT`, `TRACK_LOCATION_GRECE`) and one is named for another tab (`CARSETUP_GEARBOXFINALRATIO` is the centre differential's ratio). | `tools/game-label-keys.json`, `tools/build_game_labels.mjs`. | Rebuild step 4 names a missing key. |
| The game shows a setting under its panel head (`Frontal`, `Trasero`, `Centro`), never the two on one line. The site writes them as one label: the row, then the head in lower case in brackets (`Rigidez de los muelles (frontal)`). | `PANEL_FORM` in `tools/build_game_labels.mjs`. | None: the site's own form. |
| A stage's location name is the text its `DT_TracksLocations` row names. `js/game/schemas.json` gives that row's `SurfaceTypesData` an element of one text (`DBNamedValue`), but the file holds a surface reference and a float in each; the reader decodes the row with that element. | `js/game/gameData.js` (`loadStages`, `SCHEMA_FIXES`); `tools/build_setups_game.mjs` writes the locations into `setups-data/<slug>.game.json` (no file changed with this). | Rebuild step 3: `test/setupsGame.test.js` compares the stages with the install. |

### Found, and used by no code

Worth knowing when something above has to be checked the hard way:

- The physics is Kunos' `ksPhysicsAC` (the first Assetto Corsa's engine) on ODE. The hub data has
  the fields of that game's `suspensions.ini`.
- The shipping exe still registers console commands `dm.physics.*`: `dumpCarState`,
  `dumpCarConfig` (JSON), `startRecord` / `stopRecord` / `startReplay`, `teleport`, `holdCar`,
  `applyForceToHub`, `applyForceToCar`. Whether a player can reach the console was not tried. If
  one can, `dumpCarConfig` would check most of this section directly.
- On 2026-11-30 the running game's memory was read once (the car's total mass at `+0x2ed8` of the
  car object: 1036.9 kg; `toeOut` in both front configs). The reader was not kept; the recorded
  wheel loads now answer the weight question without it.
- A stage's road surface for the physics is in `Environments/<Stage>/DataAssets/DA_<Stage>BakedData`
  (a triangle mesh in world coordinates, metres, Y up). The surface materials add ripples of 2 to
  5 mm. The replay does not need either: the game records the ground under each tyre.

## The save file (the companion app's other half)

Measured on 0.7; the app's saving leans on each line:

- The player's setups are in `%LOCALAPPDATA%\acr\Saved\SaveGames\CarSetupsDataSaveSlot.sav`,
  whatever folder the game is installed in.
- The game reads the file only when it starts. It does not lock it and does not write it on exit.
- When a setup is saved inside the game, the game writes its whole in-memory list over the file,
  so a setup added to the file while the game runs is lost. That is why the app refuses to save
  while `acr.exe` runs.

To check after an update: with the game closed, save a setup from the page through the app, start
the game, and see the setup in the list; then, with the game running, confirm that the app refuses.

## Version log

| Game version | Date | Who checked what |
|---|---|---|
| 0.7 | 2026-11-28 to 2026-12-07 | Everything in this file. Files and code: read between 2026-11-28 and 2026-12-01; the rebuild steps run again on 2026-12-07 (schemas identical). Running game: two recordings of the Stratos on 2026-12-06 and 2026-12-07 (gravel default on Greece Loutraki; the session with pause, restart, menu, a finished tarmac stage and the game's replay). |
| 0.7 | 2026-12-08 | One recording of five cars on their Tarmac default (an Alsace stage): the Fiat 131 Abarth and the Mini Cooper S pass `fit.mjs` lines 2 to 5 (fits by 2 mm and 1.7 mm) and get their running weight and front share; the Alpine A110, the Alfa Romeo GTA and the Lancia Fulvia do not pass yet (they pass since the last row). |
| 0.7 | 2026-12-08 | One more recording: four cars on their Tarmac default (an Alsace stage), the Peugeot 306 Maxi (two starts), the Peugeot 208 Rally4, the Lancia 037 and the Fiat 124 Abarth. It checked `fit.mjs` lines 2 to 5 for them (the setup check fits by 0.3 mm and 2.5 mm, 0.4 mm, 0.6 mm and 0.7 mm), each car's running weight and front share, and its rest at the design position on the Tarmac default. |
| 0.7 | 2026-12-08 | The same recording continued: five more cars on their Tarmac default (an Alsace stage), the Lancia Delta S4, the Audi Quattro, the Lancia Delta Integrale, the Subaru Impreza and the Citroën Xsara WRC. It checked `fit.mjs` lines 2 to 5 for them (the setup check fits by 1.1 mm, 0.2 mm, 0.5 mm, 0.2 mm and 0.8 mm), each car's running weight and front share, and its rest at the design position on the Tarmac default. |
| 0.7 | 2026-12-08 | The same recording continued: the last four cars on their Tarmac default (an Alsace stage), the Lancia Delta S4 Evo2, the Hyundai i20 Rally2, the Peugeot 206 WRC and the VW Polo R5, and the Lancia Fulvia a second time. It checked `fit.mjs` lines 2 to 5 for the four (the setup check fits by 1.2 mm, 0.4 mm, 0.2 mm and 0.4 mm), each car's running weight and front share, its rest at the design position on the Tarmac default, and that the game sends the same `carModel` for both Delta S4s. The Fulvia, standing 35 seconds, came to rest after about 20 and still does not pass (off by 7.4 mm; it passes since the last row). |
| 0.7 | 2026-12-08 | One recording of the Skoda Fabia RS Rally2: gravel default on Greece Loutraki, tarmac default on an Alsace stage. It checked `fit.mjs` lines 2 to 5 for that car (the setup check fits by 0.8 mm on gravel and 0.3 mm on tarmac once the anti-roll bars are counted), the anti-roll bar's static force, the car's running weight and front share, and its rest at the design position on the Tarmac default. |
| 0.7 | 2026-12-08 | No new recording: the recordings of 2026-12-08 read again for the Alfa Romeo GTA, the Lancia Fulvia (second drive) and the Alpine A110. The setup check now reads the settled end of a standstill (`fit.mjs` line 3 on 15 of the 17 other cars, the ones recorded on that day, stays "fits" and gets worse on one car only, by 0.1 mm; line 4 does not move; the Stratos and the Skoda Fabia RS Rally2 are held by their test fixtures, whose numbers stay). A live axle's own body is counted; measured numbers for the three cars (running weight, `springExtraN`, `settleSeconds`, the Alpine's `contactTrack`). All three pass `fit.mjs` lines 2 to 5 and offer the replay: all 20 cars do. |
| 0.7 | 2026-12-10 | The game's own texts, from the install of version 0.7.0.109370: the pak and the string tables read, every key of `tools/game-label-keys.json` found in English and in Spanish, `lang/es.game.json` written; the locations read from `DT_TracksLocations` give the same stages as before. |
