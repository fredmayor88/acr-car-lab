# ACR Car Lab

**→ https://acr-car-lab.fredmayor.me/**

Interactive gearing and power charts, and a setup editor, for 20 cars in Assetto Corsa Rally.
Each car has a gearing page at **`<slug>/gears/`**: the power and torque curve, every selectable
final drive, where each gear tops out, shift points, and speed against revs. And a Setups page
at **`<slug>/setups/`**: the suspension in 3D, what each setting does to the car, and the
player's own setups from the save file (see *Setups tab* below).

`<slug>/` forwards to `<slug>/gears/`, keeping the hash, for links from before the move.

Every gearing number, and every rev limit, is read from the game's own files. Only the rolling
factor is fitted, not read — see below.

## Setups tab

**`<slug>/setups/`**, reached by the **Gearing · Setups** tabs under the car's name. All 20 cars
have one. The Lancia Stratos is the car it was built on; each car that offers the replay of a drive was
checked against the running game; what differs on the other cars is listed under "What differs from car to car".

- **Left:** a collapsible list: the game's default setups, and the player's own from the save
  file, flagged when a value is no longer legal in this game version.
- **3D:** the running gear as a wireframe that moves with the setup: suspension links, springs,
  bump stops above the damper body and droop stops inside it (the game's rubber sizes),
  uprights, tyres at their real width and radius, rims, discs at their real size. Drag to turn,
  right-drag to move the view, scroll or pinch to zoom, double-click to reset. While a recorded
  drive is loaded, one click on an empty place of the view (not over the panels drawn on it) plays
  or pauses it, as Space does. There a double-click must be quick (two presses within 0.3 s), and
  it leaves the drive as it was; two slower clicks are not a double-click. The keys W, A, S and D
  turn the view, Q zooms out and E zooms in (not while typing in a field).
- **Press and lift:** on whenever no recorded drive is loaded (see **Replay a drive**). Grab a dot over a wheel, or
  anywhere on a dashed line (the centre line between the axles, or across an axle from wheel to
  wheel), and drag: down presses, up lifts (on a dashed line, left and right slides the hand along
  it). Each dashed line has a centre-of-mass point (the circle with two filled quarters), which
  snaps from a few pixels away: on the centre line it sits over the whole car's centre of mass, so
  lifting there brings all four wheels up together; on an axle line it is the middle. The
  grabbed point follows the hand on a stiff spring (the whole weight per 80 mm), and an arrow
  shows the force (its length grows with the square root of the force, 0.49 m at 10 kN, so a light touch still shows;
  the exact force is written beside it): at most 3 × the weight lifting, within 0.5 m, and 7 × pressing, within 0.9 m,
  enough to press the floor onto the ground on every car (`HAND_REACH_DOWN`, `HAND_FORCE_DOWN` in
  `js/setups/dynamics.js`). The hand moves less than the mouse (about
  a sixth as far at first, rising to 1 / 1.4 as far over about 40 cm of travel), so a force takes
  1.4 times the mouse travel and a small force a little more. Let go and the
  car settles on the setup's springs, bump stops, dampers (slow, fast and the game's knee speeds)
  and anti-roll bars, with the game's sprung mass and pitch and roll inertia. **Wheels welded**
  (off at first) keeps the wheels on the ground; unticked, each wheel is its hub's mass on its tyre (the game's
  vertical stiffness, deflated carcass plus a gain per psi of the setup's pressure, and its
  damping), so the car can be lifted clear and dropped. The tyres squash in both modes (drawn
  flat where they meet the ground); the anti-roll bars are the bold white U across each axle,
  drawn schematically (the game gives their stiffness, not their shape). Not modelled: tyre
  grip, body flex, large angles.
  The panel of values in the top left is always there, on every car. The button in its top left corner collapses it
  to one line and opens it again; the **?** in its bottom left corner says what it shows. The main panel has a standing
  bar for each wheel, the rear wheels on the left and the front wheels on the right, with the wheel's travel from rest
  in mm beside it. A bar is the wheel's whole travel, droop stop at the bottom and bump stop at the top, the rubber
  zones shaded, with a thin mark where the wheel rests and a bright line where it is now. The inner part of the bar is
  as wide as the spring is stiff at the wheel at that height, levers included; the outer part, in the colour of the
  stops, is the stiffness a bump stop or a droop stop adds, on a scale of its own. Between the two pairs is the car seen
  from above, with a dot where the car's weight is. The bar under the car is the share of the weight on the rear tyres
  and on the front tyres, the bar beside it the share on the left tyres and on the right tyres, each with a thin mark
  at the share at rest. The mouse over the car shows the two shares at that place. The arrow at the right edge of the
  main panel opens the details beside it (the choice kept): for each wheel the Spring value, which is the force of the
  spring alone at the wheel (a stop's force is not in it), the stiffness at the wheel at that moment, the tyre's load
  and squash, and what a bump stop or a droop stop carries at the wheel; under them, what each anti-roll bar pushes
  with. Forces are in kg, or in kN with **kN** ticked.
  The ride heights sit outboard of the tyres on the side facing the camera; the help is
  behind the **?** at the right end of the row of options in the bottom right. **Tyres** (on at first) shows or hides the tyres, leaving
  the rims and discs. **Floor** (on at first, the choice kept) shows or hides the floor's lines, and with them the floor's
  part in press and lift: unticked, the body is not stopped on the floor, so a car pressed down goes as far as its
  suspension, bump stops and tyres let it; the ride heights keep reading the floor's height over the ground (below 0 mm
  when it is under the ground) and never turn red. **Crew** (on at first, the choice kept) shows or hides the driver and
  co-driver; their weight and every number stay. The driver, co-driver (heads at the game's first-person camera, mirrored for
  the co-driver), the fuel tank (dashed, at its position, sized to its 80 litres), the engine and
  the gearbox (solid boxes, 0.5 m and 0.3 m on each side, at the places the game plays their sounds
  from: the car's skeleton sockets `Socket_Audio_Engine` and `Socket_Audio_Transmission`; their
  sizes are not in the game files; the gearbox only where the body's skeleton has its point, 18 of
  the 20 cars on game 0.7) are drawn schematically; each of the three parts carries a small
  pictogram at its centre, flat on the screen (a drop, an engine symbol, a cog); **Heavy parts** (off at first, the choice kept)
  shows or hides the three parts, boxes and pictograms, the driver and co-driver staying. The floor,
  five lanes of the body's real underside between the wheels, is described under **Ride height**
  below; in press and lift the body stops where the floor reaches the ground, nose and tail
  included, and the part on the ground is drawn red. **Dampers off** leaves the suspension dampers out (the tyres keep
  their own damping), to see the springs alone. **Float** (off at first) pins the 3D view to
  the top of the window (and to the visible part when zoomed) while the editor scrolls under it, at
  the same size unless it would not fit. The bar under the view drags it taller or shorter: down to
  300 px, or 380 px while a drive is loaded (on a narrow window, where the default is smaller, down
  to the default); double-click the bar for the default size.
  Warnings sit in the bottom right: an axle resting on its bump or droop stop, and values that are
  not legal.
- **Number fields:** a bar under each number shows where it sits in the allowed range, with a tick
  at the setup's own value. Drag left or right on the number to scrub the whole range (Shift for
  fine), or click or drag on the bar; a plain click selects the number for typing.
- **Measurements:** (**Pin** beside the heading, on at first, keeps them in a column next to the setup values,
  below the floating 3D view when it floats) weight on each axle, ride height, rake (the body's tilt between the axles,
  0 = level, measured on the floor's plane described under **Ride height**: not the rear ride height minus the front's,
  because the floor is not flat), motion ratio,
  wheel rate, ride frequency, camber and toe at ride height, tyre and disc sizes. A **?** beside
  bump stop, droop stop, wheel rate, motion ratio and ride frequency explains them on hover.
- **Editor:** every setup value, by − / + (Shift: ten steps), arrow keys, or typing. Values are
  checked against the car's legal range and step; options that depend on another choice (disc,
  then calipers, then pads) follow it. While a drive is loaded the values are locked; **Close** the drive to change them.
