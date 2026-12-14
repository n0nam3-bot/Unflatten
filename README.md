# Unflatten

**Unflatten** is a free, browser-based 2D-to-3D reconstruction experiment. It takes a small set of photographs of one object and builds a downloadable 3D mesh locally in the browser. The project is designed for GitHub Pages: static files, no backend, no paid services, and no reconstruction API keys.

> **Current capability:** the v0.2.0 baseline uses a deterministic visual-hull method with configurable per-photo azimuths and conservative silhouette cleanup. Silhouette cleanup now removes small disconnected foreground noise and fills only tiny enclosed holes. This is an early reconstruction prototype, not yet a general-purpose photogrammetry package. Read [the reconstruction pipeline](docs/reconstruction-pipeline.md) before choosing photos or interpreting results.

## What it currently does

**Application version:** `v0.2.0`.

- Accepts 2–8 photographs of the same stationary object; additional files can be added in separate picker selections.
- Shows each selected photo with an editable approximate azimuth angle and a remove control.
- Segments an object from its background using a perimeter-color estimate and adjustable tolerance.
- Removes small disconnected foreground components while always preserving the largest component.
- Fills only small enclosed segmentation holes; larger openings and edge-connected background remain unchanged.
- Carves a voxel volume using the cleaned silhouettes, assuming ordered, approximately evenly spaced views around a turntable.
- Builds a colored mesh and previews it in an interactive Three.js viewport.
- Exports the current mesh as `.obj` or binary `.glb`.
- Runs entirely in the visitor's browser; the photos are not sent to a reconstruction server.

## Current limitations

The current algorithm does **not** estimate camera poses, focal length, or camera motion. It uses the supplied approximate azimuth angle for each view (new views are initially distributed around the turntable), while still assuming a similar camera elevation and a reasonably plain background that contrasts with the object. It cannot recover concavities that are not visible in the silhouettes. Silhouette cleanup uses conservative pixel-count thresholds, not object understanding; it may remove very small detached parts or fill a tiny opening. Color is an approximation based on sampled photo colors; full UV texture reconstruction is not implemented. Results are coarse and should be treated as a preview mesh rather than production-ready geometry.

See [ROADMAP.md](ROADMAP.md) for planned improvements and [docs/reconstruction-pipeline.md](docs/reconstruction-pipeline.md) for algorithm assumptions, cleanup thresholds, and coordinate math.

## Run the app

### Hosted on GitHub Pages

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Open **Settings → Actions → General → Workflow permissions** and enable **Read and write permissions** so the workflow can commit extracted ZIP contents and the refreshed file index.
4. Open the repository's **Actions** tab and confirm **Unflatten CI and Deploy** is enabled.
5. Once a successful deployment completes, open the Pages URL shown in the workflow's deployment environment.

No build command or package installation is required for the static site. GitHub Actions assembles `index.html`, `styles.css`, and `src/` into the Pages artifact.

### Local preview (optional)

The application uses native JavaScript modules, so serve the repository root with any static HTTP server and open the resulting local URL. Avoid opening `index.html` as a `file://` URL because browser module loading is restricted for local files. No npm dependencies or build tool are required for the application itself.

## Contributing / mobile ZIP upload workflow

The maintainer's release workflow is designed for GitHub Mobile/Web uploads rather than manual file editing:

1. Create one ZIP whose internal paths are relative to the repository root (for example, `src/core/reconstructor.js`, not a wrapper folder containing the project).
2. Use a URL-safe name such as `v0.2.0-mask-cleanup.zip` (no spaces or `%20`).
3. Upload the ZIP directly into the repository's `/uploads/` folder on the `main` branch. Do not use nested folders.
4. Commit the upload. The workflow is triggered only by ZIP changes matching `uploads/*.zip` on `main`.
5. The workflow selects direct-child ZIP files from `uploads/` only, validates and extracts their contents into the repository root, removes processed archives, regenerates `FILE_INDEX.md`, audits the repository, commits changes, and deploys GitHub Pages.
6. Review the Actions run before assuming the update was deployed.

The workflow does not search for or extract ZIP files from other directories. It may process more than one ZIP if multiple archives are present directly inside `uploads/` when a run starts; keep that folder limited to the packages intended for the next run.

### Workflow permissions and secrets

- Required: **Actions → General → Workflow permissions → Read and write permissions**.
- Required: **Pages → Build and deployment → Source → GitHub Actions**.
- Optional repository secret `UNFLATTEN_PAT`: a fine-grained token restricted to this repository with Contents read/write and Workflows read/write. This is needed when an upload changes files under `.github/workflows/` if the default `GITHUB_TOKEN` is not authorized to update workflow files. Never put a token in source code or in an uploaded ZIP.

## Privacy and dependencies

- Photos are processed in-browser and are not uploaded by the reconstruction pipeline.
- There is no account system, paid inference, analytics requirement, API key, or backend server.
- Three.js is used for the 3D viewport and geometry export. It is loaded as a pinned static ESM dependency from jsDelivr; therefore the viewer needs network access to load that library. Three.js is not used to generate the reconstruction.

## Project structure

| Path | Responsibility |
|---|---|
| `index.html`, `styles.css` | Static app entry point and responsive UI styling |
| `src/ui/` | Photo selection, progress, viewer orchestration, export controls |
| `src/core/` | Reconstruction orchestration and visual-hull mesh generation |
| `src/utils/` | Silhouette processing and cleanup, mesh serialization, reusable helpers |
| `docs/` | Algorithm and architecture notes |
| `tests/audit.js` | Syntax, local-path, import, export, and file-index checks, plus unit-test runner |
| `tests/silhouette-cleanup.test.js` | Deterministic foreground component and hole-cleanup fixtures |
| `tests/photo-collection.test.js` | Incremental file selection, duplicate handling, limits, and camera-angle tests |
| `.github/workflows/` | ZIP processing, audit, commit, and Pages deployment |
| `uploads/` | Direct-child ZIP dropzone |
| `HANDOFF.md` | AI/agent onboarding and project guardrails |
| `ROADMAP.md` | Implementation status and future milestones |
| `FILE_INDEX.md` | Generated raw URL index for every project file |

## Documentation map

- **[HANDOFF.md](HANDOFF.md)** — required starting point for AI agents; explains the onboarding order and where authoritative information lives.
- **[ROADMAP.md](ROADMAP.md)** — completed, in-progress, and planned engineering work.
- **[FILE_INDEX.md](FILE_INDEX.md)** — generated raw GitHub URLs for every project file.
- **[docs/reconstruction-pipeline.md](docs/reconstruction-pipeline.md)** — current algorithm, cleanup rules, coordinate convention, assumptions, and planned algorithm expansion.
- **[.github/workflows/deploy-and-audit.yml](.github/workflows/deploy-and-audit.yml)** — actual upload automation and deployment behavior.
- **[tests/audit.js](tests/audit.js)** — checks run before committing/deploying, including the silhouette cleanup fixture tests.

## Run the audit

The repository audit uses Node.js built-in modules only:

- `node tests/audit.js` — validate required files, HTML/CSS references, JavaScript syntax, relative imports, core exports, silhouette cleanup/reconstruction tests, photo collection/angle tests, and that `FILE_INDEX.md` matches the current repository tree.
- `node tests/audit.js --update-file-index` — regenerate the raw URL entries in `FILE_INDEX.md`, then run the audit.

The legacy `--update-handoff-index` flag remains an alias for compatibility with an older workflow run.
