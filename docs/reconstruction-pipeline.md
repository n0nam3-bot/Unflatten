# Unflatten reconstruction pipeline — 0.9.11
## v0.9.4: anterior head-band ownership and retained face-profile relief

v0.9.3 restricted side-profile texture only inside a relatively narrow ellipsoid. In the maintained orbit, the profile eye/cheek could still be assigned to triangles on the lateral temple outside that ellipsoid, so the frontal face and its side profile appeared as two separate faces. v0.9.4 replaces that texture boundary with an anterior head band: it spans the full measured lateral head envelope through the hairline/brow-to-chin height range, while its front/back depth bounds stop before the rear skull. The genuine Front (0°) camera owns texture in this band. Right/Left profile photographs remain available for geometric silhouette constraints and rear-hair texture outside the band, but cannot project a second eye or cheek onto the side of the face.

The same band predicate is used in vertex-color sampling, seven-point UV triangle ownership, and local frontal color continuation. Side-facing faces in the band that cannot see the Front camera borrow only nearby directly observed frontal colors with local color compatibility; the radius is bounded, and unsupported distant regions retain the neutral fallback. This is intended to make the face continue around the temple without copying profile facial features onto another surface.

Default profile sampling increases from 60 to 96 vertical rows (bounded to 112). In the face-height range, the fitter restores a bounded fraction of the robust raw front-contour residual from the side silhouettes after ordinary smoothing. This preserves short anterior relief changes such as nose/lip/chin protrusions while keeping the main profile curve regularized. It is not a learned facial model, semantic landmark detector, or anatomical topology reconstruction. The SDF grid and mobile memory limits remain unchanged.

Synthetic regressions cover a lateral temple triangle, profile/rear-hair eligibility, local face-color continuation, and a narrow synthetic nose-tip silhouette. A new maintained-character export must still be reviewed at front, oblique, profile, and rear angles before visual acceptance.

## v0.9.3: posterior hanging arms and one continuous frontal face-photo region

The arm-depth track previously placed both sleeves in a positive-Z anterior plane, including its fallback when side measurements were missing. The maintained annotation identifies the desired hanging-arm position behind the torso. The measured side silhouette still provides only unsigned depth magnitude, so v0.9.3 applies an explicit, bounded posterior prior to measured and fallback centres. The same base centre is reused for sleeve geometry, palm/thumb placement, and inverse photo-coordinate mapping; the existing mirrored left/right stagger remains bounded. This is a default pose prior, not semantic identification of front/back arm articulation from two profile images.

The old frontal texture lock covered only the compact face-core ellipsoid, leaving cheek and side-face triangles free to receive profile-eye/cheek texture. v0.9.3 adds a wider frontal face-photo region spanning the visible hairline/brow, eye, nose, mouth, and chin area. Both vertex-color sampling and UV assignment allow only the genuine Front (0°) photo inside this region. A triangle is considered facial when any of its three corners, three edge midpoints, or centroid touches the region, preventing a side-camera triangle from crossing the face boundary because its centroid lies just outside. Side photos still constrain the head profile and texture the surrounding hair/head surface outside this region.

When a facial surface turns away from the front camera, the pipeline may continue color only from nearby directly observed frontal-face vertices using a short spatial radius, a robust local color anchor, and linear-light compatibility checks. It does not copy profile eyes/cheeks, extrapolate facial detail across the skull, or invent unsupported landmarks; distant vertices retain the neutral fallback. The procedural face volume also uses a softer SDF blend into the head. The frontal image supplies the actual brows, eyes, nose, mouth, and chin appearance; this is not semantic facial-landmark detection, a rigged face, or a complete anatomical reconstruction.

Synthetic tests cover both arm-depth directions, side-camera rejection in the vertex and atlas paths, triangles crossing the face-region boundary, bounded frontal color continuation, and a closed unified surface. The maintained v0.9.2 screenshots establish the failure being addressed, but a new browser export is still required to visually accept the change.

## v0.9.2: frontal face texture ownership and conservative crown/underside color

The fitted face-core patch now accepts UV photo ownership only from the genuine Front (0°) camera. Side-profile photos still contribute to geometry and may texture surrounding head/hair surfaces, but cannot place their profile eye/cheek over the same frontal face patch. This is a geometric region policy around the existing procedural face core, not semantic facial recognition.

Top/bottom-dominant vertices no longer sample front/back image rows directly. Those cameras do not observe the crown or underside; their vertical pixels created repeated facial/hair/clothing bands when the viewer orbited overhead. The current path uses a bounded spatial lookup to continue compatible color from nearby directly observed mesh vertices. Unsupported interiors remain neutral and are diagnosed separately. Foreground masks, camera depth visibility, UV atlas topology, and genuine-view geometry constraints remain active.


## v0.9.0: measured-view constrained core cross sections

The prior core reconstructed each height row as a centred ellipse whose width/depth were least-squares estimates across cameras, then applied fixed neck/shoulder shaping. That discarded each camera's actual left and right silhouette bounds and could generate a plausible-looking section that did not fit any one photograph. v0.9.0 keeps the measured central-run interval for every genuine view at every profile row. Each interval constrains the world-space projection `X*cos(angle) + Z*sin(angle)`. Intersecting these strips produces a bounded convex cross-section; a small log-sum-exp soft maximum rounds the corners without overriding the observed silhouette supports. Opposing and duplicate camera constraints are merged conservatively.

The same constraints drive the production core SDF and inverse photo-space classification. Fit Studio scales are applied to the plane normals before intersection, and the inverse projection divides out the same scales. The former ellipse is retained only when the view set does not provide two independent directions. This improves multi-view silhouette adherence, but the result remains a convex visual-hull approximation: it cannot recover hidden concavities, semantic body parts, or unobserved anatomy. Arms, legs, hands, and face remain procedural components in this release. Synthetic regressions measure interval support, non-collinear boundedness, asymmetric limits, and preflight preservation; maintained-character orbit review is still required before claiming visual acceptance.

