# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Application baseline:** v0.8.7 · **Current development path:** Template-guided unified surface with local Fit Studio, inverse-mapped photo coordinates, guarded multi-view UV projection, and continuity-regularized front/back limb contour tracks. The v0.6.3 constrained yaw-only camera-angle refinement remains active where identifiable. The older blocky visual-hull is only a coarse optional fallback and is not the target output.
> **Repository:** `n0nam3-bot/Unflatten` · **Branch:** `main` · **Deployment:** GitHub Pages.

## Required reading order

Before changing code, read this file, `README.md`, `ROADMAP.md`, `FILE_INDEX.md`, `docs/reconstruction-pipeline.md`, `.github/workflows/deploy-and-audit.yml`, and `tests/audit.js`. Inspect the latest `main` commit/tree and source callers; the live repository is the source of truth.

## Architecture invariants

- Reconstruction is free and local in the visitor's browser. Never add hosted image upload, paid inference, AI generation service, API key, required account, backend, or external persistence.
- Template-guided is the selected browser-based development path and remains an experimental procedural proxy, not a licensed or rigged humanoid. The older blocky directional visual-hull method remains available only as a coarse legacy fallback; it is not the target model quality.
- ZIP extraction is runner-local: the Upload job expands direct-child `/uploads/*.zip` archives into its temporary workspace and passes an extracted snapshot to Audit. The ZIP itself remains on `main` until the complete Audit passes; extracted source files become visible on `main` only after the Audit commit. A successful Upload job alone does not publish or commit extracted files.
- The v0.8.3 opt-in proxy includes a genuine-view, foreground- and depth-guarded UV photo atlas with aspect-preserving camera buffers and seven-point triangle visibility checks. It remains a procedural proxy without semantic anatomy recognition, a licensed rigged base mesh, skin weights, finger articulation, or hidden-anatomy inference; keep the older blocky visual-hull only as an optional legacy fallback until maintained-character comparison verifies centering, side/rear geometry, and texture visibility.
- The v0.8.4 template mesher must convert the downward-increasing voxel-row derivative into a world-space upward Y gradient before orienting triangles. UV photo assignment is limited to horizon-facing faces; top/bottom-dominant surfaces use the front/back axial vertex-color fallback. These changes address visible winding and texture-projection artifacts, not semantic anatomy, missing-camera geometry, or unobserved detail.
- v0.8.5 adds a local Fit Studio to the opt-in proxy with bounded head, shoulder, torso, sleeve, skirt, hand and leg corrections. Each slider applies a smooth height-localized deformation and rebuilds the same implicit surface before photo color/UV projection; values are included in mesh diagnostics. The editor is deterministic and user-directed, not AI or semantic anatomy recovery. The older blocky directional visual-hull remains available as a coarse legacy fallback, not the target model quality.
- v0.8.6 Fit Studio deformations must retain two coordinate streams: adjusted world positions/normals for the exported mesh, and inverse-mapped pre-adjustment measured photo positions for vertex colors, UV coordinates, foreground guards and camera depth buffers. Choose the inverse using the nearest contributing SDF region (core, face, arms, legs, hands, thumbs or shoes). The implicit grid reserves the complete ±35% adjustment envelope so its voxel spacing does not vary when a control moves. Never project an adjusted world position directly into the unchanged source photo. This preserves texture correspondence; it does not solve occlusion ambiguity, semantic anatomy, or missing views.
- v0.8.7 front/back limb contour fitting gathers all plausible detached runs at each height and assigns one height-continuous path with bounded center, thickness, and torso-gap changes. This reduces run switching when nearby foreground fragments compete; it is geometric trajectory regularization, not semantic body-part recognition. Side views still constrain unsigned depth only.
- Photos and masks remain in memory in the browser and are never transmitted by the reconstruction pipeline. Preserve mobile controls, accessible errors/progress, and device-aware CPU/memory use.
- Preserve GitHub Pages compatibility: native HTML/CSS/JavaScript ES modules, no build tool or required local installation. Three.js is a pinned ESM dependency used for display/export, not reconstruction.
- The 96³ mobile / 128³ desktop volume and 480 / 512 image-mask presets are bounded performance settings. Do not increase mobile memory without testing.
- The maintainer-owned `/temp/` evidence folder is excluded from the source index and app audit. Never ship its screenshots or marked comparisons as runtime app assets.
- Release-preflight feature-preservation checks must compare `package.json` versions against the version where each capability was introduced; do not maintain fixed patch-version allowlists that reject later releases carrying the same audited feature.

## View registration and reconstruction rules

