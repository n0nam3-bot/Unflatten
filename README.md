# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional visual-hull mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current capability:** v0.5.6 keeps the established four-view silhouette/depth hull for the torso, shoulders, arms, skirt, and legs. It withdraws v0.5.5's global elliptical profile operation after the maintained character result showed severe bulbous-head and blocky-body distortion. A much narrower, conservative superellipse pass may shape only the upper head/face band from registered Front/Back width and Right/Left depth profiles. It cannot expand the hull, is limited to trimming at most 10% of raw silhouette volume, and falls back to the exact silhouette hull if the cap or topology check fails. The remaining body is not advertised as anatomically reconstructed. Shared height-normalized registration, sparse known-angle orthographic landmark patches, two-view depth agreement, exact duplicate-photo exclusion, negative-space protection, topology-checked surface extraction, conflict-aware color projection, and compact/compressed OBJ and GLB export remain in place. This is still a hybrid visual hull with local depth constraints, not semantic person recognition or complete photogrammetry.

## What it currently does

- Accepts up to eight photos of one stationary object. Photos may be added across separate picker selections.
- Assigns photos to eight explicit directions at 45° increments: **Front**, **Front-right**, **Right**, **Back-right**, **Back**, **Back-left**, **Left**, and **Front-left**. Direction words in filenames are detected automatically.
- Allows each photo to be removed individually without clearing the remaining photos. Byte-identical image copies are detected even when renamed; later copies are visibly marked and excluded from reconstruction so they cannot masquerade as new camera angles.
- Requires Front, Back, and at least one additional side or diagonal view. Missing opposite-side coverage is mirrored only when no real photo exists in that half of the turntable.
- Removes edge-connected backgrounds automatically. The flood follows sampled edge colors and local color continuity; a nearby pale subject pixel is not removed solely because its color resembles the backdrop.
- Provides an optional per-photo mask preview and touch-up brush for exceptional edge cases. Normal reconstruction does not require changing a tolerance slider or painting a mask.
- Removes small detached foreground noise and fills only tiny enclosed mask holes.
- Registers each silhouette using a robust mid-body centerline and a shared height-based orthographic scale, then estimates independent front width, height, and side depth.
- Applies a bounded superellipse cross-section only to the upper head/face band. The failed v0.5.5 global operation is withdrawn because it distorted the torso, shoulders, skirt, and limbs. v0.5.6 leaves those regions on the established silhouette/depth hull, limits head trimming to 10% of raw hull volume, and restores the unmodified hull if the limit or watertightness check fails. This is a cautious profile prior, not a claim that facial anatomy is solved.
- Accepts up to eight real views at 45° increments and builds a higher-detail occupied visual hull using a 96³ mobile or 128³ desktop grid, subject to browser memory limits. Additional 45° diagonal silhouettes are important: four cardinal views alone leave broad gaps in the shape constraints.
- Uses the strongest-facing valid photo sample as the color-consistency anchor and blends only other front-facing samples whose linear-RGB distance is at most 0.22; conflicting samples fall back to the dominant camera. This reduces contradictory color transfer but does not perform a geometric occlusion test.
- Converts sampled sRGB image colors to linear-light values at the Three.js / GLB boundary, preserves sRGB values for OBJ vertex colors, and avoids the old green-tinted high-exposure viewer lighting.
- Detects foreground-only FAST-9 features, creates oriented BRIEF descriptors, matches all unordered image pairs with an adaptive relaxed pass for sparse views, estimates fundamental matrices with normalized eight-point RANSAC, and estimates relative camera rotation / translation direction using a pinhole-camera prior and positive-depth selection. Reliable pair poses are reconciled through robust global rotation averaging and arbitrary-scale translation-direction graph refinement.
- Attempts orthographic turntable depth fusion using the known cardinal azimuths, registered silhouette bounds, and foreground-only oriented BRIEF landmarks. Correspondences must agree in normalized image height, pass mutual descriptor uniqueness, triangulate inside all supplied silhouettes, and contribute supported local depth maps in at least three genuine views. Depth maps carve only voxels behind observed surfaces. If evidence is sparse, more than 45% of the hull would be removed, or watertight topology is damaged, the untouched silhouette hull is restored. The prior pinhole/census stereo implementation remains as an isolated research utility, not the production path.
- Converts the occupied visual hull into a lightly Gaussian-filtered scalar field, then extracts an interpolated triangle surface with marching tetrahedra instead of flat exposed voxel quads. Before filtering, narrow background channels bounded by foreground in the supplied silhouettes are detected and protected below the isosurface threshold; this helps prevent visible gaps between arms, torso, legs, hair locks, or clothing layers from closing during smoothing. Wide/open exterior background is ignored. Reports boundary-edge, non-manifold-edge, degenerate-triangle, and protected-gap diagnostics and samples source-photo color using the resulting surface normals.
- Attempts conservative spatial vertex clustering before preview/export when the simplified indexed surface remains closed and manifold; positions and sRGB vertex colors are averaged per cluster. If no topology-safe reduction is found, the original mesh is retained.
- Exports the mesh shown in the viewport as `.obj`, `.obj.gz`, full-precision `.glb`, compact `.glb`, or compact `.glb.gz`. The compact GLB uses the required `KHR_mesh_quantization` extension with normalized 16-bit positions, normals, and linear vertex colors; it keeps every triangle and uses a node transform to restore the source bounds. This quantization is near-lossless, not byte-identical to the original float mesh. Full-precision GLB remains available for older importers. Gzip is then applied losslessly to the compact GLB; decompress `.glb.gz` before importing it into a 3D editor.
- Processes photos in the browser; reference images are never uploaded.