## ZIP upload and audit persistence semantics

The Upload job validates and extracts each direct-child ZIP into its isolated GitHub Actions workspace, then packages the expanded repository snapshot and manifest as a short-lived artifact. This is a temporary runner operation, not a commit to main. The Audit job restores that snapshot, applies release preparation, regenerates the file index, and runs the full test suite. Only after every audit check passes does the workflow remove processed ZIPs and commit the extracted/updated repository tree. Therefore, a successful Upload stage followed by a failed Audit stage leaves the ZIP in uploads/ and does not show its expanded source files in the repository. The correct recovery is to upload a repair ZIP or rerun the pipeline with all required source archives still present; do not assume runner-local extracted files persisted.

## v0.8.6: inverse-mapped photo coordinates for fitted geometry

The v0.8.5 Fit Studio changes dimensions in the implicit field. Sampling a photo from the resulting adjusted world position is incorrect because the source photograph still depicts the pre-adjustment silhouette. Keep the final positions and normals in adjusted world space, but calculate a photo-space position by inverting the nearest SDF contributor's local scale/offset. Core, face, arm, leg, hand, thumb and shoe regions each have an explicit inverse. Use this second coordinate stream for vertex-color sampling, per-triangle UV coordinates, foreground checks and the camera depth buffer. Use final world-space normals to choose which camera faces the triangle. The UV atlas must retain final world-space positions; only its camera lookup uses the inverse-mapped photo coordinates. Horizontal grid counts scale with the adjusted bounds, within device caps sized for the full +35% range, so voxel spacing stays consistent as slider settings change. This fixes coordinate correspondence only. Side-view overlap, hidden anatomy and the quality of the procedural shape priors remain unresolved. All processing stays in the browser.

## v0.8.5: local template Fit Studio

The maintained v0.8.4 export still used one procedural smooth-union proxy whose broad torso/garment profile could not be corrected independently after reconstruction. The opt-in template mode now exposes bounded local controls for head width/depth, shoulder and torso proportions, sleeves, hands, skirt flare and lower-limb spacing/thickness. Each value smoothly affects only its relevant height region or appendage before meshing, so topology, vertex colors and the UV atlas are rebuilt from the adjusted surface together. The editor reuses the already prepared foreground views in memory and preserves the current orbit. Template-guided is the selected browser-based development path; the older blocky visual hull remains an optional coarse fallback. All processing stays local in the browser. Fit Studio does not provide semantic anatomy recognition, AI generation, a rig or hidden-surface inference; user adjustments still require full-orbit review.

## v0.8.4: world-space SDF winding and top/bottom-dominant texture fallback

The template implicit grid samples world Y from top to bottom: its row index increases while physical Y decreases. Its finite-difference gradient must therefore negate the derivative along the row index to recover the world-space Y derivative. The previous sign oriented some extracted faces against their outward SDF gradient. This could create locally reversed normals/backface-culling artifacts without producing boundary or non-manifold edges. v0.8.4 corrects the sign and adds regressions that top-pole normals point upward and bottom-pole normals point downward.

The template texture atlas now classifies triangles whose world-Y normal component dominates their horizontal component as top/bottom-dominant. Those faces do not borrow a front/side photo at a grazing angle; they use the neutral atlas tile with existing vertex-color data. The v0.8.8 vertex-color sampler weights the axial front/back sources by the surface point's canonical model-space Z position and blends compatible samples in linear RGB; it no longer switches cameras when a curved surface normal crosses `normal.z = 0`. This reduces projection artifacts on crown/underside surfaces but does not infer missing geometry or replace genuine diagonal photos. The change is limited to the opt-in template path; all photo processing remains local and Template-guided is the selected browser development path; the older blocky visual-hull is an optional fallback.

## v0.8.3: portrait-correct depth sampling and triangle-edge visibility

The maintained v0.8.2 orbit showed that the atlas's camera-space depth buffer capped width and height independently at 256 pixels. Portrait references therefore used a distorted sampling grid: one depth pixel represented a different source-image distance horizontally and vertically. v0.8.3 uses a uniform scale bounded by the longest image dimension, then computes depth-neighbour distances in the original source-photo coordinate system. The frontmost check now requires a bounded two-sided depth agreement; missing raster coverage and depth mismatches fail closed.

A single visibility sample at triangle centroid/corners can miss a narrow overlap across an edge. The atlas now checks seven barycentric positions: all three corners, all three edge midpoints, and the centroid. A camera is assigned only when every sample passes both the source foreground guard and the per-camera depth test. Otherwise the triangle remains on the neutral atlas tile and retains its original vertex-color fallback. Diagnostics report buffer sizes and mask/depth rejection counts. No geometry is changed by this release; real-photo inspection remains necessary because the template still has no semantic face/hair/garment separation or rig.

## v0.8.2: shared side registration and frontmost-surface UV visibility

The v0.8.1 maintained-character orbit screenshots showed that profile views could shift the face and appendage fit even when the source photos were correctly assigned. The template fitter had its own centerline routine: it seeded from the full foreground bounding-box midpoint and then selected the run nearest that point. When a detached arm or asymmetric hair extension moved the box midpoint, the fitter could use that unrelated run as the side-camera origin. v0.8.2 replaces that routine with the shared widest-mid-body-foreground-run estimator from the production turntable coordinate system. The model diagnostics retain each genuine view's chosen centerline and its offset from the foreground bounding-box midpoint.

