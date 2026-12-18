# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Application baseline:** v0.6.2 · **Current production path:** directional silhouette/turntable mesh with occlusion-aware photo projection and guarded two-view local depth. Per-camera z-buffers reject hidden color samples. Pair-only depth is accepted only for multiple bounded triangles within one two-view image-region pair and never receives a shared 3D part identity. The 3+ view fitter remains the global identity path; two independent camera maps, the 45% volume-loss cap, and watertight rollback remain mandatory. This is local geometry, not semantic AI or complete gaming-ready anatomy.
> **Repository:** `n0nam3-bot/Unflatten` · **Branch:** `main` · **Deployment:** GitHub Pages.

## Required reading order

Before changing code, read this file, `README.md`, `ROADMAP.md`, `FILE_INDEX.md`, `docs/reconstruction-pipeline.md`, `.github/workflows/deploy-and-audit.yml`, and `tests/audit.js`. Then inspect the latest `main` commit/tree and read source modules plus callers. The live repository is the source of truth; do not rely on old chat snapshots.

## Architecture invariants

- Reconstruction is free and local in the visitor's browser. Never introduce a hosted image upload, AI generation service, paid inference, API key, required account, or backend.
- Preserve GitHub Pages compatibility: native HTML/CSS/JavaScript ES modules, no bundler or required local install.
- Three.js handles the viewport and geometry export, not the reconstruction algorithm. It is loaded as a pinned ESM dependency from jsDelivr.
- Photos remain in memory in the browser and are never transmitted or persisted by the reconstruction pipeline.
- Preserve responsive mobile controls, accessible progress/errors, and device-aware CPU/memory use. The maintainer-owned `/temp/` evidence folder is excluded from the source index and app audit; do not ship its screenshots or manually marked comparison images as app assets.
- Exact byte-identical image files must never count as multiple camera directions. Before camera matching, silhouette carving, or mask preparation, compare file content locally; keep the first occurrence and ignore later exact copies while reporting their filename and retained source. A copied side profile assigned to a diagonal slot is not a diagonal observation.
- Eight view roles map to fixed azimuths: Front 0°, Front-right 45°, Right 90°, Back-right 135°, Back 180°, Back-left 225°, Left 270°, Front-left 315°. Infer direction from filename tokens, then let users verify or change the slot.
- A usable directional set requires Front, Back, and at least one additional side or diagonal view. If an entire side of the turntable has no real photo, mirror the closest available view and its edited mask/color buffer. This assumes bilateral symmetry.
- Background extraction must remain edge-connected. Sample the actual source-photo rectangle, not transparent square-canvas margins. Every flood step must satisfy both edge-palette proximity and local color continuity; never globally erase every pixel whose color resembles the backdrop. Preserve enclosed pale hair, skin, highlights, and clothing when they are not edge-connected.
- The optional per-photo transparent mask preview and Remove background / Keep subject brush are refinements, not required steps. Automatic removal is the normal workflow. Keep the hidden threshold field at its fixed automatic default (26) unless the segmentation design changes.
- Once a user edits a mask, pass those edits into reconstruction without silently regenerating or discarding them, including when the viewport changes quality presets.
- Register projected coordinates in one shared height-normalized physical scale, using each view's half-height for both axes. Use the robust mid-body centerline as the horizontal origin; retain the foreground bounds for scale and vertical registration. Keep the cardinal projection scale convention; do not reintroduce the older sqrt(8) divisor.
- Keep `src/core/profile-fusion.js` isolated from production. The v0.5.5 global cross-section and v0.5.6 head-only superellipse both failed the maintained character visual test and must not be reconnected by tuning their radius or volume cap; a production replacement needs part-aware cross-view correspondences and a realistic regression capture.
- Use one shared physical scale for front width and side depth: express horizontal world coordinates in units of half character height and project pixels with each view's half-height scale. Never normalize a front landmark by the front image half-width and a side landmark by the side image half-width before intersecting their rays. Register horizontal origin to the robust median center of the widest foreground run across mid-body rows, not the full bounding-box center, so asymmetric hair and arms do not shift the torso axis.
- Estimate world width from front/back silhouette aspect ratios and depth from side silhouette aspect ratios. Keep X/Y/Z scales independent.
- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. For multi-view color projection, use the strongest-facing valid camera sample as the anchor; blend other positive-facing samples only when their linear-RGB distance from that anchor is at most 0.22. Reject conflicting samples and retain the dominant sample to avoid ghosted features. The existing front/back fallback remains for vertical faces. This is a color-consistency heuristic, not a geometric occlusion test.
- If no camera direction points vertically at a top/bottom face, use the nearest real front/back photograph rather than a generic grey fill.
- The 96³ mobile / 128³ desktop volume and 480 / 512 processing-mask presets are bounded performance settings. Do not increase mobile memory use without testing.
- The v0.4.2–v0.4.5 surface uses a mildly Gaussian-filtered occupancy field and marching tetrahedra. v0.4.14 protects only narrow negative-space channels that persist across at least three neighboring scan lines; isolated one-line candidates and one/two-pixel slits are rejected before they can impose full-depth air constraints. Keep tiny nonzero-area triangles: culling them can open seams at narrow silhouette gaps. Reject only float-precision zero-area faces and verify boundary / non-manifold edge counts. This still does not infer anatomy, hidden concavities, facial depth, hair strands, or separations absent from the supplied silhouettes.
- Camera matching uses foreground-masked FAST-9/BRIEF features, adaptive mutual descriptor checks, normalized eight-point RANSAC, Sampson error, and essential-matrix decomposition. Every unordered photo pair is checked, not only adjacent angles. Reliable relative poses are reconciled with robust rotation averaging and arbitrary-scale translation-direction graph optimization. That camera-pose graph remains diagnostic; v0.5.9's known-angle point fitting is separate and does not claim camera-pose bundle adjustment.
- **v0.5.9 shared landmark-track rule:** `src/core/turntable-depth.js` may use every genuine, assigned azimuth, including diagonal views, but never a mirrored view as independent evidence. Only pairs with a useful angular baseline are matched. Each pairwise match must pass mutual BRIEF uniqueness, normalized-height checks, bounded local appearance difference, orthographic triangulation, and all-view silhouette containment. A track must contain at least one unique observation in three or more genuine views; duplicate observations from the same view are conflicts, not extra evidence. Fit one shared orthographic 3D point to every observation using least squares and reject the track when maximum reprojection error or vertical spread exceeds its limit. Require consistent dominant coarse appearance/height-region keys across a track. These region keys are non-semantic image cues, not labels such as arm, face, hair, or clothing.
- **v0.6.0 part-region correspondence rule:** `src/core/part-regions.js` builds edge-bounded CIELab image components per genuine view and balances the feature budget across them. A shared region identity requires at least two independent, globally fitted 3+ view landmark tracks and a one-region-per-view conflict check. Only region groups meeting this rule can constrain local Delaunay depth groups; unsupported samples keep the v0.5.9 appearance/height grouping. These identities are image components, not labels such as eye, nose, hair, or arm.
- **v0.6.1 visible-surface projection rule:** `src/utils/view-visibility.js` rasterizes the generated mesh into each source camera and accepts a photo sample only when that mesh point is frontmost in the view. Both rasterization and lookup use the shared half-height scale for horizontal projection. A missing raster sample fails closed. This blocks hidden head/back surfaces from reusing front-facing facial pixels; it does not change the silhouette occupancy or infer hidden anatomy.
- **v0.6.2 guarded pair-local depth rule:** retain only pair matches that cannot be assembled into a 3+ view candidate for the separate local path. Require at least six matches in the same two-view region group and at least two bounded local triangles; limit them to the exact camera pair and source foreground mask. Use reduced confidence, keep the pair-only count separate from global 3+ view tracks, and preserve the two-map vote, 45% carving cap, and watertight fallback. Pair-only matches never assign shared part identity.
- Only evidence that passes its route-specific validation may populate local depth maps: globally fitted 3+ view tracks or guarded pair-only local matches. Group rasterized Delaunay triangles by exact camera-pair identity and local source-region key; reject long edges, degenerate patches, and excessive depth spread. Rasterize only inside the contributing view's foreground mask. Pair-only samples use reduced confidence and never create shared part identity. Unsupported points retain radius-limited local patches. At least two independent map views must agree before a voxel is removed. This remains sparse local surface evidence, not a global continuous surface or a semantic character model.
- The user's marked screenshots in `/temp/results/` are maintainer evidence only. They inform visual review of which regions correspond across views, but their annotation strokes are not loaded by the running app and must not be presented as runtime segmentation or user-provided training labels. Production matching uses the original photos' local color/appearance and geometric consistency only.
- **SIDE→FRONT wrap preview:** `src/core/front-side-wrap.js` creates a separate translucent viewport overlay from genuine cardinal side views. It is allowed to overlap at the front centerline for inspection, never changes the base occupancy or hull, and must not be included in OBJ/GLB export. Clear it with the model when photos change.
- Depth carving is subordinate to the silhouette hull: if confidence is weak, more than 45% of silhouette voxels would be removed, the surface is empty, or the extracted mesh is not watertight, restore the original silhouette occupancy. Never disable the fallback or claim full photogrammetry from a successful stereo test.
- OBJ and GLB must represent the same optimized in-memory geometry shown in the viewer.
- Before display/export, attempt conservative spatial vertex clustering. Accept a candidate only when boundary edges, non-manifold edges, and degenerate triangles remain zero; otherwise keep the original mesh. Averaged cluster colors remain source sRGB.
- OBJ serialization uses compact 3-decimal positions, 3-decimal sRGB colors, one-based indexed faces, and chunked Blob parts. Prioritize the `.obj.gz` and compact `.glb.gz` GitHub archive actions; each must be enabled only when Compression Streams APIs exist. Version static CSS and app/module URLs with the release number (`?v=x.y.z`) to prevent stale GitHub Pages code from leaving new controls disabled. Both archives use native `CompressionStream("gzip")`; decompression restores the exact source archive bytes. The compact GLB serializer uses the required `KHR_mesh_quantization` extension: normalized signed 16-bit positions/normals and normalized unsigned 16-bit linear colors, with node translation/scale restoring the source bounds. Keep the full-precision GLB and raw OBJ available for compatibility. Never promise a fixed byte size for arbitrary models.
- Release automation is exactly four dependent GitHub Actions jobs: **Upload → Audit → Make Pages → Deploy Pages**. Upload validates and extracts direct-child `uploads/*.zip` archives in its own runner, records each archive's filename/version/slug/changed folder groups, and passes the extracted source snapshot plus manifest to Audit as a short-lived artifact. Upload never commits or deletes the original ZIPs.
- Audit restores the exact Upload snapshot, runs `scripts/prepare-audit.mjs`, `scripts/apply-v048.mjs`, `scripts/regenerate-file-index.mjs`, and finally `tests/audit-core.js`. The legacy patcher must be safe when modern tests already supersede its old test block; it preserves verified color-consensus assertions and only applies its legacy assertions to the old marker. Only after the complete audit passes does Audit delete direct-child upload ZIPs and commit the audited tree. A failed Upload or Audit stage leaves the original ZIPs on `main`; runner-local extraction is discarded.
- Commit messages are generated from the upload manifest. A single ZIP produces the exact filename as its subject, prefixed with `upload` (for example, `upload v0.4.9-staged-pipeline-provenance.zip`). The commit body maps each source ZIP and its version to the exact affected directory groups. The body also identifies generated audit metadata.
- Make Pages checks out the exact commit SHA produced by Audit, assembles `index.html`, `styles.css`, and `src/`, then uploads the `github-pages` artifact. Deploy Pages is a separate job and can run only after Make Pages succeeds.
- If Make Pages or Deploy Pages fails, the audited source is already committed and its ZIPs have been removed; use `workflow_dispatch` to retry the later pipeline stages against current `main`, rather than uploading the same ZIP again. The audit and commit are not repeated through a recovery workflow.
- The first run that installs a replacement workflow file necessarily uses the workflow definition GitHub loaded when the run started. The four-job graph becomes active for the next run after the workflow-file commit reaches `main`; that one bootstrap run will still use the old one-job display and its old generic commit message. From the following upload onward, a single-ZIP commit title is `upload <exact archive filename>`; the commit body retains the version, exact folder groups, and extracted-file count. The bootstrap commit remains generic because it was created by the old workflow loaded before the replacement was committed. The bootstrap commit needs `UNFLATTEN_PAT` with contents and workflow-file write access if the standard Actions token cannot update `.github/workflows/deploy-and-audit.yml`.

