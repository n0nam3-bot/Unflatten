# Unflatten roadmap

This document records implementation status. Move an item to **Completed** only after its implementation is present, deterministic tests pass, and the behavior has been verified.

**Current application baseline:** `v0.3.3` — directional four-view visual hull, edge-connected background extraction that preserves enclosed same-color subject details, optional mask refinement, mirrored missing-side silhouette, subject-bound view registration, non-cubic character envelope, facing-view color projection, Taubin-smoothed surface mesh, Three.js preview, OBJ/GLB export. Camera calibration is still not implemented.

## Completed — v0.1.x foundation

- [x] Static GitHub Pages app using native JavaScript ES modules.
- [x] Browser-side multi-photo loading and local image processing.
- [x] Deterministic silhouette visual-hull carving and mesh export.
- [x] Three.js orbit/zoom preview with touch controls.
- [x] ZIP dropzone workflow, safe archive-path checks, audit, commit, and Pages deployment.
- [x] Repository handoff, README, roadmap, file index, and pipeline specification.

## Completed — v0.2.x reliable photo handling

- [x] Incremental photo selection, duplicate handling, and individual photo removal.
- [x] Per-photo camera azimuth values passed through carving and color projection.
- [x] Conservative detached-component cleanup and small-hole filling with deterministic tests.
- [x] Repository audit for JS syntax, relative imports, exports, and file-index freshness.

## In progress — v0.3.3: directional silhouettes and better geometry

- [x] Replace implicit selection-order angles with named Front / Right / Back / Left direction slots.
- [x] Preserve each photo's direction, infer Front / Back / Left / Right from explicit filename tokens, and support removing any one photo without resetting the rest.
- [x] Require Front, Back, and at least one side profile before reconstruction.
- [x] Mirror the available side silhouette when its opposite side photo is missing.
- [x] Sample the multi-color background palette and seed border-connected color-continuity expansion from the real source-photo rectangle, not transparent square-canvas edges.
- [x] Remove opaque pixels only when edge-connected flood growth reaches them, preserving enclosed character details that share backdrop colors.
- [x] Reject near-full-photo foreground masks to prevent failed segmentation from becoming a solid rectangular reconstruction.
- [x] Add an inspectable per-image mask preview and optional Remove background / Keep subject brush correction; automatic masks remain the normal workflow.
- [x] Reuse edited masks during reconstruction and mirror both mask and color buffer for the missing side.
- [x] Register all views to their subject bounds and correct the cardinal projection mapping.
- [x] Estimate independent front width, height, and side depth from silhouette aspect ratios rather than forcing a unit cube.
- [x] Add face-facing photo color projection and volume-preserving Taubin smoothing.
- [x] Increase mask and voxel resolution within bounded browser memory limits.
- [x] Add deterministic tests for direction mapping, missing-side mirroring, mask bounds, edited-mask reuse, non-cubic dimensions, and reconstruction geometry.
- [ ] Add an adjustable reconstruction resolution control with mobile memory limits exposed in the UI.
- [ ] Add mesh diagnostics for boundary edges, non-manifold edges, degenerate faces, and normal orientation.
- [ ] Add cancelable reconstruction and progress reporting between image, carving, and meshing work.
- [ ] Add OBJ/GLB round-trip and geometry fixture checks.

## Upcoming — v0.4.0: feature matching and camera geometry

- [ ] Local feature detection and descriptor matching across image pairs.
- [ ] Robust correspondence filtering and epipolar constraints.
- [ ] Camera intrinsics initialization and relative pose estimation.
- [ ] Camera graph consistency checks and bundle-adjustment refinement.
- [ ] Camera-pose diagnostics and confidence reporting.

## Upcoming — v0.5.0: depth fusion and surface reconstruction

- [ ] Multi-view depth estimation, confidence handling, occlusion checks, and filtering.
- [ ] Depth-map fusion into a consistent object-space representation.
- [ ] Marching Cubes or dual contouring surface extraction.
- [ ] Surface cleanup, mesh decimation, and scale calibration support.

## Upcoming — v0.6.0: textures and richer asset support

- [ ] Camera-aware photo projection and color blending.
- [ ] UV unwrapping and texture atlas generation.
- [ ] Texture export in GLB and OBJ/MTL workflows.
- [ ] Point-cloud import/export and mesh interchange improvements.

## Scope guardrails

- A visual hull is not a photogrammetry solution and cannot infer unseen concavities.
- A mirrored view assumes bilateral symmetry; it cannot reveal asymmetrical unseen geometry.
- Background removal is color-based, not semantic segmentation; difficult backgrounds may still need optional user mask correction.
- Surface smoothing reduces voxel stair-stepping but does not add real observed detail.
- Vertex colors are not UV textures. A successful export is not proof of manifold topology.
- Photos must remain local, and mobile memory/performance constraints remain first-class requirements.
