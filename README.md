# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional visual-hull mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current capability:** v0.5.5 constructs height-varying elliptical X/Z cross-sections from the actual front/back width runs and right/left depth runs. The front-facing and side-profile contours become orthogonal boundaries of one continuous surface; they are not combined by a tiny pixel-scale corner filter. Only a central run shared around the registered body axis is reshaped. Rows with separated runs, such as the legs, retain the exact silhouette hull so gaps are not filled. Diagonal silhouettes remain hard constraints. v0.5.3 also corrects cross-view orthographic scale by expressing front width and side depth in one height-normalized coordinate frame, registers each view to a robust torso centerline, and requires two independent depth maps to agree before carving a voxel. It retains sparse, known-angle orthographic turntable landmark triangulation for genuine Front/Right/Back/Left views, bounded local depth patches, and conservative depth carving, alongside exact duplicate-photo exclusion, all-pairs FAST/BRIEF matching and pose-graph diagnostics, Gaussian-filtered marching-tetrahedra surface extraction with sliver-triangle retention to prevent open seams, topology-checked mesh reduction shared by the viewport and exports, conflict-aware vertex-color projection, negative-space channel protection, and versioned asset URLs. OBJ and full-precision GLB remain available for direct import. A compact GLB option uses the required `KHR_mesh_quantization` extension with 16-bit positions, normals, and linear colors; its `.glb.gz` archive is smaller still. OBJ remains available as readable text or a lossless streamed gzip archive (`.obj.gz`). The result remains a hybrid visual hull with locally supported orthographic depth constraints, not semantic person recognition or full photogrammetry.

## What it currently does

- Accepts up to eight photos of one stationary object. Photos may be added across separate picker selections.
- Assigns photos to eight explicit directions at 45° increments: **Front**, **Front-right**, **Right**, **Back-right**, **Back**, **Back-left**, **Left**, and **Front-left**. Direction words in filenames are detected automatically.
- Allows each photo to be removed individually without clearing the remaining photos. Byte-identical image copies are detected even when renamed; later copies are visibly marked and excluded from reconstruction so they cannot masquerade as new camera angles.
- Requires Front, Back, and at least one additional side or diagonal view. Missing opposite-side coverage is mirrored only when no real photo exists in that half of the turntable.
- Removes edge-connected backgrounds automatically. The flood follows sampled edge colors and local color continuity; a nearby pale subject pixel is not removed solely because its color resembles the backdrop.
- Provides an optional per-photo mask preview and touch-up brush for exceptional edge cases. Normal reconstruction does not require changing a tolerance slider or painting a mask.
- Removes small detached foreground noise and fills only tiny enclosed mask holes.
- Registers each silhouette using a robust mid-body centerline and a shared height-based orthographic scale, then estimates independent front width, height, and side depth.
- Builds height-varying elliptical cross-sections from the central foreground run in each cardinal view. Front/back runs define the X radius; right/left runs define the Z radius. These two measured contours become the boundaries of one continuous cross-section, which joins the front face and side-profile surface instead of retaining two orthogonal slabs. Rows without a central run (including separated legs) stay on the exact silhouette hull; diagonal views remain hard constraints. The viewer reports the actual occupied voxel count reshaped, and explicitly reports fallback when no geometry changed.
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
- Even eight distinct silhouettes constrain only an outer envelope. v0.4.15 excludes byte-identical image copies so they cannot create false diagonal constraints; re-encoded or resized near-duplicates are not yet detected. v0.4.14 protects narrow gaps only when they persist across neighboring scan lines. The v0.5.5 elliptical cross-section stage uses central front/back width intervals and side-view depth intervals to build one height-varying cross-section; separated leg rows fall back to the exact hull, and the method is a geometric continuity prior rather than semantic face fitting. The v0.5.3 orthographic stage uses one shared front/side physical scale and mid-body centerline registration; two independent depth maps must agree before a voxel is removed, and two silhouettes must agree before a narrow gap becomes a through-volume air channel. Sparse same-height landmark patches remain localized (6 validated matches per pair, 24 total across multiple pairs). Four independent drawings may still have little reliable overlap, so many flat, repeated, inconsistent, or non-rigid regions remain silhouette-only. It still cannot reliably infer anatomical joints, fingers, facial anatomy, separate arm surfaces, individual hair strands, clothing folds, or hidden concavities that are not supported by the supplied views.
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
