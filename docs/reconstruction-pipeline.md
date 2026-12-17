# Unflatten reconstruction pipeline — v0.5.8

## Exact duplicate-photo guard (v0.4.15)

Before masks are prepared or camera matching begins, the app fingerprints each selected file using five evenly spaced byte samples. Matching sample fingerprints are confirmed by comparing the complete file contents in bounded 256 KiB chunks. The first instance is retained; later byte-identical files are omitted from mask preparation, camera-geometry diagnostics, direction coverage, mirroring, and visual-hull carving. This prevents a copied side profile renamed and assigned to Front-left / Front-right from being projected as a fictitious diagonal camera. The check is local and exact: re-encoded, resized, cropped, or otherwise modified near-duplicates are not detected by this release.

## Shared-scale turntable registration and two-view depth consensus (v0.5.3)

The earlier v0.5.1/v0.5.2 landmark triangulation normalized front-view image X by each front photo's foreground half-width and side-view X by each side photo's foreground half-width. Those units are not physically interchangeable when character width and depth differ. v0.5.3 expresses all horizontal coordinates in units of half the estimated character height: image landmark projection is `(pixelX - centerX) / halfHeight`, and the shared model point projects with `p = (X cos(theta) + Z sin(theta)) / (height / 2)`. The view's pixel X is `centerX + p * halfHeight`. Thus front width and side depth retain their relative proportions during orthographic ray intersection, volume carving, and color projection.

Each view's horizontal origin is estimated from the median center of the widest foreground run across mid-body rows. This is more stable than the full silhouette bounding-box center when hair, skirt, or an outlying arm extends farther on one side. Bounding extents and per-view vertical normalization are retained; only the horizontal registration origin changes.

A sparse depth observation can no longer remove a voxel by itself. The voxel must project into valid depth samples from at least two distinct view indices, and both views must classify it as behind their measured surface. Likewise, a narrow negative-space channel is extended into the volume only when at least two independent silhouettes support it. The existing 45% occupancy-loss limit and watertight-mesh rollback remain in force. These are conservative registration and consistency improvements, not semantic anatomy or a complete dense surface solution.

## Sparse orthographic landmark patches (v0.5.2)

The v0.5.1 character evidence reported only 7–11 usable correspondences for each of its four genuine cardinal pairs. The previous production default required 24 matches from every pair, so all valid pairs were discarded and the output remained byte-identical to the silhouette-only export. v0.5.2 changes the support model without pretending those sparse matches describe a complete surface:

- Require at least 6 triangulated matches in each accepted pair, at least 24 accepted matches in total, at least two independent cardinal pairs, and local depth maps in at least three genuine views.
- Each match must still pass mutual descriptor uniqueness, normalized-height agreement, known-angle orthographic triangulation, bounds checks, and the silhouette-consistency test across every supplied view.
- A validated two-view triangulation can support a small radius-limited neighborhood in its source depth map. Requiring two different landmarks to overlap the exact same few pixels discarded all the maintained character evidence; now overlap is used as an extra consistency check, not a prerequisite for every local patch.
- Where patches overlap, reject neighborhoods whose local depth spread exceeds the existing limit. Do not average incompatible depths into a false surface. Unmatched and unsupported regions remain the original visual hull.
- Keep the 45% maximum occupancy-loss guard and restore the exact silhouette volume if extraction is empty or non-watertight.

A deterministic regression uses seven spatially distributed matches per cardinal pair and runs through the production reconstructor. It verifies that the sparse case changes the voxel volume and remains watertight, while fewer than five matches per pair still fall back. This proves the code path, not that independently illustrated character views have correct real-world correspondences; the next browser result must confirm activation and visual improvement.

## Withdrawn profile-shaping experiments (v0.5.5–v0.5.6)

The v0.5.5 global elliptical cross-section operation produced severe head/body distortions on the maintained character. v0.5.6 narrowed the operation to the upper head/face band, but the maintained result still showed an incorrect protruding face/profile and did not meet the requested front-to-side continuity. The head-only pass changed the mesh, but the visual result remained unacceptable. Both operations are withdrawn from production in v0.5.7; `src/core/profile-fusion.js` remains research/test-only.

Production therefore returns to the pre-profile silhouette/depth hull. This is deliberately a rollback, not a claim that the face is solved. Four cardinal views do not adequately constrain the surface between the frontal portrait and side profile. The UI now warns when the input contains no genuine diagonal observations.

## Deterministic camera choice at front/side seams (v0.5.7)

