## Implemented — v0.8.2 guarded pair-local depth (synthetic validation passed; maintained character review pending)

- [x] Preserve the strict 3+ genuine-view fitter for shared landmark tracks and cross-view part-region identity.
- [x] Retain otherwise-unlinked, mutual pair matches only when they pass the existing appearance, vertical, triangulation, and all-silhouette checks.
- [x] Require at least six matches in the same two-view segmented-region pair and at least two bounded local Delaunay triangles before admitting pair-only depth.
- [x] Keep pair-only samples separate from 3+ view identities, lower their confidence, and key them to the exact camera pair and local source regions.
- [x] Preserve the two-independent-map carving vote, 45% volume-loss limit, and watertight-mesh fallback.
- [x] Add regression tests proving pair-only local patches alter the production occupancy volume while keeping the exported mesh closed.
- [ ] Review the maintained character at front, diagonal, side, and rear angles. Synthetic tests do not prove that its face, hair, limbs, or clothing are correct.
- [ ] Build a globally regularized, connected, part-aware surface only after real multi-angle captures support stable component identity and depth.


# Unflatten roadmap

## Implemented — v0.9.11 direct painting for limbs, face front and neck (maintainer review pending)

- [x] Reproduced v0.9.10 from the maintainer’s own marks; removed limb, hand, sock and shoe speckles and the chin band.
- [ ] Jagged jaw edge at three-quarter view, mitten hands, separate feet and hair, guided-mode regression test.
- Testing: read `# unflatten-marks` from `temp/<version>` OBJ, scale source photos into the 512 px mask canvas, render and compare.

## Implemented — v0.9.10 cleaner face opening and limbs (maintainer review pending)

- [x] Smooth hair opening, small nose, limbs textured from front/back inside the outline; OBJ exports carry `# unflatten-marks`.
- [ ] Pale oval on upper sleeves, blurred band under the chin, hand edges, separate feet, guided-mode regression test.
- Next session: read the marks line from `temp/<version>` OBJ exports and test with those exact points.

## Implemented — v0.9.9 separate face, hair window, skirt tray fix (maintainer review pending)

- [x] Six new marks build a face with a real nose inside an opened hair shell; leg tops are capped to thigh size.
- [x] Marks persist in browser storage for the same photos.
- [ ] Ragged face/jaw edges at three-quarter view, inner-leg streaks, separate feet, guided-mode regression test.

## Implemented — v0.9.8 Guided is the default (maintainer review pending)

- [x] Guided selected by default and no longer runs camera-pose matching.
- [x] Skirt stays clear of hands; photos are sampled slightly inside outlines to reduce pale edge streaks.
- [ ] Face structure (flat face, hair over one eye), separate hair and feet, saved marks across reloads, guided-mode regression test.

## Implemented — v0.9.7 precise point marking (browser-tested at phone size; maintainer review pending)

- [x] Typed X/Y, nudge arrows, 3x zoom, crosshair, mirrored and height-matched suggestions, marks kept until page reload.
- [x] Smoother head/torso rings, rounded limb tops.
- [ ] Skirt rim, pale side patches, inner-leg streaks, separate hair and feet, saved marks across reloads, guided-mode regression test.

## Implemented — v0.9.6 guided tap-to-mark character (rendered from maintainer photos; phone review pending)

- [x] Tap 15 front and 7 side points; build head, torso, arms, hands and legs as separate closed parts with photo textures.
- [ ] Fix square shoulders and skirt hem, eye distortion, inner-leg texture streaks, and give feet and hair their own parts.
- [ ] Save marks between rebuilds, zoom while marking, connect Fit Studio, add a regression test.

## Implemented — v0.9.5 profile face restored (maintained-character review pending)

- [x] Front-only face ownership now applies only to forward-facing surfaces (within 60°), so side photos paint the profile face again.
- [ ] Re-export and check profile and three-quarter views for a face, and for any doubled eye.
- [ ] Remove horizontal head banding (seen in v0.9.3 and v0.9.4) and replace the box-shaped head.
- [ ] Proposed: tap-to-mark face points (brows, eyes, nose, mouth, chin) on front and side photos, driving a real head template.

