# Unflatten roadmap

This document records implementation status. Move an item to **Completed** only after its implementation is present, deterministic tests pass, and the behavior has been verified. A synthetic regression alone does not prove the maintained character looks correct.

**Current application baseline:** `v0.8.1` — the stable directional visual-hull path remains the default. The opt-in template proxy now has foreground-guarded per-triangle UV photo projection with a compact GLB PNG atlas; OBJ stays vertex-color-only. This preserves source-photo detail, not new geometry. The v0.6.3 constrained yaw-only camera-angle refinement remains active for identifiable layouts. The procedural proxy still lacks semantic anatomy, hidden-surface inference, rigging, and skin weights. Synthetic/export regressions pass; maintained-character visual review remains pending.

## Implemented — v0.8.1 side-view limb separation and hand volume (synthetic regression passed; maintained-character review pending)

- [x] Give left/right sleeves a small mirrored fore/aft offset derived from the measured, unsigned side-depth magnitude; do not claim the side photo identifies anatomical near/far identity.
- [x] Keep the offset bounded by the measured sleeve radius and preserve the existing front/back lateral centerline tracks.
- [x] Replace the tiny spherical hand proxy with a larger wrist-to-palm volume and a fused thumb mass.
- [x] Add output diagnostics and a watertight single-surface regression for the stagger, palm dimensions, and thumb count.
- [x] Keep the photo atlas, 96³ mobile / 128³ desktop quality policy, default visual hull, and local-only processing unchanged.
- [ ] Re-export the maintained four-view character and inspect both side views, shoulder joins, palms, skirt-to-thigh transition, and rear silhouette before accepting the proportions.

## Implemented — v0.8.0 per-triangle multi-view UV photo atlas (synthetic/export regressions passed; maintained-character visual review pending)

- [x] Build a packed source-photo atlas from genuine views only; mirrored silhouettes remain excluded as independent photos.
- [x] Assign each triangle to its strongest-facing genuine camera only when its centroid and all three projected corners pass the foreground-mask / two-pixel edge guard.
- [x] Duplicate vertices only at camera-assignment UV seams; retain source positions, smooth normals, topology diagnostics, and original vertex colors for fallback/OBJ.
- [x] Carry source detail through the template preview, standard GLB, and compact quantized GLB; embed PNG and `TEXCOORD_0` in compact GLB.
- [x] Keep unsupported faces on a neutral atlas tile with original vertex colors; bypass spatial clustering for textured meshes.
- [x] Test camera assignment, UV seam duplication, mask rejection, UV bounds, fallback colors, preview attributes, and embedded compact-GLB texture metadata.
- [x] Keep the stable directional visual-hull path, SDF geometry, mobile grid limits, local-only photo handling, and no-API architecture unchanged.
- [ ] Re-export the maintained character and review face, hairline, garment patterns, and camera seams from front, diagonal, side, and rear views. Synthetic tests do not prove visual acceptance.
- [ ] Continue separate anatomy work: this remains a procedural proxy without semantic anatomy, a licensed rigged base mesh, skin weights, or hidden-anatomy inference.

## Implemented — v0.7.9 edge-preserving template color sampling (synthetic regression passed; maintained-character visual review pending)

- [x] Detect high-contrast source-pixel neighborhoods in linear RGB before averaging a foreground-only 2×2 sample.
- [x] Keep interpolation within the dominant bilinear color region at line-art edges to avoid grey fringes across eyes, mouth, hair outlines, and clothing seams.
- [x] Preserve ordinary bilinear interpolation for low-contrast gradients and preserve the existing foreground mask / two-pixel registration guard.
- [x] Add sharp-edge regressions for both sides of a source boundary and retain existing smooth-gradient, background-exclusion, and cross-view color-consensus checks.
- [x] Keep geometry, topology, the stable visual-hull default, and mobile grid limits unchanged.
- [ ] Re-export the maintained character and review face, hairline, eye, mouth, plaid, and clothing edge clarity from front, diagonal, side, and rear views.
- [ ] Continue toward a real UV atlas with per-face camera visibility and a validated deformable humanoid template; this release still uses vertex colors and a procedural proxy.

## In progress — v0.7.8 measured volumetric arm and leg depth (regressions added; full audit and maintained-character visual review pending)

