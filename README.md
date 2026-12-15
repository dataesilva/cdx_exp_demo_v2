# AccuPath Experience (CD3v2)

A walk-through showroom for the browser and the Meta Quest 3, built with [three.js](https://threejs.org),
WebXR and [Vite](https://vitejs.dev). A 3D model of the AccuPath liquid handler stands on the centre stage and
plays its recorded motion in step with a film on the video screen and floating captions.

CD3v2 follows CD3, which showed the machine as a depth-camera point cloud. Here the machine is a modelled
**twin**, made in the separate Animate project. The point cloud is kept as a comparison and is off by default.

## Run it locally

Requires Node.js 20.19 or later in the 20.x line, or 22.12 or later.

```bash
npm install
npm run dev       # development server, uses the local twin files
npm run build     # production build in dist/
npm run preview   # serves dist/
```

Open `https://localhost:5173`. To test on a Quest 3, join the same Wi-Fi network and open the **Network** address
that Vite prints. The local server uses a self-signed certificate, so each device shows a warning the first time:
choose "Advanced", then proceed.

## Settings

Set these in `.env` (all modes) or `.env.production` (builds only). Git ignores both files. They are read at
build time, so a change needs a new build. The values end up in the published JavaScript.

| Variable                  | Purpose                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `VITE_TWIN_BASE_URL`      | Address of the folder that holds `twin.json`. Not set: `public/media/twin/`.         |
| `VITE_SHOWREEL_URL`       | Address of the film. Without a working film, the timeline runs on its own clock.     |
| `VITE_SITE_PASSWORD_HASH` | SHA-256 hash (hex) of the welcome-screen password. Not set: no password is asked.   |

- The film's address must not be a signed link that expires, and its host must allow other sites to read it (CORS).
- To make a password hash: `printf '%s' 'the password' | sha256sum`.
- The password only keeps casual visitors out. It is checked in the browser, and the site's files can be fetched
  without it.

## Using the app

- **Keyboard and mouse:** W A S D or arrow keys to move, Shift to sprint, click and drag to look.
- **Touch:** drag on the left side to move, elsewhere to look.
- **Quest 3:** hold a grip button to pull yourself through the space, or both grips to turn as well. Play, scrub
  and exit are on a panel above the left controller: point with the right controller and pull the trigger.
- **Timeline bar** (bottom): play, pause and scrub.
- **Display panel** (top left, not shown in VR):

| Switch  | Default        | Address parameter      |
| ------- | -------------- | ---------------------- |
| Cloud   | off            | `?cloud=1`             |
| Chassis | on             | `?chassis=0`           |
| Panels  | off            | `?panels=1`            |
| Look    | Materials (v2) | `?look=v1` for Simple  |

Parameters can be combined: `?panels=1&look=v1`. For testing, `?stats=1` shows frame rate, draw calls and
triangles, and `?debug=1` exposes `window.cd3`.

## Content

### The twin

The twin's files are **hosted outside this repo**: one `.glb` per take and look, the chassis and panels, and
`twin.json` (clip times, placement, file list). `Animate/scripts/export_cd3.py` writes them; do not edit them by
hand. Details: `Animate/docs/cd3-port.md`.

- `npm run dev` uses the local copy in `public/media/twin/`. Git ignores that folder, so run the export script to
  fill it on a new machine.
- The host must send `Access-Control-Allow-Origin` for `.glb` and `.json` files.
- **To publish a new export:** upload it to a new folder (`all1-r2`, ...), change `VITE_TWIN_BASE_URL` in
  `.env.production` and in the GitHub secret, and rebuild. Do not replace files in a folder that is live.
- Only the current and the next take are kept loaded. Failed downloads are retried three times.

### Captions

`public/media/text-cues.json` holds the floating captions. Each has a `text`, a `start` and a `duration` in seconds.
`position` and `size` are optional and override the defaults at the top of the file. Keep the times from
overlapping, or two captions show at once.

### Timeline and point cloud

`public/media/timeline.json` lists the point cloud's clips, one folder each in `public/media/video/`. The videos
load only when Cloud is turned on. The clips also set the length of the timeline, so keep the file even when the
cloud is not used. The twin's clip times are in `twin.json`, not here.

## Deploy

`.github/workflows/deploy.yml` builds the site and publishes it to GitHub Pages on every push to `main`. It needs:

- the repository's Pages source set to "GitHub Actions";
- the three settings above as repository secrets with the same names. The build stops if `VITE_TWIN_BASE_URL` is
  missing.

To deploy a `dist/` built on your own machine instead, delete `dist/media/twin/` first. The build copies the local
twin files there (152 MB), and the published site does not need them.

## Project layout

| Path                         | Purpose                                                              |
| ---------------------------- | -------------------------------------------------------------------- |
| `index.html`                 | Page, welcome screen, instructions and timeline bar                  |
| `src/main.js`                | Sets up the scene, connects the parts, adapts quality, render loop   |
| `src/TwinTrack.js`           | Loads the twin and plays it on the timeline's clock                  |
| `src/Timeline.js`            | Master clock for the film, captions, twin and point cloud            |
| `src/TimelineUI.js`          | Timeline bar on the flat screen                                      |
| `src/VRTimeline.js`          | Timeline panel in VR                                                 |
| `src/DisplayPanel.js`        | Display panel: cloud, chassis, panels, look                          |
| `src/VideoScreen.js`         | The video screen that shows the film                                 |
| `src/TextCues.js`            | Floating captions (mesh built by `createFloatingText.js`)            |
| `src/Controls.js`            | Keyboard, mouse and touch movement                                   |
| `src/VRControllers.js`       | Quest controllers and grab movement                                  |
| `src/Showroom.js`            | The room, stage and lights (textures from `showroomTextures.js`)     |
| `src/CoffeeTable.js`, `src/Posters.js` | The table under the machine, and the wall posters          |
| `src/DepthProjScene.js`      | Point-cloud player                                                   |
| `public/`                    | Font, textures, table model, captions, timeline and cloud videos     |
| `vite.config.js`             | HTTPS and network settings for the local server                      |

## Notes

- The render loop uses `renderer.setAnimationLoop(...)`, which WebXR requires. Do not replace it with
  `requestAnimationFrame`.
- The Quest controller models load from the WebXR Input Profiles CDN, so the app needs an internet connection.