The UV atlas previously treated silhouette containment as sufficient evidence that a camera could texture a triangle. A projected point could therefore land on a foreground pixel belonging to a different, nearer body part. v0.8.2 builds a bounded orthographic z-buffer from the template mesh for each genuine source view and selects the greatest camera-space depth as frontmost. A triangle receives photo UVs only when its centroid and all corners pass both the existing two-pixel foreground guard and the depth visibility check. Missing depth coverage fails closed and hidden faces use the neutral fallback tile with original vertex colors. The depth buffer affects template texture assignment only; it does not move geometry, infer hidden surfaces, or change the default visual-hull reconstruction.

Synthetic regressions cover adversarial side framing where a bounding-box midpoint falls on a detached arm, plus overlapping front/back mesh layers that occupy the same source pixels. The maintained four-photo browser export still needs visual review before this change can be considered accepted. All processing remains local, no new API or external inference service is introduced, and mobile grid limits remain unchanged.

## v0.8.1: side-view sleeve separation and fuller hand transition

The v0.8.0 maintained-character orbit screenshots showed that both arms used the same fore/aft center plane. Because a side camera collapses the front/back lateral X positions onto one image column, the two sleeve volumes overlapped and read as a single ribbon. v0.8.1 retains the genuine side-derived unsigned depth magnitude but adds a bounded mirrored depth offset: each arm moves by at most 1.8% of target height and at most 42% of its measured side-depth radius. The left/right sign is a bilateral symmetry prior only; neither side photo nor image label is used to claim which named arm is nearer.

The small spherical hand proxy is replaced with a larger wrist-to-palm ellipsoid and a separate fused thumb ellipsoid at each hand. The additions participate in the same smooth-union signed-distance field, so topology remains one continuous surface. Tests verify nonzero bounded arm-depth separation, minimum palm dimensions, two thumb volumes, and a watertight result. The change is limited to the optional template path: it does not alter silhouettes, atlas UV assignments, the default visual-hull path, mobile grid limits, or photo privacy. It remains a procedural shape prior, not semantic finger reconstruction or a rig.

## v0.8.0: per-triangle multi-view UV photo atlas

Vertex colors store one sample per vertex, so even a dense proxy cannot preserve source resolution for eye lines, hair strands, and garment patterns. v0.8.0 keeps the smooth-union geometry and builds a packed atlas from each genuine source photo. For every triangle, its geometric face normal selects the strongest-facing camera. The projected centroid and all three corners must lie in the source foreground mask or a two-pixel nearest-foreground dilation; otherwise the face uses a neutral white fallback tile. This prevents backdrop pixels entering the texture, but it is not a mesh z-buffer visibility or occlusion test.

Triangle corners receive UVs in the selected camera tile. Vertices are duplicated only when neighboring faces use different cameras, preserving UV seams without moving the source surface. Original vertex colors remain available for OBJ and fallback faces. Textured faces use neutral-white vertex colors so the atlas is not multiplied by previous low-resolution samples. The viewport uses an sRGB CanvasTexture; standard GLB uses Three.js texture export; compact GLB embeds a PNG image bufferView, texture/material, and `TEXCOORD_0` accessor. UV meshes bypass spatial clustering because clustering would invalidate photo assignments. OBJ remains vertex-color-only.

Only genuine, non-mirrored source photos contribute. This improves texture detail, not geometry: it does not recognize anatomy, infer hidden concavities, fix head/hand proportions, or add a rig/skin weights. The older blocky directional visual-hull remains an optional coarse fallback; Template-guided is the selected browser development path. A maintained-character browser export is required before accepting the visual result.

## v0.7.9: edge-preserving source-photo color sampling

The v0.7.8 maintained-character preview still showed softened high-contrast illustration details. The template sampler previously used ordinary foreground-only bilinear interpolation for every 2×2 source neighborhood. At an eye line, mouth boundary, hair strand, or clothing outline, this averaged dark line art with adjacent skin/hair/fabric pixels into a low-contrast fringe. v0.7.9 keeps bilinear interpolation in smooth regions, but detects when any meaningful tap differs from the strongest bilinear tap by more than 0.22 in linear RGB. In that case, only taps inside the dominant tap's color region are renormalized and averaged. The anchor is selected by interpolation weight, with a stable tap-order tie break.

This is a local edge-aware color sampler, not a new segmentation or geometry pass. It continues to require valid foreground-mask samples and retains the two-pixel nearest-foreground fallback only for small registration errors. It changes neither vertex positions nor triangle topology, and it does not generate UV coordinates or a texture atlas. Existing low-contrast gradient, sharp-edge, mask-edge, color-consensus, and watertight-template tests remain in the audit. A fresh maintained-character export is required before claiming visible improvement.

## v0.7.8: measured volumetric arm and leg depth

The v0.7.7 maintained-character screenshot still showed narrow sleeves and lower limbs. The front/back contour tracks supplied lateral radii, but side-derived arm depth used only 16% of the complete silhouette half-depth and was commonly clamped to its minimum. Lower limbs used a fixed 27% of the core depth radius, so the side photos did not independently shape their cross-sections. v0.7.8 raises the bounded measured sleeve-depth contribution and builds a separate lower-limb depth track from the genuine 90° / 270° rows. Both opposed camera directions are converted into unsigned depth magnitude before combination. A side image never assigns a named left/right limb.

For each sampled height, the fitter takes the robust median of a three-row band and the complete side foreground envelope, then converts pixel extent into target-height units. Arm and leg multipliers and maximum radii are independent; arm centres remain a small positive anterior offset so the sleeves intersect the shoulder/body, while legs preserve their existing opposite depth stagger. Missing side evidence falls back to the existing bounded body-depth prior. The field remains one smooth-union SDF on the same mobile/desktop grid, with the same marching-tetrahedra extraction and topology checks.

