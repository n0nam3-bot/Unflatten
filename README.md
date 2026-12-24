# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It builds a downloadable directional mesh from reference photos locally in the browser. It is static GitHub Pages software: no backend, reconstruction API, hosted AI, paid service, or account is required.

> **Current baseline: v0.9.11.** Template-guided is the selected browser-based development path. Its unified core intersects measured per-height silhouette intervals from genuine views, with local Fit Studio corrections. The older directional visual-hull method remains available only as a coarse, potentially blocky fallback; it is not the target model quality. Reconstruction and editing stay entirely in the browser, with no backend, hosted AI or paid service.


## v0.9.4 — continuous frontal face across the temples

v0.9.3 still allowed a side-profile eye/cheek to land on the lateral head outside its narrow frontal texture region. v0.9.4 gives the genuine Front camera ownership of one anterior head band spanning temple-to-temple and brow-to-chin, while leaving the rear skull available for profile-photo hair texture. The same rule controls vertex colors, per-triangle UV assignment, and short-range face-color continuation. Default head/profile fitting now uses 96 vertical rows and preserves a bounded amount of measured side-profile relief through the face, helping retain the nose, lip, and chin outline rather than smoothing it into an oval. This is still a geometric/profile prior, not semantic facial-landmark recognition. The maintained character must be re-exported and visually reviewed.

## v0.9.1 — extended measured garment section

The v0.9.0 measured-view core stopped at normalized body height 0.60 even though the skirt flare remained broad below that cutoff. That left the lower garment outside the measured core and allowed the two leg proxies to replace the skirt silhouette too early. v0.9.1 carries the measured multi-view cross-section through normalized height 0.775, while the measured leg volumes remain fused through the garment transition. The existing bounded local corner radius remains derived from the narrowest section dimension and is shared by geometry and inverse photo-coordinate classification. This improves the observed garment envelope; it does not infer cloth folds, hidden anatomy, or unobserved views. Maintained-character visual review is still required.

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
- Adds **graph-regularized observed-depth fitting**: validated visible-surface measurements drive normal-direction corrections on existing mesh vertices, then a confidence-weighted solve regularizes those corrections across the immediate edge-connected mesh neighborhood. The solve is gated by endpoint and triangle-face normal agreement plus edge length; only a one-ring halo around measured vertices can move without direct evidence, and its movement is capped at 0.3 source voxels. It cannot propagate farther, cross disconnected components, or create faces. The existing local triangle-preservation checks remain active. This makes sparse patch transitions more coherent but is not global TSDF completion or a semantic shape prior.
- Corrects **depth-carving direction**: a photo depth map records the first visible surface, so only voxels in front of two independently supported surfaces are carved as free space. Voxels behind a sample remain solid interior or unknown volume. The existing two-map vote, 45% occupancy-loss cap, and watertight rollback remain mandatory; when any safety check fails, the original silhouette hull is restored.
- Keeps the unsuccessful v0.5.5 global ellipse and v0.5.6 head-only superellipse experiments disabled. Their synthetic results did not translate into acceptable proportions on the maintained character.
- Converts the occupied volume to a smoothed triangle surface with marching tetrahedra and reports topology diagnostics. Smoothing reduces voxel stair-stepping; it does not create unobserved geometry.
- Uses strongest-facing photo samples for vertex color, rejects conflicting colors, and preserves source sRGB for OBJ while converting at the Three.js/GLB boundary.
- Stabilizes top/bottom-facing surface colors by smoothly weighting the genuine front/back photos across model depth and blending only compatible samples in linear RGB; it avoids crown/shoulder camera switches caused by rapidly changing surface normals.
- Exports OBJ, compressed OBJ, full-precision GLB, compact GLB, and compact GLB gzip archives. The compact GLB uses `KHR_mesh_quantization`; gzip archives must be decompressed before import into software that does not accept gzip-wrapped models.
- Processes photos in the browser; source images are never sent to a reconstruction server.

## v0.7.0 template-guided component profiles (experimental)

### v0.8.4 world-space winding and top-bottom-surface fallback

The v0.8.3 orbit review showed dark, torn-looking patches at the hair crown, shoulder joins, skirt underside, and legs even though the generated mesh passed the closed-edge topology check. The implicit grid's Y row index increases downward while world-space Y increases upward, but the finite-difference gradient used the row-index direction without flipping its sign. v0.8.4 corrects that world-space Y gradient before triangles are oriented, and adds tests that the upper and lower poles have outward normals.

