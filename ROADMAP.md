# Unflatten roadmap

This document records implementation status. Move an item to **Completed** only after its implementation is present, deterministic tests pass, and the behavior has been verified.

**Current application baseline:** `v0.5.8` — keeps the v0.5.7 silhouette/depth hull and deterministic face-camera tie-break, and upgrades sparse orthographic depth from isolated constant-depth circles to bounded pair-local Delaunay depth surfaces. Triangles may use only matches accepted from the same genuine camera pair, must remain short and depth-consistent, and are interpolated only inside the original foreground mask. Two independent camera maps must still agree before carving. The withdrawn v0.5.5/v0.5.6 profile experiments remain disabled. This creates more continuous measured local patches, not semantic anatomy or a complete character surface; component-aware region tracking, global landmark bundle adjustment, perspective/elevation calibration, metric scale, and hidden concavity inference remain unfinished.

## Completed — v0.4.8 multi-view color continuity

- [x] Blend colors from all valid front-facing photographs using smooth angle-confidence weights.
- [x] Blend in linear light, then preserve source sRGB in the reconstruction mesh for existing OBJ/GLB export paths.
- [x] Retain the real front/back sampling fallback for top and bottom surfaces where no horizontal camera faces the normal.
- [x] Add deterministic tests proving back-facing views do not contaminate visible colors and vertical faces retain their fallback.

## Completed — v0.1.x foundation

- [x] Static GitHub Pages app using native JavaScript ES modules.
- [x] Browser-side multi-photo loading and local image processing.
- [x] Deterministic silhouette visual-hull carving and mesh export.
- [x] Three.js orbit/zoom preview with touch controls.
- [x] ZIP dropzone workflow, safe archive-path checks, audit, commit, and Pages deployment.
- [x] Preserve the exact uploaded ZIP filename in single-upload commit titles (`upload <archive>.zip`) and list per-archive version, affected folders, and file counts in the commit body.
- [x] Repository handoff, README, roadmap, file index, and pipeline specification.

## Completed — v0.2.x reliable photo handling

- [x] Incremental photo selection, duplicate handling, and individual photo removal.
- [x] Per-photo camera azimuth values passed through carving and color projection.
- [x] Conservative detached-component cleanup and small-hole filling with deterministic tests.
- [x] Repository audit for JS syntax, relative imports, exports, and file-index freshness.

## Completed — v0.3.3 directional silhouettes

- [x] Replace implicit selection-order angles with named Front / Right / Back / Left direction slots.
- [x] Preserve each photo's direction, infer Front / Back / Left / Right from explicit filename tokens, and support removing any one photo without resetting the rest.
- [x] Require Front, Back, and at least one side profile before reconstruction.
- [x] Mirror the available side silhouette when its opposite side photo is missing.
- [x] Sample edge palettes and grow only border-connected background.
- [x] Add an inspectable per-image mask preview and optional Remove background / Keep subject brush correction.
- [x] Reuse edited masks during reconstruction and mirror both mask and color buffer for the missing side.
- [x] Register all views to their subject bounds and correct cardinal projection mapping.
- [x] Estimate independent front width, height, and side depth.
- [x] Add face-facing photo color projection and volume-preserving Taubin smoothing.
- [x] Add deterministic tests for directions, mirroring, mask bounds, and non-cubic dimensions.

## Completed — v0.3.4 automatic matte and color fidelity

- [x] Increase edge-palette sampling density to follow plain and gently graded photo backgrounds.
- [x] Require local color continuity on every background flood step, even when a candidate pixel matches the edge palette, protecting enclosed pale subject details and visible color boundaries.
- [x] Make automatic background removal the normal workflow; remove the tolerance slider from the visible UI while preserving optional touch-up.
- [x] Convert source sRGB channels to linear-light RGB for Three.js and GLB, while keeping OBJ vertex colors in sRGB.
- [x] Use real front/back photo samples for top and bottom surfaces instead of a flat grey fallback.
- [x] Reduce viewer exposure, remove the green-tinted fill light, and disable filmic color compression.
- [x] Increase the reconstruction sampling grid to 96³ on mobile and 128³ on desktop, with the mask bounded at 480 / 512 pixels.
- [x] Add regression tests for edge-aware matte behavior, enclosed highlights, linear color conversion, and vertical-face color selection.

