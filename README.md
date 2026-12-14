# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable visual-hull mesh from directional photographs locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current capability:** v0.3.0 uses explicit Front / Right / Back / Left view slots, a multi-color perimeter background palette, automatic mirroring of a missing side silhouette, a higher-resolution voxel volume, and a smoothed surface mesh. It remains a visual-hull prototype, not general photogrammetry.

## What it currently does

- Accepts up to four photos of one stationary object. Photos may be added across separate picker selections.
- Assigns photos to explicit **Front**, **Right side**, **Back**, and **Left side** directions. Assignments can be changed from each photo row.
- Allows each photo to be removed individually without clearing the remaining photos.
- Requires Front, Back, and at least one side view. When only one side photo is supplied, its silhouette is horizontally mirrored and used as the missing opposite-side constraint.
- Removes backgrounds by comparing pixels to a palette sampled around all four image edges, rather than one averaged perimeter color. A tolerance control adjusts the color distance.
- Removes small detached foreground noise and fills only tiny enclosed mask holes.
- Carves a directional visual hull and creates a higher-resolution surface (56³ on narrow/mobile screens; 72³ on desktop), then applies two gentle smoothing passes to soften voxel stair-stepping.
- Previews the result in an interactive Three.js viewport and exports the same in-memory mesh as `.obj` or binary `.glb`.
- Processes photos in the browser; reference images are never uploaded.

## Photo setup

Choose four consistent views when possible. The direction names refer to the subject: Front is the character's front, Back is its back, and Left / Right are its corresponding side profiles. If you add several images at once, the app assigns them to the next open slots in this order: Front, Right, Back, Left. Change a row's direction selector whenever your selection order differs.

Use Front + Back + either Left or Right at minimum. The missing opposite side is mirrored automatically. That is a symmetry assumption, not a recovered photograph; asymmetrical details on the missing side will be mirrored too. Supplying both side photos is strongly preferred.

Keep the subject at a similar scale, centered in the frame, upright, and at a similar camera height. A plain background with a strong color contrast gives the most reliable silhouette. Use the Background tolerance slider to tune removal; increasing it treats a wider range of colors near the sampled edge palette as background.

## Current limitations

- The app does not estimate camera pose, elevation, focal length, or perspective. It uses the explicit direction slot and assumes approximately orthographic, consistently framed views.
- The perimeter palette handles common plain, gradient, and multi-tone backdrops better than a single average color, but it is not semantic object recognition. Busy scenes, shadows touching the subject, hair/fur against a similar background, and object colors repeated around the image edge can still produce poor masks.
- A mirrored side view imposes bilateral symmetry. It cannot reproduce genuine left/right asymmetry that is not photographed.
- A visual hull cannot recover concavities hidden from every silhouette, and four views cannot restore details not visible in those views.
- Surface smoothing softens voxel edges but does not create new geometric detail or texture. Vertex colors are approximate; UV maps and texture atlases are not implemented.
- Output scale is normalized, not metric. This remains a coarse preview mesh and is not guaranteed manifold or production-ready.

## Run the app

### GitHub Pages

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
2. Set **Settings → Actions → General → Workflow permissions** to **Read and write permissions**.
3. Confirm **Unflatten CI and Deploy** is enabled in the Actions tab.
4. Open the Pages URL after a successful workflow deployment.

No build command or package installation is required. The active workflow assembles `index.html`, `styles.css`, and `src/` into the Pages artifact.

### Optional local preview

Serve the repository root using any static HTTP server. Do not open `index.html` using a `file://` URL because browser module loading is restricted. No npm dependencies or build tool are required for the application itself.

## Mobile ZIP upload workflow

1. Create a ZIP with repository-relative paths inside it (no wrapper folder).
2. Use a URL-safe name without spaces, such as `v0.3.0-directional-views-and-better-masks.zip`.
3. Upload the ZIP directly to `/uploads/` on `main` and commit it.
4. The workflow validates and extracts direct-child `uploads/*.zip` archives into the repository root, removes processed ZIPs, regenerates `FILE_INDEX.md`, audits, commits, and deploys.
5. Review the Actions run before assuming the update is live.

The optional `UNFLATTEN_PAT` repository secret is needed only when an uploaded package changes files under `.github/workflows/` and the default token cannot update workflow files. Never put credentials in an archive.

## Privacy and dependencies

- Photos are processed in-browser and never sent to a reconstruction server.
- There is no account system, paid inference, analytics requirement, API key, or backend.
- Three.js is loaded as a pinned static ESM dependency from jsDelivr for viewport rendering and geometry export. The viewer needs network access to load Three.js; Three.js is not the reconstruction engine.

## Project structure

| Path | Responsibility |
|---|---|
| `index.html`, `styles.css` | Static app entry and responsive styling |
| `src/ui/` | Photo selection, direction assignment, progress, viewer, exports |
| `src/core/` | Directional silhouette carving and surface meshing |
| `src/utils/` | Background segmentation, cleanup, photo/direction helpers, mesh exporters |
| `docs/reconstruction-pipeline.md` | Reconstruction method, assumptions, and limitations |
| `tests/` | Syntax, path, module, segmentation, reconstruction, and photo-slot tests |
| `.github/workflows/` | ZIP extraction, audit, commit, and Pages deployment |
| `uploads/` | Direct-child ZIP dropzone |

## Run the audit

- `node tests/audit.js` validates required files, HTML/CSS references, JS syntax, imports, module exports, tests, and `FILE_INDEX.md`.
- `node tests/audit.js --update-file-index` regenerates the raw URL index before auditing. The workflow runs this command after ZIP extraction.
