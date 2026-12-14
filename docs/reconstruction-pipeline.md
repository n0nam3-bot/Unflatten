# Unflatten reconstruction pipeline — v0.2.0 development

## Current algorithm: turntable visual hull

The current implementation uses deterministic, client-side silhouette carving. It is a useful browser-only baseline, not yet a general-purpose photogrammetry solver.

1. **Normalize** — each input image is fitted into a square canvas without stretching.
2. **Segment** — estimate the background color from the image perimeter, then classify pixels by RGB distance from that reference. A tolerance control allows adjustment.
3. **Clean the mask** — label foreground components with eight-connectivity and remove small detached components while always preserving the largest component. Fill only small enclosed background holes; preserve larger holes and all background regions connected to the image edge.
4. **Carve** — assign each photo an approximate azimuth around a vertical turntable axis. New photos receive an initial angle by bisecting the largest empty angular arc; users can edit each angle in the input list. Each voxel is projected into every cleaned silhouette using that view’s supplied angle; voxels outside any silhouette are removed.
5. **Mesh** — emit only exposed voxel faces with shared grid-corner vertices. The resulting boundary is geometrically closed for a non-empty occupancy volume and uses sampled photo colors as vertex colors.
6. **Export** — serialize the same geometry as OBJ (with per-vertex RGB extension values) or binary glTF/GLB.

## Silhouette cleanup details

Foreground components use eight-neighbor connectivity, so diagonal foreground pixels remain connected. By default, a component is retained when it contains at least `max(4, ceil(maskPixelCount × 0.00015))` pixels. The largest component is always retained even when it is below that threshold; this avoids deleting an otherwise valid small subject. Other smaller components are removed as likely background noise.

Background cleanup uses four-neighbor connectivity. A flood fill from the image border first marks exterior background, which ensures open notches and edge-connected regions are never mistaken for holes. Only enclosed background components no larger than `max(8, floor(maskPixelCount × 0.00035))` pixels are filled by default. Larger enclosed regions are preserved to avoid blindly sealing meaningful openings such as a handle or ring opening. Both thresholds can be supplied as options to the pure `cleanSilhouetteMask` helper for deterministic tests and future controls.

Each processed view reports component count, retained/removed component counts, removed foreground pixels, and filled-hole pixels. Newly filled pixels receive an RGB value averaged from the nearest original foreground-color ring, preventing the background color underneath a pinhole from leaking into vertex-color sampling. These diagnostics are returned with the reconstruction result and summarized in progress text when cleanup changes a mask.

## Photo collection and angle handling

Photo selections are additive: a new picker result is appended to the existing collection, duplicate file identities are skipped, and the collection is capped at eight images. Each view can be removed independently. The UI proposes new azimuths by bisecting the largest unoccupied arc so users can add views in separate selection batches without the original photos being replaced. Angles must be unique (at least 0.5° apart).

## Coordinate convention

The voxel domain is a unit cube centered at the origin. Y is vertical. Image vertical maps to Y, while image horizontal is the orthographic projection of X/Z around the Y axis. Each view stores a user-configurable azimuth `theta(i)` in radians (the UI accepts degrees and converts them before carving). When untouched, the initial angles are distributed around the full turntable; subsequent additions bisect the largest remaining angular gap. The algorithm still assumes the photos share a stationary object, camera elevation, approximate distance, and orthographic projection.

For normalized voxel coordinates `(x, y, z)` in `[-1, 1]`, the projected image coordinates are:

- `u = 0.5 + (x cos(theta) + z sin(theta)) / (2 sqrt(2))`
- `v = 0.5 - y / 2`

A voxel survives only if its projected sample lies inside the foreground mask in every view. This is a conservative visual hull; it cannot infer concavities absent from the silhouettes.

## Known limitations

- Camera pose, camera elevation, focal length, and perspective are not estimated. User-supplied azimuths can describe uneven horizontal spacing, but do not calibrate cameras.
- The current projection is orthographic and assumes the camera remains at a similar elevation.
- Foreground extraction is perimeter-color based; busy backgrounds, shadows touching the object, and low contrast can cause errors.
- Cleanup removes small disconnected foreground components and fills only small enclosed pinholes. It cannot know whether every detached component or enclosed opening is unwanted; the thresholds are conservative defaults, not semantic object understanding.
- Scale and orientation are normalized; there is no metric calibration.
- Texture projection is approximated by vertex colors. There are no UV maps in this release.
- Increasing voxel resolution increases CPU and memory use. Mobile defaults are deliberately conservative.

## Planned algorithm expansion

The next major stages are per-image mask preview/editing, ORB-like feature detection and descriptor matching, robust correspondence filtering, camera-pose estimation and bundle adjustment, calibrated multi-view depth fusion, marching-cubes surface extraction, and camera-aware texture atlas projection. Each stage must remain optional, local, deterministic where practical, and measurable on mobile hardware.