The same review showed that near-horizontal-facing surfaces were being assigned photos from grazing front/side cameras. v0.8.4 routes top/bottom-dominant atlas faces to the safe vertex-color fallback and selects the front or back axial sample by the face's Z direction. The atlas diagnostic reports the fallback count. This is a winding/appearance correction only: it does not supply semantic facial geometry, unseen hair/garment surfaces, a skeleton, or missing diagonal camera evidence.

## v0.8.6 — photo-space-preserving Fit Studio deformation

The v0.8.5 orbit test exposed a coordinate-space defect: Fit Studio expanded the implicit surface, then projected the expanded world coordinates directly into the unchanged source photographs. This stretched and duplicated image detail around the face, sleeves and skirt. v0.8.6 keeps a second, inverse-mapped photo-coordinate for each generated vertex. Geometry and normals remain in the adjusted world space; vertex-color sampling, UV projection, mask tests and camera depth buffers use the matching pre-adjustment measured coordinates. The inverse is selected from the nearest contributing SDF region (core, face, arm, leg, hand, thumb or shoe). Horizontal voxel counts grow with the adjusted envelope, within mobile/desktop caps sized for the full +35% control range, to keep sample spacing consistent as controls change. The corrections remain deterministic and local to the browser; they do not create missing views or infer hidden anatomy.

## v0.8.5 Fit Studio — bounded local shape corrections

The maintained v0.8.4 export still used one procedural smooth-union proxy whose broad torso/garment profile could not be corrected independently after reconstruction. v0.8.5 adds a local Fit Studio to Template-guided, the selected browser development path. Its bounded controls adjust head width/depth, shoulder and torso proportions, sleeve thickness, hand size, skirt flare, leg spacing and leg thickness. Each control is applied through a smooth height-localized deformation in the implicit surface before remeshing, color projection and UV assignment. Corrections are stored in the exported mesh diagnostics and can be reset to neutral. Template-guided is the selected development path; the older blocky visual-hull remains an optional coarse fallback. This is a deterministic editing aid, not AI, semantic part recognition, a rig or hidden-anatomy completion; inspect the model from every angle and use small adjustments.

### v0.8.3 portrait-correct depth and local UV occlusion guards

The v0.8.2 orbit screenshots showed that portrait references were being rasterized into independently capped square depth buffers. This stretched the vertical sampling scale relative to horizontal, making a nearby depth pixel represent very different source-image distances in the two axes. The atlas also tested only triangle corners and centroid, so a narrow overlapping surface could cross an edge without being detected. v0.8.3 preserves each source camera's aspect ratio in a bounded depth buffer, measures sample proximity back in source pixels, rejects both behind-surface and unsupported front-of-buffer mismatches, and verifies triangle corners, edge midpoints, and centroid before assigning a photograph. Occluded or uncertain faces retain their vertex-color fallback. This is a texture-registration safety improvement, not new geometry or semantic anatomy. The maintained model must still be reviewed for its face, hair, sleeves, hands, and garment transitions.

### v0.8.2 side-view registration and visibility-tested photo projection

The v0.8.1 maintained-character orbit capture exposed profile drift around the face and arm placement. Template views now use the same widest-mid-body-foreground-run centerline estimator as the production turntable coordinate system instead of a centerline seeded from the full foreground bounding box. The fit reports each genuine camera's registered center and its offset from the mask-box midpoint, making framing offsets observable rather than silently folding them into the model.

The optional template UV atlas now rasterizes the generated mesh into a bounded orthographic depth buffer for each genuine source camera. A triangle receives photo UVs only when its centroid and all three corners pass both the existing foreground guard and the frontmost-surface check. Occluded layers use the neutral fallback tile and retain vertex-color fallback data. This is a conservative photo-visibility gate, not photogrammetry or hidden-anatomy inference. The older blocky visual-hull method remains an optional coarse fallback; browser-local processing, mobile grid limits, and the no-API architecture remain unchanged. Maintained-character visual acceptance is still pending.

### v0.8.1

