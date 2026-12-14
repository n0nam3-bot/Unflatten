# Unflatten reconstruction pipeline — v0.3.5

## Eight-angle directional silhouette visual hull

Unflatten builds a solid visual-hull approximation from explicit turntable directions. It is not dense photogrammetry and does not identify anatomical landmarks.

1. **Assign directions.** Photos occupy eight fixed azimuths: Front (0°), Front-right (45°), Right (90°), Back-right (135°), Back (180°), Back-left (225°), Left (270°), and Front-left (315°). Direction words in filenames are assigned automatically; users can reassign any photo.
2. **Choose coverage.** Front, Back, and at least one side or diagonal photo are required. All eight views are recommended. Four cardinal views leave the largest gaps in silhouette constraints, especially around shoulders, arms, hips, and legs.
3. **Mirror only a missing half.** If photographs cover only one side of the turntable, the closest available view is mirrored to the opposite angle. A real diagonal view counts as coverage and prevents unnecessary synthetic mirroring. This is still a symmetry assumption.
4. **Normalize and segment.** Each photo is fitted without stretching into a square processing canvas. Edge-aware background extraction uses the actual source-photo rectangle, palette proximity, and local color continuity. The optional mask brush remains a refinement, not a required step.
5. **Clean and register.** Remove small detached noise and tiny enclosed holes. Compute each mask's tight foreground bounds and register all projections to those bounds.
6. **Carve.** For a normalized volume point `(x,y,z)` and view azimuth `theta`, horizontal projection is `x cos(theta) + z sin(theta)`. A voxel survives only when every supplied or valid mirrored silhouette contains its projection. Adding 45° diagonal views constrains the volume between the four cardinal directions.
7. **Estimate dimensions.** Front/back views estimate width; side views estimate depth; all views share a normalized vertical extent. Dimensions are framing-dependent estimates, not calibrated measurements.
8. **Mesh and soften.** Emit exposed voxel faces with shared grid-corner vertices and apply Taubin smoothing to soften voxel stair-steps.
9. **Color and export.** Sample the best-aligned real photograph for each exposed surface. Keep source colors in sRGB for OBJ vertex-color extensions and convert to linear-light RGB at the Three.js / GLB boundary.

## Capture guidance

Use the same character scale, image crop, vertical alignment, and camera distance in every view. Capture diagonal views at 45°, 135°, 225°, and 315° rather than relying only on front, side, and back. Do not rotate or pose the character between shots. More angles provide more silhouette constraints, but still cannot reveal concave surfaces that are never visible in an outline.

## Coordinate convention

Y is vertical. Azimuth increases in 45° increments around the Y axis. For each view, the horizontal projection is `p = x cos(theta) + z sin(theta)`; image X and Y are mapped into the view's tight foreground bounds.

## Resolution and mobile limits

The volume uses 96³ voxels on narrow/mobile screens and 128³ on desktop. Processing masks are bounded at 480 / 512 pixels. Higher resolution reduces sampling artifacts but does not invent hidden shape. Eight camera directions are more valuable than increasing the voxel count again.

## Background removal and color

Background removal is edge-connected color segmentation, not semantic segmentation. Every flood step must remain close to the sampled edge palette and locally continuous with the accepted background. The optional mask editor remains available for difficult boundaries. The viewer and GLB use linear-light vertex colors; OBJ vertex-color values remain in sRGB. Vertex colors are not UV textures.

## Limitations

- No arbitrary camera pose, focal length, elevation, lens distortion, or perspective calibration.
- A mirrored view assumes bilateral symmetry.
- Eight silhouettes constrain only an outer visual hull; they cannot infer joints, fingers, facial depth, muscle contours, hidden concavities, or semantic human anatomy.
- Stylized illustrations from different angles may not be geometrically consistent. Additional views help only when they show the same object at matching scale and alignment.
- Output scale is normalized, not metric. Mesh manifoldness and production-ready topology are not guaranteed.