- [x] Replace the very small side-derived sleeve radius with a bounded, height-normalized arm-depth track from genuine 90° / 270° silhouettes.
- [x] Fit a separate lower-limb depth track rather than using only a fixed fraction of the central body depth.
- [x] Keep side-view depth unsigned and shared; front/back images remain the only source of bilateral limb identity.
- [x] Keep sleeve volumes embedded at the shoulder and preserve the existing left/right leg stagger and smooth-union topology.
- [x] Report arm and leg side-depth support separately and test continuous sleeve/torso masks.
- [ ] Review arm thickness, wrist/hand transitions, thigh/calf proportions, and side silhouette in a fresh maintained-character export.
- [ ] Continue toward a verified deformable humanoid base mesh, semantic part-aware fitting, and a multi-view UV texture atlas.

## Completed — v0.7.8 ZIP extraction persistence and repeatable audit-preflight repair

- [x] Confirmed Upload validates and extracts ZIP contents successfully in its isolated Actions runner and transfers an expanded source snapshot to Audit.
- [x] Clarified that extraction is temporary until Audit passes; failed audits leave the original ZIP in uploads/ and do not publish extracted source files to main.
- [x] Made the template-quality Handoff migration guard preserve current and future proxy-version labels instead of assuming only v0.7.3/v0.7.4 wording.
- [x] Added a release-preflight regression proving two preparation passes do not downgrade the Handoff proxy invariant.
- [ ] Verify the repaired v0.7.8 ZIP pair completes the full GitHub Actions audit and Pages deployment.

## In progress — v0.7.8 measured volumetric arm and leg depth (regressions added; full audit and maintained-character visual review pending)

- [x] Replace the very small side-derived sleeve radius with a bounded, height-normalized arm-depth track from genuine 90° / 270° silhouettes.
- [x] Fit a separate lower-limb depth track rather than using only a fixed fraction of the central body depth.
- [x] Keep side-view depth unsigned and shared; front/back images remain the only source of bilateral limb identity.
- [x] Keep sleeve volumes embedded at the shoulder and preserve the existing left/right leg stagger and smooth-union topology.
- [x] Report arm and leg side-depth support separately and test continuous sleeve/torso masks.
- [ ] Review arm thickness, wrist/hand transitions, thigh/calf proportions, and side silhouette in a fresh maintained-character export.
- [ ] Continue toward a verified deformable humanoid base mesh, semantic part-aware fitting, and a multi-view UV texture atlas.

## Implemented — v0.7.7 asymmetric side-profile body fitting (synthetic regression passed; maintained-character visual review pending)

- [x] Measure per-height fore/aft silhouette bounds from genuine 90° and 270° views and transform both into the same canonical depth axis.
- [x] Preserve a measured depth centre as well as radius, rather than forcing the head, torso, and garment profiles to remain centred on one symmetric depth plane.
- [x] Apply the measured profile centre to the unified implicit body core and move the face core with the fitted head profile.
- [x] Bound offsets, retain the symmetric fallback where side evidence is missing, and keep the directional visual-hull default unchanged.
- [x] Add tests for opposed-side consistency, upload-order independence, head/torso profile differences, and watertight unified output.
- [ ] Review the maintained character from front, both diagonals, both sides, and rear before marking the geometry visually accepted.
- [ ] Continue toward a validated deformable base mesh, anatomically meaningful part fitting, and a real UV texture atlas.

## Implemented — v0.7.6 consistent template side-camera projection (synthetic regression passed; maintained-photo visual review still required)

- [x] Align template-view horizontal photo projection with the shared turntable coordinate transform: X·cos(θ) + Z·sin(θ).
- [x] Correct the reversed horizontal Z contribution for genuine Right (90°) and Left (270°) template photo samples.
- [x] Add asymmetric-gradient regressions proving both opposed side cameras sample the expected source-image side.
- [ ] Run the complete repository audit and execute the new side-camera regression on the real project test suite.
- [ ] Re-export the maintained four-photo character and inspect face, hair, clothing, arms, and rear texture placement at front, diagonal, and both side rotations.
- [ ] Continue toward a real multi-view UV texture atlas and part-aware surface fitting; this release still uses vertex colors and a procedural proxy.

## Implemented — v0.7.5 connected-side depth fitting and contained face proxy (synthetic regression passed; maintained-photo review pending)

- [x] Measure side-view depth from the complete foreground half-width at arm heights, including sleeves that touch the torso in a single continuous mask run.
- [x] Keep the side depth estimate unsigned and bounded; front/back contour tracks remain the source of left/right arm identity.
- [x] Reduce the protruding face-core depth and width so the facial proxy remains near the head envelope.
- [x] Extend the conservative shoulder/hip blend falloff without increasing the maximum smooth-union radius.
- [x] Add regressions for connected side masks, positive bounded depth tracks, manifold output, and the compact face-core envelope.
- [ ] Verify nonzero side-depth support and improved shoulder/face appearance in a new browser export from the maintained four photographs.
- [ ] Replace coarse vertex colors with a real multi-view texture atlas and part-aware UV projection; no UVs are introduced here.
- [ ] Replace the procedural proxy with a verified licensed deformable humanoid base mesh and skeletal rig.