The v0.8.0 orbit screenshots showed that the two sleeves shared the same fore/aft center plane, so they collapsed into one ribbon-like shape in side views. v0.8.1 applies a small, bounded mirrored depth stagger to the left/right sleeves using the existing genuine side-view depth magnitude; side photographs still do not assign a named near/far arm. The hand proxy now uses a larger wrist-to-palm ellipsoid and a fused outward thumb volume. This adds readable side-view arm separation and a fuller hand transition without claiming fingers, semantic anatomy, or articulation. The older blocky visual-hull method remains an optional coarse fallback, not the target model quality.

## v0.8.0 per-triangle multi-view UV photo atlas

The v0.7.9 maintained-character screenshots showed that vertex colors still blur eyes, facial line art, hair strands, and garment patterns: one color sample per mesh vertex cannot preserve source-photo resolution. v0.8.0 adds a UV atlas to the optional template-guided proxy. Each triangle is assigned to the strongest-facing genuine camera only when its centroid and all three projected corners land inside the source foreground mask or its two-pixel edge guard. Vertices are duplicated only where a triangle changes camera, preserving UV seams while keeping source geometry unchanged. Unsupported faces use a neutral atlas tile and retain their original vertex colors.

The browser preview, standard GLB, and compact quantized GLB carry the atlas; the compact GLB embeds a PNG image plus `TEXCOORD_0`. OBJ remains a vertex-color export because there is no texture/MTL package workflow. Atlas meshes bypass spatial vertex clustering so photo assignments are not lost. This improves texture detail only: it does not fix procedural anatomy, infer hidden surfaces, add a rig, or replace genuine diagonal photos. The older blocky visual-hull method remains an optional coarse fallback, not the target model quality.

### v0.7.9 edge-preserving source-photo color sampling

The v0.7.8 preview showed that high-frequency illustration details—eye lines, mouth edges, hair strands, and garment outlines—were still softened when a projected mesh vertex landed between contrasting source pixels. v0.7.9 keeps the existing foreground-only bilinear sampler for smooth color regions, but detects a high-contrast 2×2 neighborhood in linear RGB and restricts interpolation to the color region containing the strongest bilinear tap. This avoids averaging dark line art with adjacent skin, hair, or clothing into a grey fringe while preserving smooth interpolation across low-contrast gradients.

The change affects the opt-in template proxy's vertex-color sampling only. It does not alter silhouettes, mesh positions, topology, the older blocky visual-hull fallback, or the export color-space rules. Regression tests verify both sides of a sharp black/white edge and retain the existing smooth-gradient, background-exclusion, and multi-view color-consensus checks. This is still vertex color, not a UV texture atlas; the maintained character needs another browser export to judge visible detail improvement.

### v0.7.8 measured volumetric arm and leg depth

The v0.7.7 capture still showed narrow, sheet-like sleeves and lower limbs. Their front/back widths were contour-fitted, but the side silhouette supplied only a very small arm radius and the legs used a fixed fraction of the central body depth. v0.7.8 fits independent arm and leg depth tracks from genuine Right (90°) and Left (270°) silhouettes. The side-camera screen directions are used only to measure a shared unsigned radius; they never assign anatomical left/right identity. The arm depth remains partially embedded at the shoulder, while the legs retain their existing mirrored near/far stagger.

The measured radii are bounded by target height and use conservative priors where side rows are missing. This changes the opt-in template proxy geometry only; the former blocky visual-hull remains an optional coarse fallback, while Template-guided is the selected development path. Synthetic checks cover both side directions, connected sleeve/torso masks, measured lower-limb depth, and a watertight integrated output. The maintained character still needs a new multi-angle visual review.

### v0.7.7 asymmetric side-profile body fitting

The v0.7.6 maintained-character export remained front-dominated because the template proxy fitted a centred depth radius at each height. A side photograph does not generally show a symmetric cross-section: the face projects forward while rear hair and clothing extend behind the torso axis. v0.7.7 measures the left and right silhouette bounds at each normalized height from genuine Right (90°) and Left (270°) views, converts both image directions into one canonical depth axis, and robustly combines the observations. The generated unified core now uses both the measured depth radius and its height-dependent fore/aft centre. The face core follows the measured head offset instead of assuming the face is centred on the torso depth plane.

The fit is bounded and falls back to the previous symmetric profile where side evidence is missing. It does not treat mirrored images as independent evidence, add a learned or licensed humanoid template, infer hidden concavities, or create a rig/UV atlas. Synthetic tests cover opposed-camera orientation, upload-order independence, head-versus-torso offsets, and closed surface topology. The maintained character still requires a fresh multi-angle visual review.

### v0.7.6 consistent side-camera photo projection

