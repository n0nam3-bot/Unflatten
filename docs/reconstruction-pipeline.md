# Unflatten reconstruction pipeline — v0.3.2

## Directional silhouette visual hull

Unflatten builds a solid visual-hull approximation from explicit subject directions. It does not estimate arbitrary camera poses and is not dense photogrammetry.

1. **Assign directions.** Photos occupy Front (0°), Right side (90°), Back (180°), and Left side (270°). Direction words in filenames are assigned automatically when unambiguous, and the user can reassign any photo. Front, Back, and at least one side are required.
2. **Mirror a missing side.** If only one side profile is supplied, the app mirrors both its edited binary mask and its color buffer to create the opposite-side constraint. This assumes bilateral symmetry.
3. **Normalize.** Each photo is fitted without stretching into a square processing canvas. The mask editor shows the automatic cutout with transparency. Each photo can be corrected with Remove background and Keep subject brush strokes; those masks are reused during reconstruction.
4. **Segment the background.** Sample up to 128 distinct RGB colors along all four edges of the actual drawn photo rectangle. Do not sample the outer square processing-canvas edges: portrait images have transparent letterbox margins there. Palette matches are classified as background. Seed from the source rectangle boundary and grow through neighboring pixels when they remain close to the palette and to the previously accepted pixel. If over 78% of the photo rectangle remains foreground, stop with an actionable segmentation error instead of carving a solid box. This helps follow smooth gradients while stopping at strong subject edges. It remains color-based, not semantic segmentation.
5. **Clean and register.** Remove small disconnected foreground components and fill only tiny enclosed mask holes. Compute each mask's tight foreground bounding box. Projection coordinates are normalized to the subject bounds, avoiding the old behavior that projected silhouettes into only the middle 70% of the canvas.
6. **Carve.** For normalized volume coordinates `(x,y,z)` in `[-1,1]` and view azimuth `theta`, the horizontal projection is `x cos(theta) + z sin(theta)`. Project that value and Y into the detected foreground bounding box. A voxel survives only when every real and synthesized directional mask contains its projection.
7. **Estimate shape dimensions.** Front/back silhouette width-to-height ratios estimate world X width; side silhouette ratios estimate world Z depth. World Y height is normalized to 1.8 units. The model is therefore not forced into a cube, but dimensions remain estimates based on matched framing, not calibrated measurements.
8. **Mesh and soften.** Emit exposed voxel faces with shared grid-corner vertices. Apply three Taubin smoothing passes (positive then negative relaxation) to soften voxel stair-steps while counteracting ordinary Laplacian shrinkage.
9. **Color and export.** For each exposed face, choose a camera view whose viewing direction faces that surface and sample only from that photo. This prevents unrelated front, side, and back pixels from being averaged across the whole model. OBJ and binary GLB export the same geometry and vertex colors as the viewport.

## Coordinate and registration convention

Y is vertical. The fixed azimuths are Front 0°, Right 90°, Back 180°, Left 270°. For a normalized 3D point, the horizontal projection is:

- `p = x cos(theta) + z sin(theta)`
- `u = bounds.centerX + p × bounds.halfWidth`
- `v = bounds.centerY - y × bounds.halfHeight`

Each view supplies its own `bounds` measured from nonzero mask pixels. The 0° and 180° views constrain X; the 90° and 270° views constrain Z. The previous fixed `2 sqrt(2)` divisor was incorrect for these cardinal slots and squeezed the mask into the middle of the image. It must not return.

## Dimensions and resolution

The UI uses an 88³ voxel volume on desktop and 72³ on narrower/mobile screens. Processing masks are five times the voxel resolution, capped at 512 pixels. The average front/back foreground width-to-height ratio determines model width; the average side ratio determines depth. Height is 1.8 normalized units. This provides distinct character width, height, and depth, but does not estimate physical scale or camera perspective.

Taubin smoothing runs three positive/negative relaxation pairs. Surface colors are chosen per exposed face from the view most aligned with that face's outward direction. Faces not seen by a horizontal camera receive a neutral fallback color. Vertex colors are approximate; they are not a UV texture.

## Background removal and manual correction

The background palette is sampled at 32 positions along each of the four edges of the drawn source-photo rectangle, not the outer processing canvas. The weighted RGB distance is used to classify palette matches, then border-connected color-continuity expansion extends into smooth gradient regions. This can separate common plain/gradient backdrops better than independent per-pixel thresholding, but it cannot understand scene semantics.

The per-photo mask editor is the correction path: use Remove background to erase leftover backdrop, Keep subject to restore clipped parts, and Reset auto to regenerate from the currently selected tolerance. Manual brush changes remain in memory and are passed directly to the reconstructor. When one side is missing, the corrected mask is mirrored along with its colors.

## Limitations

- No arbitrary camera pose, camera elevation, focal length, lens distortion, or perspective estimation.
- The opposite-side mirror assumes bilateral symmetry and duplicates genuine asymmetry.
- A visual hull cannot recover concavities hidden from every silhouette or invent geometry absent from the input views.
- Automatic segmentation remains color-based. Manual corrections can fix mistakes but are not semantic segmentation or fine hair/fur matting.
- Four silhouettes constrain an outer envelope; they do not provide dense surface correspondence, anatomical understanding, or inferred joints.
- Output scale is normalized, not metric. Vertex colors are not UV textures. Mesh manifoldness is not guaranteed.