## Implemented — v0.7.4 side-fitted limb depth and conservative boundary repair (synthetic validation passed; maintained-character review pending)

- [x] Prototype detached-sleeve side-depth fitting; the maintained v0.7.4 capture showed zero support because its sleeve masks were connected, so v0.7.5 replaces it with full-row silhouette depth.
- [x] Keep anatomical left/right arm assignment tied to front/back contour tracks; side photos only constrain shared fore/aft placement.
- [x] Add a restrained mirrored depth stagger to left/right legs and propagate it into footwear placement.
- [x] Cap only tiny closed boundary loops up to eight edges and within 4.5 grid cells; preserve diagnostics for larger or branched openings.
- [x] Add synthetic regressions for side-view depth orientation, arm-depth support, triangular boundary repair, and watertight topology.
- [ ] Recheck the maintained character's arm silhouette, hand placement, leg separation, crown closure, face, and clothing detail from all available angles.
- [ ] Add a genuine multi-view texture atlas and part-aware projection; this release still uses vertex colors and has no UVs.
- [ ] Replace the procedural proxy with a verified licensed deformable humanoid base mesh and skeletal rig.

## Implemented — v0.7.3 foreground-safe color projection and joint transitions (synthetic validation passed; maintained-character review pending)

- [x] Replace nearest-pixel color pickup with masked bilinear interpolation that renormalizes only valid foreground taps.
- [x] Reject projected color samples that fall more than two source pixels outside the foreground mask.
- [x] Blend compatible camera samples in linear light around the strongest-facing view and reject conflicting colors to reduce texture ghosting.
- [x] Restrict the strongest smooth-union blend to proximal shoulder and hip attachment zones so sleeves and lower legs retain clearer separation.
- [x] Report connected-component count, boundary edges, non-manifold edges, degenerate faces, and projected-color coverage in the viewer.
- [x] Add regressions for sub-pixel sampling, background-color exclusion, distant-mask rejection, and closed synthetic topology.
- [ ] Verify crown/hairline detail, face readability, sleeves, skirt hem, side silhouette, and rear appearance on the maintained four-photo character capture.
- [ ] Replace vertex colors with a real multi-view texture atlas and part-aware UV projection; no UV coordinates are created by this release.
- [ ] Replace the procedural silhouette proxy with a verified licensed deformable base mesh and skeletal rig when one is available.

## Implemented — v0.7.2 unified smooth-union surface (synthetic topology validation passed; maintained-character review pending)

- [x] Replace twelve independently capped component shells with one smooth-union signed-distance surface.
- [x] Blend the head/neck/torso/garment core into one continuous profile and union the contour-guided arms, legs, face core, hands, and shoes.
- [x] Extract the implicit surface with marching tetrahedra and weld near-coincident zero crossings to preserve closed manifold topology.
- [x] Keep measured front/back limb contours, rear-view left/right correction, shared height-normalized silhouette profiles, and the default visual-hull path unchanged.
- [x] Yield between grid slices, extraction bands, and color-projection batches to avoid one long blocking browser task.
- [x] Add a four-cardinal and eight-direction synthetic regression requiring one connected component, zero boundary edges, zero non-manifold edges, and finite color/geometry attributes.
- [ ] Compare the new export against the maintained character from front, back, both profiles, and diagonals; synthetic closure tests do not verify anatomy or likeness.
- [ ] Add a real UV texture atlas and detail-preserving face/hair projection; current colors are still vertex-projected.
- [ ] Replace the procedural proxy with a properly licensed deformable base mesh and skeletal rig when an appropriate asset is verified.

## Implemented — v0.7.1 contour-fitted component proxy (maintained-character validation pending)

- [x] Replace fixed arm/leg lateral offsets with measured detached foreground-run centerlines from genuine front/back silhouettes.
- [x] Correct the rear-view horizontal orientation before assigning canonical left/right contour tracks.
- [x] Retune vertical profile ranges to the maintained turnaround: short jacket/torso, skirt ending above the thighs, and legs beginning at the observed hem transition.
- [x] Replace the overlapping torso and lower-garment lofts with one continuous jacket-to-skirt surface to remove the exposed waist cap seam.
- [x] Add a shallow front-face volume, rounded hand/footwear proxy geometry, and increased head/trunk tessellation for denser vertex-color sampling.
- [x] Add four-cardinal-view regressions for measured limb traces, rear-camera side assignment, closed component topology, and generated mesh validity.
- [ ] Inspect the maintained character from front, both profiles, rear, and any genuine diagonal photos. Synthetic contour fixtures do not prove the real photo masks produce correct limb traces.
- [ ] Replace the procedural proxy with a properly licensed deformable base mesh and a real skeletal rig; v0.7.1 still has no bones, skin weights, or UV textures.
- [ ] Add texture-atlas projection for facial and clothing detail; increased vertex density is an interim improvement only.

