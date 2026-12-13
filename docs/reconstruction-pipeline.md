# Unflatten reconstruction pipeline — v0.1.0

## Current algorithm: turntable visual hull

The first release uses deterministic, client-side silhouette carving. It is a useful browser-only baseline, not yet a general-purpose photogrammetry solver.

1. **Normalize** — each input image is fitted into a square canvas without stretching.
2. **Segment** — estimate the background color from the image perimeter, then classify pixels by RGB distance from that reference. A tolerance control allows adjustment.
3. **Carve** — treat the input sequence as evenly spaced azimuth views around a vertical turntable axis. Each voxel is projected into every silhouette; voxels outside any silhouette are removed.
4. **Mesh** — emit only exposed voxel faces with shared grid-corner vertices. The resulting boundary is geometrically closed for a non-empty occupancy volume and uses sampled photo colors as vertex colors.
5. **Export** — serialize the same geometry as OBJ (with per-vertex RGB extension values) or binary glTF/GLB.

## Coordinate convention

The voxel domain is a unit cube centered at the origin. Y is vertical. Image vertical maps to Y, while image horizontal is the orthographic projection of X/Z around the Y axis. For view `i` among `n` images, the assumed azimuth is `theta(i) = 2πi/n`.

For normalized voxel coordinates `(x, y, z)` in `[-1, 1]`, the projected image coordinates are:

- `u = 0.5 + (x cos(theta) + z sin(theta)) / (2 sqrt(2))`
- `v = 0.5 - y / 2`

A voxel survives only if its projected sample lies inside the foreground mask in every view. This is a conservative visual hull; it cannot infer concavities absent from the silhouettes.

## Known limitations

- Camera pose is not estimated. Photos must be ordered and approximately evenly spaced around the subject.
- The current projection is orthographic and assumes the camera remains at a similar elevation.
- Foreground extraction is perimeter-color based; busy backgrounds, shadows touching the object, and low contrast can cause errors.
- Scale and orientation are normalized; there is no metric calibration.
- Texture projection is approximated by vertex colors. There are no UV maps in this release.
- Increasing voxel resolution increases CPU and memory use. Mobile defaults are deliberately conservative.

## Planned algorithm expansion

The next major stages are connected-component cleanup and mask editing; ORB-like feature detection and descriptor matching; robust correspondence filtering; camera-pose estimation and bundle adjustment; calibrated multi-view depth fusion; marching-cubes surface extraction; and camera-aware texture atlas projection. Each stage must remain optional, local, deterministic, and measurable on mobile hardware.