This is a controlled volumetric thickness correction, not semantic arm separation, joint articulation, hidden-anatomy recovery, or a rig. Connected side masks remain valid evidence but cannot distinguish a sleeve from an overlapping torso. Synthetic tests cover both side camera labels, arm/leg support, connected masks, bounded radii, and closed integrated geometry; the maintained output still needs visual review.

## v0.7.7: asymmetric side-profile body fitting

The v0.7.6 maintained-character export still showed a front-dominated proxy. The template path measured one centred half-depth per height row, which discarded the profile's fore/aft offset: the face extends anteriorly while hair and clothing can extend posteriorly. v0.7.7 samples the central foreground run in each genuine 90° and 270° side silhouette at every normalized height. The Right camera maps increasing image X to canonical +Z; the Left camera maps decreasing image X to the same +Z. Left/right observations are combined only after this sign correction, so their results do not depend on upload order.

The robust per-height anterior/rear bounds produce a depth radius (frontZ - backZ) / 2 and centre (frontZ + backZ) / 2. Short unsupported gaps are interpolated from measured sections; where no side evidence exists, the previous symmetric depth profile remains. The centre shift is capped relative to the fitted depth radius and target height. The unified core SDF uses the shifted ellipse at each height, and the face core follows the measured head centre. The independent arm/leg contour tracks, smooth-union joint blending, boundary repair, mobile grid limits, and watertight checks remain in place.

This is a silhouette-derived shape prior, not semantic anatomy or complete photogrammetry. Side masks that merge the arm into the torso still constrain the outer profile, so the core may include those merged contours. It does not recover unseen cavities, facial landmarks, separated hair strands, hidden anatomy, bones, weights, or UV textures. Synthetic tests validate coordinate signs and topology; the maintained character still needs a fresh orbit review.

## v0.7.6: consistent template side-camera photo projection

The maintained v0.7.5 capture showed color smearing on the template-guided proxy. The template sampler projected a model point with `X*cos(angle) - Z*sin(angle)`, while the shared turntable coordinate system uses `X*cos(angle) + Z*sin(angle)`. This reversed horizontal sampling for both cardinal side cameras: Right (90°) and Left (270°). The template projector now uses the shared transform, so the positive model-depth direction maps to opposite image-horizontal directions in the two opposed profile photographs, matching the silhouette and landmark coordinate convention.

The regression uses asymmetric horizontal color gradients in both side views. A symmetric-color test would not have detected this mirror error. This change affects vertex-color sampling only; it does not change the signed-distance geometry, generate UVs, infer hidden anatomy, or make the model a photogrammetric reconstruction. A fresh maintained-character browser export is still required for visual acceptance.

## v0.7.5: connected side-silhouette depth and compact face envelope

The v0.7.4 capture reported zero side arm-depth samples because the fitter required a detached sleeve run. In the maintained side photographs, the hanging sleeve touches the jacket/torso and the segmentation mask therefore contains one continuous foreground run. v0.7.5 instead measures the full row's half-depth from the robust side-view centerline to the farther silhouette edge. It samples a three-row vertical band, normalizes by foreground height, and clamps the resulting shared arm depth and radius. The value is unsigned by design: opposite side-camera labels and front/back-facing screen orientation cannot be resolved reliably from a profile silhouette alone. Front/back images still determine bilateral X positions; side images do not assign left/right identity.

The generated arms are placed partially inside the body envelope, with the measured side half-depth used as a bounded constraint rather than an independently reconstructed sleeve. The maximum smooth-union radius is not increased; its shoulder and hip falloff extends over a longer vertical interval. The face ellipsoid is reduced from a forward extension of roughly 1.23 side-profile radii to a compact core near 1.02 radii, limiting the large second-mask appearance in oblique views. These remain geometric priors, not facial landmarks, skinning, UV textures, or semantic part recognition.

Synthetic tests explicitly cover continuous side masks, both 90°/270° camera labels, bounded measured depth, compact face-core proportions, and a closed connected output. A maintained-photo browser render is still required before claiming a visual improvement.

## v0.7.4: side-fitted appendage depth and tiny boundary-loop repair

Front/back silhouettes determine the two arm centerlines in canonical X, but they cannot tell how far the sleeves sit in front of or behind the torso. v0.7.4 adds a shared +Z arm-depth profile from genuine side views at 90° and 270°. Each side camera uses the opposite image-horizontal sign; supported detached sleeve runs are height-normalized and then conservatively scaled/clamped to avoid turning camera/pose offsets into detached arm geometry. The same depth profile is used by both arms because a side photograph cannot establish anatomical left/right identity. Missing side-depth support falls back to an anterior prior derived from the measured body depth.

The two legs receive a small opposite fore/aft prior and their shoes inherit that offset, giving the side view a visible near/far distinction while front/back images continue to determine left/right. This is an explicit symmetry prior, not a claim that the side photos identify which named leg is forward.

Marching tetrahedra can leave tiny closed boundary loops when several samples land extremely close to an exact zero crossing. The post-extraction repair walks indexed boundary edges and caps only simple closed loops of at most eight edges and a radius no greater than 4.5 grid cells. It does not bridge branches or larger holes. The final topology diagnostic is recomputed after capping; open edges that remain are still reported. Synthetic regressions cover side-camera sign, supported arm-depth influence, a triangular cap, and watertight reconstruction. Real-photo review remains required.

## v0.7.3: foreground-safe color projection and local joint blending