## Completed — v0.3.5 eight-angle silhouette coverage

- [x] Support up to eight reference photos per object.
- [x] Add Front-right, Back-right, Back-left, and Front-left slots at 45° increments.
- [x] Infer diagonal directions from filenames and allow manual reassignment.
- [x] Mirror a missing turntable half only when no real photograph constrains that half.
- [x] Keep the four-view minimum workflow while recommending diagonal views for a tighter silhouette envelope.
- [x] Add deterministic tests for eight slots, filename inference, view mirroring, and eight-angle normalization.

## Completed — v0.4.x: feature matching and camera pose graph

- [x] Local FAST-9 corner detection and oriented BRIEF descriptors on foreground pixels.
- [x] Adaptive mutual nearest-neighbor descriptor matching across every unordered view pair, including loop-closure candidates.
- [x] Normalized eight-point fundamental-matrix estimation with deterministic RANSAC and Sampson-error filtering.
- [x] Pinhole intrinsics initialization from an explicit focal-length prior.
- [x] Essential-matrix decomposition with positive-depth selection for relative rotation and translation direction.
- [x] Per-pair feature, inlier, epipolar-error, and pose-confidence diagnostics in the reconstruction status.
- [x] Camera graph consistency checks across all reliable relative-pose links.
- [x] Robust global rotation averaging and arbitrary-scale translation-direction graph refinement with loop-closure residual diagnostics.
- [ ] Landmark-based global bundle adjustment with shared 3D feature tracks and reprojection-error minimization.
- [ ] Feed calibrated camera geometry into the reconstruction volume rather than diagnostics only.

## Completed — v0.4.4 export size compatibility

- [x] Add streaming gzip serialization for full-resolution OBJ using the browser-native Compression Streams API.
- [x] Preserve exact OBJ vertex positions, face indices, and per-vertex sRGB colors after decompression.
- [x] Report compressed and uncompressed byte counts and add a dedicated `.obj.gz` download for GitHub storage.
- [x] Add compression round-trip regression tests without adding dependencies or uploading photos.

## Completed — v0.4.5 surface topology and release cache reliability

- [x] Retain very small nonzero-area marching-tetrahedra faces; the previous absolute area cutoff could remove narrow surface patches and create open boundary edges.
- [x] Derive the reported face count from triangles actually emitted after the geometric-zero check.
- [x] Add a deterministic 96³ stress regression with fragmented silhouette interiors and assert zero boundary / non-manifold edges.
- [x] Put the full-resolution `.obj.gz` action first in the export panel, clearly labeled for GitHub, and detect browser gzip support before enabling it.
- [x] Version the app entry module, its source-module imports, and CSS URL so a deployed update cannot silently reuse cached JavaScript and leave the new gzip button disabled.

## Completed — v0.4.6 lossless GLB archive export

- [x] Add a native `.glb.gz` export alongside the normal direct-import `.glb` file.
- [x] Stream the generated GLB Blob through browser-native gzip without changing the GLB payload.
- [x] Report the original and compressed archive sizes and the compression percentage.
- [x] Add deterministic gzip decompression round-trip coverage that compares every restored GLB byte with the source.
- [x] Keep raw GLB and OBJ downloads available; document that gzip archives must be decompressed before importing into tools that do not accept gzip-wrapped models.

## Implemented — v0.5.0 initial perspective-stereo prototype (superseded for production)

- [x] Prototype foreground census matching along epipolar lines using pairwise pinhole poses and an approximate focal-length prior.
- [x] Add positive-depth, reprojection, triangulation-angle, multi-view support, occupancy-loss, and topology safety checks.
- [x] Retain its deterministic synthetic tests and helper module for future calibrated perspective capture.
- [x] Keep the perspective stage out of production after the maintained orthographic character set remained on the silhouette fallback; do not treat synthetic success as evidence that the user's images fused.

## Completed implementation — v0.5.1: known-angle orthographic turntable depth