At a 45-degree surface normal, the front and side cameras can have exactly equal facing weights. Previously the first uploaded photo won the dominant-sample tie, so the same mesh could receive different face colors when the user selected the same files in a different order. The projection now breaks equal-weight ties using the axis most aligned with the surface normal; exact front/side ties prefer Front/Back for face-facing surfaces. This reduces order-dependent color changes and side-profile texture bleeding at a face-facing diagonal seam. It does not alter geometry or infer facial depth.

## Pair-local Delaunay depth surfaces (v0.5.8)

The v0.5.7 screenshot reported 37 accepted landmarks across four cardinal camera pairs but only 28 voxels refined. Its depth maps represented each landmark as a small constant-depth disk; most of the foreground between sparse points remained unconstrained. v0.5.8 adds bounded piecewise-planar support without pretending the matches describe the complete character:

- Accepted triangulations retain the identity of the exact camera pair that produced them. Samples from different pairs are never connected into one triangle.
- Each pair's 2D samples are triangulated with Delaunay. Degenerate triangles, edges above the local pixel limit, and triangles whose depth range is too large are rejected.
- For each accepted triangle, depth is interpolated barycentrically across its projected image footprint. Rasterization is clipped to the contributing view's foreground mask; it never expands the silhouette or fills background holes.
- A landmark not covered by a safe triangle retains the prior small radius-limited constant-depth patch.
- Overlapping patches keep the existing local depth-spread rejection. A voxel is carved only when two distinct camera maps agree it lies behind their locally observed surfaces.
- The 45% occupancy-loss guard and watertight topology rollback remain unchanged. Diagnostics distinguish accepted landmarks, pair-local triangles, rasterized support pixels, and actual removed voxels.

This is a set of local piecewise-planar depth patches, not global bundle adjustment, a dense depth map, semantic part segmentation, or a complete surface. It can improve only regions where matching details exist in more than one genuine view. The maintained character browser result must still verify that the additional support improves its actual geometry.

## Known-angle orthographic turntable depth fusion (v0.5.1)

The production depth stage uses the explicit cardinal turntable directions instead of the approximate pinhole camera poses from the diagnostic pose graph. It assumes the same unchanged subject is shown in registered, near-orthographic views with consistent scale and vertical alignment. Only real, non-mirrored Front (0°), Right (90°), Back (180°), and Left (270°) views contribute independent depth.

1. Reuse the foreground-only, orientation-normalized FAST-9/BRIEF landmarks already detected for camera diagnostics. If those are unavailable, detect the same features locally for the depth stage.
2. For each non-opposed cardinal pair, match landmarks only when their normalized foreground-bound Y coordinates agree within the configured tolerance. Mutual nearest-neighbour matching, a descriptor-distance ceiling, a uniqueness margin, and a ratio check reject ambiguous repeated patterns.
3. Convert each landmark's image X coordinate into the normalized orthographic projection used by the silhouette carver: `p = x cos(theta) + z sin(theta)`. Intersect two distinct known-angle projection equations to recover normalized `(x,z)`; take normalized Y from the registered image rows. Reject ill-conditioned angle pairs, points outside the shared object bounds, and points whose projection falls outside any supplied cardinal silhouette.
4. Attach each accepted point to the two contributing per-view depth maps. Use the orthogonal depth coordinate `d = -x sin(theta) + z cos(theta)`, which increases toward the assigned camera for all four cardinal directions. Each validated triangulation can support a small radius-limited foreground neighborhood when it cannot form a safe triangle. In v0.5.8, correspondences from the same camera pair may also form short Delaunay triangles with bounded edge length and depth spread; barycentric depth interpolation fills only foreground pixels between those validated landmarks. Where patches overlap, reject depth values whose local spread exceeds the consistency threshold. Voxels behind the observed surface have a smaller depth value and are eligible for carving. A four-cardinal-direction regression test verifies this sign convention for Front, Right, Back, and Left.
5. Require at least 6 validated matches per accepted pair, at least 24 aggregate accepted matches, at least two independent cardinal pairs, and at least three depth-supported real views. If the images do not contain enough consistent same-height landmarks, return a detailed fallback reason and leave the silhouette volume unchanged.
6. For each visual-hull voxel, project it into supported maps. Remove it only when it lies behind a locally observed surface by the map safety margin. Depth constraints affect only regions near supported landmarks; the rest of the object remains the original visual hull.
7. Preserve the 45% maximum occupancy-loss rollback. Extract the normal Gaussian/marching-tetrahedra surface and inspect topology; if carving empties the volume or introduces non-watertight topology, restore the exact original silhouette occupancy.

