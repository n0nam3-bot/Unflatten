# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Version:** v0.1.0 · **Status:** Bootstrap shell and deterministic visual-hull preview
> **Repository:** `n0nam3-bot/Unflatten` · **Default branch:** `main`
> **Deployment:** GitHub Pages · static browser application · no backend

## 1. Current version & project status

Unflatten is a free, client-side application that turns 2–8 photos of one object into a coarse 3D visual-hull mesh. The v0.1.0 release establishes the responsive UI, Three.js viewport, browser-side silhouette carving, vertex-color mesh generation, OBJ/GLB download, automated audit workflow, and this handoff index.

**Important accuracy statement:** v0.1.0 is a turntable-style visual-hull prototype, not full photogrammetry and not a general single-image-to-3D system. The current algorithm assumes approximately evenly spaced views around a stationary object, a similar camera elevation, and a plain contrasting background. It does not estimate camera poses or recover concave details hidden from all silhouettes. Keep these limitations visible until the corresponding algorithms are implemented and tested.

### Implemented

- Mobile-first and desktop-responsive static app shell.
- Multi-image picker for 2–8 photos.
- Perimeter-color foreground segmentation with adjustable tolerance.
- Deterministic voxel visual-hull carving with incremental progress reporting.
- Exposed-face mesh generation and approximate vertex-color sampling.
- Three.js orbit/zoom viewport with touch controls.
- OBJ and binary GLB exports.
- GitHub Actions upload extraction, audit, HANDOFF index regeneration, commit, and Pages deployment.
- Node-based syntax, local-path, module-import, and export smoke audits.

### In progress

- Robust foreground mask cleanup and user-editable silhouettes.
- Mobile performance profiling at larger voxel resolutions.
- Better color projection and watertight topology validation.

## 2. Architecture & invariants

- **100% client-side reconstruction.** Never add a paid generator, hosted inference service, API key, user account, or required backend.
- Keep the app static and GitHub Pages compatible. Use native HTML/CSS/ES modules. No bundler or build step is required.
- Three.js is loaded as a pinned static ESM dependency from jsDelivr. It is a rendering/export library, not a reconstruction API. The viewer requires network access to fetch that library unless it is vendored in a later release.
- Keep source modules small and separated by responsibility: reconstruction in `src/core/`, interface in `src/ui/`, reusable processing/export helpers in `src/utils/`.
- Preserve touch-friendly controls, accessible status/progress messages, and conservative mobile defaults.
- Never label the visual-hull result as complete photogrammetry. Document assumptions and failure cases.
- Exports must be generated from the same in-memory geometry shown in the viewport.
- All input photos remain in the browser; do not upload them or persist them without an explicit product decision.
- Every shipped change must pass `node tests/audit.js` and be delivered as one ZIP with repository-relative paths.

## 3. Complete roadmap

### Completed — v0.1.0

- [x] Repository structure and GitHub Pages workflow.
- [x] Upload ZIP processing and automatic cleanup.
- [x] HANDOFF raw file URL index generator.
- [x] Static mobile/desktop app shell and Three.js viewport.
- [x] Multi-photo selection and reconstruction progress.
- [x] Perimeter segmentation and turntable visual-hull carving scaffold.
- [x] Voxel boundary mesh and approximate vertex colors.
- [x] OBJ and GLB download path.
- [x] Syntax, link, import, and core export audits.

### In progress — v0.2.0

- [ ] Connected-component filtering, silhouette hole filling, and mask preview/editing.
- [ ] Per-view angle controls rather than assuming equal spacing.
- [ ] Voxel occupancy diagnostics and user-adjustable resolution with memory limits.
- [ ] Automated mesh manifold / boundary-edge tests and OBJ/GLB fixture tests.
- [ ] Better face-aware color projection and texture alignment.

### Upcoming — v0.3.0 and beyond

- [ ] Feature detection and descriptor matching (ORB-style, implemented locally).
- [ ] Robust feature matching and epipolar outlier rejection.
- [ ] Camera intrinsics / extrinsics estimation and bundle adjustment.
- [ ] Multi-view stereo depth estimation and depth-map fusion.
- [ ] Marching Cubes or dual contouring with surface cleanup and normal generation.
- [ ] UV unwrapping, texture atlas generation, and photo projection.
- [ ] Point-cloud import/export and mesh decimation.
- [ ] Web Worker processing, cancellation, and progressive preview for mobile.
- [ ] Optional camera calibration / scale reference workflow.