## Implemented — v0.7.0 template-guided component-profile prototype (visual validation pending)

- [x] Add an opt-in reconstruction method selector; keep the directional visual hull as the default stable path.
- [x] Register genuine photos to a robust mid-body centerline and measure normalized horizontal silhouette sections.
- [x] Fit shared width/depth radii from front, back, side, and diagonal observations in one height-normalized scale.
- [x] Generate separate closed component lofts for head/hair envelope, neck, torso, lower garment/hips, arms, and legs rather than one global ellipse.
- [x] Project source-photo colors onto the generated proxy using the strongest available visible-facing camera sample.
- [x] Add deterministic profile-fit, component-count, color-array, and closed-shell regression coverage.
- [ ] Compare the proxy against the maintained character from front, diagonal, side, and rear angles; do not mark its proportions visually accepted from synthetic tests alone.
- [ ] Replace the procedural proxy with a properly licensed, deformable anime/humanoid base mesh when an appropriate asset is available and verified.
- [ ] Add a real skeletal rig and component-aware joint deformation; v0.7.0 does not contain bones or skin weights.
- [ ] Add part-aware contour/landmark fitting and reject overlapping component shells where source views do not support their connection.

## Implemented — v0.6.6 graph-regularized observed-depth fitting (synthetic validation passed; maintained-character review pending)

- [x] Replace independent vertex displacement with a confidence-weighted iterative fit over existing indexed mesh edges.
- [x] Restrict the active graph to directly measured vertices and at most one edge-connected neighbor ring; do not propagate correction into a second ring.
- [x] Gate graph edges by endpoint-normal agreement, triangle-face alignment with both endpoints, and bounded edge length so smoothing does not cross sharp folds or long mesh edges.
- [x] Keep direct measured vertices strongly anchored to their validated depth targets and cap unsupported one-ring transition motion at 0.3 source voxels.
- [x] Preserve visible-camera gating, conflict rejection, local triangle-flip/collapse checks, and the full rollback fallback.
- [x] Add a partial-depth-plane regression proving that the patch boundary is blended while more distant unsupported vertices and disconnected/hidden geometry remain fixed.
- [ ] Inspect the maintained character's face, hair, torso, arms, clothing, and legs from front, diagonal, side, and rear rotations before accepting a visual improvement.
- [ ] Continue toward volumetric/implicit multi-view surface fusion; this graph solve does not complete unobserved surfaces or missing diagonal views.

## Implemented — v0.6.5 observed-depth surface projection (synthetic validation passed; maintained character review pending)

- [x] After isosurface extraction, project the existing mesh into each supported depth-map camera using the same orthographic coordinates and first-visible near/far convention.
- [x] Consider only existing vertices whose outward normals face that camera and whose positions are frontmost in a mesh depth buffer.
- [x] Use nearby valid depth samples to estimate point-to-plane corrections along the existing vertex normal; do not create vertices or bridge unsupported patches.
- [x] Bound each movement to at most one source voxel and ignore residuals outside a small local trust region.
- [x] Reject conflicting camera corrections and recompute vertex normals after accepted updates.
- [x] Validate every triangle before/after projection; reduce the update or retain the original mesh if a face would flip or collapse.
- [x] Add synthetic tests for visible-surface movement, hidden rear-surface preservation, unsupported-region preservation, and triangle geometry.
- [ ] Inspect the maintained character's face, hair, torso, arms, clothing, and legs from front/diagonal/side/rear views before accepting this as a visual improvement.
- [ ] Continue toward a globally regularized connected surface; this stage only refines locally observed areas.

## Implemented — v0.6.4 first-visible-surface free-space carving (synthetic validation passed; maintained-character review pending)

- [x] Treat each supported depth-map value as the first visible surface along that camera ray.
- [x] Carve only voxels in front of two independent supported visible surfaces, where the measurements identify free space inside the silhouette envelope.
- [x] Preserve voxels behind a first-visible sample as object interior or unobserved volume; a visibility/occlusion test is not an outside/inside test.
- [x] Apply the same near/far convention for front, right, back, and left camera directions.
- [x] Keep the independent-camera vote, 45% occupancy-loss cap, conservative silhouette rollback, and watertight topology checks.
- [x] Retain the legacy predicate export as a compatibility alias while production calls the explicitly named `isVoxelInFrontOfTurntableDepth` function.
- [x] Add regressions for visible surfaces, single-camera refusal, two-camera free-space carving, and interior preservation.
- [ ] Review the maintained character at front, diagonal, side, and rear angles. Synthetic tests verify depth semantics, not visual anatomy or final asset quality.