- [x] Reuse foreground-only oriented BRIEF landmarks from camera analysis, then match them with mutual-nearest, descriptor-uniqueness, and normalized-height constraints.
- [x] Triangulate normalized 3D points directly from assigned cardinal turntable azimuths and registered foreground bounds, without the pinhole focal-length prior.
- [x] Reject matches outside the shared multi-view silhouettes and build locally supported per-view depth maps only from accepted adjacent cardinal pairs.
- [x] Carve voxels behind supported surfaces using the established turntable projection, retaining the existing 45% occupancy-loss and watertight-topology rollback.
- [x] Keep mirrored views out of independent depth support and preserve the exact silhouette fallback when fewer than three real views or enough landmarks are unavailable.
- [x] Add synthetic coordinate, matching, depth-map, voxel-carving, production integration, and weak-view fallback tests, including near/far sign checks for all four cardinal camera directions.
- [x] Keep a persistent viewer diagnostic that reports whether depth fusion activated and why the silhouette fallback was retained, even after export status messages change.
- [ ] Verify a new browser export from the maintained character images actually activates this path and changes the model hash; synthetic tests do not establish that.

**Still upcoming:**

- [ ] Landmark-based global bundle adjustment for perspective/oblique capture using shared 3D feature tracks and robust reprojection minimization.
- [ ] Improve landmark matching for rotated, stylized, low-texture, and independently illustrated views.
- [ ] Add robust perspective/orthographic camera-model selection and camera-direction consistency checks.
- [ ] Marching Cubes or dual contouring surface extraction and depth-aware surface regularization.
- [ ] Surface cleanup, mesh decimation, and scale calibration support.
- [ ] Investigate multi-view body-part structure and view-consistent shape constraints; do not imply semantic anatomy is available until implemented and tested.

## Completed implementation — v0.5.2: sparse orthographic landmark support

- [x] Lower the production per-pair minimum from 24 to 6 only after each match passes mutual descriptor checks, normalized-height tolerance, orthographic triangulation, and every real silhouette constraint.
- [x] Lower the multi-pair aggregate minimum to 24, while still requiring at least two independent cardinal pairs and depth maps for at least three genuine views.
- [x] Let each accepted two-view triangulation support a small local image neighborhood; when neighborhoods overlap, reject conflicting depths using the existing local spread test rather than averaging them into a false surface.
- [x] Keep local depth support bounded, retain the 45% maximum occupancy-loss guard, and restore the original silhouette volume if mesh topology is not watertight.
- [x] Add a sparse seven-landmark-per-pair regression and production reconstructor integration test proving that the volume changes and the result remains watertight; retain a fallback test below the minimum support.
- [ ] Verify the next browser export from the maintained character images actually activates depth carving and visibly improves the model. Synthetic tests do not establish visual improvement.


## Completed implementation — v0.5.3: shared-scale registration and depth consensus

- [x] Express front width, side depth, diagonal projection, landmark coordinates, color sampling, and depth carving in one shared height-normalized physical coordinate frame. Per-view half-width normalization is no longer used for cross-camera ray intersection.
- [x] Register each view's horizontal origin to a robust mid-body centerline estimated from the median center of the widest foreground run across torso/skirt rows, reducing shifts caused by asymmetrical hair and outlying arms.
- [x] Require at least two distinct camera depth maps to agree that a voxel lies behind observed surfaces before removing it; a single sparse landmark patch cannot create a through-hole.
- [x] Require a narrow negative-space channel to be supported by at least two independent silhouettes before extending it through the volume as protected air.
- [x] Add regression tests for front/side scale agreement, torso-centerline registration, four cardinal projection consistency, single-view hole rejection, and multi-view depth agreement.
- [ ] Verify the next browser export visually improves the face, torso, and arm placement; synthetic geometry tests cannot prove anatomy or proportions for the maintained character set.

## Withdrawn experiment — v0.5.4 smooth-min cross-view profile fusion

- [x] The smooth-min profile pass was integrated and its synthetic test passed.
- [x] The maintained v0.5.4 browser result was compared against v0.5.3. Both compressed OBJ and GLB exports had identical Git blob hashes, and the viewer reported `0 slab-corner voxels rounded across 4 views`.
- [x] The experiment therefore did not change the maintained character geometry. It is superseded; do not describe it as successful continuous profile fusion.

