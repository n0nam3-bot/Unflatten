# Unflatten reconstruction pipeline — v0.3.4

## Directional silhouette visual hull

Unflatten builds a solid visual-hull approximation from explicit subject directions. It does not estimate arbitrary camera poses and is not dense photogrammetry.

1. **Assign directions.** Photos occupy Front (0°), Right side (90°), Back (180°), and Left side (270°). Direction words in filenames are assigned automatically and users can reassign any photo. Front, Back, and at least one side are required.
2. **Mirror a missing side.** If only one side profile is supplied, the app mirrors both its edited binary mask and color buffer to create the opposite-side constraint. This assumes bilateral symmetry.
3. **Normalize.** Each photo is fitted without stretching into a square processing canvas. The actual source-photo rectangle is tracked so transparent letterbox margins are excluded from background sampling.
4. **Segment the background automatically.** A dense palette is sampled from the four edges of the actual photo rectangle. Flood growth starts only from edge pixels compatible with that palette. Every subsequent opaque pixel must satisfy both palette proximity (within the fixed threshold of 26) and local color continuity. The local-continuity gate is required even when a candidate exactly matches an edge color; this stops the flood at many pale hair, skin, highlight, and clothing boundaries that the old palette-only shortcut could cross. Transparent pixels are always background. This remains color-based segmentation, not semantic recognition.
5. **Clean and register.** Remove small detached foreground components and fill only tiny enclosed mask holes. Compute each mask's tight foreground bounding box. Projection coordinates are normalized to these subject bounds.
6. **Carve.** For normalized volume coordinates `(x,y,z)` in `[-1,1]` and view azimuth `theta`, the horizontal projection is `x cos(theta) + z sin(theta)`. Project that value and Y into the detected foreground bounding box. A voxel survives only when every real and synthesized directional mask contains its projection.
7. **Estimate dimensions.** Front/back silhouette width-to-height ratios estimate world X width; side silhouette ratios estimate world Z depth. World Y height is normalized to 1.8 units. Dimensions remain framing-dependent estimates.
8. **Mesh and soften.** Emit exposed voxel faces with shared grid-corner vertices. Apply three Taubin smoothing passes to reduce voxel stair-stepping while counteracting ordinary Laplacian shrinkage.
9. **Color and export.** For each exposed face, choose the best-aligned camera view. Top and bottom faces have no horizontal camera looking directly at them, so use the preferred front/back view instead of a generic grey fallback. The mesh stores source sRGB colors. Three.js and GLB convert those values to linear-light RGB at the geometry boundary; OBJ vertex-color extension values remain sRGB. The viewer uses neutral lower-intensity lighting without the previous green fill and ACES filmic compression.

## Coordinate and registration convention

Y is vertical. The fixed azimuths are Front 0°, Right 90°, Back 180°, Left 270°. For a normalized 3D point, the horizontal projection is:

- `p = x cos(theta) + z sin(theta)`
- `u = bounds.centerX + p × bounds.halfWidth`
- `v = bounds.centerY - y × bounds.halfHeight`

Each view supplies its own `bounds` measured from nonzero mask pixels. The 0° and 180° views constrain X; the 90° and 270° views constrain Z. Do not reintroduce the older fixed `2 sqrt(2)` divisor.

## Dimensions and resolution

The reconstruction volume uses 96³ voxels on narrow/mobile screens and 128³ on desktop. Processing masks are 480 pixels on mobile and 512 pixels on desktop. These are bounded quality presets, not a camera-calibrated scale. The average front/back foreground width-to-height ratio estimates model width; the average side ratio estimates depth. Height is 1.8 normalized units.

Higher grid resolution reduces silhouette stair-stepping and preserves more narrow features, but cannot infer hidden anatomy. Four views still constrain only an outer visual hull.

## Background removal and optional refinement

Palette sampling uses dense positions along all four edges of the drawn source-photo rectangle. Portrait/landscape letterboxing is transparent and is never used as a palette source. Flood growth is restricted to opaque pixels that are both near the edge palette and locally continuous with the already accepted background. This is intentionally conservative near the subject boundary.

The per-photo mask editor remains optional: use Remove background to erase a missed backdrop region, Keep subject to restore a clipped part, and Reset auto to regenerate the automatic cutout. Most plain or gently graded backgrounds should not require tolerance adjustments or painting. Manual changes remain in memory and are passed directly to the reconstructor, even if the viewport later changes its automatic processing preset; when one side is missing, the edited mask and its colors are mirrored together.

## Color-space handling

Canvas image pixels are sRGB-encoded. Reconstruction samples keep those sRGB values so exported OBJ vertex colors remain compatible with common OBJ color extensions. Three.js vertex attributes and glTF vertex colors are linear-light values, so each channel is converted using the standard sRGB transfer function when the buffer geometry is created. This avoids interpreting dark source colors as brighter linear light. The renderer uses neutral lighting and no filmic tone mapping to preserve contrast and hue.

## Limitations

- No arbitrary camera pose, camera elevation, focal length, lens distortion, or perspective estimation.
- The opposite-side mirror assumes bilateral symmetry and duplicates genuine asymmetry.
- Automatic segmentation is edge-aware color processing, not semantic object recognition or fine hair/fur matting. Boundaries that touch the image edge or blend continuously into the backdrop may remain ambiguous.
- Four silhouettes constrain an outer envelope; they do not provide dense surface correspondence, anatomical priors, joints, fingers, or hidden depth.
- A visual hull cannot recover concavities hidden from every silhouette or create features missing from all supplied views.
- Output scale is normalized, not metric. Vertex colors are not UV textures. Mesh manifoldness is not guaranteed.