The v0.7.5 maintained-character capture revealed a camera-coordinate mismatch in the optional template-guided color projector. The front/back and side silhouette fitter use the shared turntable convention, but the template photo sampler reversed the side-camera horizontal Z contribution. At Right (90°) and Left (270°), this could sample the opposite side of the source photograph and smear facial, hair, and clothing colors across the generated surface. v0.7.6 aligns the template projector with the shared transform, and adds asymmetric-gradient regressions for both opposed side cameras.

This corrects source-photo placement only. The automated repository audit and maintained-photo visual review are still pending. It does not add geometry, a UV texture atlas, semantic anatomy, hidden-surface reconstruction, or a skeletal rig. The maintained four-photo model must be exported and reviewed again before claiming improved likeness; the older blocky directional visual-hull remains an optional coarse fallback, not the target output.

### v0.7.5 connected side-silhouette fitting and compact face envelope

The v0.7.4 maintained-character capture reported **zero side arm-depth samples**. Its fitter required a detached sleeve run in the side mask, but the supplied profile photos merge the hanging sleeve into the jacket/torso foreground. v0.7.5 measures the full side silhouette's half-depth across the arm-height band instead, including rows with a single continuous foreground run. This contributes a bounded shared depth magnitude to both arms; front/back photos remain the only source of canonical left/right arm identity. The fit is intentionally conservative and does not pretend that a side outline separates the sleeve from the torso anatomically.

The shallow face volume is reduced and kept close to the head envelope so it does not protrude as a large secondary mask in oblique views. Shoulder and hip blend radii retain their conservative caps but fade across a longer vertical interval for less abrupt upper-arm and upper-thigh transitions. These changes remain a procedural proxy: they do not add a skeletal rig, semantic anatomy, hidden-surface inference, or UV texture atlas. Maintained-photo validation is still required.

### v0.7.4 side-fitted limb depth and tiny-hole repair

The v0.7.3 side-view capture showed that front/back photos successfully controlled lateral sleeve tracks, but the generated arm tubes still sat on the body's center-depth plane. In profile this allowed the sleeves and hands to disappear into the torso. v0.7.4 derives a shared anterior arm-depth track from genuine 90° and 270° side masks, corrects the image-horizontal sign for each camera, and applies a bounded depth scale so the sleeves remain connected to the shoulder instead of being pushed outside the torso. The left/right arm identity still comes only from front/back photos; side views constrain shared fore/aft placement, not anatomical left/right.

The legs now receive a small mirrored front/back stagger so the two lower limbs do not occupy exactly the same side-view plane. Shoes follow those offsets. A conservative surface-repair pass closes only small, closed boundary loops (at most eight edges and within 4.5 grid cells). Branched or larger openings are not concealed and remain visible in the reported topology. The synthetic regression covers side-camera orientation, measured arm-depth influence, tiny-loop capping, and manifold closure.

This improves the geometric placement of appendages, but does not provide a skeleton, semantic anatomy, hidden-surface reconstruction, or a UV texture atlas. The face, hair, skirt hem, and maintained four-photo likeness still require visual validation.

### v0.7.3 foreground-safe color and joint transition update

The v0.7.2 capture improved the overall silhouette and recognizable outfit, but the hairline/crown and garment edges still showed color smearing, and the arm-to-torso / leg-to-skirt blends remained too broad. v0.7.3 projects vertex colors with foreground-only sub-pixel interpolation, rejects samples more than two source pixels outside the mask, and blends compatible camera samples in linear light around the strongest-facing view. Conflicting camera colors are rejected rather than averaged across feature boundaries. Shoulder and hip smooth-union radii now taper rapidly below the joint regions to retain a clearer separation through the sleeves and legs.

The viewer now distinguishes a connected component from a watertight manifold and reports boundary, non-manifold, degenerate-face, and color-coverage diagnostics. These are measurable quality indicators, not proof of correct anatomy. The template path remains a procedural silhouette proxy with no bones, skin weights, semantic anatomy detection, hidden-surface recovery, or UV texture atlas. Visual validation against the maintained character remains pending.

### v0.7.2 unified implicit-surface update