## Withdrawn — v0.5.5 global elliptical cross-sections

- [x] The global Front/Back × Right/Left elliptical cross-section operation was enabled and produced a substantial geometry change in synthetic integration tests.
- [x] The maintained character screenshot then showed severe bulbous-head, shoulder, torso, skirt, and limb distortion. The global operation is not an acceptable production result and must not be re-enabled by simply changing its radius.
- [x] The failure was caused by applying a single central-run cross-section prior across unrelated body regions that share image rows; a watertight mesh did not make the shape anatomically or visually correct.

## Withdrawn — v0.5.6 guarded head-only profile shaping

- [x] The head-only superellipse changed the maintained output geometry, trimming 25,361 voxels, but the submitted screenshot still showed an incorrect protruding face/profile and failed the user's three visual checks.
- [x] The pass is withdrawn from production in v0.5.7. Its synthetic topology tests did not establish a correct face surface; the profile-fusion module is retained only as isolated research code.
- [x] Restore the pre-profile silhouette/depth hull rather than carrying forward a geometric operation that failed the actual character comparison.

## Implemented — v0.5.7 profile rollback and deterministic face-camera tie-break

- [x] Remove global and head-only cross-section profile shaping from the production voxel loop; retain the pre-profile silhouette hull and existing guarded orthographic depth carving.
- [x] Keep profile-fusion helpers and unit tests isolated from production; add a production regression proving profile shaping remains disabled and the restored mesh remains watertight.
- [x] Make dominant camera selection deterministic when front and side views have equal facing weight. Choose the axis most aligned with the surface normal and prefer Front/Back for exact face-facing ties, regardless of photo upload order.
- [x] Add a color-projection regression that permutes front/side input order at a 45° face-facing normal and verifies the same front portrait remains the anchor.
- [x] Update viewer status and diagnostics to stop claiming head-profile shaping is active; report when only cardinal views leave the face-front/profile transition underconstrained.
- [ ] Verify a fresh browser export visually improves face coloration on the maintained character. This release intentionally does not claim to solve head geometry.

## Upcoming — v0.6.0: part-aware shape reconstruction and global alignment

- [ ] Build shared landmark tracks across all views and refine camera poses / 3D points with robust global bundle adjustment.
- [ ] Track multiple foreground runs vertically and across cameras so shoulders, arms, hands, legs, hair, and clothing can receive separate but connected cross-section constraints.
- [ ] Add view-consistent part-aware profile lofting; preserve gaps only when multiple views support them, and join surfaces where the front and side contours describe the same part.
- [ ] Select orthographic versus perspective camera models and estimate elevation / scale only when supported by image evidence.
- [ ] Replace local depth patches with globally regularized depth surfaces and evaluate Marching Cubes / dual contouring against the current topology tests.

## Deferred — v0.7.0: textures and richer asset support

- [ ] Camera-aware photo projection and color blending.
- [ ] UV unwrapping and texture atlas generation.
- [ ] Texture export in GLB and OBJ/MTL workflows.
- [ ] Point-cloud import/export and mesh interchange improvements.

## Completed — v0.4.9 staged GitHub Actions pipeline

- [x] Separate Upload, Audit, Make Pages, and Deploy Pages into four independent jobs with explicit `needs` dependencies.
- [x] Pass the extracted repository snapshot and upload manifest between Upload and Audit as a short-lived artifact.
- [x] Keep original ZIPs on `main` until the full audit passes; a failed Upload/Audit run cannot commit or delete them.
- [x] Synchronize app-module and stylesheet cache checks against `package.json.version` rather than a hard-coded release number.
- [x] Make file-index regeneration an independent script before the full repository audit.
- [x] Remove any audit dependency on the deleted optional recovery workflow.
- [x] Make Pages check out the exact audited commit SHA; gate Deploy Pages on the uploaded Pages artifact job.
- [x] Generate commit subjects from the source ZIP name and include a per-ZIP mapping of semantic version to changed repository folders in the commit body.
- [x] Include the processed ZIP names, source versions, changed folder groups, and generated metadata in each audit commit for quick history lookup.
- [x] Prevent the bot's audited commit from recursively triggering another ZIP-processing run.
- [x] Make the legacy v0.4.8 audit patcher recognize the newer v0.4.10 conflict/consensus test suite and preserve its stronger assertions instead of requiring the obsolete return marker.
- [x] Verify all four jobs complete successfully on GitHub Actions after the four-stage workflow was installed.
- [x] Retain ZIPs when the first audit failed, install the compatibility correction, then confirm the subsequent four-stage run passes before ZIP deletion.

