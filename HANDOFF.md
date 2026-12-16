# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Application baseline:** v0.5.2 · **Current capability:** eight-angle visual-hull reconstruction with known-angle orthographic turntable landmark triangulation with sparse, bounded local depth patches for genuine cardinal views (6 validated matches per pair and 24 total), while retaining camera-pose diagnostics, Gaussian surface extraction that protects stable, multi-scanline negative-space channels, exact duplicate-photo detection before reconstruction, per-view orthographic depth maps with conservative occlusion carving and watertight fallback, topology-checked mesh generation, conflict-aware multi-view color projection, and compact/compressed OBJ and GLB export. The unverified v0.4.11 mesh-visibility color gate was withdrawn in v0.4.12 after the archived character comparison showed stronger facial color banding; the standalone helper remains test-only. v0.4.10 uses the strongest-facing color sample as its reference and blends only compatible front-facing samples; contradictory samples fall back to the dominant camera instead of creating obvious color ghosts. This improves color consistency but does not add semantic anatomy or guarantee surface detail where orthographic landmark evidence is unavailable.
> **Repository:** `n0nam3-bot/Unflatten` · **Branch:** `main` · **Deployment:** GitHub Pages.

## Required reading order

Before changing code, read this file, `README.md`, `ROADMAP.md`, `FILE_INDEX.md`, `docs/reconstruction-pipeline.md`, `.github/workflows/deploy-and-audit.yml`, and `tests/audit.js`. Then inspect the latest `main` commit/tree and read source modules plus callers. The live repository is the source of truth; do not rely on old chat snapshots.

## Architecture invariants

