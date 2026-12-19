# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current baseline: v0.6.5.** The production mesh now receives a conservative observed-depth surface-projection pass after isosurface extraction. It moves only already-existing, front-facing and camera-visible vertices toward nearby validated depth-map measurements, along their existing normals. Per-vertex movement is capped at one source voxel; unsupported or occluded vertices remain unchanged, and only locally unsafe vertex corrections are rejected when they would flip or collapse a triangle. The full update is rolled back if a valid surface cannot be preserved. The first-visible free-space carving rule, two-map vote, 45% occupancy cap, and watertight fallback remain intact. This improves local surface placement but does not fill unsupported regions or infer hidden anatomy. The result is not yet a learned image-to-3D output or verified gaming/sculpting-grade asset; maintained-character visual validation remains pending.

## What it currently does

- Accepts up to eight photos of one stationary subject, added over multiple picker selections.
- Supports Front, Front-right, Right, Back-right, Back, Back-left, Left, and Front-left at 45° increments. Direction words in filenames are detected automatically; users can verify or change the slot.
- Allows individual photo removal, preserves existing selections, and ignores later byte-identical copies instead of treating them as new camera directions.
- Requires Front, Back, and at least one side or diagonal view. An absent half-turntable side can be mirrored as a symmetry assumption, but mirrored views are never independent depth evidence.
- Removes edge-connected backgrounds automatically, cleans detached mask noise, and provides optional per-photo mask refinement.
- Registers silhouettes in a shared height-normalized coordinate system and estimates independent width, height, and depth.
- Detects foreground-only FAST/BRIEF features and builds robust camera-pose diagnostics. The perspective camera graph remains diagnostic; its arbitrary translation scale does not drive production carving.
- Uses globally fitted v0.5.9+ landmark tracks for shared 3D identity. Only 3+ genuine-view tracks can assign a shared part-region identity; each must pass reprojection, vertical consistency, appearance, and all-view silhouette checks.
- Adds **part-aware region correspondence**: edge-bounded CIELab components are segmented in each genuine view, landmark features are balanced across those components, and a shared region identity is accepted only when at least two independent 3D point tracks connect it across three or more views. Local depth triangles are constrained to those shared region groups; uncertain regions retain the existing conservative fallback. This remains deterministic image segmentation, not semantic AI or anatomical naming.
- Adds **occlusion-aware multi-view surface projection**: rasterizes the actual generated mesh into each source camera and only samples colors from surfaces visible in that camera. This prevents hidden rear/head-side surfaces from borrowing facial pixels through the foreground silhouette. The projection uses the same height-normalized horizontal scale as the voxel reconstructor; this is a visibility/color correction, not a claim that hidden geometry is solved.
- Adds **guarded pair-local depth**: candidate matches that cannot be assembled into a 3+ view track may contribute only when at least six mutual matches in the same two-view component pair form at least two bounded local triangles. Pair-only samples receive reduced confidence, remain keyed to their exact camera pair and source regions, and never create shared part identities. The independent-map vote, 45% carving cap, and watertight fallback remain mandatory.
- Adds **constrained turntable yaw bundle adjustment**: robustly fits persistent 3+ view tracks, then refines only small camera azimuth offsets against the shared 3D points. The first genuine view is anchored, corrections are capped at ±6°, and the system declines calibration when the provided angles are underconstrained (including cardinal-only captures). It does not estimate camera translation, elevation, focal length, or perspective.
- Adds **observed-depth surface projection**: after marching-tetrahedra extraction, supported depth-map measurements can nudge only already-existing front-facing mesh vertices along their surface normals. The vertex must be visible in that camera and close to the measured surface; movements are capped at one source voxel. Hidden/unsupported vertices are not pulled forward, faces are not invented between disconnected patches, and the full update is rolled back if any existing triangle would flip or collapse. This is local surface fitting, not a global TSDF or semantic shape prior.
- Corrects **depth-carving direction**: a photo depth map records the first visible surface, so only voxels in front of two independently supported surfaces are carved as free space. Voxels behind a sample remain solid interior or unknown volume. The existing two-map vote, 45% occupancy-loss cap, and watertight rollback remain mandatory; when any safety check fails, the original silhouette hull is restored.
- Keeps the unsuccessful v0.5.5 global ellipse and v0.5.6 head-only superellipse experiments disabled. Their synthetic results did not translate into acceptable proportions on the maintained character.
- Converts the occupied volume to a smoothed triangle surface with marching tetrahedra and reports topology diagnostics. Smoothing reduces voxel stair-stepping; it does not create unobserved geometry.
- Uses strongest-facing photo samples for vertex color, rejects conflicting colors, and preserves source sRGB for OBJ while converting at the Three.js/GLB boundary.
- Exports OBJ, compressed OBJ, full-precision GLB, compact GLB, and compact GLB gzip archives. The compact GLB uses `KHR_mesh_quantization`; gzip archives must be decompressed before import into software that does not accept gzip-wrapped models.
- Processes photos in the browser; source images are never sent to a reconstruction server.

## Photo setup

Keep the subject upright and similarly framed across the views. Provide as many genuine distinct directions as possible, especially diagonals between the cardinal views. Do not copy a side profile into a diagonal slot; a copied file does not provide another camera direction. Exact byte-identical copies are ignored automatically.

The current production geometry assumes a known-angle, near-orthographic turntable. Independently illustrated or generatively created views may have inconsistent perspective, pose, scale, or details. Pair-only depth is allowed only as a bounded local patch with independent region support; it is never promoted to a globally fitted 3D identity. Weak, contradictory, or spatially unsupported evidence is still rejected.

Manual colored comparison marks stored in `/temp/results/` are maintainer evidence only. Their strokes are not loaded by the application. The running app processes the original selected photos using local image appearance and geometric consistency; it does not learn semantic part labels from those marked files.

## Current limitations

- The orthographic pipeline does not estimate perspective, camera elevation, or metric scale. The perspective pose graph remains diagnostic and is not bundle adjustment driving the final mesh.
- Part-region identities are based on edge-bounded image components linked by consistent 3D landmarks. They are not human-readable labels such as eye, nose, hair, hand, or sleeve, and cannot infer hidden anatomy without image evidence.
- Local triangulated depth patches are sparse. They do not form a globally regularized, continuous surface and cannot recover hidden concavities, complete facial depth, hair strands, fingers, or folds absent from the source views.
- Silhouette intersection can still produce a slab-like or one-sided-looking model when the source views do not provide consistent depth evidence. A watertight mesh is not proof of a visually correct model.
- Automatic background extraction is edge-aware color processing, not semantic segmentation or fine hair matting. Touching or low-contrast subject boundaries can remain ambiguous.
- A mirrored view imposes bilateral symmetry and cannot reveal unphotographed asymmetry.
- Vertex colors are not UV textures. UV unwrapping, texture atlases, and full texture projection are not implemented.
- Export reduction is conservative spatial clustering, not a full quadric-error decimator. Some models may receive little reduction to preserve topology.
- Mobile CPU and memory use remain constrained by the 96³ mobile / 128³ desktop volume and 480 / 512 mask presets.

The v0.6.5 release adds bounded local vertex-to-depth fitting over the v0.6.4 free-space-corrected visual hull; it does not add a learned shape prior, global continuous surface completion, or full perspective camera recovery. The result is still a sparse depth-refined visual hull, not a verified complete character reconstruction or gaming-grade asset. A fresh browser result must be reviewed at front, diagonal, side, and rear rotations before describing the maintained character output as improved. Synthetic tests verify the new matching rules, not the visual anatomy of a specific character.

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