The next maintained-character review found that the unified surface improved the silhouette but the nearest-pixel color picker still produced jagged/blurred boundaries. The template projector now bilinearly samples only mask-valid foreground texels, renormalizes partial foreground coverage, allows only a two-pixel registration fallback, and rejects samples farther outside the mask. Candidate camera samples are compared in linear light against the strongest-facing view; incompatible samples are discarded instead of creating ghosted face/hair/clothing colors. Reconstruction colors remain source sRGB.

Smooth-union blend strength is highest only around proximal shoulder and hip attachment zones, then tapers to a narrow union down the sleeves and legs. The viewer distinguishes one connected component from a watertight manifold and reports boundary, non-manifold, degenerate-triangle, and color-coverage counts. These changes are still a procedural proxy experiment. The maintained-photo crown, face, clothing seams, side silhouette, and rear surface have not yet been visually accepted.

## v0.7.2: unified smooth-union implicit surface

The v0.7.1 browser capture showed that twelve individually closed lofts still intersected as visible seams. v0.7.2 now evaluates one signed-distance field from the measured body profile, the contour-fitted arms and legs, a shallow face core, hand volumes, and footwear volumes. Smooth-min blending joins overlapping regions before surface extraction, so the neck/shoulder, sleeves/torso, waist, and skirt/thigh junctions no longer depend on independently capped shells.

A bounded anisotropic grid follows the mobile/desktop quality preset. The field is sampled in height slices, sign-changing cells are extracted with a consistent six-tetrahedron cube decomposition, and a shared edge-vertex cache preserves adjacency. Near-coincident zero crossings are spatially welded at a fraction of one grid cell; the regression then checks one connected component, zero boundary edges, zero non-manifold edges, and no degenerate triangles. Normal accumulation and the existing strongest-facing source-photo color projection run on the extracted surface.

The field is based on profile measurements and front/back detached-run tracks, not a semantic skeleton. Its topology is not evidence that hidden anatomy or accurate facial detail has been recovered. Template-guided is the selected development path, and the former blocky visual-hull is retained only as a coarse fallback; Template-guided is the selected development path, and visual validation against the maintained photos is required.

---

## v0.7.1: front/back contour-fitted component proxy

The v0.7.0 browser capture exposed two structural errors in the first proxy: arms and legs were placed at fixed fractions of the torso width, and the torso/garment were two closed lofts whose overlap produced a visible cap seam. The maintained turnaround also showed that the v0.7.0 vertical bands placed the lower garment too low and began the legs below the thigh region.

v0.7.1 traces detached horizontal foreground runs in genuine front and back masks. For each side and normalized height, a candidate run must be separated from the central body run, remain within a bounded image-space gap, and have a minimum visible width. Its center and half-width are converted using that view's foreground half-height scale. Back-facing views reverse the screen-horizontal sign; that sign is corrected before combining observations into canonical left/right tracks. Missing rows are interpolated only between supported samples and lightly smoothed. If a part has too little support, the previous conservative procedural placement remains as an explicit fallback. Mirrored views are never treated as independent evidence.

The vertical fitting ranges are retuned around the maintained reference: the jacket/torso ends above the skirt hem, the skirt ends above the thighs, and each leg starts at the observed thigh transition. The torso and lower garment share one loft, so the jacket-to-skirt profile changes continuously without an internal capped shell. The face has a shallow front proxy volume; hands and shoes are separate rounded proxy components. The head and continuous body loft use denser rings to preserve more vertex-color detail.

This remains an image-contour proxy. The run tracker does not recognize named anatomy, side photographs do not prove left/right limb identity, and disconnected contour evidence is not invented. The system still has no licensed deformable base mesh, bones, skin weights, UVs, or texture atlas. A four-cardinal synthetic regression verifies the math and topology; visual acceptance still requires a new maintained-character browser export from the real four photos.

---

## v0.7.0: template-guided component-profile proxy (experimental)

The Template-guided path started from a procedural component template rather than carving a single volume from the silhouettes. Each genuine photo is registered to a robust mid-body centerline. At evenly spaced normalized vertical positions, the fitter measures the central foreground run and the outer foreground extent. For each section, the horizontal half-width observed at azimuth theta is modeled as:

\[
r(\theta)^2 = r_x^2\cos^2(\theta) + r_z^2\sin^2(\theta)
\]

A bounded least-squares solve estimates independent front-width and side-depth radii in the common target-height coordinate system. The measurements include diagonal views instead of assuming that front and side images are the only constraints. A short one-dimensional smoothing pass reduces scanline jitter but does not replace source observations with a global body profile.

The profile is then used to generate separate closed loft shells for a head/hair envelope, neck, torso, lower-garment/hip envelope, left/right arms, and left/right legs. The arm/leg offsets and thicknesses are conservative procedural heuristics, not semantic detections. Source colors are projected from the strongest available camera-facing photo sample; the source photos remain in browser memory.

This path was originally introduced as an experimental option and outputs a low-complexity geometry proxy. It does not import a licensed pre-rigged mesh, create bones or skin weights, infer unseen anatomy, unwrap UVs, or guarantee that the overlapping component shells form a single watertight anatomical object. The former v0.6.6 visual-hull/depth pipeline remains an optional coarse fallback; Template-guided is the selected development path. Synthetic regressions prove profile math and closed component shells only; maintained-character visual review is required before accepting proportions.

---

## v0.6.6: confidence-weighted mesh-graph regularization

v0.6.5 moved supported visible vertices independently. That made each accepted point-to-plane correction geometrically safe, but neighboring vertices near the edge of a sparse triangulated depth patch could still receive different displacements and form a visible kink. v0.6.6 keeps the same validated measurements and camera visibility checks, then solves for a smoother scalar displacement over the existing indexed mesh.