- Reconstruction is free and local in the visitor's browser. Never introduce a hosted image upload, AI generation service, paid inference, API key, required account, or backend.
- Preserve GitHub Pages compatibility: native HTML/CSS/JavaScript ES modules, no bundler or required local install.
- Three.js handles the viewport and geometry export, not the reconstruction algorithm. It is loaded as a pinned ESM dependency from jsDelivr.
- Photos remain in memory in the browser and are never transmitted or persisted by the reconstruction pipeline.
- Preserve responsive mobile controls, accessible progress/errors, and device-aware CPU/memory use. The maintainer-owned `/temp/` evidence folder is excluded from the source index and app audit; do not ship its screenshots as app assets.
- Exact byte-identical image files must never count as multiple camera directions. Before camera matching, silhouette carving, or mask preparation, compare file content locally; keep the first occurrence and ignore later exact copies while reporting their filename and retained source. A copied side profile assigned to a diagonal slot is not a diagonal observation.
- Eight view roles map to fixed azimuths: Front 0°, Front-right 45°, Right 90°, Back-right 135°, Back 180°, Back-left 225°, Left 270°, Front-left 315°. Infer direction from filename tokens, then let users verify or change the slot.
- A usable directional set requires Front, Back, and at least one additional side or diagonal view. If an entire side of the turntable has no real photo, mirror the closest available view and its edited mask/color buffer. This assumes bilateral symmetry.
- Background extraction must remain edge-connected. Sample the actual source-photo rectangle, not transparent square-canvas margins. Every flood step must satisfy both edge-palette proximity and local color continuity; never globally erase every pixel whose color resembles the backdrop. Preserve enclosed pale hair, skin, highlights, and clothing when they are not edge-connected.
- The optional per-photo transparent mask preview and Remove background / Keep subject brush are refinements, not required steps. Automatic removal is the normal workflow. Keep the hidden threshold field at its fixed automatic default (26) unless the segmentation design changes.
- Once a user edits a mask, pass those edits into reconstruction without silently regenerating or discarding them, including when the viewport changes quality presets.
- Register projected coordinates to each mask's tight foreground bounds. Keep cardinal projection scale at 1/2; do not reintroduce the older sqrt(8) divisor.
- Estimate world width from front/back silhouette aspect ratios and depth from side silhouette aspect ratios. Keep X/Y/Z scales independent.
- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. For multi-view color projection, use the strongest-facing valid camera sample as the anchor; blend other positive-facing samples only when their linear-RGB distance from that anchor is at most 0.22. Reject conflicting samples and retain the dominant sample to avoid ghosted features. The existing front/back fallback remains for vertical faces. This is a color-consistency heuristic, not a geometric occlusion test.
- If no camera direction points vertically at a top/bottom face, use the nearest real front/back photograph rather than a generic grey fill.
- The 96³ mobile / 128³ desktop volume and 480 / 512 processing-mask presets are bounded performance settings. Do not increase mobile memory use without testing.
- The v0.4.2–v0.4.5 surface uses a mildly Gaussian-filtered occupancy field and marching tetrahedra. v0.4.14 protects only narrow negative-space channels that persist across at least three neighboring scan lines; isolated one-line candidates and one/two-pixel slits are rejected before they can impose full-depth air constraints. Keep tiny nonzero-area triangles: culling them can open seams at narrow silhouette gaps. Reject only float-precision zero-area faces and verify boundary / non-manifold edge counts. This still does not infer anatomy, hidden concavities, facial depth, hair strands, or separations absent from the supplied silhouettes.
- Camera matching uses foreground-masked FAST-9/BRIEF features, adaptive mutual descriptor checks, normalized eight-point RANSAC, Sampson error, and essential-matrix decomposition. Every unordered photo pair is checked, not only adjacent angles. Reliable relative poses are reconciled with robust rotation averaging and arbitrary-scale translation-direction graph optimization.
- The production v0.5.2 depth path uses explicit cardinal azimuths (0°, 90°, 180°, 270°), registered foreground bounds, same-height mutually unique BRIEF landmarks, and orthographic ray intersection. Each accepted landmark is already triangulated from two genuine views and checked against every supplied silhouette; it may support only a small local image neighborhood. Require at least 6 validated matches per pair, 24 total accepted matches, at least two independent cardinal pairs, and depth maps in at least three real views. Overlapping neighborhoods with inconsistent depths are rejected. The v0.5.1 character screenshot had only 7–11 usable matches per pair, which the former 24-per-pair threshold discarded; v0.5.2 lowers that threshold without disabling multi-pair support or the 45% / watertight fallback. It does not estimate perspective, elevation, metric scale, semantic anatomy, or complete dense depth. The v0.5.0 pinhole/census stereo helper remains research-only; its approximate focal prior and arbitrary translation scale are not used for production carving.
- Depth carving is subordinate to the silhouette hull: if confidence is weak, more than 45% of silhouette voxels would be removed, the surface is empty, or the extracted mesh is not watertight, restore the original silhouette occupancy. Never disable the fallback or claim full photogrammetry from a successful stereo test.
- OBJ and GLB must represent the same optimized in-memory geometry shown in the viewer.
- Before display/export, attempt conservative spatial vertex clustering. Accept a candidate only when boundary edges, non-manifold edges, and degenerate triangles remain zero; otherwise keep the original mesh. Averaged cluster colors remain source sRGB.
- OBJ serialization uses compact 3-decimal positions, 3-decimal sRGB colors, one-based indexed faces, and chunked Blob parts. Prioritize the `.obj.gz` and compact `.glb.gz` GitHub archive actions; each must be enabled only when Compression Streams APIs exist. Version static CSS and app/module URLs with the release number (`?v=x.y.z`) to prevent stale GitHub Pages code from leaving new controls disabled. Both archives use native `CompressionStream("gzip")`; decompression restores the exact source archive bytes. The compact GLB serializer uses the required `KHR_mesh_quantization` extension: normalized signed 16-bit positions/normals and normalized unsigned 16-bit linear colors, with node translation/scale restoring the source bounds. Its positions are quantized within half-extent/32767 and colors within half a 16-bit linear step. Keep the full-precision GLB and raw OBJ available for compatibility. Never promise a fixed byte size for arbitrary models.
- Release automation is exactly four dependent GitHub Actions jobs: **Upload → Audit → Make Pages → Deploy Pages**. Upload validates and extracts direct-child `uploads/*.zip` archives in its own runner, records each archive's filename/version/slug/changed folder groups, and passes the extracted source snapshot plus manifest to Audit as a short-lived artifact. Upload never commits or deletes the original ZIPs.
- Audit restores the exact Upload snapshot, runs `scripts/prepare-audit.mjs`, `scripts/apply-v048.mjs`, `scripts/regenerate-file-index.mjs`, and finally `tests/audit-core.js`. The legacy patcher must be safe when modern tests already supersede its old test block; it preserves verified color-consensus assertions and only applies its legacy assertions to the old marker. Only after the complete audit passes does Audit delete direct-child upload ZIPs and commit the audited tree. A failed Upload or Audit stage leaves the original ZIPs on `main`; runner-local extraction is discarded.
- Commit messages are generated from the upload manifest. A single ZIP produces the exact filename as its subject, prefixed with `upload` (for example, `upload v0.4.9-staged-pipeline-provenance.zip`). The commit body maps **each source ZIP and its version to the exact affected directory groups** (for example `src/core`, `src/utils`, `tests`, or `.github/workflows`). When multiple ZIPs are processed together, the subject identifies the ZIP count and versions, while the body lists every exact archive filename, version, and folder group separately. The body also identifies generated audit metadata.
- Make Pages checks out the exact commit SHA produced by Audit, assembles `index.html`, `styles.css`, and `src/`, then uploads the `github-pages` artifact. Deploy Pages is a separate job and can run only after Make Pages succeeds.
- If Make Pages or Deploy Pages fails, the audited source is already committed and its ZIPs have been removed; use `workflow_dispatch` to retry the later pipeline stages against current `main`, rather than uploading the same ZIP again. The audit and commit are not repeated through a recovery workflow.
- The first run that installs a replacement workflow file necessarily uses the workflow definition GitHub loaded when the run started. The four-job graph becomes active for the next run after the workflow-file commit reaches `main`; that one bootstrap run will still use the old one-job display and its old generic commit message. From the following upload onward, a single-ZIP commit title is `upload <exact archive filename>`; the commit body retains the version, exact folder groups, and extracted-file count. The bootstrap commit remains generic because it was created by the old workflow loaded before the replacement was committed. The bootstrap commit needs `UNFLATTEN_PAT` with contents and workflow-file write access if the standard Actions token cannot update `.github/workflows/deploy-and-audit.yml`.


