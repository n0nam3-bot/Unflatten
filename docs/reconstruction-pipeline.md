# Unflatten reconstruction pipeline — v0.3.0

## Directional turntable visual hull

The browser reconstructs a silhouette visual hull from explicit subject directions. This is not general photogrammetry and does not estimate camera pose.

1. **Assign directions.** Photos occupy Front (0°), Right side (90°), Back (180°), and Left side (270°). The user can change a photo's assignment at any time. Front, Back, and at least one side are required.
2. **Mirror a missing side.** When exactly one side profile is supplied, the app horizontally flips that image's silhouette and adds it at the opposite side azimuth. This provides a fourth silhouette constraint but assumes bilateral symmetry.
3. **Normalize.** Each photo is fitted without stretching into a square canvas. Image scale, centering and vertical framing should be consistent between views.
4. **Segment.** Sample a palette from multiple locations along all four image edges. Each pixel is compared to the nearest edge-palette color using weighted RGB distance. Pixels closer than the selected threshold are classified as background. Transparent pixels are always background. This handles more background color variation than a single perimeter average, but remains color-based rather than semantic.
5. **Clean.** Label foreground components with eight-connectivity, discard small detached noise while preserving the largest component, and fill only small enclosed holes. Edge-connected background and larger openings remain unchanged.
6. **Carve.** Project each voxel center into every real and synthesized directional silhouette. Remove a voxel if any silhouette excludes its projection. The result is the intersection of silhouette extrusions.
7. **Mesh and soften.** Emit exposed voxel faces with shared grid-corner vertices. Two gentle Laplacian smoothing passes reduce hard voxel stair-stepping; vertex normals are recomputed in Three.js.
8. **Export.** OBJ and binary GLB serialize the same positions, vertex colors, and triangle indices as the viewport.

## Coordinate convention

The volume is centered at the origin. Y is vertical. A view azimuth `theta` rotates the orthographic horizontal projection around the vertical axis. For normalized voxel coordinates `(x, y, z)` in `[-1, 1]`:

- `u = 0.5 + (x cos(theta) + z sin(theta)) / (2 sqrt(2))`
- `v = 0.5 - y / 2`

The fixed slots use Front 0°, Right 90°, Back 180°, and Left 270°. The implementation still assumes similar camera elevation, orthographic-like framing, and a stationary subject. Per-view focal length, camera pose, and perspective are not calibrated.

## Resolution and smoothing

The UI uses a 72³ volume on desktop and 56³ on narrow/mobile screens. Silhouettes are prepared at a size derived from the volume resolution and capped at 384 pixels. Surface vertices are shared at voxel-grid corners, then two Laplacian passes with a conservative factor smooth the staircase. Smoothing changes the sampled surface but does not add new information; it may soften small protrusions.

## Background palette behavior

The palette contains distinct RGB samples from all four canvas edges. Every opaque pixel is assigned to the nearest palette color; distance at or below the tolerance means background. This helps with common uneven or multi-tone backdrops, but cannot reliably separate a subject whose colors are similar to colors around the frame, nor can it understand shadows, hair, fur, transparent materials, or complex scenes. Lower the threshold if the object is being erased; increase it if the backdrop remains.

## Limitations and known risks

- No camera pose, elevation, focal length, lens distortion, or perspective estimation.
- The opposite-side mirror assumes symmetry and duplicates genuine asymmetry.
- Visual hulls cannot recover concavities hidden from every silhouette; only four directional views are supported in this version.
- Background removal is color-based. Manual per-pixel mask correction is not yet implemented.
- Object scale and position are normalized; metric calibration is not available.
- Vertex colors are approximate. There are no UV maps or texture atlases.
- Surface smoothing softens voxel artifacts, but the result is not a true dense surface reconstruction and is not guaranteed manifold.
- Higher volume resolution increases memory and CPU cost; mobile defaults remain conservative.