## Implemented — v0.6.3 constrained turntable yaw bundle adjustment (synthetic validation passed; maintained-character review pending)

- [x] Fit each persistent 3+ view landmark with robust Huber-reweighted orthographic least squares, retaining maximum residuals for strict track rejection.
- [x] Jointly refine small per-camera azimuth offsets against shared tracks, with the first genuine camera fixed as the global yaw reference.
- [x] Bound the per-camera correction to ±6° and each iteration to 1.5°; retain the assigned angles when the correction does not lower reprojection error.
- [x] Check the projection-design matrix before calibration and explicitly withhold yaw changes for cardinal-only / underconstrained camera layouts.
- [x] Require sufficient shared-track observations in every camera, including the fixed yaw anchor, before optimizing any camera offset.
- [x] Apply accepted camera angles consistently to depth-map generation, 3D silhouette carving, mirrored-side orientation, and visible-surface color projection.
- [x] Add regressions for offset recovery, exact-angle no-op, robust outlier weighting, cardinal-only fallback, and end-to-end depth fusion.
- [ ] Review the maintained character with genuine diagonal photographs to confirm camera-angle corrections improve the head/body proportions rather than overfit repeated 2D details.

## Withdrawn — v0.5.10 side-to-front wrap preview

- [x] Build a translucent curved sheet from each genuine 90° / 270° side silhouette.
- [x] Map the face-facing edge of each side row onto the shared centerline of the Front image, then sweep the remaining side profile outward along a quarter-circle arc using the Front silhouette width.
- [x] Intentionally allow both side sheets to overlap each other and the front-facing surface at the centerline so the transition can be inspected directly while orbiting.
- [x] Keep this experiment separate from occupancy carving, the production hull, and OBJ/GLB exports; expose side angles, overlay vertex/triangle counts, and front-overlap counts in the viewer.
- [ ] Visually review the maintained character from front, both 45° transitions, and both side rotations before deciding whether to keep, reshape, or remove the experiment.

## Implemented — v0.6.2 guarded pair-local depth (synthetic validation passed; maintained character review pending)

- [x] Preserve the strict 3+ genuine-view fitter for shared landmark tracks and cross-view part-region identity.
- [x] Retain otherwise-unlinked mutual pair matches only after descriptor, appearance, vertical, triangulation, and all-silhouette checks.
- [x] Require at least six matches in the same two-view segmented-region pair and at least two bounded local Delaunay triangles before admitting pair-only depth.
- [x] Keep pair-only samples separate from 3+ view identities, reduce their confidence, and key them to the exact camera pair and source regions.
- [x] Preserve the two-independent-map carving vote, 45% volume-loss cap, and watertight-mesh fallback.
- [x] Add synthetic regressions proving pair-only patches change the production occupancy volume without opening the exported surface.
- [ ] Review the maintained character at front, diagonal, side, and rear angles. Synthetic tests do not establish correct face, hair, limb, or clothing geometry.

## Implemented — v0.6.1 occlusion-aware visible-surface projection (visual validation pending)

- [x] Correct per-view z-buffer horizontal projection to use the shared half-height scale required by turntable coordinates; the prior utility incorrectly used the foreground half-width.
- [x] Build a compact mesh depth buffer for every usable source view after isosurface extraction.
- [x] Reject color samples from mesh vertices that are behind the visible surface in the selected camera.
- [x] Fail closed when the projected pixel has no rasterized surface coverage; use a one-pixel neighborhood only to absorb raster-edge quantization.
- [x] Keep visible-view color consensus, front/back vertical-face fallback, OBJ/GLB color values, and the actual mesh geometry/export path unchanged.
- [ ] Verify that the maintained head no longer shows duplicated/ghosted face details and compare front, diagonals, both profiles, and rear before claiming visual success.

## Implemented — v0.6.0 part-region correspondence foundation (visual validation pending)