The solve builds its neighborhood from the actual triangle indices. It activates measured vertices and only the first edge-connected ring around them. Each edge weight is reduced by endpoint-normal disagreement, by the alignment of the current triangle face normal with both endpoint vertex normals, and by edge length. This face-to-vertex normal gate prevents the averaged vertex normals at a hard fold from making the crease look artificially smooth; edges below either normal-agreement threshold or beyond the bounded edge-length threshold do not participate. Directly measured vertices retain a strong confidence-weighted data term and a small zero-displacement prior. Unmeasured vertices in the one-ring halo have a stronger zero prior and a strict displacement cap of 0.3 source voxels. There is no second-ring propagation, no connection between separate index components, and no new vertex or triangle creation.

This regularizer smooths transitions around the measured local patches while retaining the extracted visual-hull topology. It does not solve a global TSDF, recover missing diagonal views, fill hidden concavities, or create unseen anatomy. The same local triangle orientation/area checks run after the solve; unsafe local corrections are rejected, and the original mesh is retained if validity cannot be preserved. The maintained-character review remains pending.

---

## v0.6.5: visibility-gated observed-depth surface projection

The previous pipeline used depth maps to classify known free space before meshing, then extracted the final surface solely from the filtered binary silhouette occupancy. This meant validated local triangulated measurements could remove an incorrectly occupied voxel, but they could not pull an already-existing mesh surface toward a measured 3D point. v0.6.5 adds a conservative post-isosurface point-to-plane fitting pass.

For each genuine camera with a valid depth map, `surface-refinement.js` rasterizes the current indexed mesh into a compact depth buffer whose positive depth direction matches the map's `nearIsMaximum` convention. A vertex is eligible only when its outward normal faces that camera, the mesh depth buffer confirms it is frontmost, and a nearby source pixel contains a valid local depth sample. The difference between the vertex's projected depth and the measured first-visible depth is converted to a correction along the existing vertex normal. The update is constrained to a small local trust region and capped at one source voxel.

Measurements that disagree across cameras are rejected rather than averaged into a blur. Vertices without support, rear-facing vertices, and occluded vertices remain unchanged. No new vertices or faces are created, and no gap between disconnected depth patches is bridged. After corrections, vertex normals are rebuilt. Each candidate update is checked against the original triangles. If a triangle flips or collapses, only the corrections on its moved vertices are rejected, then the remaining candidate surface is checked again. If triangle validity still cannot be established, the complete original mesh is retained. This keeps one unstable sliver from cancelling safe corrections elsewhere while preserving exact face connectivity.

This pass changes actual exported vertex positions where the source views provide local geometric evidence. It is not a TSDF volume, a globally regularized connected surface, semantic anatomy, or a learned shape prior. It cannot reconstruct hidden concavities or unobserved surfaces. The synthetic tests prove only the local projection contract and safety behavior; the maintained character must still be reviewed at multiple azimuths.

## v0.6.4: first-visible-surface free-space carving

A depth map created from a matched feature stores the first visible surface along that camera ray. For the turntable convention used here, `nearIsMaximum=true` means larger projected depth is closer to the camera. A voxel with projected depth greater than the measured surface plus its safety margin lies in front of the visible surface; if two independent camera maps agree, that voxel is in measured free space and may be removed from the silhouette envelope.

A voxel behind the measured first-visible surface is not known to be outside the object. It is either part of the solid interior or remains unobserved from that camera. The previous production predicate treated this occluded/behind state as exterior and removed it, which could hollow or collapse the volume toward a set of view-dependent shells. The production reconstructor now calls `isVoxelInFrontOfTurntableDepth`; the older `isVoxelOccludedByTurntableDepth` export remains as a compatibility alias but follows the corrected semantics.

The two-independent-camera vote is unchanged. A single sparse map cannot carve a voxel; two distinct genuine views must support the same free-space classification. The 45% maximum occupancy-loss cap, silhouette-volume restoration when evidence is weak, and watertight-mesh rollback remain in force. This fixes the direction of evidence used by depth carving; it does not manufacture depth in image regions without correspondences or recover concavities hidden from all supplied views. The maintained character still requires visual review.

## Constrained turntable yaw bundle adjustment (v0.6.3)

The camera-angle calibration stage uses only persistent landmark tracks observed in at least three genuine views. Each track is robustly fitted in the common height-normalized orthographic frame with Huber reweighting; the maximum raw reprojection residual remains available to reject inconsistent tracks. The optimizer then alternates between refitting shared 3D points and updating small per-camera yaw corrections from the global reprojection residuals. Every camera, including the fixed reference camera, must have enough shared-track observations; a well-populated set of non-anchor cameras cannot compensate for an unobserved reference.

The first genuine camera is fixed as the global yaw reference. Corrections are bounded to ±6° total and 1.5° per iteration, with a prior toward the user-assigned azimuth. The optimizer also checks the projection-design matrix: cardinal-only front/right/back/left views contain only two independent projection axes and cannot identify individual yaw offsets when the 3D points are unknown, so calibration is explicitly withheld. Assigned angles are retained if the robust reprojection objective does not improve.

When accepted, the same corrected angles are used for global track fitting, pair-local depth re-triangulation, per-view depth maps, silhouette volume carving, mirrored-side orientation, and visible-surface photo projection. Pair-only matches cannot calibrate cameras. The calibration is deliberately yaw-only: camera translation, vertical tilt/elevation, focal length, and perspective are not estimated. It is a constrained turntable adjustment, not full six-degree photogrammetric bundle adjustment.

## v0.6.1: visible-surface color projection

The v0.6.0 region graph constrained some sparse depth samples, but the production color sampler still accepted any foreground pixel under a projected vertex. A point on the far side of the head could therefore project into a foreground eye/face pixel even though the near side of the head occluded that point in the source camera. The existing visibility helper was not connected to production and also projected horizontal coordinates using each silhouette's half-width, violating the shared half-height scale used by the voxel reconstructor. On portrait references this produced a substantial registration error.

