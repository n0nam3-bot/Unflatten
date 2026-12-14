# UNFLATTEN — AI / ENGINEERING HANDOFF

> **Application baseline:** v0.2.0 · **Current capability:** browser-side turntable visual-hull prototype with incremental photo selection and per-view azimuth inputs
> **Repository:** `n0nam3-bot/Unflatten` · **Branch:** `main` · **Deployment:** GitHub Pages
> **Purpose of this file:** required AI/agent entry point, navigation map, and non-negotiable project guardrails.

## Start here — required reading order

Every new AI/agent session must read the following live files from the repository's `main` branch before proposing or changing code:

1. **This file — `HANDOFF.md`:** onboarding rules, architecture invariants, current repository map, and delivery requirements.
2. **[`README.md`](README.md):** product purpose, current user-facing capability, limitations, setup, permissions, and upload/deployment workflow.
3. **[`ROADMAP.md`](ROADMAP.md):** authoritative completed, in-progress, and upcoming engineering work. Do not duplicate or invent roadmap status elsewhere.
4. **[`FILE_INDEX.md`](FILE_INDEX.md):** generated raw GitHub URL index for every project file. Use it to locate and fetch live source files; do not assume that remembered paths or prior-chat snapshots are current.
5. **[`docs/reconstruction-pipeline.md`](docs/reconstruction-pipeline.md):** current reconstruction stages, coordinate math, assumptions, known failure cases, and planned algorithm expansion.
6. **[`.github/workflows/deploy-and-audit.yml`](.github/workflows/deploy-and-audit.yml):** actual ZIP trigger, archive-selection scope, extraction behavior, audit, commit, and Pages deployment.
7. **[`tests/audit.js`](tests/audit.js):** exact automated checks and generated file-index behavior.

After reading these documents, inspect the latest commit/tree and fetch the specific source modules relevant to the task using the URLs in `FILE_INDEX.md`. Read imports and callers before changing an API. The index is navigation, not a substitute for inspecting implementation details.

## Sources of truth — keep responsibilities separate

| File | Owns this information |
|---|---|
| `HANDOFF.md` | AI onboarding, architecture invariants, file navigation, delivery protocol |
| `README.md` | What the app is, current user experience, limitations, setup, permissions, usage |
| `ROADMAP.md` | Completed/in-progress/upcoming feature status and acceptance criteria |
| `FILE_INDEX.md` | Automatically generated raw URLs for all repository files |
| `docs/reconstruction-pipeline.md` | Reconstruction algorithm, equations, assumptions, and technical limitations |
| `.github/workflows/deploy-and-audit.yml` | Actual automation and deployment behavior |
| `tests/audit.js` | Actual automated integrity checks |

Do not copy the entire roadmap or raw URL list into this file. Link to the dedicated documents and keep this handoff focused on agent navigation and invariants.

## Current project state

Unflatten currently accepts 2–8 photos, supports adding photos across multiple picker selections, and allows approximate azimuth angles to be edited per photo. It performs perimeter-color segmentation plus deterministic voxel visual-hull carving. It renders the resulting mesh in Three.js and can export OBJ or binary GLB. The algorithm assumes ordered, approximately evenly spaced turntable views, similar camera elevation, and a reasonably contrasting background. It does not estimate camera poses, infer unseen concavities, create UV textures, or provide a general single-image-to-3D model.

Approximate horizontal azimuths are user inputs, not estimated camera poses. Treat these as hard capability boundaries. Never describe planned photogrammetry stages as already implemented. The status of individual roadmap tasks is maintained only in `ROADMAP.md`.

## Architecture invariants

- **Free and local:** reconstruction must run in the visitor's browser. No paid AI generator, hosted inference API, required account, API key, upload server, or backend may be introduced.
- **Static deployment:** preserve GitHub Pages compatibility using native HTML, CSS, and JavaScript ES modules. No bundler/build system is required for the app.
- **Rendering vs reconstruction:** Three.js is for viewport/rendering/export. It is not the reconstruction engine. It is loaded as a pinned ESM dependency from jsDelivr, so initial viewer load currently requires network access for that dependency.
- **Privacy:** input photos stay in the browser. Do not transmit, persist, or analyze them through external services.
- **Mobile-first:** protect memory and responsiveness; preserve touch controls, accessible progress/error feedback, and safe resolution defaults.
- **Honest geometry claims:** visual hull, camera geometry, depth fusion, manifold mesh validation, and UV texture projection are distinct capabilities. Claim each only after implementation and tests.
- **Export consistency:** OBJ and GLB must represent the same in-memory geometry shown in the viewport.
- **Modular boundaries:** reconstruction in `src/core/`, UI orchestration in `src/ui/`, reusable image/mesh helpers in `src/utils/`, technical specifications in `docs/`.
- **Validation:** every delivery must pass `node tests/audit.js`; new algorithms require deterministic tests and representative fixtures where practical.