- [x] Segment each genuine foreground view into deterministic CIELab edge-bounded image components at a mobile-safe working resolution.
- [x] Balance FAST/BRIEF feature selection over image components so high-frequency clothing patterns cannot monopolize the correspondence budget.
- [x] Link components across views only through at least two independent, globally fitted 3+ view 3D landmark tracks.
- [x] Reject region-graph unions that would assign two different components from the same view to one shared part identity.
- [x] Constrain local Delaunay depth groups to a shared cross-view part-region identity when one is supported; preserve the prior appearance-region fallback elsewhere.
- [x] Report segmented component counts, linked region groups, supporting 3D tracks, and per-view feature balancing in the viewer.
- [x] Retire the viewport-only side-wrap overlay from production; it never altered exported geometry.
- [ ] Inspect the maintained character's head, face/hair boundary, torso, sleeves, skirt, and legs from front, diagonal, side, and rear angles. Synthetic graph tests do not prove these components are anatomically correct.
- [ ] Extend stable part-region boundaries into a globally regularized connected surface only after the maintained-character evidence confirms region identity is reliable.

## Completed — v0.4.8 multi-view color continuity

- [x] Blend colors from all valid front-facing photographs using smooth angle-confidence weights.
- [x] Blend in linear light, then preserve source sRGB in the reconstruction mesh for existing OBJ/GLB export paths.
- [x] Retain the real front/back sampling fallback for top and bottom surfaces where no horizontal camera faces the normal.
- [x] Add deterministic tests proving back-facing views do not contaminate visible colors and vertical faces retain their fallback.

## Completed — v0.1.x foundation

- [x] Static GitHub Pages app using native JavaScript ES modules.
- [x] Browser-side multi-photo loading, local image processing, deterministic silhouette visual-hull carving, and mesh export.
- [x] Three.js orbit/zoom preview with touch controls.
- [x] Safe ZIP dropzone workflow, audit, commit, and Pages deployment.
- [x] Repository handoff, README, roadmap, file index, and pipeline specification.

## Completed — v0.2.x reliable photo handling

- [x] Incremental photo selection, duplicate handling, and individual photo removal.
- [x] Per-photo camera azimuth values passed through carving and color projection.
- [x] Conservative detached-component cleanup and small-hole filling with deterministic tests.
- [x] Repository audit for JavaScript syntax, relative imports, exports, and file-index freshness.

## Completed — v0.3.3 directional silhouettes

- [x] Named Front / Right / Back / Left direction slots, filename direction inference, individual photo removal, and missing-side mirroring.
- [x] Edge-connected background extraction, optional per-photo mask preview/touch-up, and reuse of edited masks.
- [x] Silhouette registration, cardinal projection mapping, independent width/height/depth scales, face-facing color projection, and geometry smoothing.
- [x] Deterministic tests for directions, mirroring, mask bounds, and non-cubic dimensions.

## Completed — v0.3.4 automatic matte and color fidelity

- [x] Edge-palette sampling with local color continuity; automatic background removal is the normal workflow.
- [x] Source sRGB / linear-light conversion at the renderer/export boundary.
- [x] Front/back photo samples for top/bottom surfaces and improved viewer lighting.
- [x] Bounded 96³ mobile / 128³ desktop reconstruction and 480 / 512 processing masks.

## Completed — v0.3.5 eight-angle silhouettes

- [x] Support up to eight reference photos at 45° increments.
- [x] Infer diagonal directions from filenames and permit manual direction reassignment.
- [x] Mirror a missing half only when no real view constrains it.
- [x] Keep the four-view minimum and recommend real diagonal photos for a tighter envelope.

## Completed — v0.4.x feature matching and camera pose graph

- [x] Foreground-only FAST-9 corners and oriented BRIEF descriptors.
- [x] Adaptive mutual matching across every unordered pair, normalized eight-point RANSAC, Sampson filtering, and essential-matrix decomposition.
- [x] Pair diagnostics, camera-graph consistency, robust global rotation averaging, and arbitrary-scale translation-direction refinement.
- [ ] Camera-pose bundle adjustment using shared 3D tracks and calibrated reprojection minimization.
- [ ] Feed fully calibrated camera geometry into the reconstruction volume rather than relying on known-angle orthographic constraints.

## Completed — v0.4.4 to v0.4.8 export and topology reliability

- [x] Lossless streaming gzip OBJ/GLB archives and compact 16-bit quantized GLB output.
- [x] Keep raw OBJ and full-precision GLB for compatibility.
- [x] Preserve tiny nonzero-area surface triangles and validate watertightness / non-manifold edges.
- [x] Version app/module/CSS cache URLs and keep geometry shown in the viewer consistent with exports.

## Implemented — v0.5.0 perspective-stereo prototype (research-only)

- [x] Prototype foreground census matching with approximate pinhole intrinsics and pose estimates.
- [x] Add positive-depth, reprojection, triangulation-angle, occupancy-loss, and topology safety checks.
- [x] Keep this prototype out of production because the maintained orthographic character set did not produce reliable perspective depth.

## Completed — v0.5.1 to v0.5.3 orthographic depth and shared registration