## Implemented — v0.9.4 anterior facial continuity and preserved profile relief (synthetic regressions passed; maintained-character review pending)

- [x] Replace the narrow frontal face ellipsoid texture lock with an anterior head band spanning the complete measured lateral head width from brow/hairline through chin.
- [x] Stop the front-owned face band before the rear skull so side/rear photographs remain eligible for hair texture outside the face.
- [x] Apply the same face band to per-vertex color sampling, all seven per-triangle atlas visibility samples, and bounded local frontal color continuation.
- [x] Raise default vertical profile fitting from 60 to 96 rows (maximum 112) without increasing the bounded implicit-grid dimensions.
- [x] Preserve a bounded portion of measured raw anterior side-profile relief through the forehead-to-chin height range so nose/lip/chin contour changes are not erased by uniform smoothing.
- [x] Add regressions proving a lateral temple cannot receive a second profile eye, rear hair remains profile-texturable, and a short synthetic nose protrusion survives profile smoothing.
- [ ] Re-export and inspect the maintained character at front, three-quarter, side, and rear angles. Confirm one continuous face, visible nose/chin profile, and no unacceptable loss of temple/rear-hair texture.

## Implemented — v0.9.3 posterior arm placement and continuous frontal face ownership (synthetic regressions passed; maintained-character review pending)

- [x] Move the hanging arm/hand depth prior behind the torso centreline, including measured side-view tracks and the no-side-data fallback; preserve the bounded left/right stagger.
- [x] Keep arm, palm, thumb, and inverse photo-coordinate mapping on the same posterior depth convention.
- [x] Expand face texture ownership to one frontal region spanning the hairline/brows, eyes, nose, mouth, and chin rather than only the tiny face-core ellipsoid.
- [x] Restrict both per-vertex color sampling and UV atlas ownership to the genuine Front camera inside that region; classify triangles using all seven visibility samples so a side-camera seam cannot slip across the facial boundary.
- [x] Continue nearby unobserved cheek/chin color only from directly observed, compatible frontal-face colors; preserve neutral fallback outside the bounded search radius.
- [x] Increase the face-to-head SDF blend radius so the small face volume joins the head surface more softly.
- [x] Add regressions for posterior arm placement, side-camera exclusion, triangle/region boundary crossings, local face-color continuation, and unchanged side-photo eligibility outside the face.
- [ ] Re-export the maintained character and review arms from front/side/oblique views plus the brows, eyes, nose, mouth, chin, and hairline at close range. The repository evidence currently contains screenshots of the v0.9.2 result, not a post-change export; visual acceptance remains pending.

## Implemented — v0.9.2 frontal texture ownership and conservative unobserved-surface color (synthetic regressions added; maintained-character review pending)

- [x] Restrict triangles inside the fitted face-core ellipsoid to the genuine Front camera so side-profile eye/cheek pixels cannot create a second face in oblique orbit views.
- [x] Keep all genuine views available for silhouette/profile fitting, side-depth measurements, and texture projection outside the frontal face-detail patch.
- [x] Stop projecting front/back photo rows onto top/bottom-dominant surfaces; those cameras do not observe crown or underside texture.
- [x] Continue color only from nearby directly observed mesh vertices using a bounded spatial lookup and linear-light, color-compatible blending; unsupported interiors remain neutral.
- [x] Add regressions for face-camera ownership, local color continuation, distant neutral fallback, and full unified-surface topology.
- [ ] Re-export the maintained character and inspect frontal face uniqueness at oblique views, crown texture overhead, skirt underside, and side/rear hair transitions.

## Implemented — v0.9.1 complete measured garment section and shared cross-section rounding (synthetic regression added; maintained-character review pending)