## Repository map

- `index.html`, `styles.css` — static app entry and responsive styling.
- `src/ui/app.js` — photo slots, per-photo direction assignment/removal, reconstruction orchestration, viewer and exports.
- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull carving, orthographic turntable depth carving, Gaussian isosurface extraction, projected vertex color, and topology diagnostics.
- `src/core/turntable-depth.js` — all-azimuth pair candidates, 3+ view landmark-track construction, least-squares orthographic point fitting, appearance/height region consistency, local depth maps, and voxel occlusion checks.
- `src/core/front-side-wrap.js` — retired viewport-only side-wrap experiment; it is isolated from production geometry.
- `src/core/part-correspondence.js` — foreground-patch Lab appearance descriptors and conservative color-aware feature matching.
- `src/core/part-regions.js` — edge-bounded CIELab image segmentation, region-balanced feature sampling, and conflict-safe multi-view part-region identity graph.
- `src/core/camera-geometry.js` — FAST/BRIEF features, adaptive all-pairs matching, epipolar verification, relative camera poses, and pose-graph refinement.
- `src/core/profile-fusion.js` — withdrawn cross-section experiments; not imported by production reconstruction.
- `src/core/depth-fusion.js` — superseded pinhole/census stereo research helper.
- `src/core/turntable-coordinates.js` — shared height-normalized registration/projection.
- `src/utils/image-processing.js` — edge-aware background segmentation, foreground bounds, mask cleanup, and prepared-view mirroring.
- `src/utils/photo-collection.js` — pure photo/direction helpers, exact file-content duplicate detection, and deterministic collection rules.
- `src/utils/mesh-exporters.js` — topology-checked export-mesh reduction, compact/chunked OBJ serialization, gzip OBJ/GLB archives, GLB serialization, and color-space boundary.
- `src/utils/color-projection.js` — strongest-facing color anchor, deterministic equal-facing tie-breaks, and conflict rejection.
- `src/utils/view-visibility.js` — production per-camera mesh depth buffers for visible-surface color projection; rejects occluded source-photo samples and uses the same half-height scale as voxel projection.
- `src/utils/negative-space.js` — stable narrow background-channel detection and post-filter air preservation.
- `scripts/apply-v048.mjs` — legacy v0.4.8 compatibility patch; must preserve newer reconstruction-quality and color-consensus assertions.
- `scripts/regenerate-file-index.mjs` — isolated raw URL index generator.
- `scripts/prepare-audit.mjs` — dynamic package-version cache checks and compatibility cleanup before the audit.
- `docs/reconstruction-pipeline.md` — technical algorithm and assumptions.
- `tests/` — deterministic unit/integration tests and repository audit.
- `.github/workflows/` — ZIP extraction, audit, commit, and GitHub Pages deployment.
- `uploads/` — ZIP dropzone.

