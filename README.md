# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional visual-hull mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current capability:** v0.3.4 improves automatic edge-aware background removal, corrects sRGB-to-linear color handling for the viewer and GLB, fills top/bottom surface colors from the nearest real view, and increases the bounded reconstruction grid to 96³ on mobile and 128³ on desktop. The geometry is still a visual-hull approximation, not semantic person recognition or full photogrammetry.

## What it currently does

- Accepts up to four photos of one stationary object. Photos may be added across separate picker selections.
- Assigns photos to explicit **Front**, **Right side**, **Back**, and **Left side** directions. Direction words in filenames (front/back/left/right) are detected automatically.
- Allows each photo to be removed individually without clearing the remaining photos.
- Requires Front, Back, and at least one side view. When only one side profile is supplied, its silhouette is mirrored and used as the missing opposite-side constraint.
- Removes edge-connected backgrounds automatically. The flood follows sampled edge colors and local color continuity; a nearby pale subject pixel is not removed solely because its color resembles the backdrop.
- Provides an optional per-photo mask preview and touch-up brush for exceptional edge cases. Normal reconstruction does not require changing a tolerance slider or painting a mask.
- Removes small detached foreground noise and fills only tiny enclosed mask holes.
- Registers each silhouette to its detected foreground bounds and estimates independent front width, height, and side depth.
- Builds a higher-detail occupied visual hull using a 96³ mobile or 128³ desktop grid, subject to browser memory limits.
- Converts sampled sRGB image colors to linear-light values at the Three.js / GLB boundary, preserves sRGB values for OBJ vertex colors, and avoids the old green-tinted high-exposure viewer lighting.
- Uses an interactive Three.js viewport and exports the same solid in-memory mesh as `.obj` or binary `.glb`.
- Processes photos in the browser; reference images are never uploaded.

## Photo setup

Choose four consistent views when possible. The direction names refer to the subject: Front is the character's front, Back is its back, and Left / Right are its corresponding side profiles. Direction words in filenames are assigned automatically; confirm the direction dropdowns before reconstructing.

Use Front + Back + either Left or Right at minimum. The missing opposite side is mirrored automatically. That is a symmetry assumption, not a recovered photograph; asymmetrical details on the missing side will be mirrored too. Supplying both side photos is strongly preferred.

Keep the subject at a similar scale, centered in the frame, upright, and at a similar camera height. A plain, evenly lit background with a visible outline around the subject gives the most reliable result. **Background removal runs automatically.** Use **Refine** only when a specific boundary still needs a small correction.

## Current limitations

- The app does not estimate arbitrary camera pose, elevation, focal length, lens distortion, or perspective. It uses explicit direction slots and assumes approximately orthographic, consistently framed views.
- Automatic segmentation is edge-aware color processing, not semantic recognition or fine hair matting. A subject that touches the image edge or blends continuously into the backdrop may still be ambiguous.
- Four silhouettes constrain an outer envelope. They cannot infer anatomical joints, fingers, muscle contours, clothing folds, or hidden concavities that are not visible in the supplied images.
- A mirrored side view imposes bilateral symmetry. It cannot reproduce genuine left/right asymmetry that is not photographed.
- Surface smoothing reduces voxel stair-stepping but does not invent observed geometry. Higher resolution improves sampling; it does not replace additional views or depth information.
- Vertex colors are not UV textures. Color detail is limited by the geometry and source-photo resolution. UV unwrap, texture atlases, and full texture projection are not implemented.
- Output scale is normalized, not metric. Mesh manifoldness and production-ready topology are not guaranteed.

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
2. Use a URL-safe name without spaces, such as `v0.3.4-auto-mask-color-fidelity.zip`.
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
| `tests/` | Syntax, path, module, segmentation, reconstruction, and quality tests |
| `.github/workflows/` | ZIP extraction, audit, commit, and Pages deployment |
| `uploads/` | Direct-child ZIP dropzone |

## Run the audit

- `node tests/audit.js` validates required files, HTML/CSS references, JS syntax, imports, exports, tests, and `FILE_INDEX.md`.
- `node tests/audit.js --update-file-index` regenerates the raw URL index before auditing.