- [x] Add known-angle orthographic landmark triangulation with foreground-only BRIEF matching.
- [x] Lower sparse support requirements to 6 validated matches per pair and 24 total observations while retaining multi-pair and multi-view requirements.
- [x] Register front and side projections in one shared height-normalized physical coordinate frame and use a robust mid-body centerline.
- [x] Require two independent depth maps to agree before carving; preserve the 45% occupancy and watertight fallbacks.
- [ ] Verify that a fresh maintained-character browser export visibly improves face, torso, and arm placement.

## Withdrawn — v0.5.4 smooth-min profile fusion

- [x] Synthetic profile-pass tests passed, but the maintained v0.5.4 output OBJ/GLB hashes were identical to v0.5.3 and the viewer reported zero slab-corner voxels rounded. The experiment did not change the maintained geometry and is not a production solution.

## Withdrawn — v0.5.5 global elliptical cross-sections

- [x] Synthetic geometry changed, but the maintained result showed severe bulbous-head, shoulder, torso, skirt, and limb distortion.
- [x] Do not re-enable by tuning radius or volume caps; a global central-run prior conflated unrelated body regions.

## Withdrawn — v0.5.6 guarded head-only profile shaping

- [x] The head-only superellipse trimmed geometry but left an incorrect protruding face/profile in the maintained result.
- [x] Restore the pre-profile silhouette/depth hull in v0.5.7; keep `profile-fusion.js` and tests isolated from production.

## Implemented — v0.5.7 profile rollback and deterministic face-camera tie-break

- [x] Remove global and head-only profile shaping from the production voxel loop.
- [x] Retain isolated research helpers and add regression coverage that profile shaping remains disabled.
- [x] Make front/side color selection deterministic for equal-facing normals, independent of upload order.
- [ ] Verify that a fresh maintained-character export improves face coloration; this release does not claim to solve head geometry.

## Implemented — v0.5.8 pair-local triangulated depth surfaces

- [x] Replace isolated constant-depth disks with bounded Delaunay triangles from short, depth-consistent matches from the same genuine camera pair.
- [x] Interpolate depth only on pixels inside the contributing view's foreground mask.
- [x] Keep radius-limited points when safe triangles cannot be formed.
- [x] Preserve the two-map carving vote, 45% occupancy-loss guard, and watertight rollback.
- [x] Report local triangles, supported image pixels, and actually refined volume voxels.
- [ ] Verify that the maintained character produces more than the previous 28 refined voxels and visibly improves its face/body surfaces. Synthetic tests do not establish that result.

## Implemented — v0.5.9 global multi-view track validation (visual validation pending)

- [x] Treat pairwise feature matches as candidate edges, then merge them into non-conflicting tracks with at most one observation per view.
- [x] Require each accepted track to be observed in at least three genuine views. Mirrored views are excluded from independent support.
- [x] Fit a shared orthographic 3D landmark from all track observations and reject tracks that exceed reprojection or normalized vertical-spread limits.
- [x] Add foreground-only CIELab appearance matching with bounded color disagreement and coarse height/hue/chroma region keys. These are local non-semantic cues; they do not label a region as face, hair, arm, or clothing.
- [x] Apply the known-angle matching and track fit to genuine diagonal views as well as cardinal views.
- [x] Retain redundant cycle edges as additional pair confirmation without adding duplicate view observations to a track.
- [x] Require region consistency before using a track to create a depth patch. Delaunay triangulation remains local to an exact camera pair and one coarse appearance/height region.
- [x] Preserve existing sparse landmark thresholds, two-independent-map carving vote, 45% occupancy-loss guard, foreground raster bounds, and watertight rollback.
- [x] Add deterministic tests for local Lab sampling, strong color mismatch rejection, appearance-region grouping, exact three-view point recovery, reprojection residuals, five-view/diagonal support, pair-only-match rejection, the existing dense/sparse cardinal cases, and local Delaunay patches.
- [ ] Run the full GitHub Actions audit and review a fresh browser reconstruction of the maintained character across front, diagonal, side, and rear rotations. Do not mark the output visually improved until it is demonstrably no longer a one-sided/ghosted model.

## Next major target — licensed deformable template, part-aware fitting, and global surface optimization

