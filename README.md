# Sandbox

A falling-sand world on the BUSY Bar. Pour sand, water, seeds, fire, lava, oil and stone onto the 72 × 16 front screen and watch them behave: sand piles into dunes, water levels out, seeds sprout, fire burns a meadow and dies out, lava meets water and turns to stone and steam. It opens on a landscape of dunes, ponds and young plants and, left alone, keeps painting by itself. Switched to the hourglass, it runs a real-time timer of 1 to 90 minutes.

<img src="screenshots/front-1@8x.png" width="576" alt="The opening landscape at sunset: dunes, ponds and young plants, the sun going down">
<img src="screenshots/front-2@8x.png" width="576" alt="At night, attract mode sets the meadow on fire">
<img src="screenshots/front-3@8x.png" width="576" alt="The same meadow by day, under a blue sky with clouds and the sun">
<img src="screenshots/front-4@8x.png" width="576" alt="A meadow fire by day">
<img src="screenshots/front-5@8x.png" width="576" alt="The hourglass running at sunset, with the time left next to it">
<img src="screenshots/back-1@8x.png" width="480" alt="The back display: the scene's name, a gray picture of the world at twice the size and the number of grains">
<img src="screenshots/back-2@8x.png" width="480" alt="The back display in hourglass mode: the glass and the time left">

## How to use

- **Start**: hold to pour from the emitter at the top. In the hourglass: start, pause and resume; when the time is up, turn the glass over
- **Wheel turn**: moves the emitter; a quick turn moves it further. In the hourglass, before it runs: sets the minutes
- **Wheel press**: the next material: Sand, Water, Seeds, Fire, Lava, Oil, Stone, Eraser, Drain. In the hourglass: fills the glass again
- **Wheel press, held**: switches between the sandbox and the hourglass
- **Back**: quits the app

After a wheel press the material's name and a swatch fade in for a moment, and the emitter blinks in its color. The Eraser digs grains out from the top down; the Drain opens the floor while Start is held.

After 20 seconds without a touch the bar paints by itself, scene after scene: dunes, a waterfall, a forest fire that grows back, a volcano, an oil slick on fire. Any control hands the world back to you as it is.

## The materials

| Material | Behaviour |
| --- | --- |
| Sand | Falls, piles and slides; sinks through water and oil |
| Water | Flows and spreads to its level; puts fire out |
| Seeds | Fall, land and grow into stems with side leaves; plants slowly drink nearby water |
| Fire | Falls as sparks, burns plants, seeds and oil in place, throws flames up |
| Lava | Creeps; with water it turns to stone and the water to steam; sets plants and oil on fire |
| Oil | Floats on water, burns fast |
| Stone | Drops straight down, stacks into pillars |
| Steam | Rises; some of it rains back down as water |

## Hourglass

The glass holds 35 grains. A closed gate sits in the neck, and the clock lets the grains through one at a time, timed so the last one drops as the time runs out; the sand above caves in and the pile below grows as in a real hourglass. The time left is shown next to the glass and on the back screen. The last length set is kept in the app's local storage.

## Settings

On the BUSY Bar's web page (http://10.0.4.20 over USB): Apps, Sandbox.

- **Sky**: *By the time of day* (default), *Day*, *Sunset* or *Night*. By the time of day it follows the bar's local time (`GET /api/time`): sunset light from 5:00 and from 18:00, day from 7:30, night from 21:00, and night while the bar's clock is not set. The app reads the setting every ten seconds, so a change shows without a restart. Each sky brings its own text colors: dark text on the day sky, white on the others.

## Privacy

No network requests and no account: the app talks only to the bar it runs on. Its one setting, the sky, is nothing private.

## How it is made

- `src/sim.ts`: the world, in typed arrays, stepped in one pass from the bottom row up with the direction alternating along each row. Rows where nothing changed sleep, and only the columns around the last change are scanned: on the bar's JerryScript a plain loop iteration costs tens of microseconds, so the work follows the motion. Random numbers come from a table made at load: a 32-bit generator would make a heap number per call.
- `src/render.ts`: the world as an XPM2 image for the bar's `xpmbitmap` element, 31 colors: sand and water lit from above and darker the deeper they lie, a glinting water surface, fire from white-hot to red. Empty cells are transparent over the sky, a second image sent only once, so the sky costs nothing per frame. Rows are cached and rebuilt only when they change or shimmer. The back display gets the same image at twice the size.
- `src/sky.ts`: the day, sunset and night skies, dithered gradients with a sun, clouds, stars or a moon, each with the text colors that read on it, and the choice of sky by the bar's local time.
- `src/attract.ts`: the scenes of attract mode, as moves of the emitter.
- `src/hourglass.ts`: the hourglass, a small world of its own.
- `src/bar.ts`: one display request at a time, only the elements that changed, compared field by field; the front first, the back's picture in a request of its own.
- Memory: the heap is set to 160 KiB (`heap_size_kib`). Measured on BUSY Bar Emulator, the peak is 93–98 KiB with the doubled back picture and sky changes, steady however long the app runs; 160 KiB keeps a third of it free.
- `tests/sim.test.ts`: the rules (sand piles, water levels, oil floats, lava and water, fire, seeds, steam), the scenes, the hourglass's timing, and the image format. `tests/preview.ts` renders attract mode to PNG frames on Node.

## Build, test and install

```sh
npm ci
npm test              # Node 24 or newer
npm run build         # dist/io.github.jacks0n23.sandbox.tgz
npm run app:install   # on a BUSY Bar connected over USB
```

Or open the folder in BUSY Bar Emulator.

## License

MIT
