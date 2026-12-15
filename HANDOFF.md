# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Application baseline:** v0.4.8 · **Current capability:** eight-angle visual-hull reconstruction, all-pairs camera-pose diagnostics, Gaussian-filtered marching-tetrahedra surface extraction, topology-checked export mesh clustering, compact OBJ serialization, native streamed gzip OBJ and compact GLB archives, full-precision GLB fallback, compact KHR_mesh_quantization GLB export using normalized 16-bit attributes, robust retention of narrow isosurface sliver triangles, and versioned static-module URLs for release cache invalidation. Dense depth fusion and anatomical reconstruction are not yet active.
> **Repository:** `n0nam3-bot/Unflatten` · **Branch:** `main` · **Deployment:** GitHub Pages.

## Required reading order

Before changing code, read this file, `README.md`, `ROADMAP.md`, `FILE_INDEX.md`, `docs/reconstruction-pipeline.md`, `.github/workflows/deploy-and-audit.yml`, and `tests/audit.js`. Then inspect the latest `main` commit/tree and read source modules plus callers. The live repository is the source of truth; do not rely on old chat snapshots.

## Architecture invariants

- Reconstruction is free and local in the visitor's browser. Never introduce a hosted image upload, AI generation service, paid inference, API key, required account, or backend.
- Preserve GitHub Pages compatibility: native HTML/CSS/JavaScript ES modules, no bundler or required local install.
- Three.js handles the viewport and geometry export, not the reconstruction algorithm. It is loaded as a pinned ESM dependency from jsDelivr.
- Photos remain in memory in the browser and are never transmitted or persisted by the reconstruction pipeline.
- Preserve responsive mobile controls, accessible progress/errors, and device-aware CPU/memory use. The maintainer-owned `/temp/` evidence folder is excluded from the source index and app audit; do not ship its screenshots as app assets.
- Eight view roles map to fixed azimuths: Front 0°, Front-right 45°, Right 90°, Back-right 135°, Back 180°, Back-left 225°, Left 270°, Front-left 315°. Infer direction from filename tokens, then let users verify or change the slot.
- A usable directional set requires Front, Back, and at least one additional side or diagonal view. If an entire side of the turntable has no real photo, mirror the closest available view and its edited mask/color buffer. This assumes bilateral symmetry.
- Background extraction must remain edge-connected. Sample the actual source-photo rectangle, not transparent square-canvas margins. Every flood step must satisfy both edge-palette proximity and local color continuity; never globally erase every pixel whose color resembles the backdrop. Preserve enclosed pale hair, skin, highlights, and clothing when they are not edge-connected.
- The optional per-photo transparent mask preview and Remove background / Keep subject brush are refinements, not required steps. Automatic removal is the normal workflow. Keep the hidden threshold field at its fixed automatic default (26) unless the segmentation design changes.
- Once a user edits a mask, pass those edits into reconstruction without silently regenerating or discarding them, including when the viewport changes quality presets.
- Register projected coordinates to each mask's tight foreground bounds. Keep cardinal projection scale at 1/2; do not reintroduce the older sqrt(8) divisor.
- Estimate world width from front/back silhouette aspect ratios and depth from side silhouette aspect ratios. Keep X/Y/Z scales independent.
- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. Multi-view vertex colors are blended from positive-facing camera samples in linear light, with the existing front/back fallback for vertical faces.
- If no camera direction points vertically at a top/bottom face, use the nearest real front/back photograph rather than a generic grey fill.
- The 96³ mobile / 128³ desktop volume and 480 / 512 processing-mask presets are bounded performance settings. Do not increase mobile memory use without testing.
- The v0.4.2–v0.4.5 surface uses a mildly Gaussian-filtered occupancy field and marching tetrahedra. Keep tiny nonzero-area triangles: culling them can open seams at narrow silhouette gaps. Reject only float-precision zero-area faces and verify boundary / non-manifold edge counts. This still does not infer anatomy, hidden concavities, facial depth, hair strands, or separated limbs that are absent from silhouettes.
- Camera matching uses foreground-masked FAST-9/BRIEF features, adaptive mutual descriptor checks, normalized eight-point RANSAC, Sampson error, and essential-matrix decomposition. Every unordered photo pair is checked, not only adjacent angles. Reliable relative poses are reconciled with robust rotation averaging and arbitrary-scale translation-direction graph optimization.
- The pose graph is a diagnostic and consistency layer only; it does not yet provide metric camera scale, optimize 3D landmarks, create dense depth maps, or modify the visual-hull surface. Always retain the silhouette fallback when feature overlap or camera confidence is weak.
- OBJ and GLB must represent the same optimized in-memory geometry shown in the viewer.
- Before display/export, attempt conservative spatial vertex clustering. Accept a candidate only when boundary edges, non-manifold edges, and degenerate triangles remain zero; otherwise keep the original mesh. Averaged cluster colors remain source sRGB.
- OBJ serialization uses compact 3-decimal positions, 3-decimal sRGB colors, one-based indexed faces, and chunked Blob parts. Prioritize the `.obj.gz` and compact `.glb.gz` GitHub archive actions; each must be enabled only when Compression Streams APIs exist. Version static CSS and app/module URLs with the release number (`?v=x.y.z`) to prevent stale GitHub Pages code from leaving new controls disabled. Both archives use native `CompressionStream("gzip")`; decompression restores the exact source archive bytes. The compact GLB serializer uses the required `KHR_mesh_quantization` extension: normalized signed 16-bit positions/normals and normalized unsigned 16-bit linear colors, with node translation/scale restoring the source bounds. Its positions are quantized within half-extent/32767 and colors within half a 16-bit linear step. Keep the full-precision GLB and raw OBJ available for compatibility. Never promise a fixed byte size for arbitrary models.