- **Save setup…:** a button on the right of the save-file line (of the companion line while the
  companion app is connected), whenever a setup is shown. Saving goes only through the
  [companion app](#companion-app); without it connected, the button says so beside it and opens
  nothing. Connected, it opens a dialog for the setup's name, the stage it is for and its surface. The stages are the
  game's own (`DT_Tracks`, named from `ST_Track`, shipped in `setups-data/<slug>.game.json`),
  grouped by rally; the dialog starts at the edited setup's stage (for a game default, the most
  recent setup's) and lists the stage's own surfaces first (from its variants), then the others,
  which the game also accepts. It adds the setup to `CarSetupsDataSaveSlot.sav` as a new entry;
  nothing already in the file changes. The page then shows the setup just saved (its values are
  no longer unsaved changes).
- **A saved setup's surface:** the one the save names. The game often saves a setup with no surface; the page then
  takes the first surface of the setup's stage in the game's data, for its tyres, ranges, default values and the list.
  The save file itself is never changed by this.
- **Share setup:** a button beside **Save setup…**, whenever a setup is shown; it needs no companion app and works
  while a drive is loaded. It copies a link that holds the setup on screen: its name, surface, tyres and every value,
  unsaved changes included. All of it is after the `#`, so none of it is sent to the server. Opening the link shows that
  setup first in the list, marked "From a link", for as long as the page is open; it can be edited and saved into the
  game like your own setups, and after a reload it is there if it was the setup on screen. A visit that opens on a link
  does not load the drive kept from last time (it is there again on the next visit). The link is read like a drive
  file's setup: a value the car would not take on that surface becomes the default's, tyres the car does not have
  become the surface's own, and a link that holds no setup for this car says so. Each setting has a short key in the
  link, from a table in `js/setups/sharelink.js` that only grows: a key is never changed or given to another setting,
  so links already shared keep working; a setting with no key yet is written under its full id. Where the browser does
  not allow the clipboard, the link is put into the address bar.
- **Replay a drive**: a row under the 3D view, part of its panel. While the game runs, the
  [companion app](#companion-app) keeps the last 20
  minutes of the game's driving data (15 with app 0.2.0); with the app connected,
  **Replay a drive** lists the drives in it, newest first: the stage, when the drive started, how
  long it took and how far it went (a pause in the game is left out; a drive of another car is
  listed with a link to that car's page). A loaded drive plays, forward or backwards, in the 3D view in
  slow motion (1% to 100%, 10% at first): each wheel's travel, the front wheels' steering, the
  body's pitch and roll, the ground each wheel ran on (coloured where a wheel was in the air or on
  its bump stop) with a line along the middle between the two tracks, lines across the road that
  bend with the slope the game recorded under each wheel (so a crowned or a dished road shows between
  the wheels), and the ground beside the
  tracks, 0.75 m to each side, continued with the slope the game recorded under each wheel and
  drawn fainter, an arrow for the direction of travel with the slide angle at its tip, a second
  arrow for the g on the car, with its size at the tip (backwards when braking, forwards when
  accelerating, into the corner when turning), red brake lights on the rear of the body that get thicker with the
  brake pedal, and the
  panel of values in the top left at that moment (the tyre's load as recorded; the weight's dot and bars are the
  shares over the half second around the moment shown, so that bumps do not make them jump), the gear, speed and revs in a box bottom
  right, the lateral and longitudinal g on the G chart, in a row over the chart, and on its tab while it is collapsed
  (open **G chart** at the left for a chart of the g over the part played so far; double-click it to clear), a chart where the dot leaves the car when it slides, on the left in a left turn and on the right in a right turn, as far from the car as how fast the car moves sideways, with one sideways score for the whole drive: every slide adds to it, more for a bigger slide angle and a higher speed, and a smooth slide counts in full (the angle goes up once and comes down once; a slide whose angle goes up and down more than that loses part of its score); a slide counts when its angle is over 5° for at least 0.3 s, and scores nothing when the car is standing (under 5 km/h) within 1 s of its end (open **Sideways chart** at the left), and a map of the line driven around the car top right (bottom left on a narrow view; scroll over
  it to zoom it, drag with the right mouse button to move it, double-click an empty place to put the car back in the middle; its line is
  red where the car slows down and green where it speeds up, and unticking **Colours** on the map
  turns that off). A click on the line jumps there; a point on the line shows where. The wheels turn with each wheel's own recorded speed, so a spinning or a locked
  wheel shows. In the panel of values, two bars in the bottom right corner of the main panel show the pedals: red the
  brake, green the throttle, and a full bar is a pedal pressed all the way. The four wheels of the car in the panel are
  spin and lock meters: a wheel fills toward the front of the car in green when it spins, and toward the rear in red
  when it locks. A wheel filled to its end is 100%: a locked wheel stands still, and a spinning wheel turns twice as
  fast as the ground under it moves. The details show it as a number in their last column, Spin / lock: how much
  faster (spin) or slower (lock) the wheel turns than the ground under it moves, in percent of the ground's speed
  (below 20 km/h, a spin is in percent of 20 km/h). The mouse over a wheel shows its spin or lock too. **Trail**, over the car,
  makes the weight's dot leave a dot at each place it has been while the drive plays, and **Whole drive** beside it
  shows the dot's places over the whole drive, faint (both off at first, the choices kept); double-click the car to
  clear the trail. The **Suspension chart**, opened from its tab under the map, shows how much of its travel each
  wheel uses in the part of the drive played so far: a standing bar for each wheel, seen from above with the front of
  the car at the top, the bump stop's zone at the top and the droop stop's at the bottom, and a row of dots at each
  height, wider where the wheel is more often; the time the car stands still is not counted. Its **Whole drive** (on at
  first, the choice kept) adds the whole drive, faint; double-click the chart to clear the part played. Over the G
  chart, the sideways chart and the suspension chart the mouse shows the value under it: the lateral and longitudinal
  g, the slide angle and the speed, or the wheel and its travel from rest. **Road**, first in the row of options in the
  bottom right (on at first, the choice kept), shows or hides the ground drawn under and beside the car: unticked, there
  are no tracks, lines across the road (bent with the slope under each wheel) or lines beside them; the timeline's marks and the numbers stay. **Arrows**, next to it (off
  at first, the choice kept), shows or hides the two arrows on the ground, the direction of travel and the g, with their
  labels. The recording holds how far each spring is
  compressed, not the setup, so the drive is drawn with the setup and tyres selected on the page,
  and a line under it warns when that is most likely not the setup that was driven (the check sees
  the adjuster ring, the spring rate and the anti-roll bars only), judged from the springs at the settled end of a standstill; the panel of values says it too and greys the values worked out from the setup. The warning also says that the replay may not be exact and to select the setup that was driven in the list on the left, and it is always shown whole: where it does not fit on one line it wraps onto more. A changed setup draws the same recorded motion with
  other geometry; it is not a prediction. Step one sample (3 ms) back or forward (held, it repeats),
  or click or drag on the timeline: a trace of the largest spring compression of the four wheels,
  with marks where a wheel was in the air (top) and where a bump stop was touched (bottom); scroll
  over it to zoom, with Shift to move it left and right, or drag it with the right mouse button; the ? in the panel's corner says what it shows. Keys
  anywhere on the page, except in a field or on a control reached with Tab: Space pauses and plays in the direction set, Shift+Space turns the direction around and plays,
  Left and Right step, with Shift 0.1 s, - and + make it slower and faster. The -1 s and +1 s buttons jump 1 second back and forward, and so do Ctrl+Left and Ctrl+Right. Next to the stage's name the row shows how long the drive is, in km. Press and lift is off while a drive is loaded; **Close** forgets the drive
  and brings it back. The page keeps the drive loaded last in the browser (IndexedDB,
  `js/setups/store.js`), so it is there after a reload and without the app. **Save to a file…** writes the drive to a file
  you choose (`.acrdrive`; the browser's Save as dialog where it has one, else a download), and **Open a drive file…**
  reads it again, with the app connected or not; the page keeps no list of those files. The file also holds the setup
  selected on the page when it was saved (its name, surface, values with any unsaved changes, and the tyres), and the
  file's name holds the setup's name after the stage; when the line under the drive says it is most likely not the
  setup that was driven, the file holds no setup. A file saved from a drive that came from the app, or from a file
  that had it, also holds the version of the companion app that recorded the drive; nothing on the page shows it.
  Opening a file that holds a setup selects the setup in the list that is the same (name, surface and values), with
  the file's tyres; if there is none, the file's setup is one more entry,
  first in the list, marked "From the drive file", which can be edited and saved into the game like your own setups.
  A file saved with an empty surface for its setup (older files) is not dropped: its surface is the one of the first
  setup in the list with the same name, else the first surface of the stage named in the drive, else the one of the
  car's first default setup, and its tyres are that surface's own.
  The code:
  `js/setups/telemetry.js` (the records, the drives, the marks, the ground), `js/setups/drivefile.js` (the drive file),
  `js/setups/drivesetup.js` (the drive file's setup on the page),
  `js/setups/replay.js`
  (a moment drawn with the setup, the check), the "replay" section of `js/setups/page.js`.

The tab needs no game files from the player: the car (geometry, tyres, discs) ships with the
site as `setups-data/<slug>.game.json`. The save file can come from the player's PC through an
ordinary file picker for `CarSetupsDataSaveSlot.sav`, to list their setups; the page never writes
or downloads it. Any browser. The page keeps the opened file in the browser (IndexedDB,
`js/setups/store.js`) until another is opened or **Close** is pressed, so it is still there after
a visit to another page or a reload. (Writing straight into the game is not possible from a web page: Chrome refuses
`%LOCALAPPDATA%` to the folder picker, and refuses a directory junction to it as containing
system files. That is what the companion app is for.)

How the numbers are made:

- **Geometry** is the game's: `DA_<Car>_Suspension_Front/_Rear` hold every pivot and mount
  point; `DA_<Car>` the mass, weight split, wheelbase, track and hub data. They hold no
  property names: the layouts were read out of `acr.exe`'s own reflection tables
  (`research/game-files/`). `js/game/` decodes them, Oodle included (`vendor/ooz-wasm`,
  GPL-3.0), at build time: `tools/build_setups_game.mjs` runs it on the local install and writes
  `setups-data/<slug>.game.json`.
- **Toe** is the steering rod's length change, as the game's code sets it: design length + the
  Toe setting x -sign(where the rod meets the hub, ahead of or behind the wheel). That makes a
  positive value toe-in wherever the rod sits (checked in game on the Stratos, ACR 0.7); the
  kinematics turn it into degrees.
- **Weight.** Each car carries its data mass, the fuel its data starts it with, and the crew: 230.7
  kg, measured on the Stratos in the running game (its total, less its data mass and its fuel, plus
  what its springs hold beyond that at rest) and taken to be the same on every car that was not
  measured. Nineteen more cars were measured too, each with its own weight (193.8 to 322.8 kg) and
  its own front share of the sprung weight; the table "Cars measured in the running game" in
  [`research/game-assumptions.md`](research/game-assumptions.md) has each car's numbers; the
  corrections measured for the Lancia Fulvia and the Alpine A110 are under "Known, not explained"
  there. Less the four hubs (and half of a live axle's own body), split front to rear by the car's
  centre of gravity (on a measured car, its measured split), that is what the springs hold
  (`sprungLoads` in `js/setups/derived.js`).
- **Ride height** follows the game's code (`research/game-files/FINDINGS.md`): the spring's free
  length is its design length, the adjuster ring is the spring seat (it moves neither the damper
  nor the stops), and the car rests where springs and stops hold its weight (`Axle.staticTravel`:
  a search within 150 mm of the design position either way, then on in 2 mm steps up to the links'
  reach where the rest lies further, as on the i20 and the Fabia with the ring at its max, whose
  droop stops sit deeper; each search starts the geometry from the design position, so it does not
  depend on what was worked out before). The floor is the body's real underside between the
  wheels, from the underside of the game's body mesh (`body.underside` in `setups-data/`, below):
  a board across the car as wide as the room between the tyres' inner faces at the narrower axle,
  cut into five lanes side by side, each the lowest line of the body's surfaces in its strip along
  the car, a point every 0.1 m (`floorLanes` in `js/setups/derived.js`). Ride height is the height
  of that floor above the ground at each axle, on all 20 cars: how far the body can drop there
  before its floor touches the ground, the lowest of the five lanes within one station (0.1 m) of
  the axle (`rideLanes`, `rideRefOfLanes` in `js/setups/derived.js`: each lane's values, each the
  least of its own station and the stations next to it, at the axle, and the lowest lane's; on a
  car with a live rear axle the floor rises right over the axle and is low again 0.1 m away, and
  this reads the low part). Each ride-height label reads the lanes of its own side and the middle
  lane, so on a car whose lanes differ left and right the two labels of an axle differ, the lower
  one the measured ride height. The 3D view draws the floor as a line along the car for each lane and lines across,
  with the ride-height markers from the ground up to it at each axle. In press and lift the body
  stops where a lane reaches the ground, over its whole length, nose and tail included
  (`floorHull` in `js/setups/derived.js`, `floorPoints` in `js/setups/page.js`), and on the points
  the ride-height labels read, one per lane at each axle: a car lifted far
  enough by one end puts its other end on the ground, as the real car would, and a body pressed
  down on one side touches with that side's lanes. Each lane is drawn red where it is on the
  ground, and a ride height turns red while a point of its side's lanes (the middle lane counts
  for both sides) near its axle is on the ground. Pressed down, the body rests on the lowest points
  of the floor near an axle, not always at it, so a ride height on the ground reads 0 mm or more:
  how much higher the floor at the axle itself is; never under 0 mm while the Floor checkbox is
  ticked, since the body also stops on what it reads. The ground's stiffness is shared over twice
  the points of the lane with the most (`floorShareCount` in `js/setups/dynamics.js`). The rake is measured on a plane fixed to the
  body instead, tilted by the body's own pitch where the game draws the body at one
  (`body.floorSlope`), through the lowest point of the mesh's middle strip between the axles
  (`bodyFloor` in `js/setups/derived.js`), so a level body reads 0. A replay draws the floor with
  the car, never in red (a replay does not work out where the floor touches the road), and its
  brake lights sit at the body's rear end. The collision boxes (`body.boxes`,
  from the car's Blueprint) are in the data but not drawn; the replay's brake lights take their
  height from the rearmost one. The game's own ride-height pickup points (`body.pickup`,
  from the car's Blueprint) are in the data but the page does not use them: ten cars have them,
  and they sit at heights that do not compare between cars. The wheel centre sits at the tyre's
  radius less its squash under the corner's weight (the tyre's vertical stiffness from the game at
  the setup's pressure), so pressure moves the ride height a little too.
- **Bump stops** are the game's, set up and worked as its code does (ACR 0.7): each suspension
  names a rubber stop (`DA_Bumpstop_NN`: length, base area, taper, two rubber constants) for bump
  and for droop, resolved through the package's imports, and how it is mounted. On the damper or
  the spring it touches once that line has shortened (bump) or lengthened (droop) by the gap.
  With mounting points of its own it touches once the two points are the rubber's length apart.
  A droop strap goes taut once its two points are the gap apart. The force is the game's formula
  (`rubberForce`): it stops rising at 70 % of the rubber's length, and at 85 % the game puts a
  rigid contact in. The page shows how much a touching stop carries and the wheel rate with it.

### What the page counts

Like every page it is counted once per load (GoatCounter, under its own path
`/<slug>/setups/`). It also sends twenty-two events through `js/tracking.js`, each at most once per page
view: `setups-open-save` (a save file opened), `setups-open-save-error` (the file picked was not
the setups file, or could not be read), `setups-pick-default` and `setups-pick-own` (a setup
picked from the list), `setups-edit-value` (a value changed), `setups-click-wireframe` (a click
or touch on the 3D view), `setups-companion-connect` (a click on **Connect** that reached the companion app),
`setups-companion-auto` (a visit that connected to the app by itself, having connected before),
`setups-save-direct` (a setup saved into the game through the companion app),
`setups-companion-get` (a click on **Get the app**), `setups-save-no-app` (a click on
**Save setup…** while the app is not connected), `setups-replay-load` (a recorded drive loaded
from the companion app), `setups-replay-play` (**Play** pressed on a loaded drive),
`setups-replay-open-file` (a recorded drive opened from a file),
`setups-slide-list-open` (the list of the slides opened with its arrow),
`setups-slide-jump` (a slide clicked in that list),
`setups-gchart-on` (the G chart opened),
`setups-sideways-chart-on` (the sideways chart opened),
`setups-suspension-chart-on` (the suspension chart opened),
`setups-map-slides-on` (**Slides** ticked on the map), `setups-share` (a click on **Share setup**) and
`setups-open-link` (a link's setup put on screen). No value, name or
file content is sent, only the event's name.

### Companion app

A small Windows program that reads and writes the game's save file for the page, over HTTP on
`127.0.0.1` (ports 48620 to 48622), so a setup goes straight into the game: no file picker. It is
the only way the page saves a setup. The app keeps a backup of the file before each write and refuses to
write while the game runs. Its repository is
[fredmayor88/acr-car-lab-companion](https://github.com/fredmayor88/acr-car-lab-companion); the
page's client is `js/setups/companion.js`, the wiring the "companion app" section of
`js/setups/page.js`.

The line above the setups list is the companion line: it offers **Get the app** and **Connect**
(the first contact is always a click, as the browser may ask for permission to reach apps on this
PC; nothing is sent to `127.0.0.1` before it). Without the app connected the page lists the
setups of a picked file and cannot save. Once connected, the list of your
setups comes from the game's own file, read again when the window regains focus and the file has
changed, and before each save, and **Save setup…** writes into it. The page remembers the connection (localStorage,
`acr-car-lab-companion`) and on later visits connects on load when the browser has already
granted the permission (a copy served from this PC, where the browser never asks, connects on load too); **Disconnect** forgets it. If the app stops answering, the setups read
from the game stay listed, and saving waits for the next **Connect**. Development mode (`?dev`)
never shows it.

To try it locally: start the app with `--dev` (it then also answers `http://localhost`), then
`node tools/devserver.mjs` and `http://localhost:8123/lancia-stratos/setups/`.

### Gearing shared with the Gearing tab

The Setups and Gearing tabs of a car show the same gearing: the gear set, the final drive (the
Primary Gear and each differential ratio the Gearing tab shows, matched by the Setups label and
the gear's name, e.g. `65//19`) and the tyre (the **Tyres fitted** compound against the Gearing
surface: Tarmac Soft, Medium and Hard are dry tarmac, Tarmac Wet wet tarmac, Tarmac Winter winter
tarmac, the gravel compounds gravel, Snow (Studs) snow; Tarmac Snow has no Gearing tyre and leaves
the Gearing surface as it is). A change on one tab shows on the other when switching tabs, and
at once when both are open in two browser tabs. Nothing else is shared (rolling factor, rev
floor, ceiling and limit, units).

It is per browser, in localStorage (`js/gearSync.js`): `acr-car-lab-gearing:<slug>` holds the
shared gearing, and `acr-car-lab-current:<slug>` the setup on the Setups tab with its values and
tyres, so a return to the tab opens on it. Gearing that arrives from the Gearing tab changes the
setup's values, not the setup itself: the rows show as changed, and **Save setup…** writes them.
A gearing link (a hash someone shared or pasted) wins over what is stored, and is then shared.
Otherwise the Gearing tab shares only a change made on it: a first visit, or a reload of one,
shares nothing. Values applied from the other tab are not counted as events.

### What differs from car to car

- **Rest position.** On 18 cars the loaded weight is within 90 kg of what the car's own spring and
  ring (its physics data) hold at the design position, so those rest within a few millimetres of it
  on the matching default setup. The Lancia Fulvia and the Mini carry far more than that (their data
  springs hold about the dry car), and the page puts them lower (the Mini's rest was measured:
  lower too, its front just touching its bump rubbers). Every car's rest was recorded in the
  running game (2026-12-08): the page's rest is within 2 mm of it on all 20 cars
  ([`research/game-assumptions.md`](research/game-assumptions.md)).
- **Live rear axles** (Alfa GTA, Fulvia): the hub is fixed to an axle that reaches the other
  wheel. The kinematics solve both ends of it; press and lift lets its springs, dampers and
  stops work where they sit along it, so it rolls softer than it heaves.
- **Stops with their own mounting points, and droop straps**: Alfa GTA, Alpine A110, Fiat 124
  (front bump), Fulvia, Mini.
- **A rising-rate spring**: the Mini's rubber cones (`ProgressiveK`).
- **No such setting.** A car with no Spring Stiffness (Fulvia, Mini, Alfa GTA), Adjuster Ring
  (Alfa GTA), Camber or Toe setting runs its physics data's own value.
- **Borrowed suspensions**: the Delta S4 Evo2 uses the Delta S4's, the Peugeot 206 WRC the
  Xsara WRC's, the VW Polo R5 the Subaru Impreza's (each car's physics asset names them).
- **A range per surface**: the i20, 206, 306, Fabia, Impreza and Polo have a Spring Stiffness
  range on gravel that is not the tarmac one (`bySurface` in `setups-data/<slug>.json`). The page checks a setup against the range of
  the surface it is for.
- **Settings the default setups leave alone** get the car's own value: brake discs, calipers and
  pads from the wheels fitted for the surface, the master cylinder set, the proportioning valve.
- **Known oddities in the game's data**, kept as they are or as its setup screen shows them: the
  Polo's Tarmac front anti-roll bar (19500, past its 17500 maximum, so the page flags it), the
  Delta S4s' front diff plates (0 in the file, 2 on the screen), the Peugeot 206's primary gear
  (a filler in the file: the one its gear set comes with), the Alpine's Tarmac rear fast bump (a
  typo on one side).

Both data files are built on a machine with the game installed, in this order:

1. `python tools/build_setups_data.py`: `setups-data/<slug>.json` for every car (ranges, steps,
   options, the game's defaults, the body from the Blueprint, with `body.engine` and
   `body.gearbox` from the car's skeletons, and `engine`: its `type`, `displacementCc` and
   `induction` from the game's car table `DT_Cars`, and its `position`, `front`, `mid` or `rear`
   by where the data puts it); `--car <slug>` for one. `body.underside` is the underside of the
   body as the game's own body mesh has it (`Deformable/SK_Body` and its panels, read and placed
   by `tools/body_mesh.py`): the lowest corner point (mesh vertex) every 0.1 m along the car, over
   the full width and on the centre strip, and the body's length and width. Each row also has the lowest point under a board held
   across the car, as wide as the room between the left and the right wheels
   (`boardHalfWidth`: at the narrower axle, half the track less half the widest tyre the car can
   fit there, so up to the tyres' inner faces): what would hit something under the car first,
   without the mud flaps and other parts that hang outside the wheels. The board is cut into five
   lanes of equal width (`lanes`: 5; lane 0 on the car's right, lane 4 on its left), and each row
   also has the lowest point in each lane (`null` where a lane has none), so it is known where across
   the car the low part is; the lowest of the five is the board's. The board and its lanes are read
   from the mesh's surfaces (its triangles), not only its corner points: a flat panel crossing a
   0.1 m cell with no corner in it still counts, so the board can be lower than every corner point
   of its row. The track and the tyre
   widths are read from the game's files by this same step (the values the next step writes into
   the `.game.json`). The page's floor is the lanes, and ride height the lowest lane at each
   axle (**Ride height** above). Needs an acr-setup-engineer checkout
   next to this one (only imported, never changed).
2. `node tools/build_setups_game.mjs`: `setups-data/<slug>.game.json` (the car itself), with the
   same reader the tests check against the Python decode. `test/setupsGame.test.js` fails when
   the install no longer matches the shipped file.
   It also writes `setups-data/replay-cars.json` (each `carModel` of its replay table, with the
   pages that take it, for the link in the list of drives); `--replay-cars` writes only that file,
   without the game.
3. `python tools/car-lab/export_car_data.py --pages`: each car's `<slug>/setups/index.html` and
   the Setups tab on its gearing page.
4. `python tools/car-lab/export_car_data.py --engine-layout`: copies each car's `engine` into
   `data/<slug>.json` as `engine.layout`, for the gearing page's line under the name. Only that
   key changes, in place, without the game; an `--all` export copies it too.

To try the tab with your own setups and without the file picker: `node tools/devserver.mjs`, then
`http://localhost:8123/lancia-stratos/setups/?dev` (reads the local save over HTTP; never writes).

## Using a gearing page

**Under the car's name**, two lines: gears per set, the number of gear sets and the rev limit;
then the engine (its size in litres, type, induction and place, "2.4 L V6, mid-mounted", from
`engine.layout`; a car without it shows no engine item), peak power and peak torque with their
rpm (power in the unit of the kW · hp switch) and the steering lock, lock to lock, read from the
car's `DA_<car>` asset (see below).

**The control bar** at the top holds:

- **Surface**: the tyre, and so the tyre radius, the speeds are worked out for.
- **Final drive**: one select listing every final drive the car offers (on the Stratos each
  entry is a Primary Gear and Differential Ratio Rear pair). The four fixed-final-drive cars
  (i20, Fabia, Polo R5, 208 Rally4) have no Final drive select. On the five cars with front and
  rear ratio settings (Delta Integrale, 206 WRC, Impreza, Xsara WRC, Quattro) there is instead
  one select per ratio setting, plus Primary Gear on the 206, and a readout of the final drive
  they make. Clicking a row of the Final drive chart picks that final drive too.
- **Gear set**, also picked by clicking or tapping a lane name in "Where each gear tops out".
- **Rev ceiling**: every top speed is read here instead of at the rev limit when lowered.
- **Copy link** and **Copy settings** (the selected settings and each gear's top speed as
  plain text for notes, ending with the link).

On a narrow screen the bar collapses to a one-line summary and a button that opens it.

**Power and torque** has a **kW · hp** switch in its top right corner. The power axis, the
peak power label and the readout are in hp by default (metric hp, kW × 1.35962, the unit of the
car catalogue in acr-setup-engineer); on kW they switch to kW. The curves and the percentages do
not change.

**Shift points** has its own **Rev floor** and **Rev ceiling** over the chart (the ceiling is
the same one as the bar's). Each row shows the gear's own ratio beside its number (gearbox
only, no final drive). A **decimal · fraction** switch at the bottom left of the chart writes it
as `2.800` or as tooth counts, `42/15`, and **copy** beside it copies every gear's ratio, one
per line, in the format in force. **Speed against revs** draws one line per gear of the gear set
selected in the bar. The rolling factor, labelled **Rolling radius factor** (0.8–1.1), and the
**Rev limit** (2000–15000 rpm, whole rpm) are editable at the foot of the page, each
with a reset link.

**Readouts.** With a mouse, hover over Power and torque, Where each gear tops out, Shift
points or Speed against revs; the readout goes when the pointer leaves. On a touch screen,
tap to show a readout (it stays after the finger lifts), drag sideways to move it, and tap
anywhere outside the charts to clear it. A vertical swipe scrolls the page as usual, and a
tap on a lane name selects that gear set without drawing a readout.

The readouts of Power and torque, Where each gear tops out and Speed against revs follow the
pointer (`tipPlacement` in `js/svg.js`): just right of the cursor line and a fixed screen
distance above the pointer (about a fingertip, 32 px, for a touch; 12 px for a
mouse), worked back through the chart's scale and the pinch zoom, so a finger never covers it
on a zoomed-in phone. With no room above it moves to the top of the chart, that distance to
the side.

**Changelog.** A line above the footer, "<car name> changelog: what changed in this car's data
with each game release.", links `<slug>/changelog/`: one short line per change, per release.
It sits with the car, not in the footer, because the footer is about the whole site.

**Site changelog.** `changelog/index.html` at the root: changes to the site itself, newest
first, one short line each. Hand-written, never generated: add an entry by hand with each
release. Linked as `Changelog` at the end of the footer of the picker and every gearing page.

**The URL hash** holds the state, so a link reopens the same view:

| Key | What |
| --- | --- |
| `s` | Surface: `Tarmac_Dry`, `Tarmac_Wet`, `Gravel`, `Sweden`, `Montecarlo` |
| `fd` | Final drive, as an index into the car's selectable combinations (cars without ratio settings) |
| `pg`, `cdr`, `ctr`, `dfr`, `drr` | On the five cars with ratio settings: the step index of Primary Gear and of each ratio setting, only where it is off stock |
| `set` | Gear set index, from 0 |
| `k` | Rolling factor |
| `floor` | Rev floor, only when not 3000 |
| `rl` | Rev limit, only when edited |
| `ceil` | Rev ceiling, only when below the rev limit |
| `pw` | `kW` when the power unit switch is on kW; absent (hp, the default) otherwise |
| `gr` | `frac` when Shift points writes gear ratios as fractions; absent (decimal, the default) otherwise |

The old `draw` key (which gear sets Speed against revs drew) is gone; links that still carry
it load normally and ignore it.

## How the numbers are made

Speed comes from gearing alone — no drag, no slip. Drive passes through three reductions on
its way from the engine to the wheels:

```
engine → primary → gearbox gear → final drive → wheels
```

Every speed on the site is:

```
speed (km/h)             = rpm × tyre circumference (m) × 0.06 ÷ total ratio
total ratio              = primary × gear × final drive
tyre circumference (m)   = 2π × free radius × 0.9812
```

0.06 turns metres per minute into km/h: × 60 minutes per hour ÷ 1000 metres per kilometre.
This is `kmh`, `totalRatio` and `circumference` in `js/gearing.js`.

**Free radius and rolling factor.** The free radius is the tyre's, read from the game files.
A loaded tyre rolls on a smaller radius than the stored free one, so it is multiplied by a
rolling factor, 0.9812. The factor was fitted to the top speeds measured in game on 15 runs
across eight cars (Lancia Stratos, Peugeot 306 Maxi, Citroen Xsara WRC, Lancia 037, Peugeot
206 WRC, Lancia Delta Integrale, Subaru Impreza, Alfa Romeo GTA Junior), each read at that
car's rev limit from the game files, and is applied to every car and every surface.

**Primary.** A fixed gear pair in front of the gearbox that scales every gear in the set by
the same amount. Each gear set in the game files carries its own: `primary = the gear set's own
primary`. On most cars it is `25//25`, a ratio of 1. The Alfa Romeo GTA Junior has `30//23` on
every set, and a speed run on it fits that stored primary. On the Mini, Fiat 124, Fiat 131 and
Fulvia it changes from one gear set to the next; each set is taken to use its own in the same
way, which no run has tested yet. The Lancia Stratos and the Peugeot 206 WRC have a Primary
Gear adjustment in setup, and the one you pick replaces the gear set's primary:
`primary = Primary Gear` (measured on both).

**Final drive.** Everything after the gearbox, as one number:

- On the single-ratio cars it is the one ratio setup offers: `final drive = Differential Ratio
  Front` or `final drive = Differential Ratio Rear`.
- The Hyundai i20, Skoda Fabia, VW Polo R5 and Peugeot 208 Rally4 have no final drive
  adjustment: `final drive = <value> (fixed)`, stored as `fixed_final_drive`.
- On the five cars with front and rear ratio settings, see below.

**Front and rear path ratios.** On the Delta Integrale, 206 WRC, Impreza, Xsara WRC and Audi
Quattro the drive goes to the front and the rear wheels along two paths. Each path ratio is
whatever is applied before the centre differential times that path's own ratios, for example
on the Delta:

```
front path ratio = Center Differential Ratio
rear path ratio  = Center Differential Ratio × Center Ratio to Rear × Differential Ratio Rear
```

With all four wheels turning at the same road speed, the centre differential's input turns at
(front output speed + rear output speed) ÷ 2, so the equivalent final drive is:

```
final drive = (front path ratio + rear path ratio) ÷ 2
```

That was measured in game with speed runs on the Delta Integrale, 206 WRC and Impreza. Each
ratio setting on those paths is its own control on the gearing page, and the note under the
Final drive chart writes the formula out in the game's setting names. The fixed ratios are read
from the car data (the Xsara's two differentials are fixed). The Audi has no centre
differential, so it cannot be driven with the front and rear ratios apart to test it; the same
formula is taken from the measured cars, and its gearing page warns while they differ. In the data these cars carry
`final_drive.settings` and `final_drive.formula`.

**Rev limit.** Every top speed is read at the rev limit (or the rev ceiling when lowered). The
rev limit is the car's own limiter, read from its `DA_<car>` asset: an int stored just before
the shift-light rev stages (`rev_limiter` in `calibration.py`). It is not the end of the torque
curve, which runs past the limiter on every car but the Lancia Delta Integrale (its curve ends
exactly on its 7250 rpm limiter). Until 2026-11-27 the limits were measured in game with SimHub
telemetry instead; those readings stay in `calibration.json` as a cross-check (0 to 60 rpm
above the game's value on all 20 cars, never below), and the export warns if one is 100 rpm or
more away. Only if the game value cannot be read does a car fall back to its telemetry
measurement, or to an estimate from the shift-light rev stages. You can still set your own
rev limit and rev ceiling on each car's page.

**Peugeot 206 WRC.** The game files have no torque curve of its own: its car data points at
the Citroen Xsara WRC's, so that is the curve its page draws, with a note saying so. Its
gearing is its own.

## Updating after a game patch

The site holds no numbers in its code, so a patch only changes `data/` and the generated
pages.

Everything the site publishes is built by `tools/car-lab/` in this repo. How a car is read from
the game files stays in acr-setup-engineer: the build imports those readers (`skill_path.py` puts
them on the path) and never writes there.

1. Check out `acr-setup-engineer` **as a sibling of this repo**:

   ```
   parent/
     acr-setup-engineer/
     acr-car-lab/
   ```

2. From this repo, with the game installed:

   ```bash
   python tools/car-lab/export_car_data.py --all
   ```

   This writes `data/`, `index.html`, `sitemap.xml`, and each car's `gears/`, `drivetrain/`,
   `changelog/` and forwarding page. The game version the footer names comes from the install: `ProjectVersion` in
   `acr/Config/DefaultGame.ini` inside the paks (`0.6.0.100866` is shown as `0.6`). It is
   written to `data/index.json` as `game_version`, next to `generated`. If it cannot be read,
   the export fails before writing anything.

   A change to how the pages look (a template in `tools/car-lab/`, the prose in
   `drivetrain_notes.json`) needs no game: `python tools/car-lab/export_car_data.py --pages`
   rebuilds every page from the data already here.

   Each car's `engine` in `data/<slug>.json` also gets `layout`, a copy of the `engine` in its
   `setups-data/<slug>.json` (type, displacement, induction, place); a car without one gets none.
   `python tools/car-lab/export_car_data.py --engine-layout` writes only that key into the
   existing files, without the game, and leaves every other byte as it was.

   What the exporter reads besides the game files:
   - `calibration.json`, in `acr-setup-engineer/tools/gearing-charts/`: per car, the game's rev limiter (`game_rpm`, which the fit uses) and
     the telemetry reading kept as a cross-check (with its date, game version and the
     shift-light value it was measured against), the speed runs and the fit. The runs and cars
     of the fit are also written to `data/index.json` as `fit`, which the gearing page's rolling
     factor note names.
   - `tools/car-lab/drivetrain_notes.json`: the drivetrain pages' prose. Every number in it is a placeholder
     computed at export, so a data change updates the text. A note that no longer resolves
     fails that car: it is left out of the export, the rest of the export completes, and the
     run ends non-zero naming it. A car left out is also pruned: its `data/<slug>.json` and its
     three pages are deleted, so committing with `git add -A` (step 4) removes it from the site.
     Fix the note and export again before committing.

3. Check the result before committing:
   - The export prints `!! <slug>: telemetry measured … the game files say …` when a stored
     telemetry reading is 100 rpm or more from the game's limiter. The site uses the game's.
     If a patch moves a limiter, the acr-setup-engineer test
     `test_every_car_has_a_game_limiter_and_the_fit_uses_the_one_installed` fails: update that
     car's `game_rpm` in `calibration.json` and refit (below).
   - New cars appear in `data/index.json` and have their own folder.
   - No car lost a surface. Three cars legitimately have four tyre entries instead of five
     (Alpine A110 1.8: no Sweden; Fiat 124 Abarth Rally and Lancia Fulvia Coupé HF: no
     Gravel) — that's expected, not a regression. What matters is nothing *shrank* versus
     the last commit:

     ```bash
     node -e "
     const { execSync } = require('child_process');
     const fs = require('fs');
     for (const f of fs.readdirSync('data')) {
       if (!f.endsWith('.json') || f === 'index.json') continue;
       let prev;
       try { prev = JSON.parse(execSync('git show HEAD:data/' + f, { encoding: 'utf8' })); }
       catch { continue; }
       const cur = JSON.parse(fs.readFileSync('data/' + f, 'utf8'));
       const lost = Object.keys(prev.tyres || {}).filter(k => !(cur.tyres || {})[k]);
       if (lost.length) console.log(f, 'lost', lost);
     }
     "
     ```

     Prints nothing if nothing shrank. Any output names the car and the missing surface —
     that means a tyre asset stopped resolving.
   - Spot-check one top speed in game. The Stratos on gear set 1, top gear, stock final
     drive, dry tarmac should read 214 km/h. If it has drifted, the rolling factor needs
     refitting rather than the code changing: add the new runs to `calibration.json`, run
     `python tools/gearing-charts/calibration.py` to refit, set `LOADED_RADIUS_FACTOR` in
     `tools/gearing-charts/gearing.py` to the printed value (the acr-setup-engineer tests and
     `tools/car-lab/tests` here fail until the two agree), and set `DEFAULT_FACTOR` in this repo's `js/gearing.js` to the same
     value (`node --test` fails until it matches).
   - `node tools/build_game_labels.mjs`: the game's own Spanish for the labels the site shows from
     the game (*Languages*, *The game's labels*). Read its report and `git diff lang/`.
   - `node --test` and `npm run test:build` here: the tests read the generated pages too.

   - Read `car-changelogs.json`. On the first export of a new game version every car gets an entry:
     what changed since the documents the last export wrote, `Added to the site.`, or nothing
     (the page says "No changes."). Later exports of the same version keep that entry as it is,
     so if the first one was wrong, restore `data/` and `car-changelogs.json` from the last commit
     of the previous version and export again. The file is history: never delete it, and it
     cannot be rebuilt from the game files.

4. Commit here:

   ```bash
   git add -A && git commit -m "chore: regenerate for ACR <game_version from data/index.json>"
   ```

## Search

Every page that may be indexed says what the site is in the HTML it serves: the picker's h1,
and a line under the car's name on each gearing page. The line the app draws under that name
is the car's own numbers, and a crawler does not run the app, so it never sees that line. The
purpose has to be in the markup the server sends. Each page canonicals to `./` in the HTML it
serves, so `?pw=kW` and the state hash do not read as pages of their own. A page opened at
`?lang=<code>` is the one exception: its script adds that to the canonical (below).

`sitemap.xml` is written by the exporter from the same car list as the picker, in the same
run, so a car cannot be exported without being listed or pruned without leaving. It lists the
picker and, per car, the gearing page and the Setups page. The forward at `<slug>/` and the
drivetrain pages are left out: one canonicals to `gears/` and the other is noindex.
`test/sitemap.test.js` holds all of that in place.

The HTML that is served is English; another language is put in by the page's script when it
loads (see *Languages*). So the sitemap lists every page once per language: English at the
plain address, every other language at the plain address with `?lang=<code>`. Each of these
entries carries the same `hreflang` alternates, one per language, and an `x-default` at the plain
address. A page opened at such an address names it as its canonical (the script adds
`?lang=<code>` to the canonical link), because the script also takes `?lang=` out of the address
bar. This works only for a search engine that runs the page's script, so it is a best effort,
not separate pages per language.

**The site has its own domain, `acr-car-lab.fredmayor.me`** (a CNAME in the fredmayor.me
Route 53 zone to `fredmayor88.github.io`, and the `CNAME` file GitHub keeps in the live repo).
GitHub redirects every old `fredmayor88.github.io/acr-car-lab/...` URL to the same path here.
With the domain, `robots.txt` is read from the host root and names the sitemap itself.

Search Console has a URL-prefix property for `https://acr-car-lab.fredmayor.me/`, verified with
the HTML file `google8024ca1d43961260.html` in the root (a test keeps it there: removing it
un-verifies the property), and the sitemap submitted there as `sitemap.xml`.

Nothing needs doing after a re-export. The sitemap is rewritten with the pages, and Google
re-reads it on its own; there is no resubmitting.

## Local development

ES modules need a server; `file://` will not work.

```bash
python -m http.server 8000
# http://localhost:8000/lancia-stratos/gears/
```

Tests cover the pure modules — the maths, the URL state, touch and hover gestures, tracking,
the theme, and each chart's layout — and the generated pages: every drivetrain page's
formulas against the gears page note, that nothing links to the drivetrain pages yet, and the
copy rules (formulas written out, no personal names).

```bash
node --test
npm run test:build    # the build in tools/car-lab (needs the acr-setup-engineer checkout)
```

## Development preview

Larger work is tried on a branch and published to a second repo,
[`fredmayor88/acr-car-lab-preview`](https://github.com/fredmayor88/acr-car-lab-preview), served
by its own GitHub Pages at <https://fredmayor88.github.io/acr-car-lab-preview/>. Its `main`
holds whatever branch was pushed last; it is unstable and temporary. Every link in the site is
relative, so the same files work there unchanged.

```bash
git remote add preview https://github.com/fredmayor88/acr-car-lab-preview.git   # once
git push -f preview <branch>:main
```

Pages redeploys within a minute or two. The live site changes only when the branch is merged here.

The preview must not count visits into the live site's GoatCounter, nor be indexed as a copy of
the live site. So no page has a static GoatCounter tag: each counted page has one inline script
in its head that checks the path. Under `/acr-car-lab-preview/` it adds a robots `noindex` meta
and loads nothing; anywhere else it loads GoatCounter. It names the preview rather than the live
site, so a move to a domain of its own can never stop the counting. The exporter writes it
(`ANALYTICS` in `tools/car-lab/layout.py`); the hand-written page (`changelog/index.html`)
carries it itself. `test/preview.test.js` runs it for both paths.

## Languages

The site is written in English, and English is the key to every translation: each language has
one flat file, `lang/<code>.json`, with the English text on the left and the translation on the
right, in the order the texts appear in the source (`lang/README.md` explains the file to a
translator). `js/i18n.js` decides the language once per page load: the address's `?lang=`, then
the stored choice, then the browser's languages, otherwise English. A search engine finds each
language at its `?lang=` address (see *Search*). For any language but English
it loads that language's file before any module that imports it runs, so `tr()` can be called
anywhere in such a module, even at its top level. Texts built by JavaScript go through `tr()`
where they are written; the texts already in the generated HTML are translated once by
`translatePage()`. A text with no translation, or a file that does not load within 4 s, stays in
English.

The site has English, Spanish (of Spain, `es`) and Japanese (`ja`). Any Spanish the browser asks
for (`es`, `es-ES`, `es-MX`, `es-419`) gets Spanish on a first visit, as any Japanese gets Japanese.

The switcher is a row of small flags at the right end of the footer (`<site-footer>`), in the
order of `LANGS`: English, Español, 日本語. A click
stores the choice and reloads the page, so nothing has to redraw itself. So that a visitor in
another language never sees the English page first, every page carries a second inline script
in its head, after the theme script (`LANG_HEAD` in `tools/car-lab/layout.py`; the hand-written
`changelog/index.html` carries it itself). It makes the same choice as `js/i18n.js` and, for a
language other than English, sets `<html lang data-lang>`; `app.css` keeps the body hidden
until `js/i18n.js` has translated the page and set `data-lang-ready`, or for 1.5 s at most. An
English page gets no attribute and is never hidden.

Rules for wrapping texts:

- Every text a visitor can read (visible text, `title`, `aria-label`, placeholders, error
  messages that reach the page, text put on the clipboard for people) is wrapped where it is
  written: `tr('…')` or `` tr`…` ``. No key is ever computed: the argument is a literal.
- Inside `` tr`…` `` every `${…}` holds a simple expression: no backtick and no `{` or `}` inside
  it. Anything longer goes into a `const` first. The key scanner relies on this and the test
  fails when it is broken.
- The name `tr` is only ever the function: imported by name from `js/i18n.js`, then called or
  used as a tag. No module has another variable or function named `tr`, nothing else is imported
  under that name (`import { x as tr }`), and no `tr` is passed around (`.map(tr)`, `tr?.(…)`);
  the key scanner reports each.
- In `js/`, `tr` followed by a bracket or a backtick (white space between them included) is never
  written in a comment or a string. The test counts those by plain text and compares the count with what the key scanner
  read, file by file, so a misread file cannot lose keys silently; a comment that needs the name
  says "tr" alone.
- One key is one whole sentence or one whole label, never built from translated pieces. Where
  English needs two forms (1 car, 2 cars) there are two keys. A sentence with a link inside is one
  key with `<a>`…`</a>` around the linked words; `parts()` splits it for the page.
- A sentence with other elements inside (a `<b>`, a `<code>`, a styled `<span>`, several links)
  is one key with `{0}`, `{1}` where they go: `withNodes(tr('…'), …)` gives its pieces with each
  element at its number. An element whose own text is words gets it from a key of its own; a
  space or comma that only glues it to its neighbour is part of the whole key.
- Values go in as `{0}`, `{1}`: `` tr`Length ${km} km` `` is the key `Length {0} km`, and
  `tr('Length {0} km', km)` is the same thing.
- A sentence built from pieces becomes whole keys: never a translated word put into a sentence.
  `` `Lower ${noun} by 100 rpm` `` is one key per noun (`Lower rev floor by 100 rpm`, `Lower rev
  ceiling by 100 rpm`); a sentence with an optional part is one key per form, with the values
  (counts, names) as `{0}`. A count written as a word (`two cars`) gets the word from a key of its
  own (`two`), put in as a value.
- Several sentences in a row are one key each, joined with `sentences()` from `js/i18n.js`: a
  space between them, none after a sentence that ends in a wide character (Japanese puts no
  space after 。). A bold lead-in and the text after it are two keys, glued the same way (`lead`
  in `js/setups/page.js`). A dim note after a bare value (a tyre's code, a figure) is a key of its
  own, with a space before it unless the translation starts with a wide character (`afterValue`).
- A line of facts joined by `·` is not a sentence: each fact is its own key (`{0} speed`,
  `rev limit {0} rpm`), with `{0}` where its figure goes, so a language can put it first or last.
  Where English needs two forms (`1 gear set`, `3 gear sets`) there are two keys.
- The one exception, for a fixed pattern of words from small closed sets that no list of whole
  keys could cover: each word is a key, and each shape of the pattern is a key whose values are
  those translated words. It is used only by the engine line (`engineText` in
  `js/charts/powerTorque.js`) and the Final drive caption's rows sentence (`rowsSentence` in
  `js/charts/finalDrive.js`), and says so where it is used. Never lower-case a translation: a
  word English writes in lower case inside a sentence is a key of its own (`front diff`).
- A value may itself be a translated name or a whole translated fact, never a piece of a sentence:
  the surface's name in Copy settings' `Top speed per gear ({0}, {1} rpm): …`, and the figure of the
  subtitle's `peak power {0}`, which is the translated `{0} hp at {1} rpm`. The subtitle keeps that
  figure apart from its fact because the page repaints it alone when the power unit changes.
- A key with no words in it (`{0}, {1}`, `{0} {1}`, `{0} {1}, {2}`, `{0}, {1}, {2}`) reads the same
  wherever it is used, so a translator cannot fit it to one place. `test/i18n.test.js` lists each
  place one is used, and fails on a new one: make a key with words instead. `lang/README.md`
  shows the translator each such key, and the keys of one or two words, where it is on the page.
- A text translated at the top of a module is translated once, when the page loads, which is
  right on the page. A text that a test checks with a table put in force (`_useTable`) is built
  when it is asked for: in a function, or a getter (`SURFACES[i].label`).
- A width estimated from a text's length (SVG labels and readout boxes, before they are drawn)
  counts a character above U+2E7F as two (`charUnits()` in `js/svg.js`): Japanese characters are
  about twice as wide as Latin ones. A font stack written in JavaScript gets the same Japanese
  fonts as `app.css` (`"Hiragino Sans","Yu Gothic UI","Meiryo"` before `sans-serif`).
- Text drawn on a canvas takes its font from one constant with those fonts (`CANVAS_FONT` in
  `js/setups/page.js`, `WORD_FONT` in `js/setups/view3d.js`), and a choice made by a text's width
  (the sideways chart's long or short words) measures the translated text.
- Dates and times get their locale from `dateLocale()` in `js/i18n.js`: `undefined` while the texts
  are English (the browser's own, as before), else the language in force.
- `test/i18n.test.js` walks `js/app.js` and every module it imports (not `js/setups/`) and fails
  on any string or template with two English words in a row outside `tr` (a text of one word, such
  as a button's label, it does not see), unless it is on the test's
  short list of literals that are not visitor text (CSS classes, the game's setting names, errors
  and console messages), each with its reason. A second net does the same for the modules of
  `js/setups/` (`page.js` among them), and also fails on a literal that is one word with a capital
  and three letters or more (`Connect`): that tab has many one-word labels.
- Stay English, never wrapped: names of cars, units (`km/h`, `rpm`, `Nm`, `hp`, `kg`, `mm`, `°`),
  `ACR Car Lab`, `Assetto Corsa Rally`, `YouTube`, file names and formats, part names in the
  setup's options (`Ferodo DS2500`), and the words the page puts into the name of a setup it saves
  into the game (`Car Lab `, ` (edited)`).
- The labels that come from the game are not keys either: they go through `gameText`, in the
  game's own words where the game has the language (*The game's labels*, below).
- A sentence or label of the site's own that names one of the game's labels writes it as players
  see it in the game in that language. `Gear set` is one: the site's own label and sentences are
  keys, as every text of the site is. The game has Spanish, so Spanish writes its word, `Conjunto
  de cambios`; the game has no Japanese, so Japanese writes `Gear set` as the label is (a test
  checks both files). A gear set's name that the data gives by its place (`Gear set 1`) is shown
  through the key `Gear set {0}` (`setName` in `js/gearing.js`), which Spanish writes `Conjunto de
  cambios {0}` and Japanese `Gear set {0}`: the menu, the bar, the lanes, both charts and Copy
  settings. A set's name inside an English sentence is lower case (`gear set 1`): that is the key
  `gear set {0}`, which Japanese writes `Gear set {0}` and Spanish `conjunto de cambios {0}`, so a
  translation is never lower-cased; a name the data spells any other way is shown as it is, in
  both places (`setName`, and `setInSentence` in `js/charts/finalDrive.js`).
- Not wrapped: anything a program reads (drive files, share links, storage keys, tracking event
  names, CSS classes, `console` messages).
- A name that must stay as it is, written in a page's HTML, carries `translate="no"` (on the
  element that holds it): `translatePage()` and the key scanner leave that element, its
  attributes and everything inside it alone.

### The game's labels

The labels the site shows from the game are the setup screen's setting names, its sections and
its options (the brake pads' `Soft`, `Medium`, `Hard`), the tyre compounds, the surfaces, the
default setups' names, the stages and their locations, and on the Gearing tab the final-drive
setting names (`Primary Gear`, `Differential Ratio Rear`). Each is shown through
`gameText(kind, english)` in `js/i18n.js`, where `kind` is one of `setting`, `section`, `option`,
`compound`, `surface`, `preset`, `stage`, `location` and `english` is the label as the data has
it. For a language the game ships (`game: true` in `LANGS`: Spanish) it gives the game's own
words from `lang/<code>.game.json`, which `boot` loads beside `lang/<code>.json`; for English,
for Japanese (the game has none), for a label the table lacks and when the file does not load,
it gives the English back, so those pages are what they were.

- The data stays English, and so does everything the pages store, compare or send: a setup's
  name and surface, the save's stage and surface (the save dialog's options show the game's words,
  their values are the ids), a link's setup, the gearing shared between the tabs, the names the
  code matches (`isGearingParam`). Only what is shown goes through `gameText`, at the point where
  it is shown.
- A default setup's name is its surface and its preset, each the game's word, joined as the data
  joins them: `Asfalto · Equilibrado` (`shownName` in `js/setups/page.js`).
- A setting the game shows as a row under a panel head (Front, Rear, Center) is one label: the
  row, then the head in lower case in brackets (`Rigidez de los muelles (frontal)`). The game never
  writes the two on one line; this form is the site's, the same in every language.
- An adjustment of two settings (`Differential Ratio Front + Differential Ratio Rear`) is each
  setting's name, joined the same way (`adjustmentName` in `js/charts/finalDrive.js`).
- `lang/<code>.game.json` is the game's own text, copied by a tool: never edited by hand, never
  shown to a translator. `node tools/build_game_labels.mjs` writes it from the installed game
  (`--paks <the Paks folder>` for another install). Run it after a game update and after a change
  of the data that adds a label: it fails, naming them, on a label of the data with no entry in
  `tools/game-label-keys.json`, on a key the game lacks, and on a "same" mark the game disagrees
  with; it prints where the game's English differs from the site's. Each label's key in the game
  is fixed by hand in `tools/game-label-keys.json` (one entry per label: the site's English, the
  key, the panel's key, `same` for a language that writes it as English does). Where the files
  are and what they hold: `research/game-assumptions.md`, "The game's own texts".
- `test/gameLabels.test.js` checks the table against the key table and the data, and, on a PC with
  the game, against the game; `test/setupsPageText.test.js` shows every kind of label on the
  Setups tab with a table in force.

`node tools/langKeys.mjs` lists, per language file, the keys it lacks and the keys nothing uses
any more (with their translation, in full), and any key written twice. `node tools/langKeys.mjs
--write` rewrites each file in source order: translations kept, missing keys added with an empty
value (which the test reports until they are translated), unused ones dropped. Every dropped pair
is printed in full first, so a translation whose English changed can be copied back by hand; of a
key written twice only the last value is kept, and every value is printed. `test/i18n.test.js`
runs the same check.

Adding a language:

1. Copy `lang/ja.json` to `lang/<code>.json` (the language's two-letter code).
2. Translate the right side of every line.
3. Add the language, with its own name and its flag, to `LANGS` in `js/i18n.js`.
4. Add its code to `LANG_FILES` in `tools/car-lab/layout.py`.
5. Run `python tools/car-lab/export_car_data.py --pages`. This also rewrites `sitemap.xml` with
   the new language's addresses. Then copy the new language script line from any generated page
   into the head of the hand-written `changelog/index.html`, in place of the old one.
6. If the game has the language, give its entry in `LANGS` `game: true`, write its words into
   the `same` marks of `tools/game-label-keys.json` where the build tool asks for them, and run
   `node tools/build_game_labels.mjs`: it writes `lang/<code>.game.json`.
7. Run the tests: `npm test` and `npm run test:build`.

Nothing more is needed for search engines: `test/sitemap.test.js` fails while the sitemap lacks
a language of `LANGS`.

## Layout

| Path | What it is |
| --- | --- |
| `js/gearing.js` | Core maths. Pure. |
| `js/state.js` | Page state and the URL hash. Pure. |
| `js/setups/sharelink.js` | The Setups tab's Share setup link: writing and reading a link that holds a setup, and the table of the settings' keys in it, which only grows. Pure. |
| `js/hover.js` | When a mouse, pen or finger draws or clears a chart readout. Pure. |
| `js/barSummary.js` | The collapsed bar's one-line summary. Pure. |
| `js/subtitle.js` | The two lines of facts under a car's name on its gearing page, each fact a key with its figure, and the lines built with the element maker it is handed (a stand-in in the tests). No DOM of its own. |
| `js/settingsText.js` | The Copy settings text. Pure. |
| `js/footer.js` | The footer's notes and links, and the car's changelog line built with the element maker it is handed. No DOM of its own. |
| `js/sitefooter.js` | `<site-footer>`: the line that closes every page, from `footer.js`, and the language switcher at its right end. Every page holds only the tag. |
| `js/i18n.js` | Languages: the list, the choice, the translation file's loading, `tr()`, `translatePage()`, and `gameText()` for the labels that come from the game. Every entry module imports it first. A page has exactly one entry module (one `<script type="module">`, checked by `test/oneEntryModule.test.js`): it loads the language with a top-level await, and in WebKit (Safari, every browser on an iPhone) only the first of several module scripts that import it runs. See *Languages*. |
| `js/home.js` | The home page's one entry module: imports `theme.js`, `sitefooter.js` and `news.js`, each of which runs itself when imported. |
| `lang/` | One translation file per language (`es.json`, `ja.json`), English text to translation, and a README for translators; and for a language the game ships, the game's own words for its labels (`es.game.json`), written by `tools/build_game_labels.mjs`, never by hand. |
| `tools/langKeys.mjs` | Lists every key the site uses and checks the language files against it; `--write` brings them in line. |
| `tools/build_game_labels.mjs` | Writes `lang/<code>.game.json` from the installed game, with `tools/game_strings.mjs` (the reader of the game's pak and string tables) and `tools/game-label-keys.json` (each label's key in the game). See *Languages*, *The game's labels*. |
| `js/theme.js` | Light and dark theme toggle, shared by every page. |
| `js/news.js` | The one-time bar about the Setups tab, on every page that is not a Setups page. Gone for good once closed, followed or after any Setups page opens. It counts `news-setups-open` (the link) and `news-setups-close` (the close button). |
| `js/svg.js` | SVG helpers. |
| `js/charts/*.js` | One file per chart: a pure `layout()` and a `render()`. |
| `js/tracking.js` | GoatCounter event wrapper, deduped and queued until the script loads; each event carries its own page's address as the referrer. |
| `js/app.js` | Gearing page wiring. |
| `js/drivetrain.js` | The drivetrain pages' theme toggle and tracking (`read-drivetrain-workings`, promo and issues clicks). |
| `app.css` | Shared styles. |
| `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` | The site icon: a rev dial in the site's colours. The PNGs are rendered from the SVG (32 and 180 px) for browsers and home screens that don't take SVG. |
| `test/` | Unit tests, one file per module, plus the generated pages and the copy rules. |
| `package.json` | `npm test` runs `node --test`; `npm run test:build` runs the build's Python tests. |
| `tools/car-lab/` | The site build: `export_car_data.py` (data and every generated page), `drivetrain_page.py`, `changelog.py`, `layout.py` (the head pieces every generated page shares: the theme and language scripts, the analytics guard), `drivetrain_notes.json`, and its tests. |
| `tools/build_setups_data.py` | The Setups tab's data, `setups-data/<slug>.json`. |
| `data/` | Generated. Never edit by hand. |
| `index.html` | The car picker. Generated. Never edit by hand. |
| `sitemap.xml` | The picker and every car's gearing and Setups pages, absolute, once per language (the others at `?lang=<code>`) with their `hreflang` alternates. Generated. Never edit by hand. |
| `robots.txt` | Hand-written: allow everything, and where the sitemap is. |
| `google8024ca1d43961260.html` | Search Console's verification token. Deleting it un-verifies the property. |
| `<slug>/gears/index.html` | A car's gearing page. Generated. Never edit by hand. |
| `<slug>/drivetrain/index.html` | A car's drivetrain page. Static, generated with its prose from `tools/car-lab/drivetrain_notes.json` and kept current, but not linked from the site yet and marked noindex: set `PUBLISH_DRIVETRAIN_LINKS = True` in `export_car_data.py` to link them from the picker and each gearing page. Never edit by hand. |
| `<slug>/setups/index.html` | A car's Setups tab, where `setups-data/<slug>.json` exists. Generated (`render_setups_page`). Its gearing page gets the Gearing and Setups tabs. |
| `<slug>/index.html` | Forwards to `gears/`, keeping the hash, for links from before the move. Generated. |
| `lancia-delta-s4-1985/` | Hand-written forwards to `lancia-delta-s4-1986/`, keeping the hash: the car was renamed to match the game's car-info screen. The exporter leaves it alone (it has no `data/` file). |
| `<slug>/changelog/index.html` | What changed in the car's data per game release, from `car-changelogs.json`. Linked from a line above the gearing page's footer, noindex, not in the sitemap. Generated. |
| `changelog/index.html` | The site's own changelog. Hand-written; the exporter never touches it. |
| `car-changelogs.json` | Every car's changelog entries, newest first. Written by the exporter on each new game version and kept since: it is history, not regenerated. Not in `data/`, where every `.json` is a car. |

## Licence

Code, chart design and docs: [AGPL-3.0](LICENSE). Reuse is welcome; keep the copyright notice
and release what you build from it under the same licence, including when it runs as a
network service.

Game data in `data/` is extracted from Assetto Corsa Rally and belongs to its rights holders.