After the final indexed surface mesh is extracted, v0.6.1 rasterizes its triangles into a compact camera-space depth buffer for every source view. Color blending now considers a photo only when the current mesh vertex is frontmost in that camera. A small neighboring-pixel lookup absorbs raster quantization at triangle edges, but a point with no projected surface coverage is rejected rather than treated as visible. The same guard applies to the front/back fallback for top and bottom surfaces. The buffers are bounded to 128–256 pixels per axis and are created in the browser; no image leaves the device.

This is a production visibility correction, not a new shape prior. It should prevent the same facial feature from being painted onto hidden rear/side surfaces, but it does not by itself add new head geometry, identify eyes/nose semantically, or recover concavities absent from the silhouettes. The underlying mesh remains the multi-view silhouette/turntable-depth reconstruction. The maintained character must be checked before calling the visual result fixed.


## v0.6.0: edge-bounded part-region graph

The previous side-wrap overlay has been removed from the production viewer because it never changed the exported mesh. The new stage changes the evidence used by orthographic depth fusion instead of drawing a separate diagnostic sheet.

For each genuine foreground view, buildPartRegionMap downsamples to a bounded working resolution and constructs a four-neighbor CIELab pixel graph. A Felzenszwalb-Huttenlocher component criterion preserves strong color/line-art boundaries and merges weak neighboring differences. The compact region labels remain at working resolution; source-photo feature coordinates are mapped into that grid on demand to keep mobile memory bounded. The feature budget is then distributed round-robin across detected regions so plaid, repeated linework, or other high-frequency textures cannot monopolize the FAST/BRIEF matches.

A component does not receive a shared identity merely because two patches have similar color. Candidate 3D landmark tracks must first pass the existing three-genuine-view requirement, least-squares orthographic fit, vertical/reprojection limits, and all-silhouette containment. The region graph then counts independent accepted 3D point tracks between component pairs. It accepts a link only with at least two independent point tracks and refuses any union that would place two different components from one image in the same group. Only groups spanning three or more views become shared part-region tracks.

When building local Delaunay depth maps, samples with a verified shared part-region identity are grouped by that identity and exact camera-pair key. This prevents a triangle from bridging unrelated image components merely because they share a broad hue/height band. Samples without enough component evidence retain the previous appearance/height grouping; weak new evidence cannot disable the silhouette fallback or force a guessed part identity. The viewer reports detected components, linked groups, supporting 3D tracks, and balanced feature counts per direction.

This is a deterministic, local image-vision stage—not semantic AI. The identities do not intrinsically mean eye, eyebrow, nose, face, hair, sleeve, or leg. Semantic naming, reliable part-boundary correspondence, dense continuous surface fitting, and maintained-character visual acceptance remain future work. A region count or watertight mesh is not proof of correct anatomy.

## v0.5.10: side-to-front quarter-arc preview

The maintained v0.5.9 hull is left intact for this experiment. After the production mesh is generated, `buildFrontCenteredSideWrap` samples genuine Right (90°) and Left (270°) foreground rows. Each side row is registered to the Front row at the same height. Its face-facing edge maps to X=0 on the shared Front centerline; the rest of the profile sweeps outward using `X = ±frontHalfWidth · sin(qπ/2)`. Z remains the measured side-photo depth coordinate. This deliberately makes the two side sheets overlap one another and the front-facing surface near the centerline.

The resulting indexed, vertex-colored strips are shown as a translucent `MeshBasicMaterial` overlay with depth testing disabled so the overlap remains visible while orbiting. The overlay is diagnostic only: it does not add/remove voxels, does not change the watertight base mesh, and is not passed to OBJ/GLB serialization. The viewer reports each source side angle, overlay vertex/triangle counts, and the number of vertices on the front-center overlap. Mirrored side views are excluded; a genuine Front and at least one genuine cardinal side photo are required.

This is a deliberate projection test, not a physically validated body surface or an anatomical reconstruction method. It should be judged by inspecting the front-to-diagonal-to-side transition. The output may visibly overlap or look like a bent sheet; that is expected for this diagnostic and is not a defect in the production hull.


## v0.5.9: global multi-view landmark-track validation

### Why the pair-local approach was insufficient

In v0.5.8, each camera pair could independently accept descriptor matches, triangulate them, and create local depth patches. A match could be plausible in two views without being confirmed by a third. Multiple locally plausible but mutually inconsistent pairs could therefore contribute depth constraints to one silhouette hull. The maintained v0.5.8 capture reported 37 accepted landmark matches, 36 local triangles, and 1,906 refined voxels; the perspective camera graph had no reliable connected solution. The mesh being watertight did not establish that its proportions were correct.

### Candidate matches and shared tracks

The v0.5.9 depth stage considers all genuine assigned azimuths with a useful triangulation baseline, including 45° diagonal views. Mirrored views are excluded from independent evidence. Foreground-only FAST/BRIEF pair matches are candidate edges, not accepted 3D observations.

A pair match must pass mutual descriptor uniqueness, normalized vertical tolerance, a bounded difference between foreground-only local CIELab appearance samples, known-angle orthographic triangulation, and containment in every genuine supplied silhouette. Candidate edges are assembled into non-conflicting tracks. A track can contain no more than one feature observation per camera; a second feature from the same camera is a conflict rather than additional evidence. Redundant pair edges that close a cycle are retained as confirmation without creating duplicate observations.