## 4. Next AI chat session — mandatory onboarding

1. Read this entire `HANDOFF.md` from the live `main` branch before editing anything.
2. Inspect the current raw file URL index below and fetch the live source for every file relevant to the task. Do not rely on a previous chat's code snapshot.
3. Verify the current branch, latest commit, and deployed app state before making assumptions.
4. Preserve the architecture invariants above. Work on the highest-value roadmap item that can be completed without destabilizing the current app.
5. Do not ask the user to paste code, edit files manually, run a terminal, or upload source files into chat. Delivery is a single downloadable ZIP containing only changed/new files at their exact repository paths.
6. Use URL-safe ZIP names with no spaces or percent-encoding: `vX.Y.Z-short-feature-or-fix.zip` (example: `v0.1.1-unflatten-workflow-fix.zip`).
7. Run `node tests/audit.js` and any new deterministic tests before delivery. Report limitations honestly; never claim an algorithm works beyond its implemented assumptions.
8. The user uploads each ZIP to `/uploads/` on `main`. The Actions workflow extracts it, removes the archive, runs audits, rebuilds this index, commits, and deploys Pages.

## 5. Upload and deployment workflow

- Upload feature ZIP files directly inside the repository's `uploads/` directory on branch `main`. Do not put ZIPs in nested subfolders.
- The workflow trigger is restricted to pushes on `main` that add, change, or delete `uploads/*.zip`; it only selects direct-child ZIP files with the `uploads/*.zip` pattern. It does not discover or extract ZIPs from other repository folders.
- The workflow does not print or enumerate the repository-wide folder tree. The audit script intentionally walks tracked project files only to regenerate the complete raw URL index in this handoff.
- GitHub Actions extracts archive paths at repository root, overwriting matching files, then deletes each processed archive.
- The workflow is displayed as **Unflatten CI and Deploy**. The GitHub Pages `environment` is configured at the job level, not on the deploy step. The run executes `node tests/audit.js --update-handoff-index` followed by `node tests/audit.js`, commits extracted changes, assembles the static site, and deploys to GitHub Pages.
- Use URL-safe ZIP names without spaces or percent-encoding, such as `v0.1.2-workflow-scope-fix.zip`.
- Required repository Actions permission: **Settings → Actions → General → Workflow permissions → Read and write permissions**.
- Optional repository secret `UNFLATTEN_PAT`: use a fine-grained token restricted to this repository with **Contents: Read and write** and **Workflows: Read and write** when a ZIP changes files under `.github/workflows/`. Without it, ordinary source-file ZIP updates continue to use `GITHUB_TOKEN`.
- Required Pages setting: **Settings → Pages → Build and deployment → Source → GitHub Actions**.
- The initial empty-repository bootstrap has a first-install constraint: GitHub Actions cannot run a workflow that is only inside an unextracted ZIP. The workflow file and `uploads/.gitkeep` must exist in a first repository commit before the first upload ZIP can trigger it. This must be seeded once (the initial delivery package contains both files); after that, ZIP-only updates work normally.

## 6. Raw Code URL Index

The URLs below use GitHub's actual raw-content host (`raw.githubusercontent.com`) so files can be fetched as plain text. This is the valid raw-file URL form for this repository.

<!-- RAW_CODE_URL_INDEX:START -->
- `.github/workflows/deploy-and-audit.yml` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/.github/workflows/deploy-and-audit.yml
- `.gitignore` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/.gitignore
- `docs/reconstruction-pipeline.md` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/docs/reconstruction-pipeline.md
- `HANDOFF.md` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/HANDOFF.md
- `index.html` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/index.html
- `package.json` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/package.json
- `src/core/reconstructor.js` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/src/core/reconstructor.js
- `src/ui/app.js` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/src/ui/app.js
- `src/utils/image-processing.js` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/src/utils/image-processing.js
- `src/utils/mesh-exporters.js` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/src/utils/mesh-exporters.js
- `styles.css` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/styles.css
- `tests/audit.js` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/tests/audit.js
- `uploads/.gitkeep` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/uploads/.gitkeep
<!-- RAW_CODE_URL_INDEX:END -->

---

**Current release target:** v0.2.0 — improve visual-hull robustness, segmentation controls, and mesh validation before starting camera-pose estimation.
