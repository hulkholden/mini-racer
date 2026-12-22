# Mini Racer

An arcadey overhead 3D racer in the style of Micro Machines, built with Three.js, Rapier 3D, and Bun.

Play the live build at [hulkholden.github.io/mini-racer](https://hulkholden.github.io/mini-racer/).

## Running locally

```sh
bun install --frozen-lockfile
bun run dev
```

Open `http://localhost:3000/`. Run `bun run build` to produce the standalone static bundle in `dist/` (uses relative asset paths so it works under a subdirectory as well as site root).

## Controls

| Action | Keys |
| --- | --- |
| Gas / Brake & Reverse | `↑` `↓` or `W` `S` |
| Steer (car-relative) | `←` `→` or `A` `D` |
| Drift | `Space` or `Shift` |
| Horn | `H` |
| 3-2-1-GO Race Start | `Enter` |
| Reset to Start Line | `R` |
| Toggle Ghost Cars | `G` |
| Mute / Unmute SFX | `M` |
| Toggle Physics Debug Overlay | `P` |
| Toggle Live Tuning Panel | `T` |
| Return to Main Menu | `Esc` |

Gamepad left stick + triggers are also supported. Completing a full figure-8 lap saves that run as a ghost and replays all recorded laps simultaneously using fixed-tick (`60 Hz`) pose interpolation.

## Publishing to GitHub Pages

The [Pages workflow](.github/workflows/pages.yml) publishes the live site whenever you push a tag matching `v*`. It builds the tagged commit with the Bun version in `package.json` and the frozen lockfile, typechecks, and uploads only `dist/`. Branch pushes and tag deletions skip deployment.

To publish a release, bump the version in `package.json`, commit, tag, and push the tag:

```sh
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin refs/tags/v0.1.0
```

[Check the deployment](https://github.com/hulkholden/mini-racer/actions/workflows/pages.yml) for build logs and the live URL. The repository uses GitHub Actions as the Pages source, and the `github-pages` environment allows tags matching `v*`.

## Adding cars and levels

- **New cars:** Export a `.glb` into `public/assets/` and append an entry to `CAR_CATALOG` in `src/data/cars.ts`.
- **New levels:** Build a track returning `BuiltTrack` (`src/track/trackTypes.ts`) and append an entry to `LEVEL_CATALOG` in `src/data/levels.ts`. Level Select preview, Rapier colliders, and per-level ghost persistence wire up automatically.

## Sound effects bundle

Source SFX clips live in `resources/sfx/` with provenance metadata in `resources/sfx/manifest.json`. Run `bun run build:sfx` (also invoked automatically by `bun run build`) to losslessly strip ID3 tags from the MP3s and pack all clips and variants into a single binary `public/assets/sfx-bundle.bin` loaded in one request.

## Track prop assets & separate collision meshes

Desk Run props are authored in `models/props/*.sculta` with cleanly separated visual geometry (`group("visual")`) and optimized low-poly physics meshes (`group("collider/wall")` for blocking obstacles, `group("collider/ground")` for rollable ground bumps, or no collider for decorative scatter).

- Run `bun run build:models` (requires [Sculta](https://github.com/wrong-nebula/sculta)) to compile changed `models/props/*.sculta` sources with `--strict --scene` into `resources/props/*.glb`.
- Run `bun run build:assets` (invoked automatically by `bun run build`) to validate and pack all prop GLBs into a single binary bundle (`public/assets/desk-props.bin`) loaded in one HTTP request. At runtime, `src/assets/meshAssetLoader.ts` strips collider nodes from visual rendering, shares GPU `BufferGeometry` and `Material` templates across instances (with optional per-instance `tint_*` material overrides), and bakes the low-poly collider triangles directly into Rapier.

## Regenerating the car model

The low-poly car in `public/assets/car.glb` is generated from `models/car.sculta` using [Sculta](https://github.com/wrong-nebula/sculta):

```sh
sculta eval --strict --scene --out public/assets/car.glb models/car.sculta
```
