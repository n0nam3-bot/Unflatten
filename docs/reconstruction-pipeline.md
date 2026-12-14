# Unflatten reconstruction pipeline — v0.3.3

## Directional silhouette visual hull

Unflatten builds a solid visual-hull approximation from explicit subject directions. It does not estimate arbitrary camera poses and is not dense photogrammetry.

1. **Assign directions.** Photos occupy Front (0°), Right side (90°), Back (180°), and Left side (270°). Direction words in filenames are assigned automatically when unambiguous, and the user can reassign any photo. Front, Back, and at least one side are required.
2. **Mirror a missing side.** If only one side profile is supplied, the app mirrors both its edited binary mask and its color buffer to create the opposite-side constraint. This assumes bilateral symmetry.
3. **Normalize.** Each photo is fitted without stretching into a square processing canvas. Background removal runs automatically. The transparent mask preview and Remove background / Keep subject brush editor are optional refinements only; a user does not need to paint a mask during normal reconstruction.
4. **Segment the background.** Sample up to 128 distinct RGB colors along all four edges of the actual drawn photo rectangle. Do not sample the outer square processing-canvas edges: portrait images have transparent letterbox margins there. Seed only matching pixels on the source rectangle boundary, then grow through neighboring pixels when they remain close to the palette and to the previously accepted pixel. An opaque pixel is removed only if this edge-seeded flood reaches it; an enclosed hair, skin, highlight, or clothing pixel is preserved even when its color matches the backdrop palette. If over 78% of the photo rectangle remains foreground, stop with an actionable segmentation error instead of carving a solid box. Smooth background gradients are followed only while local color continuity holds. This is border-connected color segmentation, not semantic recognition.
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

## Background removal and optional refinement

The background palette is sampled at 32 positions along each of the four edges of the drawn source-photo rectangle, not the outer processing canvas. Palette similarity is only a growth criterion: an opaque pixel is removed only when an edge-seeded flood reaches it through color-compatible neighbors. This avoids deleting disconnected pale character details simply because their RGB values overlap the backdrop. It can separate common plain/gradient backdrops, but it cannot understand scene semantics.

The per-photo mask editor is optional: use Remove background to erase a missed backdrop region, Keep subject to restore a clipped part, and Reset auto to regenerate from the selected tolerance. Most supported plain/gradient backdrops should not require painting. Manual changes remain in memory and are passed directly to the reconstructor; when one side is missing, the refined mask is mirrored along with its colors.

## Limitations

- No arbitrary camera pose, camera elevation, focal length, lens distortion, or perspective estimation.
- The opposite-side mirror assumes bilateral symmetry and duplicates genuine asymmetry.
- A visual hull cannot recover concavities hidden from every silhouette or invent geometry absent from the input views.
- Automatic segmentation is border-connected color processing, not semantic object recognition or fine hair/fur matting. Optional manual correction remains available for genuinely ambiguous boundaries.
- Four silhouettes constrain an outer envelope; they do not provide dense surface correspondence, anatomical understanding, or inferred joints.
- Output scale is normalized, not metric. Vertex colors are not UV textures. Mesh manifoldness is not guaranteed.