## ZIP-only delivery protocol

The maintainer uses GitHub Mobile/Web rather than a local code editor or terminal. Deliver one ZIP containing only changed/new files, with exact repo-relative paths and no enclosing folder. Use a URL-safe versioned filename such as `v0.5.9-global-track-consensus.zip`. Upload it directly to `/uploads/` on `main`. The four-job pipeline validates/extracts it, audits and commits the source, builds the Pages artifact, then deploys it. The resulting Git commit identifies the ZIP filename, semantic version, and affected folders in its subject/body.

Never ask the user to paste source code or manually edit files. Keep the single primary staged deployment workflow; do not reintroduce a recovery workflow as a substitute for the main pipeline. List obsolete files only when an obsolete path actually exists.

## FILES TO DELETE

- None in v0.6.2. Retired side-wrap and profile-fusion experiments remain isolated because their files and regression tests are still referenced by the audit; no path is safe to delete in this release.

## Required close-out

Before packaging, compare the latest `main` commit/tree, inspect current source and callers, update roadmap/user documentation when behavior changes, run `node scripts/prepare-audit.mjs`, `node scripts/apply-v048.mjs`, `node scripts/regenerate-file-index.mjs`, then `node tests/audit-core.js` (or clearly document any inability to run the full audit), inspect ZIP paths, and provide a verified downloadable ZIP. Report changed files, test results, API/AI/token usage, configuration changes, and obsolete files.