## Repository map

- `index.html`, `styles.css` — static application entry and responsive styling.
- `src/core/` — core reconstruction algorithm and stages.
- `src/ui/` — photo input, status/progress, viewer, user controls.
- `src/utils/` — image processing, photo collection/angle helpers, and mesh encoders/exporters.
- `docs/` — mathematical and architectural specifications.
- `tests/` — Node-based syntax, path, module, export, silhouette cleanup, photo collection/angle, and repository-index audits.
- `.github/workflows/` — upload, audit, commit, and deployment automation.
- `uploads/` — dropzone for ZIP archives placed directly in this folder.

Use `FILE_INDEX.md` for the complete file list and raw URLs rather than maintaining a second manual list here.

## ZIP-only delivery protocol

The user works from GitHub Mobile/Web and does not manually edit source files or use a local terminal. Follow these rules:

1. Never ask the user to paste code or upload source files into chat.
2. Deliver code/documentation updates as one downloadable ZIP. Include only changed/new files, with exact repository-relative paths inside the archive; do not add an enclosing project folder.
3. Use a URL-safe filename with no spaces or percent encoding: `vX.Y.Z-short-feature-name.zip` (example: `v0.1.3-project-docs-and-agent-handoff.zip`).
4. The user uploads the ZIP directly into `/uploads/` on `main` and commits it. Never ask them to place archives in nested folders.
5. Do not deliver a workflow change without understanding that the currently active workflow performs the extraction; preserve compatibility where possible.
6. Explicitly list obsolete paths under **FILES TO DELETE**. Omit that section when no files become obsolete.
7. Report audit results, file changes, API/AI/token usage, and any new/changed configuration. Keep the final response brief and operational.

## Upload workflow behavior

The active workflow is named **Unflatten CI and Deploy**. It is triggered by pushes to `main` matching `uploads/*.zip`. Both the path trigger and the shell glob are scoped to ZIP files directly inside `uploads/`; nested directories and ZIPs elsewhere in the repository are not upload sources.

For each selected archive, the workflow validates ZIP integrity and rejects unsafe traversal paths, extracts the archive into the repository root, and removes the processed ZIP. It then runs the file-index generator and audit, commits the resulting files, assembles the static Pages artifact, and deploys it. The full current implementation is in the workflow file linked above; never assume prose here overrides executable workflow configuration.

The generated raw URL list belongs in `FILE_INDEX.md`, not in this handoff. The workflow runs `node tests/audit.js --update-file-index`; `node tests/audit.js` then verifies that the index matches the current repository tree. The older `--update-handoff-index` flag remains accepted as a compatibility alias.

## Repository settings

- Actions: **Settings → Actions → General → Workflow permissions → Read and write permissions**.
- Pages: **Settings → Pages → Build and deployment → Source → GitHub Actions**.
- Optional `UNFLATTEN_PAT` repository secret: fine-grained token limited to this repository with Contents read/write and Workflows read/write, used when an uploaded package changes a workflow file and the default token cannot update it.
- Never put credentials in source files or ZIP packages.

## Required close-out for every task

Before creating a ZIP:

1. Compare the latest `main` commit and file tree with the supplied task context.
2. Read the relevant current source and all direct imports/callers from `FILE_INDEX.md`.
3. Update `ROADMAP.md` only when implementation status genuinely changes; update `README.md` when user-facing setup/capabilities change; update technical specs when algorithm behavior changes.
4. Keep `HANDOFF.md` navigation and guardrails current without duplicating other documents.
5. Ensure new/changed files are represented in `FILE_INDEX.md` by running the generator.
6. Run the full repository audit and any targeted tests; inspect the ZIP contents and paths.
7. Provide one URL-safe downloadable ZIP and a concise summary of changed files, validation, API/AI usage, configuration changes, and obsolete files (if any).