## Repository map

- `index.html`, `styles.css` — static app entry and responsive styling.
- `src/ui/app.js` — photo slots, per-photo direction assignment/removal, reconstruction orchestration, viewer and exports.
- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull carving, orthographic turntable depth carving, Gaussian isosurface extraction, projected vertex color, and topology diagnostics. `src/core/turntable-depth.js` performs known-angle landmark matching, orthographic triangulation, local depth-map support, and voxel occlusion checks. `src/core/depth-fusion.js` retains the superseded pinhole/census stereo research helper. `src/utils/color-projection.js` anchors color blending to the strongest-facing camera and rejects incompatible view samples.
- `src/core/camera-geometry.js` — FAST/BRIEF features, adaptive all-pairs matching, epipolar verification, relative camera poses, and pose-graph refinement.
- `src/utils/image-processing.js` — edge-aware background segmentation, foreground bounds, mask cleanup, and prepared-view mirroring.
- `src/utils/photo-collection.js` — pure photo/direction helpers, exact file-content duplicate detection, and deterministic collection rules.
- `src/utils/mesh-exporters.js` — topology-checked export-mesh reduction, compact/chunked plain OBJ serialization, streamed gzip OBJ/GLB archives, GLB serialization, and color-space boundary.
- `src/utils/view-visibility.js` — experimental orthographic visibility helper retained for isolated tests; not used by production reconstruction.
- `src/utils/negative-space.js` — detects stable narrow background channels, rejects isolated scanline candidates, and keeps verified volume cells below the isosurface threshold during smoothing.
- `scripts/apply-v048.mjs` — legacy v0.4.8 compatibility patch used by the current audit runner. Its reconstruction-quality test patch recognizes both its original v0.4.8 assertions and the newer v0.4.10 conflict/consensus regression suite; it must preserve newer assertions instead of failing on a changed return marker.
- `scripts/regenerate-file-index.mjs` — isolated raw URL index generator.
- `scripts/prepare-audit.mjs` — dynamic package-version cache checks and compatibility cleanup before the audit.
- `docs/reconstruction-pipeline.md` — technical algorithm and assumptions.
- `tests/` — deterministic unit/integration tests and repository audit.
- `.github/workflows/` — ZIP extraction, audit, commit, and GitHub Pages deployment.
- `uploads/` — ZIP dropzone.