## Completed — v0.4.10 robust color-consensus projection

- [x] Use the strongest-facing valid camera sample as the color-consistency anchor for each surface vertex.
- [x] Reject incompatible front-facing samples when their linear-RGB distance from the anchor exceeds 0.22; do not average contradictory features into a ghosted result.
- [x] Preserve linear-light blending for samples that agree, plus the existing front/back fallback for vertical surfaces.
- [x] Add deterministic regression tests for conflicting red/blue camera samples, compatible neighboring samples, and back-facing exclusion.
- [x] Re-run the full reconstruction quality and topology suites in the repository audit. Visual comparison of a new browser export remains pending.

## Withdrawn — v0.4.11 visibility-aware photo projection

- [x] Prototype a compact per-view orthographic depth buffer and add idealized front/rear and side-camera plane tests.
- [x] Review the archived v0.4.10 and v0.4.11 character screenshots. v0.4.11 shows more obvious facial color banding, while both screenshots report the same vertex/triangle counts and dimensions.
- [x] Withdraw the visibility gate from production color sampling in v0.4.12. The helper and isolated tests remain experimental only.
- [ ] Re-enable geometric visibility filtering only after it passes realistic multi-view image comparisons and does not reduce facial/clothing detail.

## Completed — v0.4.12 color-projection regression rollback

- [x] Restore the v0.4.10 strongest-facing color anchor and conflict-aware linear-light blend without the unverified coarse mesh-visibility gate.
- [x] Keep the experimental visibility helper isolated from the production reconstructor.
- [x] Synchronize internal JavaScript module cache URLs to `package.json.version` during audit preparation and verify them in the repository audit.


## Completed — v0.4.13 feature-preserving silhouette gaps

- [x] Detect narrow, foreground-bounded background runs in each prepared silhouette using horizontal and vertical scans.
- [x] Ignore open exterior background and gaps wider than the Gaussian filter can reasonably close.
- [x] Carry detected negative-space constraints into the carved volume and keep protected air cells below the isosurface threshold after Gaussian filtering.
- [x] Report protected negative-space counts in reconstruction diagnostics.
- [x] Add deterministic unit and full-reconstruction tests for enclosed channels, exterior-background rejection, wide-gap rejection, scalar-field preservation, and watertight output.
- [x] Capture and review the maintained character evidence. The v0.4.13 screenshot still shows conspicuous surface banding and does not establish a clear arm/torso separation improvement; tighten scanline support in v0.4.14.

## Completed — v0.4.14 stable negative-space detection

- [x] Require a narrow gap run to persist at the same image coordinate across at least three of five neighboring scan lines before protecting it in 3D.
- [x] Raise the default minimum gap width to three source-mask pixels so one/two-pixel segmentation slits are not promoted to full-depth geometry constraints.
- [x] Keep horizontal and vertical support checks independent so a run in one orientation cannot validate an isolated run in the other.
- [x] Report raw candidate, accepted, and rejected negative-space pixel counts in mesh diagnostics.
- [x] Add deterministic regression tests for isolated single-line seams, two-pixel slits, sustained horizontal/vertical channels, and watertight end-to-end reconstruction.
- [ ] Compare a fresh browser reconstruction against v0.4.13 and v0.4.12; synthetic tests cannot establish visual improvement on the maintained character.

## Implemented — v0.5.8 pair-local triangulated depth surfaces