- [x] Extend the measured core signed-distance surface from normalized height 0.60 through 0.775, aligning the production garment envelope with the main measured skirt band through the measured 0.775 section end.
- [x] Keep measured lower-limb volumes fused through the skirt-to-thigh transition rather than replacing the garment with two limb-only sections above the hem.
- [x] Keep the same bounded local corner radius in geometry extraction and inverse photo-coordinate classification.
- [x] Use one shared rounding function for surface extraction and inverse photo-coordinate classification so Fit Studio texture projection remains registered.
- [x] Add a synthetic four-cardinal-view skirt fixture proving the lower garment retains its measured width and the output remains watertight.
- [ ] Re-export the maintained character and inspect skirt hem, thigh transition, side/rear contour, face, and diagonal views. Synthetic geometry tests do not establish visual likeness.

## Implemented — v0.9.0 measured-view constrained core geometry (synthetic silhouette regressions passed; maintained-character review required)

- [x] Retain the actual left/right projected bounds of the central foreground run from each genuine source view at every height section.
- [x] Convert those intervals into camera-consistent half-plane constraints using the same `X*cos(angle) + Z*sin(angle)` projection as photo mapping.
- [x] Build a softly rounded convex intersection of the measured strips instead of forcing the head/torso/garment cross-section into one fitted ellipse with fixed neck/shoulder scaling.
- [x] Apply Fit Studio width/depth controls to the measured constraints and use the identical constrained field for inverse photo-coordinate classification.
- [x] Keep the prior ellipse only as a conservative fallback when the available view directions cannot bound a cross-section.
- [x] Add regressions for bounded view intersections, measured projection support, preserved asymmetric intervals, and release-preflight capability retention.
- [ ] Re-export the maintained character and inspect crown, shoulders, torso, skirt, side/rear contour, and underside; synthetic tests do not establish improved anatomy.
- [ ] Replace procedural arm/leg/face proxies with a validated deformable template only after a suitable licensed asset and fitting method are available.


This document records implementation status. Move an item to **Completed** only after implementation is present, deterministic tests pass, and behavior is verified. A synthetic regression alone does not prove the maintained character looks correct.

**Current application baseline:** `v0.9.11` — Template-guided is the selected browser-based development path with local Fit Studio corrections and continuity-regularized front/back limb contour assignment. The older directional visual-hull method remains available as a coarse, potentially blocky fallback; it is not the target model quality. The v0.6.3 constrained yaw-only camera-angle refinement remains active where identifiable. The template proxy remains experimental and requires maintained-character visual validation.

## Completed — v0.8.7 release-preflight forward compatibility