The app keeps the activation/fallback reason in a persistent viewer diagnostic so export messages cannot hide it. This is not full photogrammetry: it does not estimate perspective intrinsics, elevation, metric scale, facial landmarks, semantic body parts, or hidden concavities. Independently illustrated views may not depict identical surface texture or exact geometry. Four cardinal images may still fail to provide enough matching landmarks; genuine diagonal views improve silhouette constraints but are not treated as independent orthographic depth in this stage. Sparse accepted landmarks improve only bounded local neighborhoods and must not be described as a complete depth surface. The prior v0.5.0 pinhole/census implementation remains a research utility and is not used to drive production carving.

## Eight-angle directional silhouette visual hull

Unflatten builds a solid visual-hull approximation from explicit turntable directions. It is not dense photogrammetry and does not identify anatomical landmarks.

1. **Assign directions.** Photos occupy eight fixed azimuths: Front (0°), Front-right (45°), Right (90°), Back-right (135°), Back (180°), Back-left (225°), Left (270°), and Front-left (315°). Direction words in filenames are assigned automatically; users can reassign any photo.
2. **Choose coverage.** Front, Back, and at least one side or diagonal photo are required. All eight views are recommended. Four cardinal views leave the largest gaps in silhouette constraints, especially around shoulders, arms, hips, and legs.
3. **Mirror only a missing half.** If photographs cover only one side of the turntable, the closest available view is mirrored to the opposite angle. A real diagonal view counts as coverage and prevents unnecessary synthetic mirroring. This is still a symmetry assumption.
4. **Normalize and segment.** Each photo is fitted without stretching into a square processing canvas. Edge-aware background extraction uses the actual source-photo rectangle, palette proximity, and local color continuity. The optional mask brush remains a refinement, not a required step.
5. **Clean and register.** Remove small detached noise and tiny enclosed holes. Compute each mask's tight foreground bounds and register all projections to those bounds.
6. **Carve.** For a normalized volume point `(x,y,z)` and view azimuth `theta`, horizontal projection is `x cos(theta) + z sin(theta)`. A voxel survives only when every supplied or valid mirrored silhouette contains its projection. Adding 45° diagonal views constrains the volume between the four cardinal directions.
7. **Estimate dimensions.** Front/back views estimate width; side views estimate depth; all views share a normalized vertical extent. Dimensions are framing-dependent estimates, not calibrated measurements.
8. **Build a scalar field.** Pad the binary occupancy grid with a zero border and apply a mild separable Gaussian filter. The filter rounds voxel corners while preserving the broad silhouette envelope.
9. **Extract the surface.** Run marching tetrahedra over the filtered field at the 0.5 isovalue. Edge intersections are linearly interpolated and shared through an edge cache, producing a continuous triangle mesh instead of exposed axis-aligned voxel quads. Triangle winding is oriented from inside toward outside.
10. **Check topology and color.** Count boundary edges, non-manifold edges, and degenerate triangles. Estimate vertex normals, then apply conflict-aware multi-view color consensus to positive-facing source-camera samples. The strongest-facing sample anchors each color; incompatible samples are rejected rather than blended. A closed topology report is a structural check, not proof of production-ready mesh quality.
11. **Export.** Keep source colors in sRGB for OBJ vertex-color extensions and convert to linear-light RGB at the Three.js / GLB boundary.

## Conflict-aware multi-view color consensus (v0.4.10)

For each surface normal, sample cameras with a positive facing weight and a valid foreground projection. The strongest-facing valid sample becomes the consistency anchor. Samples whose linear-RGB distance from that anchor exceeds the configured agreement threshold are rejected; compatible samples retain fourth-power facing weights and blend in linear light before conversion back to source sRGB. Vertical surfaces retain the existing front/back fallback. This reduces contradictory color transfer but does not add geometry or replace a UV texture atlas.

## Experimental visibility prototype (v0.4.11; withdrawn from production)

The v0.4.11 experiment rasterized the current visual-hull mesh into a 192 × 192 orthographic depth buffer per source view and rejected color samples judged to be hidden. Idealized plane tests passed, but the archived character comparison showed more obvious facial color banding than v0.4.10. The gate is therefore not used by the v0.4.12 production reconstructor. `src/utils/view-visibility.js` remains an isolated experiment only; it is not dense stereo depth and does not add geometry.

## Compact and compressed GLB export (v0.4.6–v0.4.8)

