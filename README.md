# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current baseline: v0.6.0.** Pairwise feature matches are treated as candidates, not proof. A depth landmark must be linked into a non-conflicting track observed in at least three genuine views, fit one shared orthographic 3D point within a bounded reprojection error, agree with all supplied silhouettes, and remain consistent with coarse local appearance/height regions. Only then can it support a bounded, pair-local depth patch. Cardinal and genuine diagonal directions are supported; mirrored views do not count as independent observations. This is a stricter correspondence stage, not semantic anatomy or a complete continuous surface reconstruction. Visual improvement on the maintained character is not yet verified.

## What it currently does

- Accepts up to eight photos of one stationary subject, added over multiple picker selections.
- Supports Front, Front-right, Right, Back-right, Back, Back-left, Left, and Front-left at 45° increments. Direction words in filenames are detected automatically; users can verify or change the slot.
- Allows individual photo removal, preserves existing selections, and ignores later byte-identical copies instead of treating them as new camera directions.
- Requires Front, Back, and at least one side or diagonal view. An absent half-turntable side can be mirrored as a symmetry assumption, but mirrored views are never independent depth evidence.
- Removes edge-connected backgrounds automatically, cleans detached mask noise, and provides optional per-photo mask refinement.
- Registers silhouettes in a shared height-normalized coordinate system and estimates independent width, height, and depth.
- Detects foreground-only FAST/BRIEF features and builds robust camera-pose diagnostics. The perspective camera graph remains diagnostic; its arbitrary translation scale does not drive production carving.
- Uses v0.5.9 multi-view landmark tracks for production orthographic depth support. Appearance is a local CIELab image cue, not an anatomical classifier. A track must be observed in at least three real views and pass global orthographic reprojection, vertical consistency, and all-view silhouette checks. Local Delaunay patches remain constrained to one exact camera pair, one coarse appearance/height region, and the source foreground mask.
- Adds **part-aware region correspondence**: edge-bounded CIELab components are segmented in each genuine view, landmark features are balanced across those components, and a shared region identity is accepted only when at least two independent 3D point tracks connect it across three or more views. Local depth triangles are constrained to those shared region groups; uncertain regions retain the existing conservative fallback. This remains deterministic image segmentation, not semantic AI or anatomical naming.
- Retires the previous viewport-only side-wrap overlay; it was not part of the exported geometry and did not improve reconstruction.
- Requires at least two independent depth maps to agree before carving behind a measured surface. If evidence is weak, more than 45% of silhouette occupancy would be removed, or the extracted mesh is not watertight, the silhouette hull is restored.
- Keeps the unsuccessful v0.5.5 global ellipse and v0.5.6 head-only superellipse experiments disabled. Their synthetic results did not translate into acceptable proportions on the maintained character.
- Converts the occupied volume to a smoothed triangle surface with marching tetrahedra and reports topology diagnostics. Smoothing reduces voxel stair-stepping; it does not create unobserved geometry.
- Uses strongest-facing photo samples for vertex color, rejects conflicting colors, and preserves source sRGB for OBJ while converting at the Three.js/GLB boundary.
- Exports OBJ, compressed OBJ, full-precision GLB, compact GLB, and compact GLB gzip archives. The compact GLB uses `KHR_mesh_quantization`; gzip archives must be decompressed before import into software that does not accept gzip-wrapped models.
- Processes photos in the browser; source images are never sent to a reconstruction server.

## Photo setup

Keep the subject upright and similarly framed across the views. Provide as many genuine distinct directions as possible, especially diagonals between the cardinal views. Do not copy a side profile into a diagonal slot; a copied file does not provide another camera direction. Exact byte-identical copies are ignored automatically.

The current production geometry assumes a known-angle, near-orthographic turntable. Independently illustrated or generatively created views may have inconsistent perspective, pose, scale, or details. When correspondence evidence is weak or contradictory, v0.5.9 prefers to withhold depth rather than accept a two-view match that can create a misleading surface.

Manual colored comparison marks stored in `/temp/results/` are maintainer evidence only. Their strokes are not loaded by the application. The running app processes the original selected photos using local image appearance and geometric consistency; it does not learn semantic part labels from those marked files.

## Current limitations

- v0.5.9 fits landmark positions under the assigned orthographic angles; it is not camera-pose bundle adjustment and does not estimate perspective, camera elevation, or metric scale.
- Part-region identities are based on edge-bounded image components linked by consistent 3D landmarks. They are not human-readable labels such as eye, nose, hair, hand, or sleeve, and cannot infer hidden anatomy without image evidence.
- Local triangulated depth patches are sparse. They do not form a globally regularized, continuous surface and cannot recover hidden concavities, complete facial depth, hair strands, fingers, or folds absent from the source views.
- Silhouette intersection can still produce a slab-like or one-sided-looking model when the source views do not provide consistent depth evidence. A watertight mesh is not proof of a visually correct model.
- Automatic background extraction is edge-aware color processing, not semantic segmentation or fine hair matting. Touching or low-contrast subject boundaries can remain ambiguous.
- A mirrored view imposes bilateral symmetry and cannot reveal unphotographed asymmetry.
- Vertex colors are not UV textures. UV unwrapping, texture atlases, and full texture projection are not implemented.
- Export reduction is conservative spatial clustering, not a full quadric-error decimator. Some models may receive little reduction to preserve topology.
- Mobile CPU and memory use remain constrained by the 96³ mobile / 128³ desktop volume and 480 / 512 mask presets.

The v0.6.0 part-region stage changes which evidence can contribute to local depth geometry; it is not yet a verified complete character reconstruction. A fresh browser result must be reviewed at front, diagonal, side, and rear rotations before describing the maintained character output as improved. Synthetic tests verify the new matching rules, not the visual anatomy of a specific character.

## GitHub Pages

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
2. Set **Settings → Actions → General → Workflow permissions** to **Read and write permissions**.
3. Enable **Unflatten CI and Deploy** in the Actions tab.
4. Open the Pages URL after a successful workflow deployment.

The active workflow has four dependent stages: Upload → Audit → Make Pages → Deploy Pages. The Upload stage validates and extracts direct-child ZIPs from `/uploads/`. Audit regenerates the raw URL index and runs the complete test suite before committing and cleaning up the ZIPs. Make Pages assembles the static site, then Deploy Pages publishes its `github-pages` artifact. If Upload or Audit fails, the original ZIP remains on `main`. If Pages packaging/deployment fails after the audit commit, use the primary workflow's `workflow_dispatch` retry rather than re-uploading the same ZIP.

## ZIP-only source updates

Create one ZIP with only new or changed files at the archive root using exact repository-relative paths, without a wrapper folder. Use a URL-safe versioned name such as `v0.5.9-global-track-consensus.zip`, then upload it directly to `/uploads/` on `main`. Do not include `/temp/` evidence, credentials, or local-only test harnesses.

## Privacy and dependencies

- Photos are processed in-browser and never sent to a reconstruction service.
- There is no account system, paid inference, API key, analytics requirement, or backend.
- Three.js is loaded as a pinned static ESM dependency for viewport rendering and geometry export, not reconstruction.
- No package installation or build step is required for the Pages app.