- [x] Confirmed both v0.8.7 archives were validated and extracted by the Upload job; the earlier failure occurred later in Audit, before repository commit.
- [x] Replace hard-coded v0.8.6 feature-preservation whitelists with semantic minimum-version checks for edge-preserving colors, the UV atlas, and sleeve geometry.
- [x] Verified the consolidated ZIP batch completed the repository audit, source commit, Pages artifact creation, and deployment (GitHub Actions run #125).

## Implemented — v0.8.8 depth-continuous axial color fallback (synthetic regression added; maintained-character review pending)

- [x] Replace the top/bottom surface camera switch based on `normal.z` with a smooth weight derived from canonical model-space Z position.
- [x] Historical front/back axial blending was implemented, then superseded in v0.9.2 after maintained orbit evidence showed these cameras do not observe crown/underside texture and caused repeated patterns.
- [x] Keep foreground-only sampling, source-pixel distance limits, ordinary camera-facing multi-view consensus, UV atlas visibility guards, and mobile grid limits unchanged.
- [x] Add regressions proving that normal sign changes do not switch crown colors, front/rear depth chooses the matching axial view, compatible colors blend smoothly, and conflicting views do not ghost.
- [ ] v0.9.2 re-export review: verify neutral/locally continued crown and underside color from overhead and oblique angles.

## Implemented — v0.8.7 continuity-regularized limb contour assignment (synthetic regression added; maintained-character review pending)

- [x] Retain all plausible detached front/back silhouette runs at each sampled height instead of greedily taking the nearest run independently.
- [x] Assign each arm and leg contour through a bounded dynamic-programming path that penalizes abrupt center, thickness, and torso-gap changes.
- [x] Allow missing mask rows without forcing a switch to an unrelated foreground fragment; interpolate only after the selected observations are collected.
- [x] Keep front/back views as the only source of bilateral limb identity; side views continue to constrain unsigned depth only.
- [x] Add regressions for competing nearby runs, a short missing-row gap, and integration into the template contour fitter.
- [ ] Re-export the maintained character and inspect arm/sleeve paths, wrists, hands, legs, and skirt transitions from front, back, and diagonal views. Synthetic tracking tests do not prove the selected runs correspond to anatomy in every illustration.

## Implemented — v0.8.6 photo-space-preserving Fit Studio deformation (maintained-character visual review pending)

- [x] Keep adjusted geometry positions/normals separate from inverse-mapped original photo coordinates.
- [x] Invert the nearest SDF contributor's local deformation for the core, face, arms, legs, hands, thumbs and shoes.
- [x] Use original photo coordinates consistently for vertex-color sampling, UV projection, foreground checks and camera depth buffers.
- [x] Scale horizontal grid counts with the adjusted envelope, within mobile/desktop caps sized for the full +35% range, so slider changes do not coarsen horizontal voxel spacing.
- [x] Add regressions for the inverse coordinate stream, atlas mapping after deformation and stable grid dimensions.
- [ ] Compare the maintained character from front, both sides, back and diagonal orbit views; verify face features, hems, wrists and sleeves stay registered after large positive/negative adjustments.
- [ ] Refine part-specific measurements from occluding side-view silhouettes; the current four photos cannot uniquely reveal hidden torso/arm depth.

## Implemented — v0.8.5 local Fit Studio (bounded proxy corrections; visual review pending)

- [x] Add a mobile-friendly local editor panel to the experimental template-guided mode while making Template-guided the browser's default development path; the older blocky visual hull remains an optional fallback.
- [x] Expose bounded head width/depth, shoulder width, torso width/depth, sleeve thickness, hand size, skirt flare, leg spacing and leg thickness controls.
- [x] Apply corrections through smooth height-localized SDF dimensions and bilateral leg offsets before isosurface extraction, texture projection and UV assignment.
- [x] Keep source photos in memory, preserve the current orbit on a correction rebuild, and record applied values in mesh diagnostics.
- [x] Add regressions for adjustment bounds, geometry-path integration and diagnostics.
- [ ] Use the maintained character to tune the corrections and review silhouette, face, sleeves, skirt hem, hands and rear transitions. The controls are an editing aid, not an automatic anatomy solver.

## Implemented — v0.8.4 world-space mesh winding and top-bottom-surface texture fallback (synthetic regressions added; maintained-character review pending)

- [x] Correct the Y component of the SDF finite-difference gradient for the grid whose row index increases downward in world space.
- [x] Keep upward/downward-dominant triangles off grazing horizontal-camera UV projection; preserve source vertex colors via the neutral atlas fallback.
- [x] Route top/bottom faces to the axial vertex-color fallback; v0.8.8 supersedes normal-Z camera switching with a continuous model-depth blend.
- [x] Add regressions for outward top/bottom normals, top/bottom-facing color sampling, and top/bottom-dominant atlas fallback.
- [ ] Re-export and inspect crown, shoulder/underarm joins, skirt underside, and lower legs from the maintained four-photo character; synthetic orientation tests are not visual acceptance.
- [ ] Continue the larger geometry roadmap: semantic/part-aware fitting and a verified deformable humanoid template remain unresolved.

## Implemented — v0.8.3 portrait-aware depth visibility and triangle-edge protection (synthetic regressions passed; maintained-character review pending)

- [x] Preserve camera aspect ratio when building bounded orthographic depth buffers; use a uniform scale and source-pixel-aware lookup distances.
- [x] Replace the one-sided depth test with a bounded agreement test that rejects both behind-surface samples and unsupported points that do not match the rasterized surface.
- [x] Validate triangle corners, all three edge midpoints, and centroid before assigning one source camera to a whole UV triangle.
- [x] Keep uncertain/occluded faces on the neutral atlas tile with original vertex-color fallback; expose mask, depth-mismatch, and missing-depth rejection counts.
- [x] Add regressions for an edge-midpoint occluder and portrait-camera depth-buffer aspect ratio.
- [x] Keep mesh geometry, mobile volume limits, the default visual-hull path, offline processing, and zero-API architecture unchanged.
- [ ] Re-export the maintained four-photo character and inspect face/hair seams, both profiles, sleeve joins, skirt hem, and rear texture before accepting the release visually.

## Implemented — v0.8.2 shared side registration and frontmost UV projection (synthetic regressions added; maintained-character review pending)

- [x] Replace template-only bbox-seeded centering with the shared widest-mid-body foreground-run centerline used by the production turntable coordinate system.
- [x] Record each genuine camera's registered centerline and offset from its foreground bounding-box midpoint.
- [x] Add a bounded orthographic mesh z-buffer per genuine camera for template UV assignment.
- [x] Require triangle centroid and corners to pass both the foreground-mask guard and frontmost-surface depth check; send occluded faces to the neutral fallback tile.
- [x] Add regressions for a side-view bbox offset selecting a detached arm, and for overlapping camera-facing mesh layers.
- [x] keep the older blocky directional visual hull as an optional fallback, and preserve local-only processing, mobile grid limits, and the no-API architecture.
- [ ] Re-export the maintained four-photo character and verify that both side views center the torso consistently, arms remain attached and distinct, and face/hair texture no longer spills across hidden surfaces.

## Implemented — v0.8.1 side-view limb separation and hand volume (synthetic regression passed; maintained-character review pending)

- [x] Give left/right sleeves a small mirrored fore/aft offset derived from measured unsigned side-depth magnitude; the side image does not identify named near/far arms.
- [x] Bound sleeve offset by measured radius and preserve front/back lateral centerline tracks.
- [x] Replace the tiny spherical hand proxy with a larger wrist-to-palm volume and fused thumb mass.
- [x] Add output diagnostics and a watertight single-surface regression for stagger, palm dimensions, and thumb count.
- [ ] Inspect both side views, shoulder joins, palms, skirt-to-thigh transition, and rear silhouette in a maintained-character export.

## Implemented — v0.8.0 per-triangle multi-view UV photo atlas (synthetic/export regressions passed; maintained-character visual review pending)

- [x] Pack genuine source views into an atlas; mirrored images are not independent photos.
- [x] Assign camera-facing triangles only when centroid and corners pass foreground-mask/two-pixel guards.
- [x] Duplicate vertices only at source-view UV seams; retain source positions, normals, topology, and vertex-color fallback.
- [x] Export PNG atlas and `TEXCOORD_0` in standard and compact GLB. OBJ remains vertex-color-only.
- [ ] Review face, hairline, garment patterns, and camera seams from front, diagonal, side, and rear views.

## Implemented — v0.7.9 edge-preserving template color sampling

- [x] Preserve line-art edges using linear-RGB-aware tap rejection in high-contrast neighborhoods.
- [x] Keep foreground-only interpolation and two-pixel registration guard.
- [ ] Review face, hairline, plaid, and clothing edge clarity on maintained images.

## In progress — v0.7.8 measured volumetric arm and leg depth

- [x] Fit bounded side-depth tracks for arms and lower limbs; side depth is unsigned and shared.
- [x] Keep front/back views as the sole source of bilateral limb identity.
- [ ] Review arm thickness, wrist/hand transitions, thigh/calf proportions, and side silhouette on maintained output.

## Completed — v0.7.8 ZIP extraction persistence and repeatable audit-preflight repair

- [x] Confirmed Upload validates and extracts ZIP contents successfully in its isolated Actions runner and transfers an expanded source snapshot to Audit.
- [x] Clarified that extraction is temporary until Audit passes; failed audits leave the original ZIP in uploads/ and do not publish extracted source files to main.
- [x] Made the template-quality Handoff migration guard preserve current and future proxy-version labels instead of assuming only v0.7.3/v0.7.4 wording.
- [x] Added a release-preflight regression proving two preparation passes do not downgrade the Handoff proxy invariant.
- [ ] Verify the repaired v0.7.8 ZIP pair completes the full GitHub Actions audit and Pages deployment.

## Implemented — v0.7.7 asymmetric side-profile body fitting

- [x] Measure per-height fore/aft bounds from genuine Right/Left views and transform both into canonical depth.
- [x] Preserve per-height profile centers as well as radii, with bounded offsets and symmetric fallback.
- [ ] Review front, diagonals, both sides, and rear before accepting visual proportions.

## Implemented — v0.7.6 consistent template side-camera projection

- [x] Use the shared right-handed `X*cos(θ) + Z*sin(θ)` photo projection for opposed side cameras.
- [x] Add asymmetric horizontal-gradient regressions for Right/Left sampling.
- [ ] Re-export maintained character and verify face, hair, clothing, arms, and rear texture placement.

## Implemented — v0.7.5 connected-side depth fitting and contained face proxy (synthetic regression passed; maintained-photo review pending)

- [x] Measure complete side silhouette rows when sleeve and torso form one connected foreground component.
- [x] Keep side depth unsigned and bounded; front/back contours retain left/right arm identity.
- [x] Reduce face-core projection and extend conservative shoulder/hip blending.
- [ ] Verify side-depth support, shoulder placement, and face envelope on maintained output.

## Implemented — v0.7.4 side-fitted limb depth and conservative boundary repair (synthetic validation passed; maintained-character review pending)

- [x] Retire detached-sleeve-only fitting after zero support on connected masks; use full-row side silhouette depth.
- [x] Preserve front/back bilateral identity, mirrored leg stagger, and tiny-loop-only boundary repair.
- [ ] Recheck arm/hand placement, leg separation, crown closure, and topology on maintained output.

## Implemented — v0.7.3 foreground-safe color projection and joint transitions (synthetic validation passed; maintained-character review pending)

- [x] Use foreground-only masked bilinear interpolation and reject distant mask misses.
- [x] Blend compatible color views in linear light and reject conflicting samples.
- [x] Limit strongest smooth-union blending to shoulder/hip attachment zones.
- [ ] Verify face readability, sleeves, skirt hem, side silhouette, and rear appearance.

## Implemented — v0.7.2 unified smooth-union surface (synthetic topology validation passed; maintained-character review pending)

- [x] Replace separately capped component shells with one smooth-union SDF surface.
- [x] Blend head/neck/trunk/garment core with contour-guided appendages and extract with marching tetrahedra.
- [ ] Compare maintained character from front, back, both profiles, and diagonals.

## Implemented — v0.7.1 contour-fitted component proxy

- [x] Derive left/right limb tracks from genuine front/back silhouettes and correct rear-view horizontal sign.
- [x] Fit jacket/skirt/leg transitions and preserve one connected core.
- [ ] Verify real photo masks yield correct limb traces from every supplied angle.

## Implemented — v0.7.0 template-guided component-profile prototype

- [x] Add an opt-in template selector; retain the older blocky visual-hull as an optional fallback.
- [x] Fit shared height-normalized profiles from genuine views and construct separate component-aware proxy volumes.
- [ ] Replace proxy with a properly licensed deformable humanoid base mesh, real skeleton, skin weights, and validated part-aware fitting when an appropriate asset is verified.

## Implemented — v0.6.x measured depth and local surface refinement

- [x] v0.6.0 edge-bounded image-component correspondence and balanced feature selection; no semantic labels.
- [x] v0.6.1 historical vertex-color visibility prototype was withdrawn after facial banding; keep its tests distinct from the newer template UV z-buffer.
- [x] v0.6.2 guarded pair-local depth; pair-only matches never create global identity.
- [x] v0.6.3 bounded yaw-only turntable calibration when the camera layout is identifiable.
- [x] v0.6.4 first-visible free-space carving with two-camera vote and 45% occupancy-loss guard.
- [x] v0.6.5 local observed-depth surface projection without adding faces.
- [x] v0.6.6 graph-regularized corrections over directly measured vertices and at most one compatible existing-edge neighbor ring.
- [ ] Inspect the maintained character at front, diagonal, side, and rear rotations; synthetic tests do not prove anatomy or likeness.

## Earlier foundations and experiments

- v0.5.9: persistent multi-view landmark tracks require at least three genuine views, robust reprojection, silhouette containment, and non-semantic appearance consistency. Pair-local Delaunay patches remain bounded and sparse.
- v0.5.8: pair-local triangulated depth surfaces, guarded by multi-camera agreement, volume-loss cap, and watertight rollback.
- v0.5.7: withdrew profile shaping and retained deterministic front/side color tie-breaks.
- v0.5.5/v0.5.6: global elliptical and head-only superellipse profile fusion withdrawn after maintained-character distortions; never reconnect.
- v0.5.0: perspective stereo prototype retained as research-only because maintained orthographic test images did not support reliable perspective depth.
- v0.4.x: FAST/BRIEF feature matching, camera pose graph diagnostics, shared-scale orthographic depth, export/topology safeguards, staged Upload → Audit → Make Pages → Deploy Pages workflow, color consensus, and negative-space protection.
- v0.3.x: automatic edge-connected background removal, named directional slots, eight-angle support, mirrored missing-side fallback, local mesh generation, and OBJ/GLB exports.
- v0.1–v0.2: static GitHub Pages shell, browser-local reconstruction, orbit preview, touch controls, incremental photo handling, duplicate removal, tests, handoff, and CI foundations.

## Next major target — licensed deformable template, part-aware fitting, and global surface optimization

- [ ] Build persistent shared 3D feature tracks and refine camera parameters and 3D points with robust global bundle adjustment. The v0.5.9 known-angle point fit is not camera-pose bundle adjustment.
- [ ] Track multiple foreground runs vertically and across cameras so hair, face, shoulders, arms, hands, torso, clothing, and legs receive distinct but connected geometric constraints.
- [ ] Use cross-view region topology and silhouette boundaries to build component-aware surface constraints; join regions only when multiple views support the same physical connection.
- [ ] Develop view-consistent part-aware profile lofting without reviving the failed global ellipse/superellipse approach.
- [ ] Select orthographic versus perspective camera models and estimate elevation/scale only when image evidence supports them.
- [ ] Replace isolated pair-local depth patches with globally regularized connected surfaces; evaluate TSDF fusion, adaptive resolution, and dual contouring against existing topology tests.
- [ ] Verify every geometry change on the maintained character at multiple azimuths. Watertightness and synthetic tests alone are not visual acceptance criteria.

## Deferred — point clouds and mesh interchange

- [ ] Improve point-cloud import/export and broader mesh interchange.
- [ ] Expand OBJ/MTL texture workflows only when real UV/texture support is validated for those formats.

## Scope guardrails

- A visual hull cannot infer unseen concavities or hidden anatomy. A watertight model is not proof of correct shape.
- Mirrored views assume bilateral symmetry; they cannot reveal unseen asymmetry.
- Background removal is edge-aware color processing, not semantic segmentation; difficult/touching edges may need optional correction.
- Vertex colors and photo atlases preserve observed appearance but do not create semantic anatomy, hair strands, fingers, a skeleton, or skin weights.
- Photos remain local, API use remains zero, and mobile CPU/memory remain first-class constraints.