The full-precision `.glb` download remains unchanged for broad importer compatibility. The compact `.glb` and compact `.glb.gz` actions use a self-contained glTF 2.0 serializer with the required `KHR_mesh_quantization` extension. The compact archive is quantized before gzip: decompressing `.glb.gz` restores the exact compact GLB bytes, but those quantized vertex attributes are not byte-identical to the original full-precision float attributes. Applications must support `KHR_mesh_quantization`; use the full-precision `.glb` fallback for older importers. Gzip does not modify the compact GLB payload, and no server, compression service, API, or external library is used.

## OBJ archive export (v0.4.4–v0.4.5)

The normal `.obj` download remains readable plain text and retains the per-vertex sRGB color extension. A second export streams the same OBJ text chunks through the browser-native `CompressionStream('gzip')` API and downloads a `.obj.gz` archive. This preserves every vertex, face, and color while greatly reducing the file size for GitHub storage. The app reports both the uncompressed and compressed byte counts. Decompress the archive before importing it into software that expects a plain `.obj` file. No photo data leaves the browser and no compression service or library is used.

## Compact GLB geometry quantization (v0.4.8)

The full-precision `.glb` export remains available for importers that do not support mesh quantization. The compact `.glb` and compact `.glb.gz` choices use a small in-app glTF 2.0 serializer with the required `KHR_mesh_quantization` extension. Positions are remapped into normalized signed 16-bit coordinates and restored to the original object-space bounds by a node scale and translation. Smooth normals are stored as normalized signed 16-bit values with an inverse-transpose correction for the non-uniform node scale. Source sRGB colors are converted to linear-light values and stored as normalized unsigned 16-bit channels, avoiding the more visible banding risk of 8-bit linear colors. Triangle indices use 16-bit values when possible and 32-bit values for larger meshes.

This reduces the raw vertex-attribute payload from 36 bytes to 18 bytes per vertex before index data and JSON overhead, without deleting triangles or merging vertices. Position error is bounded by each axis half-extent divided by 32767; linear color error is at most half of 1/65535. It is a near-lossless quantization step, not byte-identical preservation of the source float attributes. Applications must support `KHR_mesh_quantization`; use the full-precision `.glb` option for older importers. Gzip compression is applied to the compact GLB for GitHub storage and is lossless with respect to the compact archive bytes.

## Camera geometry and pose-graph refinement (v0.4.0–v0.4.1)

After automatic masks are prepared, real views are downsampled and analyzed independently of the silhouette mesh. FAST-9 corners are detected only when their local patch is foreground; each keypoint receives a rotation-aware 128-bit BRIEF descriptor. All unordered image pairs are matched, including non-adjacent loop-closure candidates. Mutual nearest-neighbor checks, descriptor-distance limits, and a ratio test are used; if a strict pass is too sparse, one controlled relaxed pass adds candidates that must still pass RANSAC.

Pairs with at least eight candidate matches are passed to a normalized eight-point fundamental-matrix fit. Deterministic RANSAC filters correspondences using Sampson error; the matrix is rank-two constrained before refinement. A pinhole intrinsics prior assumes square pixels, a centered principal point, and focal length equal to 1.2 times the longer image dimension. The essential matrix is decomposed into relative rotation / translation-direction hypotheses, and positive-depth triangulation chooses the best two-view solution.

The app reports feature counts, candidate matches, epipolar inliers, relative-pose confidence, and camera-graph connectivity. Reliable edges are reconciled using robust rotation averaging plus a weighted least-squares translation-direction graph with outlier-resistant reweighting. Translation scale is arbitrary and is not a metric reconstruction. The v0.5.0 semi-dense stage consumes only high-confidence adjacent pairs from this graph and changes the visual-hull mesh only when multiple depth maps satisfy the support thresholds described above. It does not optimize shared 3D landmarks or provide complete dense depth; weak geometry always retains the silhouette fallback.

## Surface extraction (v0.4.2–v0.4.5)

The visual hull remains the same intersection of the supplied silhouettes. v0.4.14 adds a protected-air constraint only for stable narrow silhouette gaps during scalar-field smoothing. Before meshing, its binary occupancy is embedded in a zero-padded scalar field and mildly blurred with a separable Gaussian kernel. Marching tetrahedra extracts an interpolated 0.5-isosurface. The shared edge cache prevents duplicate vertices along tetrahedral edges; face winding uses each tetrahedron's inside-to-outside direction. The app reports boundary-edge, non-manifold-edge, and degenerate-triangle counts, plus surface color coverage. This removes the flat voxel-face presentation and reduces banding, but it does not add depth observations or semantic anatomy.

## Stable feature-preserving negative-space channels (v0.4.13–v0.4.14)

