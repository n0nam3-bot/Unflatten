# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable visual-hull mesh from directional photographs locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current capability:** v0.3.2 fixes portrait-photo background sampling (transparent square-canvas margins were previously mistaken for the image border), auto-assigns direction words in filenames, rejects failed full-frame masks, and retains editable masks plus dimensional visual-hull reconstruction. It remains an approximation, not general photogrammetry.

## What it currently does

- Accepts up to four photos of one stationary object. Photos may be added across separate picker selections.
- Assigns photos to explicit **Front**, **Right side**, **Back**, and **Left side** directions. Direction words in filenames (front/back/left/right) are detected automatically; unknown filenames use the next open slot. Always verify the direction dropdowns before reconstruction.
- Allows each photo to be removed individually without clearing the remaining photos.
- Requires Front, Back, and at least one side view. When only one side photo is supplied, its silhouette is horizontally mirrored and used as the missing opposite-side constraint.
- Removes backgrounds using a multi-color palette sampled from the actual source-photo rectangle plus border-connected color-continuity growth. Transparent letterboxing around portrait images is ignored; high-coverage masks are rejected rather than generating a solid box.
- Provides a per-photo mask preview. Paint with **Remove background** to erase leftovers or **Keep subject** to restore clipped details; edits are retained and used directly during reconstruction.
- Removes small detached foreground noise and fills only tiny enclosed mask holes.
- Registers each silhouette to its detected foreground bounds instead of sampling against the padded square canvas. This fixes the previous projection shrink and keeps the four directions aligned around the subject.
- Builds a true occupied 3D visual-hull volume with independently estimated front width, height, and side depth; the model is no longer forced into a unit cube.
- Uses a 72³ volume on narrow/mobile screens and 88³ on desktop, applies volume-preserving Taubin surface smoothing, and samples photo color only from a view that faces each surface.
- Previews the result in an interactive Three.js viewport and exports the same solid in-memory mesh as `.obj` or binary `.glb`.
- Processes photos in the browser; reference images are never uploaded.

## Photo setup

Choose four consistent views when possible. The direction names refer to the subject: Front is the character's front, Back is its back, and Left / Right are its corresponding side profiles. The app reads direction words from filenames first, so `front facing.jpg`, `right facing.jpg`, `back facing.jpg`, and `left facing.jpg` are assigned to the matching slots even when the file picker returns them in a different order. Unknown filenames use the next open slot. Confirm the dropdowns before reconstructing.

Use Front + Back + either Left or Right at minimum. The missing opposite side is mirrored automatically. That is a symmetry assumption, not a recovered photograph; asymmetrical details on the missing side will be mirrored too. Supplying both side photos is strongly preferred. Select **Edit mask** beside each photo and use the two brush modes to correct the cutout before reconstructing.

Keep the subject at a similar scale, centered in the frame, upright, and at a similar camera height. A plain background with a strong color contrast gives the most reliable silhouette. Use the Background tolerance slider to tune removal; increasing it treats a wider range of colors near the sampled edge palette as background.

## Current limitations

- The app does not estimate camera pose, elevation, focal length, or perspective. It uses the explicit direction slot and assumes approximately orthographic, consistently framed views.
- Automatic background removal remains color-based, not semantic object recognition. The manual mask brush is the correction path for busy scenes, shadows touching the subject, hair/fur against similar backgrounds, and colors repeated around the image edge.
- A mirrored side view imposes bilateral symmetry. It cannot reproduce genuine left/right asymmetry that is not photographed.
- A visual hull cannot recover concavities hidden from every silhouette, and four views cannot restore details not visible in those views.
- The dimensions come from the foreground bounding-box ratios of the front/back and side silhouettes. They are an envelope estimate, not camera-calibrated physical measurements.
- The visual hull cannot create concavities, limbs, or other features missing from all supplied silhouettes. Surface smoothing softens voxel edges but does not invent observed detail; UV maps and texture atlases are not implemented.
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
2. Use a URL-safe name without spaces, such as `v0.3.2-mask-editor-and-dimensional-mesh.zip`.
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