## ZIP-only delivery protocol

The maintainer uses GitHub Mobile/Web rather than a local code editor or terminal. Deliver one ZIP containing only changed/new files, with exact repo-relative paths and no enclosing folder. Use a URL-safe versioned filename such as `v0.4.9-color-projection-fix.zip`. Upload it directly to `/uploads/` on `main`. The four-job pipeline validates/extracts it, audits and commits the source, builds the Pages artifact, then deploys it. The resulting Git commit identifies the ZIP filename, semantic version, and affected folders in its subject/body; this is the quick provenance record for each upload.

Never ask the user to paste source code or manually edit files. Keep the single primary staged deployment workflow; do not reintroduce a recovery workflow as a substitute for the main pipeline. List obsolete files only when an obsolete path actually exists.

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


## v0.4.11 visibility prototype — withdrawn from production

- The 192 × 192 per-view depth-buffer gate was added to color projection and passed idealized front/rear and side-plane tests.
- The archived v0.4.10 and v0.4.11 character screenshots show that the v0.4.11 result has more obvious facial color banding. The geometric vertex/triangle counts and reported dimensions are unchanged, so this regression is in color selection rather than a new depth-reconstructed shape.
- v0.4.12 removes the gate from the production color path. `src/utils/view-visibility.js` and its tests remain as an isolated experiment and must not be reconnected without realistic multi-view image regression evidence.


## v0.4.13 feature-preserving negative-space channels — initial version

- Prepared silhouettes are scanned horizontally and vertically for narrow background runs bounded by foreground on both sides. Open exterior background and wide gaps are not tagged.
- During visual-hull carving, voxel cells that project into one of those negative-space runs are marked as protected air. After Gaussian filtering, those samples are capped below the 0.5 isosurface threshold so a narrow gap cannot be blurred shut.
- The source silhouette and occupancy constraints are not expanded; the filter only preserves gaps already observable in a supplied view. This can help keep arm/torso, leg/leg, hair-lock, and clothing gaps open, but cannot create a separation absent from every silhouette or recover concave depth.
- `tests/negative-space.test.js` covers enclosed horizontal/vertical gaps, exterior background, wide-gap rejection, the post-filter field constraint, and a watertight synthetic reconstruction with protected limb channels.


## v0.4.14 stable negative-space detection

- The v0.4.13 screenshot showed additional horizontal surface banding without confirming the desired limb separation, so narrow-gap detection was tightened rather than increased in strength.
- Gap runs must now persist at the same image coordinate on at least three of five neighboring rows/columns; the default minimum run width is three source-mask pixels. A single scanline or one/two-pixel slit cannot generate a volume-wide air constraint.
- Reconstruction diagnostics report raw candidate pixels, accepted channel pixels, and rejected unstable candidates separately.
- `tests/negative-space.test.js` includes isolated-seam rejection, stable horizontal/vertical channel retention, two-pixel slit rejection, and full watertight reconstruction coverage.
- Visual comparison of a fresh v0.4.14 browser export remains pending; synthetic tests do not prove the maintained character improves.


## v0.4.15 exact duplicate-view guard

- The v0.4.14 evidence contains `left facing - Copy.jpg` and `right facing - Copy.jpg`; each Git blob is byte-identical to its original side photo despite a different filename. The second screenshot assigns those copies to Front-left (315°) and Front-right (45°), creating false diagonal silhouette constraints.
- `findDuplicatePhotoFiles` samples each image file at five evenly spaced offsets to shortlist possible copies, then confirms matches byte-for-byte in bounded 256 KiB chunks. This is entirely local and does not use Web Crypto, a remote service, or an API.
- Reconstruction keeps the first instance of each byte-identical file and excludes later copies from decoding, masks, camera matching, view-angle assignment, mirroring decisions, and visual-hull carving. The UI labels ignored copies and explains why they cannot add a new viewpoint.
- Genuine re-encoded or edited images are not classified as exact duplicates; perceptual near-duplicate / same-pose detection remains future work.