- Eight directional roles use fixed azimuths: Front 0°, Front-right 45°, Right 90°, Back-right 135°, Back 180°, Back-left 225°, Left 270°, Front-left 315°. Infer filename tokens, then allow users to verify/reassign slots. A usable set requires Front, Back, and at least one additional side/diagonal view.
- Exact byte-identical images must never count as multiple camera directions. Keep the first and ignore later copies before masks, camera matching, direction assignment, mirroring, or carving; report the retained/ignored filenames. A copied side profile assigned to a diagonal slot is not a diagonal observation.
- Mirrored views may fill an entirely absent turntable half, but they are not independent camera evidence. Template profiles, photo projection, and all cross-view fitting use genuine views only.
- Use one shared physical scale for front width and side depth: express horizontal world coordinates in units of half character height and project pixels with each view's half-height scale. Never normalize a front landmark by the front image half-width and a side landmark by the side image half-width before intersecting their rays. Register horizontal origin to the robust median center of the widest foreground run across mid-body rows, not the full bounding-box center, so asymmetric hair and arms do not shift the torso axis.
- For all optional template profiles, arm/leg contour tracks, asymmetric side-profile measurements, and template UV projections, use the same shared widest-mid-body foreground-run registration implemented by estimateSilhouetteCenterX from turntable-coordinates.js. Do not seed this centerline from the full foreground bounding-box midpoint or select an arbitrary detached arm/hair run. Report each genuine view's registered center and bbox-center offset in template diagnostics.
- Side-profile fitting converts genuine Right (90°) and Left (270°) screen directions into the same canonical +Z axis. Use the right-handed horizontal projection `X*cos(angle) + Z*sin(angle)` consistently. Keep width, height, and depth scales independent; do not normalize front and side pixels by their respective half-widths.
- For template arms, front/back photos determine canonical left/right X tracks. Genuine 90°/270° side photos constrain only a bounded, unsigned silhouette half-depth; include the complete side foreground row when the sleeve touches the torso, and never require a detached side run. Do not infer anatomical left/right arms or front/back side sign from a profile image.
- The v0.8.1 mirrored sleeve stagger is a bilateral prior, not observed anatomical near/far assignment. Side photos constrain unsigned fore/aft depth only; they cannot identify which named arm/leg is nearer.
- Keep the head/neck/trunk/garment core continuous as one smooth-union signed-distance surface. Do not restore independently capped component shells or the withdrawn global ellipse/head superellipse profile experiments (`v0.5.5` / `v0.5.6`).
- Keep the template face core shallow and mostly inside the measured head envelope; do not use a large forward-projecting ellipsoid as a substitute for facial landmarks or texture detail. A procedural face ellipsoid is not semantic anatomy or real facial geometry.
- For the v0.8.2 opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded: the triangle centroid and all three corners must project within a genuine source view or its two-pixel foreground dilation, and each point must pass that camera's bounded orthographic mesh z-buffer frontmost-surface check. Use the greatest camera-space depth as frontmost; missing depth coverage fails closed. Duplicate vertices by source-view UV seam only; retain original positions/normals, place unsupported or occluded faces on the neutral atlas tile with original vertex colors, and never let export clustering rewrite UV seams. This is a conservative visibility gate for photo projection, not photogrammetry or an anatomy estimator.
- For the v0.8.3 template UV atlas, rasterize each genuine camera with one uniform aspect-preserving scale and a bounded longest dimension. Resolve depth lookup in original source-pixel coordinates; the depth agreement must be bidirectional and fail closed when no nearby surface sample exists. Before mapping a full triangle, check its three corners, three edge midpoints, and centroid against both the foreground mask and the camera frontmost depth. Keep uncertain/occluded faces on the neutral atlas tile with original vertex colors. This guards texture projection only; it does not correct the procedural head/arm/skirt geometry or infer unseen anatomy.
- Template and vertex-color sampling remains foreground-only and sub-pixel. At high-contrast 2×2 source neighborhoods, reject color taps outside the dominant linear-RGB region to preserve line-art edges. Keep source sRGB in reconstruction arrays; convert only at the Three.js/GLB boundary. Reject incompatible camera color samples rather than blending ghosted features.
- Background extraction stays edge-connected and locally color-continuous. Sample the real photo rectangle, not transparent square-canvas margins; do not globally erase all pixels matching the backdrop palette. Preserve enclosed pale hair, skin, highlights, and clothing. Automatic removal is the normal workflow; optional brush/mask preview remains refinement only.
- Once a user edits a mask, carry the edit into reconstruction without silently regenerating or discarding it, including when viewport quality changes.
- The optional template isosurface may cap only simple closed boundary loops of at most eight edges and radius no greater than 4.5 grid cells. Leave large/branched boundaries visible; never report closed topology unless the post-repair indexed check passes.
- Preserve sparse-depth safeguards: only validated genuine-view evidence contributes; two independent maps must agree before carving; cap occupancy loss at 45%; restore the original silhouette hull when evidence is weak, the surface is empty, or topology is not watertight. Do not claim full photogrammetry from a successful correspondence test.
- `src/core/surface-refinement.js` may adjust only directly measured visible vertices and at most one compatible existing mesh-edge neighbor ring. Cap unsupported halo motion at 0.3 source voxels, reject conflicts and local triangle flips/collapses, and never bridge disconnected components, create faces, or infer hidden anatomy.
- The perspective camera graph remains diagnostic with arbitrary translation scale. Known-angle v0.5.9 landmark tracks are not full camera-pose bundle adjustment. v0.6.3 only refines bounded yaw for identifiable layouts; it does not estimate translation, elevation, focal length, or perspective.
- The withdrawn side-to-front wrap preview is not production geometry and must not enter OBJ/GLB exports.
- OBJ and GLB must represent the same optimized in-memory geometry shown in the viewer. Spatial clustering is accepted only if boundary edges, non-manifold edges, and degenerate triangles remain zero; UV atlas geometry bypasses clustering.