- [x] Group accepted depth correspondences by the exact camera pair that produced them; never triangulate across unrelated pair groups.
- [x] Build bounded Delaunay triangles from local image landmarks, reject long edges, degenerate patches, and excessive depth spread, and interpolate depth barycentrically across the triangle.
- [x] Rasterize only on foreground pixels in the contributing camera view; keep the small point-patch fallback for landmarks that cannot form a safe triangle.
- [x] Preserve the independent two-view occlusion vote, 45% occupancy-loss guard, and watertight topology rollback.
- [x] Expose local triangle count, supported image-pixel count, and actual carved voxel count in reconstruction diagnostics.
- [x] Add tests for local triangle interpolation, long-edge rejection, coherent multi-view patch activation, production volume carving, and watertight output.
- [ ] Verify that the maintained browser character produces more than the previous 28 refined voxels and visibly improves its face/body surfaces. Synthetic tests do not establish that result.

## Still upcoming after v0.5.8

- [ ] Shared 3D landmark tracks across all views with robust global bundle adjustment.
- [ ] Part-aware cross-view correspondence for the face, head, shoulders, arms, hands, torso, skirt, and legs.
- [ ] Stronger feature matching for independently illustrated, rotated, stylized, and low-texture views.
- [ ] Perspective/orthographic model selection, camera elevation checks, and scale calibration where evidence supports them.
- [ ] Global depth-surface regularization and evaluation of Marching Cubes / dual contouring.
- [ ] Visual verification against the maintained character and the offline Fast3D reference measurements without importing its model or any AI code into production.

## Scope guardrails

- A visual hull is not a photogrammetry or semantic body-reconstruction solution and cannot infer unseen concavities.
- The v0.4 perspective pose graph remains diagnostic only: translation scale is arbitrary and global bundle adjustment is unfinished. Production depth uses registered cardinal angles, shared height-normalized coordinates, and a robust mid-body origin. v0.5.8 adds bounded Delaunay patches only where at least three nearby, same-pair correspondences support a short, depth-consistent triangle; two independent view maps must still agree before a voxel is removed. This is not complete depth, reliable facial anatomy, hair-strand recovery, or separate arm-surface reconstruction.
- The v0.4.2 isosurface smooths the visual hull and v0.4.3 spatial clustering reduces mesh size only when topology remains closed. The v0.5.5 global cross-section and v0.5.6 head-only profile experiments are withdrawn after visual regressions; production uses the pre-profile silhouette/depth hull. Full depth recovery, global bundle adjustment, stronger perspective calibration, and part-aware shape constraints remain necessary for convincing character geometry.
- v0.4.3 uses spatial vertex clustering rather than full quadric-error edge-collapse simplification. It may retain more geometry when stronger clustering would damage topology. v0.4.4 adds a compressed `.obj.gz` archive to avoid forcing geometry loss just to fit source-hosting upload limits. v0.4.5 fixes a marching-tetrahedra face-culling issue that could leave boundary edges at narrow gaps and versions static assets to prevent stale page code. v0.4.6 added lossless GLB gzip transport. v0.4.8 adds compact 16-bit quantized GLB output while retaining the original full-precision exporter; compact files require `KHR_mesh_quantization` support and are not bit-identical to the source float mesh.
- A mirrored view assumes bilateral symmetry; it cannot reveal asymmetrical unseen geometry.
- Background removal is edge-aware color processing, not semantic segmentation; difficult or touching boundaries may still need optional correction.
- Gaussian filtering and marching tetrahedra remove block-like voxel faces but do not add real observed detail or anatomical structure.
- Vertex colors are not UV textures. A successful export is not proof of manifold topology.
- Photos must remain local, and mobile memory/performance constraints remain first-class requirements.


## Completed — v0.4.15 exact duplicate-view guard

- [x] Detect byte-identical image files even when filenames and modification timestamps differ, using bounded sample fingerprints plus complete chunked byte comparison.
- [x] Keep the first occurrence and ignore later copies before masks, camera matching, direction coverage, mirroring, and carving are computed.
- [x] Show duplicate rows as ignored and report the retained source/ignored copy in the reconstruction status.
- [x] Add deterministic tests for different names/timestamps, same-size different image content, full-file comparison across chunks, and empty collections.
- [ ] Add perceptual near-duplicate / same-pose detection for re-encoded or resized copies without rejecting genuinely different views.
- [ ] Compare a new browser reconstruction against the v0.4.14 six-photo experiment; the expected baseline should now be the four unique original directions, not the invalid six-slot projection.