## Repository map

- `index.html`, `styles.css` — static app entry and responsive styling.
- `src/ui/app.js` — photo slots, per-photo direction assignment/removal, reconstruction orchestration, viewer and exports.
- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull carving, Gaussian isosurface extraction, projected vertex color, and topology diagnostics.
- `src/core/camera-geometry.js` — FAST/BRIEF features, adaptive all-pairs matching, epipolar verification, relative camera poses, and pose-graph refinement.
- `src/utils/image-processing.js` — edge-aware background segmentation, foreground bounds, mask cleanup, and prepared-view mirroring.
- `src/utils/photo-collection.js` — pure photo/direction helpers and deterministic rules.
- `src/utils/mesh-exporters.js` — topology-checked export-mesh reduction, compact/chunked plain OBJ serialization, streamed gzip OBJ/GLB archives, GLB serialization, and color-space boundary.
- `docs/reconstruction-pipeline.md` — technical algorithm and assumptions.
- `tests/` — deterministic unit/integration tests and repository audit.
- `uploads/` — ZIP dropzone.

## ZIP-only delivery protocol

The maintainer uses GitHub Mobile/Web rather than a local code editor or terminal. Deliver one ZIP containing only changed/new files, with exact repo-relative paths and no enclosing folder. Use a URL-safe versioned filename such as `v0.4.8-compact-quantized-glb.zip`. The user uploads it directly to `/uploads/` on `main`; the active workflow extracts it into the repository root, regenerates `FILE_INDEX.md`, audits, commits, and deploys.

Never ask the user to paste source code or manually edit files. Do not change the deployment workflow unless necessary. List obsolete files only when an obsolete path actually exists.

## Required close-out

Before packaging, compare the latest `main` commit/tree, inspect current source and callers, update roadmap/user documentation when behavior changes, run `node tests/audit.js --update-file-index` and `node tests/audit.js` (or clearly document any inability to run the full audit), inspect ZIP paths, and provide a verified downloadable ZIP. Report changed files, test results, API/AI/token usage, configuration changes, and obsolete files.