## Photo setup

Choose as many of the eight evenly spaced views as possible. The direction names refer to the subject; diagonal views are taken halfway between the cardinal directions. Direction words in filenames are assigned automatically; confirm the direction dropdowns before reconstructing. Do not copy a side photograph into a diagonal slot: an image copy cannot provide a new viewpoint. Exact byte-identical copies are now ignored automatically; genuine diagonal photographs are required for diagonal silhouette constraints.

Use Front + Back + at least one side or diagonal view at minimum. When one half of the turntable has no real view, a mirrored view is added as a symmetry assumption. For a noticeably tighter result, supply all eight angles (Front, Front-right, Right, Back-right, Back, Back-left, Left, Front-left). Four cardinal views alone cannot constrain every shape between those directions; the orthographic depth stage can add surface relief only where matching landmarks overlap across views.

Keep the subject at a similar scale, centered in the frame, upright, and at a similar camera height. A plain, evenly lit background with a visible outline around the subject gives the most reliable result. **Background removal runs automatically.** Use **Refine** only when a specific boundary still needs a small correction.

## Current limitations

- The app does not estimate precise intrinsics, camera elevation, lens distortion, or reliable perspective from every photo set. It reconciles pairwise camera poses with a robust pose graph, but translation scale remains arbitrary and landmark-based bundle adjustment is unfinished.
- Automatic segmentation is edge-aware color processing, not semantic recognition or fine hair matting. A subject that touches the image edge or blends continuously into the backdrop may still be ambiguous.
- Even eight distinct silhouettes constrain only an outer envelope. v0.4.15 excludes byte-identical image copies so they cannot create false diagonal constraints; re-encoded or resized near-duplicates are not yet detected. v0.4.14 protects narrow gaps only when they persist across neighboring scan lines. The v0.5.5 global elliptical cross-section stage is withdrawn: the maintained result was visibly distorted. v0.5.6 limits the experimental superellipse to the head/face band, leaves the rest of the body untouched by that pass, and restores the exact hull if more than 10% of volume would be trimmed. It remains a geometric prior, not semantic face fitting. The v0.5.3 orthographic stage uses one shared front/side physical scale and mid-body centerline registration; two independent depth maps must agree before a voxel is removed, and two silhouettes must agree before a narrow gap becomes a through-volume air channel. Sparse same-height landmark patches remain localized (6 validated matches per pair, 24 total across multiple pairs). Four independent drawings may still have little reliable overlap, so many flat, repeated, inconsistent, or non-rigid regions remain silhouette-only. It still cannot reliably infer anatomical joints, fingers, facial anatomy, separate arm surfaces, individual hair strands, clothing folds, or hidden concavities that are not supported by the supplied views.
- A mirrored side view imposes bilateral symmetry. It cannot reproduce genuine left/right asymmetry that is not photographed.
- Isosurface interpolation and mild Gaussian filtering reduce voxel stair-stepping but do not invent observed geometry. Higher resolution improves sampling; it does not replace additional views or depth information.
- Orthographic turntable depth changes the visual-hull mesh only when at least two cardinal-view pairs pass same-height landmark checks and at least three genuine views receive locally supported maps. It assumes the selected images are aligned orthographic views of the same unchanged object; it does not solve perspective, elevation, semantic anatomy, or complete dense depth. The older perspective-stereo experiment still uses approximate intrinsics and arbitrary translation scale but is no longer used to drive production carving.
- Vertex colors are not UV textures. Color detail is limited by the geometry and source-photo resolution. UV unwrap, texture atlases, and full texture projection are not implemented.
- Export simplification is conservative and topology-checked, but is not a full quadric-error decimator; some models may receive little or no reduction when clustering would open or damage the surface. Gzip archives reduce storage size without reducing geometry detail.
- `.glb.gz` is a gzip archive of the compact quantized GLB, not a normal GLB file. Decompress it before importing, and use full-precision `.glb` when an importer does not support `KHR_mesh_quantization`.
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
2. Use a URL-safe name without spaces, such as `v0.4.9-staged-pages-pipeline.zip`.
3. Upload the ZIP directly to `/uploads/` on `main` and commit it.
4. The workflow runs four gated stages: Upload extracts ZIPs and passes a repository snapshot; Audit regenerates the index, runs the full test suite, then commits and removes ZIPs only after a successful audit; Make Pages builds and uploads the static site artifact; Deploy Pages publishes that artifact. A failed stage blocks every later stage and leaves uncommitted ZIPs on main.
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
| `src/utils/` | Background segmentation, cleanup, photo/direction and duplicate-content helpers, optimized mesh exporters |
| `docs/reconstruction-pipeline.md` | Reconstruction method, assumptions, and limitations |
| `tests/` | Syntax, path, module, segmentation, reconstruction, and quality tests |
| `.github/workflows/` | ZIP extraction, audit, commit, and Pages deployment |
| `uploads/` | Direct-child ZIP dropzone |

## Run the audit

- `node tests/audit.js` validates required files, HTML/CSS references, JS syntax, imports, exports, tests, and `FILE_INDEX.md`.
- `node tests/audit.js --update-file-index` regenerates the raw URL index before auditing.