## Repository map

- `src/core/reconstructor.js` — legacy blocky directional visual-hull fallback and guarded observed-depth reconstruction.
- `src/core/template-fitting.js` — opt-in height profiles, shared mid-body view registration, connected silhouette/depth contours, compact face core, foreground- and depth-guarded per-triangle UV atlas projection, and smooth-union surface extraction.
- `src/core/part-track-assignment.js` — dynamic-programming assignment of competing foreground runs to continuous limb tracks.
- `src/core/turntable-coordinates.js` — shared height-normalized projection and mid-body centerline estimator.
- `src/core/turntable-depth.js`, `src/core/surface-refinement.js` — validated sparse depth and local graph-regularized surface fitting.
- `src/utils/image-processing.js` — automatic edge-connected foreground extraction and editable mask handling.
- `src/utils/mesh-exporters.js` — OBJ/GLB, compact quantized GLB, atlas embedding, and safe export optimization.
- `tests/` — deterministic geometry, registration, texture, export, topology, and release-preflight regressions.
- `scripts/prepare-audit.mjs`, `scripts/apply-v048.mjs`, `scripts/apply-template-quality.mjs`, `scripts/apply-v082.mjs`, `scripts/apply-v083.mjs`, `scripts/apply-v084.mjs`, `scripts/apply-v085.mjs`, `scripts/apply-v087.mjs` — repeatable audit preparation and versioned migrations.

## ZIP-only delivery protocol

The maintainer uses GitHub Mobile/Web rather than a local code editor or terminal. Deliver one ZIP containing only new/modified files, with exact repository-relative paths at the archive root and no enclosing folder. Use a URL-safe versioned filename such as `v0.8.7-continuous-part-tracks.zip`. Upload it directly to `/uploads/` on `main`. The four-job pipeline validates/extracts it, audits and commits the source, builds the Pages artifact, then deploys it. Never ask the maintainer to paste source or manually edit code.

## FILES TO DELETE

- None in v0.8.7. Retired experiments remain isolated because their files/tests are still referenced by the audit; no path is safe to delete in this release.

## Required close-out

Before packaging, inspect the latest `main` commit/tree, source callers, and audit workflow. Run `node scripts/prepare-audit.mjs`, `node scripts/apply-v048.mjs`, `node scripts/regenerate-file-index.mjs`, then `node tests/audit-core.js` (or state clearly which checks could not run). Inspect ZIP paths and provide a verified downloadable ZIP. Report changed files, test results, API/AI/token usage, configuration changes, and obsolete files.

The primary `.github/workflows/deploy-and-audit.yml` remains the only deployment workflow, with four dependent jobs: Upload → Audit → Make Pages → Deploy Pages. Keep `recover-pages-deploy.yml` deleted. The Upload job only extracts in its isolated runner; the ZIP remains on `main` until full Audit passes. The Make Pages job builds from the audited commit SHA; Deploy Pages publishes only its `github-pages` artifact. A deployment-only failure can be retried with the primary workflow's `workflow_dispatch`.

## Historical implementation guardrails

- v0.4.15 rejects exact duplicate source photos before all image processing; perceptual near-duplicate/same-pose detection remains future work.
- v0.5.5 global elliptical sections and v0.5.6 head-only superellipse shaping were withdrawn after maintained-character distortion. Never reconnect them by tuning their radii/caps.
- v0.5.9 creates globally fitted 3+ genuine-view landmark tracks for guarded local depth patches; region keys are non-semantic appearance cues, not labels such as face/arm/hair.
- v0.6.0 builds a cross-view image-component region graph only when supported by multiple independent 3+ view tracks; it does not provide semantic body-part recognition.
- v0.6.1 visibility-aware vertex-color projection was later withdrawn from production after facial banding. The v0.8.3 template UV depth gate is a different per-triangle atlas assignment guard, not permission to restore the old vertex-color gate.
- v0.6.4 treats depth samples as first-visible surfaces and carves only free space in front of two agreeing cameras; points behind a sample remain interior/unknown.
- v0.6.6 graph regularization is strictly local to compatible existing mesh edges and must retain all visibility/topology guards.