## Workflow responsibilities and release validation

- `.github/workflows/deploy-and-audit.yml` is the single required deployment workflow. Its jobs are `upload`, `audit`, `make-pages`, and `deploy-pages`, linked by `needs: upload`, `needs: audit`, and `needs: make-pages` respectively.
- The Upload job safely extracts ZIPs (rejecting traversal paths, duplicate entries, symlinks, `.git` writes, nested upload ZIPs, and oversized archives). It creates an upload manifest and repository snapshot artifact; no repository commit or ZIP deletion occurs here.
- The Audit job restores that snapshot and runs release preparation, the compatibility patch, isolated file-index generation, and the complete repository test/audit. It then removes upload ZIPs from its runner and commits with `upload <exact archive filename>` for a single ZIP, plus version and affected-folder details in the commit body. If audit or push fails, the original ZIPs remain on `main`.
- Make Pages builds from the exact validated commit SHA returned by Audit. Deploy Pages publishes the `github-pages` artifact only after the build succeeds.
- A successful audit followed by a Make Pages/Deploy failure does not roll back the validated source commit. A manual `workflow_dispatch` can retry the pipeline using current `main` without re-uploading source archives.
- The deleted `recover-pages-deploy.yml` is intentionally not required. No second workflow should be added as a substitute for these four primary stages.
- The first run that installs this workflow still executes the previously active workflow definition, including its old generic commit title. The four-stage graph and ZIP/version/folder commit provenance apply to subsequent runs after this workflow file is committed. Configure `UNFLATTEN_PAT` with contents and workflow-file write access when the bootstrap upload modifies this workflow.