The v0.7.1 test still exported twelve intersecting closed shells. Those overlaps left hard seams at the neck, sleeves, waist, and skirt/leg junction even though each shell was individually closed. v0.7.2 replaces those separate shells with one smooth-union signed-distance surface. The head/neck/trunk/garment profile is continuous, and contour-guided arms and legs, the face core, hands, and shoes are blended into that same surface. Marching tetrahedra extracts the single mesh; coincident near-zero intersections are welded and manifold closure is regression-tested.

The implicit grid is bounded by the existing mobile/desktop resolution presets and yields during field construction, surface extraction, and color projection so the browser can update progress. Source-photo vertex colors remain projected from genuine views. This is a structural mesh improvement, not a completed anime character: it still has no skeletal rig, skin weights, semantic anatomy recognition, hidden-geometry recovery, or UV texture atlas. Maintained-character visual validation is still required before treating the new proportions or face as accepted.

### v0.7.1 contour-fitted component update

The first browser test showed that fixed lateral offsets did not reproduce the character's sleeves or legs, and the overlapping torso/garment lofts created a visible cap seam. v0.7.1 traces detached left/right foreground runs in genuine front and back masks, converts their centers and widths into the shared character-height scale, and uses those measurements to curve and taper the arm and leg lofts. The rear camera's horizontal orientation is corrected before left/right tracks are combined. Side photographs continue to constrain depth; they are not treated as independent lateral limb evidence.

The torso and lower garment now share one continuous loft with a fitted jacket-to-skirt width transition. A shallow front face volume is fitted over the head envelope, and hands and shoes receive separate rounded proxy geometry. Head and trunk tessellation is increased to preserve more vertex-color detail. This remains vertex-color projection, not a UV texture atlas; the model is still a procedural proxy without bones, skin weights, semantic recognition, or hidden-anatomy inference. The older blocky visual-hull remains an optional legacy fallback.


The optional **Template-guided components** method builds a procedural humanoid proxy from the selected foreground masks. It registers each genuine photo to a robust mid-body centerline, measures horizontal foreground sections, and fits independent width/depth radii from front, back, side, and diagonal azimuths. The generated proxy uses separate closed lofts for the head/hair envelope, neck, torso, lower-garment/hip envelope, both arms, and both legs. The default remains the v0.6.6 directional visual-hull/depth pipeline.

This is an initial parametric proxy, not a pre-rigged anime base mesh. It has no skeleton, semantic part recognition, hidden-anatomy inference, or UV texture atlas. Separate component shells can overlap at joints. Review its proportions from all supplied angles before treating the result as a final character model. The experiment is deterministic, browser-only, and uses no external API or model download.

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

The v0.6.6 release adds a one-ring graph-regularized depth-fit over the v0.6.4 free-space-corrected visual hull; it does not add a learned shape prior, global continuous surface completion, or full perspective camera recovery. The result is still a sparse depth-refined visual hull, not a verified complete character reconstruction or gaming-grade asset. A fresh browser result must be reviewed at front, diagonal, side, and rear rotations before describing the maintained character output as improved. Synthetic tests verify the new matching rules, not the visual anatomy of a specific character.

## GitHub Pages

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
2. Set **Settings → Actions → General → Workflow permissions** to **Read and write permissions**.
3. Enable **Unflatten CI and Deploy** in the Actions tab.
4. Open the Pages URL after a successful workflow deployment.

The active workflow has four dependent stages: Upload → Audit → Make Pages → Deploy Pages. Upload validates ZIPs and extracts them only inside its temporary Actions runner, then passes an expanded source snapshot to Audit. This extraction is not a repository commit: extracted files become visible on `main` only after Audit passes and commits them. If Upload or Audit fails, the original ZIP remains in `/uploads/` for retry. Make Pages assembles the audited source, then Deploy Pages publishes its `github-pages` artifact. If Pages packaging/deployment fails after the audit commit, use the primary workflow's `workflow_dispatch` retry rather than re-uploading the same ZIP.

## ZIP-only source updates

Create one ZIP with only new or changed files at the archive root using exact repository-relative paths, without a wrapper folder. Use a URL-safe versioned name such as `v0.5.9-global-track-consensus.zip`, then upload it directly to `/uploads/` on `main`. Do not include `/temp/` evidence, credentials, or local-only test harnesses.

## Privacy and dependencies

- Photos are processed in-browser and never sent to a reconstruction service.
- There is no account system, paid inference, API key, analytics requirement, or backend.
- Three.js is loaded as a pinned static ESM dependency for viewport rendering and geometry export, not reconstruction.
- No package installation or build step is required for the Pages app.
