# Unflatten roadmap

This document is the authoritative implementation roadmap. Checkboxes describe repository reality, not aspiration. Move an item to **Completed** only after its implementation is present, the audit passes, and the behavior has been verified.

**Current application baseline:** `v0.2.0` — responsive browser app, local silhouette-based visual-hull reconstruction, incremental multi-photo selection, per-view azimuth controls, Three.js preview, OBJ/GLB export. This remains a visual-hull prototype; configurable azimuths do not estimate camera pose, elevation, intrinsics, or perspective.

## Completed — v0.1.x foundation

- [x] Static GitHub Pages application structure with native HTML/CSS/ES modules.
- [x] Mobile-first photo picker for 2–8 images.
- [x] Perimeter-color foreground segmentation with an adjustable tolerance.
- [x] Deterministic voxel visual-hull carving for ordered, approximately evenly spaced turntable views.
- [x] Exposed-face mesh generation and approximate vertex-color sampling.
- [x] Three.js orbit/zoom preview with touch-friendly controls.
- [x] OBJ and binary GLB export from the current mesh.
- [x] ZIP dropzone workflow, safe archive-path checks, automatic ZIP cleanup, audit, commit, and GitHub Pages deployment.
- [x] Dedicated `README.md`, `ROADMAP.md`, `FILE_INDEX.md`, and agent-focused `HANDOFF.md` documentation structure.
- [x] Automated JavaScript syntax, local reference, import, module-export, silhouette cleanup, incremental photo collection, view-angle, and generated file-index checks.

## In progress — v0.2.0: reliable visual hull

**Goal:** make the current silhouette workflow more predictable and inspectable before starting general camera-pose photogrammetry.

- [x] Eight-connected foreground component filtering removes small detached noise while always retaining the largest component.
- [x] Conservative small-hole filling closes tiny enclosed segmentation gaps while preserving larger openings and edge-connected background.
- [x] Deterministic Node tests cover disconnected components, retained meaningful fragments, small and large holes, edge-connected notches, and largest-component fallback.
- [x] Incremental photo selection with duplicate detection, an eight-photo cap, and individual photo removal.
- [x] Per-photo approximate azimuth controls passed into visual-hull carving and vertex-color projection.
- [ ] Per-image mask preview and simple user-controlled foreground/background correction.
- [x] Per-view azimuth controls; angles are passed to silhouette carving and vertex-color projection. Camera pose and elevation remain unestimated.
- [ ] Voxel occupancy preview/diagnostics and adjustable resolution with device-aware memory limits.
- [ ] Cancelable reconstruction and more granular progress reporting.
- [ ] Mesh validation for boundary edges, non-manifold edges, degenerate faces, and consistent normals.
- [ ] OBJ/GLB export fixture tests and round-trip checks where practical.
- [ ] Better face-aware color sampling and explicit documentation of color limitations.

**v0.2.0 remaining acceptance criteria:** a user can inspect/correct masks, reproduce a result, see clear warnings when photo assumptions are violated, and export a mesh that passes deterministic structural checks on representative fixtures. Per-view azimuth input and incremental photo management are implemented; general camera-pose estimation is not.

## Upcoming — v0.3.0: feature matching and camera geometry

- [ ] Local feature detection and descriptors (ORB-style or another suitable free implementation).
- [ ] Feature correspondence matching across image pairs.
- [ ] Outlier rejection using robust estimation and epipolar constraints.
- [ ] Camera intrinsics initialization and relative pose estimation.
- [ ] Camera graph consistency checks and bundle-adjustment refinement.
- [ ] Camera-pose visualization/diagnostics and confidence reporting.

**Goal:** reduce reliance on turntable-like photos and establish calibrated multi-view camera geometry. Do not claim full photogrammetry until poses and reconstructions are validated against known scenes.

## Upcoming — v0.4.0: depth fusion and surface reconstruction

- [ ] Multi-view depth estimation from locally matched image features.
- [ ] Depth confidence handling, occlusion checks, and depth-map filtering.
- [ ] Depth-map fusion into a consistent object-space representation.
- [ ] Marching Cubes or dual contouring surface extraction.
- [ ] Surface cleanup, normal generation, and mesh decimation controls.
- [ ] Scale/calibration reference support where recoverable.

## Upcoming — v0.5.0: textures and richer asset support

- [ ] Camera-aware photo projection and color blending.
- [ ] UV unwrapping and texture atlas generation.
- [ ] Texture export in GLB and OBJ/MTL workflows.
- [ ] Point-cloud import/export and mesh interchange improvements.
- [ ] Material/texture validation and export fixtures.

## Ongoing engineering priorities

- [ ] Move CPU-heavy image matching, carving, and fusion into Web Workers where beneficial.
- [ ] Progressive previews, cancellation, and responsive UI under memory pressure.
- [ ] Test on current mobile browsers as well as desktop browsers.
- [ ] Keep all reconstruction work local, deterministic where practical, free, and independent of hosted AI services.
- [ ] Maintain accessibility, touch targets, and clear progress/error messages.
- [ ] Keep the upload workflow limited to direct-child ZIP files in `uploads/` and retain automated integrity checks.

## Scope guardrails

- A visual hull is not a photogrammetry solution. It cannot infer unseen concavities.
- Feature matching alone is not a dense 3D reconstruction. Camera geometry and depth fusion need separate validation.
- Vertex colors are not UV textures.
- A successful file export is not proof that a mesh is manifold or production-ready.
- Mobile memory and processing limits are design constraints, not post-release optimizations.