## Historical v0.4.11 visibility prototype — withdrawn; replaced by v0.6.1

- The original v0.4.11 color gate produced facial color banding on the archived character results and was removed in v0.4.12. That historical implementation must not be restored.
- v0.6.1 later reintroduced the visibility concept with a different production implementation: the final mesh is rasterized per camera, horizontal projection uses the shared half-height scale, missing raster coverage fails closed, and hidden photo samples are rejected.
- The replacement changes color sampling only; it does not add geometry or infer unseen anatomy. Keep the v0.4.11 historical tests and the current v0.6.1 regression suite distinct.

## v0.4.13 feature-preserving negative-space channels — initial version

- Prepared silhouettes are scanned horizontally and vertically for narrow background runs bounded by foreground on both sides. Open exterior background and wide gaps are not tagged.
- During visual-hull carving, voxel cells that project into one of those negative-space runs are marked as protected air. After Gaussian filtering, those samples are capped below the 0.5 isosurface threshold so a narrow gap cannot be blurred shut.
- The source silhouette and occupancy constraints are not expanded; the filter only preserves gaps already observable in a supplied view. This can help keep arm/torso, leg/leg, hair-lock, and clothing gaps open, but cannot create a separation absent from every silhouette or recover concave depth.
- `tests/negative-space.test.js` covers enclosed horizontal/vertical gaps, exterior background, wide-gap rejection, the post-filter field constraint, and a watertight synthetic reconstruction with protected limb channels.

## v0.4.14 stable negative-space detection

- Gap runs must persist at the same image coordinate on at least three of five neighboring rows/columns; the default minimum run width is three source-mask pixels. A single scanline or one/two-pixel slit cannot generate a volume-wide air constraint.
- Reconstruction diagnostics report raw candidate pixels, accepted channel pixels, and rejected unstable candidates separately.
- `tests/negative-space.test.js` includes isolated-seam rejection, stable horizontal/vertical channel retention, two-pixel slit rejection, and full watertight reconstruction coverage.
- Visual comparison of a fresh v0.4.14 browser export remains pending; synthetic tests do not prove the maintained character improves.

## v0.4.15 exact duplicate-view guard

- `findDuplicatePhotoFiles` samples each image file at five evenly spaced offsets to shortlist possible copies, then confirms matches byte-for-byte in bounded 256 KiB chunks. This is entirely local and does not use Web Crypto, a remote service, or an API.
- Reconstruction keeps the first instance of each byte-identical file and excludes later copies from decoding, masks, camera matching, view-angle assignment, mirroring decisions, and visual-hull carving. The UI labels ignored copies and explains why they cannot add a new viewpoint.
- Genuine re-encoded or edited images are not classified as exact duplicates; perceptual near-duplicate / same-pose detection remains future work.

## v0.5.9 global multi-view track validation — implementation, visual proof pending

- Pairwise descriptor matches are joined into non-conflicting tracks, with at most one observation per camera. A track must be seen in at least three genuine views; cycle edges are retained as additional pair confirmation but do not add observations.
- `fitOrthographicLandmarkTrack` solves a shared 3D position from all assigned azimuths and returns per-observation reprojection residuals. Tracks exceeding the residual/vertical-spread limits or failing any genuine silhouette are rejected.
- Foreground-only CIELab appearance samples add a conservative matching cue. Coarse non-semantic height/hue/chroma keys prevent local Delaunay patches from connecting unrelated appearance regions. These cues do not identify anatomical names and are not a substitute for part segmentation.
- All genuine assigned azimuths, including diagonal slots, can contribute. Mirrored images are excluded from independent track support.
- Added deterministic tests for appearance sampling/rejection, global 3-view fits, reprojection residuals, genuine diagonal support, rejection of pair-only matches, sparse 7-landmark support, pair counts, and local triangle generation.
- The original 45% occupancy-loss guard, two-map carving vote, local raster bounds, and watertight rollback are unchanged. No ellipse or head-profile pass was restored.
- **Pending:** run the full repository audit in the GitHub pipeline and inspect a fresh browser export from the maintained reference images at multiple rotation angles. Do not call the resulting geometry improved until the screenshot/model review confirms it.