Before a silhouette constrains the volume, horizontal and vertical scans find short background runs that have foreground on both sides. A candidate run must recur at the same image coordinate on at least three of five neighboring rows (horizontal runs) or columns (vertical runs). The default minimum run width is three source-mask pixels; one/two-pixel slits and isolated single-scanline seams are rejected. Runs that touch the image boundary are exterior background and are ignored; wide gaps are not tagged because the small Gaussian kernel will not normally close them. During volume carving, any excluded voxel that projects into an accepted gap is recorded as protected air. After the Gaussian occupancy filter, those flagged samples are kept just below the 0.5 isosurface threshold. This reduces the chance that a one-dimensional segmentation speck becomes a full-depth cut while retaining persistent narrow channels that are visible in the source masks. It does not enlarge silhouettes, invent unseen separations, or infer depth behind the observed outlines.

## Compact mesh and exports (v0.4.3)

Before the viewer is updated, the app attempts uniform spatial vertex clustering. Position and source-sRGB color values are averaged in each cell; triangles that collapse or duplicate are removed. A candidate is accepted only when indexed topology inspection reports zero boundary edges, zero non-manifold edges, and zero degenerate triangles. The chosen optimized mesh is then used by the viewport, OBJ, and GLB, so all three represent the same geometry. The clustering step remains conservative and may leave a mesh unchanged when it cannot preserve topology. If no safe reduction is found, the original is retained.

OBJ output uses compact decimal formatting (3 decimal places for positions and vertex colors), one-based indexed triangle faces, and 4,096-line Blob chunks rather than constructing one enormous joined string. The UI reports the actual file size after creation. This is a conservative spatial-clustering simplifier, not a full quadric-error decimator; topology preservation takes priority over reaching a target size, so some complex inputs may receive little reduction. Reduced file size does not improve anatomy or create surface depth.

## Capture guidance

Use the same character scale, image crop, vertical alignment, and camera distance in every view. Capture diagonal views at 45°, 135°, 225°, and 315° rather than relying only on front, side, and back. Do not rotate or pose the character between shots. More angles provide more silhouette constraints, but still cannot reveal concave surfaces that are never visible in an outline.

## Coordinate convention

Y is vertical. Azimuth increases in 45° increments around the Y axis. For each view, the horizontal projection is `p = x cos(theta) + z sin(theta)`; image X and Y are mapped into the view's tight foreground bounds.

## Resolution and mobile limits

The volume uses 96³ voxels on narrow/mobile screens and 128³ on desktop. Processing masks are bounded at 480 / 512 pixels. Higher resolution reduces sampling artifacts but does not invent hidden shape. Eight camera directions are more valuable than increasing the voxel count again.

## Background removal and color

Background removal is edge-connected color segmentation, not semantic segmentation. Every flood step must remain close to the sampled edge palette and locally continuous with the accepted background. The optional mask editor remains available for difficult boundaries. The viewer and GLB use linear-light vertex colors; OBJ vertex-color values remain in sRGB. Vertex colors are not UV textures.

## Limitations

- No landmark-based bundle adjustment, metric translation scale, precise intrinsic calibration, camera elevation, or lens-distortion correction. Current relative poses use an approximate focal-length prior; graph translation coordinates are arbitrary-scale diagnostics.
- A mirrored view assumes bilateral symmetry.
- Eight silhouettes constrain only an outer visual hull; they cannot infer joints, fingers, facial depth, muscle contours, hidden concavities, or semantic human anatomy. The v0.5.0 semi-dense stage adds geometry only where supported stereo observations pass strict checks; uncovered or ambiguous regions still come from the silhouette hull.
- The v0.4.2 Gaussian isosurface improves surface continuity and topology reporting but does not solve missing depth, merged arms, facial relief, or individual hair geometry.
- v0.4.3–v0.4.5 export reduction preserves topology when accepted, but its spatial clustering is not a substitute for advanced edge-collapse decimation or depth reconstruction. v0.4.5 retains very small nonzero isosurface triangles because removing them can create boundary-edge cracks at narrow silhouette gaps.
- v0.4.6 adds lossless GLB gzip transport. v0.4.8 adds an optional compact GLB encoding with 16-bit normalized attributes; unlike gzip, this quantization is not byte-identical to the original float mesh. The `.glb.gz` archive must still be decompressed before import.
- Stylized illustrations from different angles may not be geometrically consistent. Additional views help only when they show the same object at matching scale and alignment.
- Output scale is normalized, not metric. Mesh manifoldness and production-ready topology are not guaranteed.