Each track must contain observations from at least three genuine views. `fitOrthographicLandmarkTrack` solves one shared point `(X,Y,Z)` in the common height-normalized coordinate frame by least squares over the assigned view angles. Vertical position uses a robust median; the fitter records RMS and maximum horizontal reprojection error in source-photo pixels and vertical spread. Tracks above the configured residual/spread limits or outside any genuine silhouette are rejected.

### Appearance-region constraints

`src/core/part-correspondence.js` samples a small foreground-only RGB patch around each feature, converts it to CIELab, and uses a lightness-tolerant appearance distance as a matching cue. A coarse key combines normalized height, hue class, and chroma class. Track edges must agree on a dominant key before they can contribute depth; local Delaunay groups are also split by camera-pair identity and this key.

These are intentionally limited image cues. They do not label a pixel as a face, hair, arm, torso, skirt, or leg; do not infer topology; and do not make the user's manually drawn `/temp/results/` comparison outlines part of runtime processing. Those marked images are review evidence only. The actual application uses the original selected photos and remains fully client-side.

### Local depth support: global tracks and pair-only evidence

Global 3+ view tracks and separately validated pair-only matches can populate per-view depth maps. Global tracks may carry a shared part-region identity; pair-only samples never receive one. The bounded Delaunay rasterizer groups samples by exact camera pair and local image region, rejects long edges, degenerate triangles, and high depth spread, and interpolates only inside the contributing photograph's foreground mask. Pair-only groups require at least six mutual matches and two local triangles, use reduced confidence, and are never merged into a global track. Unsupported points retain only radius-limited local patches.

The volume carver still requires two distinct depth-map views to agree that a voxel is in front of their first-visible surfaces (measured free space). Voxels behind the observations are retained as interior or unknown volume. It also keeps the 45% maximum occupancy-loss guard and restores the original silhouette hull when depth evidence is weak or the extracted surface is empty/non-watertight. These safeguards prevent unsupported local matches from punching arbitrary holes, but cannot turn sparse patches into a complete global surface.

### Assumptions and limits

- The assigned angle is treated as the camera azimuth. The production track fitter does not estimate camera pose, perspective intrinsics, elevation, lens distortion, or metric scale.
- The source views should show the same stationary, similarly scaled subject. Independently illustrated/generative views can violate this assumption even when they depict the same character.
- Three-view reprojection consistency is stronger than pair-only acceptance, but all views can still share a wrong repeated pattern or registration bias. Appearance-region keys are not semantic guarantees.
- The local Delaunay rasterizer remains pair-local. v0.5.9 does not create a global body surface, part-aware connected mesh, or robust semantic anatomy.
- A successful synthetic test, depth-active flag, or watertight result does not establish visual correctness. Review the maintained character from front, diagonals, sides, and rear before marking the roadmap item visually complete.

## Preserved earlier safeguards

- Exact byte-identical photo duplicates are detected by sampled fingerprints followed by full chunked byte comparison before masks or camera analysis. Later copies are ignored as independent views.
- Projection and landmark coordinates use one shared height-normalized physical scale, with a robust mid-body centerline as horizontal origin.
- Camera matching remains foreground-only FAST-9/BRIEF with mutual checks, normalized epipolar verification, and a diagnostic pose graph. The arbitrary-scale perspective graph is not used for production volume carving.
- Background removal remains edge-connected and locally color-continuous; optional mask edits are carried into reconstruction.
- Multi-view vertex colors remain anchored to the strongest-facing photograph with incompatible samples rejected.
- The v0.5.5 global ellipse and v0.5.6 head-only superellipse profile experiments remain withdrawn after poor maintained-character results.
- Mesh extraction remains Gaussian-filtered marching tetrahedra. Spatial export clustering is accepted only if topology checks remain clean.
- The app remains native ESM, GitHub Pages compatible, zero-API, and local-only. No image or model is sent to an AI service or server.

## Export

OBJ colors remain source sRGB. GLB/Three.js vertex attributes cross the color-space boundary to linear-light RGB. Full-precision GLB and compact `KHR_mesh_quantization` GLB remain available. `.obj.gz` and `.glb.gz` are gzip archives and must be decompressed before import into applications that do not support gzip-wrapped model files.

## Guarded pair-local depth evidence (v0.6.2)

The 3+ genuine-view landmark fitter remains the only route to a shared cross-view region identity. A separate local path now retains mutually matched feature pairs that cannot be assembled into a 3+ view candidate. These pair-only matches are not upgraded into global tracks and cannot assign anatomical or shared part labels.

A camera pair contributes pair-only depth only when at least six matches survive descriptor uniqueness, foreground appearance checks, normalized-height tolerance, turntable triangulation, and containment inside every genuine silhouette. The matches must belong to one bounded pair of per-view CIELab components and form at least two local Delaunay triangles under the same edge-length and depth-spread limits used by the depth-map rasterizer. Pair-only samples receive a reduced confidence weight and remain keyed to their exact camera pair and local image region. The rasterizer stays inside the source foreground mask.

Pair-only maps do not bypass the two-independent-camera occlusion vote, the maximum 45% occupancy-loss guard, or the requirement that the extracted surface remain watertight. When the evidence cannot satisfy all gates, the original silhouette volume is restored. Diagnostics keep 3+ view shared tracks and pair-only local tracks separate so a larger sample count cannot be mistaken for stronger global correspondence.

This improves the use of measured geometry where a surface is visible in two adjacent views, but it is still sparse orthographic depth over a visual hull—not full photogrammetry, semantic reconstruction, or a learned image-to-3D model. Hidden concavities, unseen back-side details, facial anatomy, and continuous gaming/sculpting-grade surfaces remain unobserved unless the source images provide evidence. Synthetic regression fixtures verify that pair-only patches alter the volume without breaking topology; the maintained character still requires visual review.