- [ ] Build persistent shared 3D feature tracks and refine both camera parameters and 3D points with robust global bundle adjustment. The v0.5.9 known-angle point fit is not camera-pose bundle adjustment.
- [ ] Track multiple foreground runs vertically and across cameras so hair, face, shoulders, arms, hands, torso, clothing, and legs receive distinct but connected geometric constraints.
- [ ] Use cross-view region topology and silhouette boundaries to build separate component-aware surface constraints; join regions only when multiple views support the same physical connection.
- [ ] Develop view-consistent part-aware profile lofting that avoids the failed global ellipse/superellipse approach.
- [ ] Select orthographic versus perspective camera models and estimate elevation / scale only when image evidence supports them.
- [ ] Replace isolated pair-local depth patches with globally regularized, connected surfaces and evaluate TSDF fusion, adaptive resolution, and dual contouring against the existing topology tests.
- [ ] Verify every geometry change on the maintained character at multiple azimuths. Watertightness and synthetic tests alone are not visual acceptance criteria.

## Deferred — v0.8.0 textures and richer asset support

- [ ] Camera-aware photo projection and color blending.
- [ ] UV unwrapping and texture atlas generation.
- [ ] Texture export in GLB and OBJ/MTL workflows.
- [ ] Point-cloud import/export and mesh interchange improvements.

## Completed — v0.4.9 staged GitHub Actions pipeline

- [x] Separate Upload, Audit, Make Pages, and Deploy Pages into four dependent jobs.
- [x] Pass the extracted repository snapshot and upload manifest between Upload and Audit as a short-lived artifact.
- [x] Keep original ZIPs on `main` until the full audit passes; failed Upload/Audit cannot commit or delete them.
- [x] Synchronize app-module and stylesheet cache checks against `package.json.version`.
- [x] Regenerate `FILE_INDEX.md` as an independent step before the full audit.
- [x] Build Pages from the exact audited commit SHA and deploy only after the `github-pages` artifact exists.
- [x] Generate commit subjects from exact ZIP filenames and include each archive's version and changed folder groups.
- [x] Keep the deleted `recover-pages-deploy.yml` optional recovery workflow deleted; manual `workflow_dispatch` retries later deployment stages.

## Completed — v0.4.10 color-consensus projection

- [x] Use the strongest-facing valid camera sample as the color anchor.
- [x] Reject contradictory front-facing samples above linear-RGB distance 0.22; blend only compatible samples.
- [x] Preserve vertical-face front/back fallback and deterministic tests.

## Withdrawn — v0.4.11 visibility-aware photo projection

- [x] Prototype per-view depth-buffer visibility and idealized plane tests.
- [x] Withdraw the production visibility gate in v0.4.12 after maintained screenshots showed more obvious facial color banding without a geometry improvement.
- [ ] Re-enable only after realistic character comparisons preserve facial/clothing detail.

## Completed — v0.4.12 to v0.4.14 color rollback and negative-space preservation

- [x] Restore v0.4.10 color-consensus sampling without the unverified visibility gate.
- [x] Detect foreground-bounded narrow silhouette gaps and preserve only runs supported on at least three neighboring scan lines.
- [x] Reject exterior background, wide gaps, isolated scanline candidates, and one/two-pixel slits.
- [x] Add deterministic gap, smoothing-field, and watertight output tests.
- [ ] Continue visual comparisons of maintained-character limb gaps; synthetic gaps alone do not prove anatomical correctness.

## Completed — v0.4.15 exact duplicate-view guard

- [x] Detect byte-identical files with sampled fingerprints followed by full chunked byte comparison.
- [x] Ignore later identical copies before decoding, masks, camera matching, slot assignment, mirroring, and carving.
- [x] Report which copy is retained and which filename is ignored.
- [ ] Add perceptual near-duplicate / same-pose detection without rejecting genuinely different views.

## Scope guardrails

- A visual hull is not photogrammetry or semantic body reconstruction; it cannot infer unseen concavities.
- The v0.4 perspective pose graph still has arbitrary translation scale and does not drive production carving. v0.5.9 adds global fitting of each landmark across known turntable azimuths, not camera-pose bundle adjustment. Only tracks observed in at least three genuine views and passing reprojection/silhouette checks may support local depth patches. This still does not create complete facial depth, separate arm surfaces, hair strands, or semantic body-part connectivity.
- The v0.5.5 and v0.5.6 profile experiments remain withdrawn. Production keeps the pre-profile silhouette/depth hull and guarded sparse depth support.
- Spatial vertex clustering is not full quadric-error edge-collapse decimation. It retains more geometry when further reduction would damage topology.
- A mirrored view assumes bilateral symmetry and cannot reveal unseen asymmetry.
- Background removal is edge-aware color processing, not semantic segmentation; difficult or touching boundaries may need optional correction.
- Gaussian filtering and marching tetrahedra reduce voxel stair-stepping but do not invent observed anatomy or hidden detail.
- Vertex colors are not UV textures. A successful export or watertight mesh is not proof of visually correct geometry.
- Photos remain local; mobile CPU and memory use remain first-class constraints.
