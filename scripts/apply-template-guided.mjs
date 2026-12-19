import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Template-guided patch could not uniquely locate ${label}; refusing a partial patch.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchIndexHtml() {
  const file = 'index.html';
  let source = read(file);
  const marker = '        <div class="setting-row" hidden style="display:none">';
  const oldCopy = '<p>Template mode fits separate head, torso, garment, arm, and leg profiles to the supplied views. The stable visual-hull path remains the default.</p>';
  const previousCopy = '<p>Template mode traces separate sleeve and leg contours from front/back photos, builds one continuous torso-to-skirt surface, and adds hands and shoes. The stable visual-hull path remains the default.</p>';
  const newCopy = '<p>Template mode blends the head, torso, limbs, hands, and shoes into one connected surface. Front/back contours guide appendage placement; the default visual-hull path remains stable.</p>';
  const panel = `        <section class="mode-panel" aria-label="Reconstruction method">
          <div class="mode-heading">
            <label for="reconstruction-mode">Reconstruction method</label>
            <span class="mode-tag">EXPERIMENTAL</span>
          </div>
          <select id="reconstruction-mode" class="mode-select">
            <option value="visual-hull" selected>Directional visual hull · stable</option>
            <option value="template-guided">Template-guided unified surface · experimental</option>
          </select>
          ${newCopy}
        </section>`;

  const existingPanel = /        <section class="mode-panel" aria-label="Reconstruction method">[\s\S]*?        <\/section>/g;
  let found = 0;
  source = source.replace(existingPanel, (block) => {
    found += 1;
    return found === 1 ? block.replace(oldCopy, newCopy).replace(previousCopy, newCopy) : '';
  });
  if (!found) source = replaceOnce(source, marker, panel + '\n\n' + marker, 'reconstruction-method selector');
  if (!source.includes(newCopy)) {
    throw new Error('Template-guided patch could not verify the reconstruction selector guidance.');
  }
  write(file, source);
}

function patchApp() {
  const file = 'src/ui/app.js';
  let source = read(file);
  source = replaceOnce(
    source,
    "import { reconstructFromImages } from '../core/reconstructor.js?v=0.7.2';\n",
    "import { reconstructFromImages } from '../core/reconstructor.js?v=0.7.2';\nimport { reconstructTemplateGuidedMesh } from '../core/template-fitting.js?v=0.7.2';\n",
    'reconstruction imports'
  );
  // The existing preflight synchronizes all existing import query versions.
  // The template import is already authored at the new package version.
  source = replaceOnce(
    source,
    "  picker: document.querySelector('#photo-picker'),\n",
    "  picker: document.querySelector('#photo-picker'),\n  reconstructionMode: document.querySelector('#reconstruction-mode'),\n",
    'reconstruction method element'
  );
  source = replaceOnce(
    source,
    "    const preparedViews = activePhotos.map((photo) => photo.maskData);\n",
    "    const preparedViews = activePhotos.map((photo) => photo.maskData);\n    const templateMode = elements.reconstructionMode?.value === 'template-guided';\n    const stageLabels = templateMode\n      ? { segment: 'Remove background', carve: 'Fit profiles', mesh: 'Build components' }\n      : { segment: 'Remove background', carve: 'Carve', mesh: 'Smooth mesh' };\n    elements.stages.forEach((item) => { item.textContent = stageLabels[item.dataset.stage] || item.textContent; });\n",
    'template mode selection'
  );

  source = replaceOnce(
    source,
    "    try {\n      setStatus('Matching foreground features and estimating relative camera geometry…');",
    "    if (templateMode) {\n      setStatus('Template-guided mode uses silhouette profiles; skipping camera-pose feature matching.');\n    } else try {\n      setStatus('Matching foreground features and estimating relative camera geometry…');",
    'skip unused camera-pose analysis for template mode'
  );

  const oldCall = `    const reconstructedMesh = await reconstructFromImages(decoded, {
      resolution,
      backgroundThreshold,
      viewAngles,
      preparedViews,
      mirroredViews,
      cameraGeometry,
      onProgress: ({ stage, overall, message }) => {
        setProgress(overall);
        setStatus(message);
        updateStageState(stage, overall);
      }
    });`;
  const newCall = `    const onReconstructionProgress = ({ stage, overall, message }) => {
      setProgress(overall);
      setStatus(message);
      updateStageState(stage, overall);
    };
    const templateViews = preparedViews.map((view, index) => ({
      ...view,
      angleDegrees: viewAngles[index],
      direction: directions[index],
      mirrored: false
    }));
    const reconstructedMesh = templateMode
      ? await reconstructTemplateGuidedMesh(templateViews, {
        resolution,
        targetHeight: 1.8,
        onProgress: onReconstructionProgress
      })
      : await reconstructFromImages(decoded, {
        resolution,
        backgroundThreshold,
        viewAngles,
        preparedViews,
        mirroredViews,
        cameraGeometry,
        onProgress: onReconstructionProgress
      });`;
  source = replaceOnce(source, oldCall, newCall, 'reconstruction dispatch');

  const readyMarker = "  elements.modelState.classList.add('ready');";
  const readyOverride = `  if (mesh.templateFit?.active) {
    elements.modelState.textContent = 'UNIFIED CONTOUR PROXY';
    elements.modelState.title = mesh.templateFit.warning;
    if (elements.depthDiagnostics) {
      const contours = mesh.templateFit.contourDiagnostics || {};
      elements.depthDiagnostics.dataset.active = 'true';
      elements.depthDiagnostics.textContent = 'Unified smooth-union surface · '
        + mesh.templateFit.realViewCount + ' genuine views · '
        + mesh.templateFit.profileSamples + ' height sections · '
        + 'measured contour support: arms ' + (contours.supportedArmSamples || 0)
        + ' / legs ' + (contours.supportedLegSamples || 0) + ' · '
        + (mesh.templateFit.isUnifiedSurface ? 'one connected surface' : 'topology check') + ' · '
        + mesh.vertexCount.toLocaleString() + ' vertices · smooth-union SDF';
    }
  }
`;
  source = replaceOnce(source, readyMarker, readyOverride + readyMarker, 'template preview status');
  source = replaceOnce(
    source,
    '  if (elements.depthDiagnostics && mesh.surfaceDiagnostics) {',
    '  if (elements.depthDiagnostics && mesh.surfaceDiagnostics && !mesh.templateFit?.active) {',
    'skip visual-hull visibility diagnostics for template proxy'
  );

  const statusPrefix = '    setStatus(`Model ready from ${mesh.effectiveViewCount} unique directional silhouettes.';
  if (!source.includes('Template-guided proxy ready ·')) {
    const start = source.indexOf(statusPrefix);
    if (start < 0 || source.indexOf(statusPrefix, start + statusPrefix.length) >= 0) {
      throw new Error('Template-guided patch could not uniquely locate the post-reconstruction status message.');
    }
    const close = source.indexOf(');', start);
    if (close < 0) throw new Error('Template-guided patch could not locate the end of the post-reconstruction status message.');
    const insertion = `
    if (templateMode && mesh.templateFit?.active) {
      setStatus('Template-guided proxy ready · '
        + (mesh.templateFit.isUnifiedSurface ? 'one connected surface' : 'surface topology check') + ' · '
        + mesh.vertexCount.toLocaleString() + ' vertices. Inspect front, diagonal, side, and rear views. '
        + 'This experimental mode does not claim a skeletal rig, semantic anatomy, or UV textures.');
    }`;
    source = source.slice(0, close + 2) + insertion + source.slice(close + 2);
  }
  write(file, source);
}

function patchStyles() {
  const file = 'styles.css';
  let source = read(file);
  if (!source.includes('.mode-panel {')) {
    source += `

/* Optional experimental template-guided reconstruction selector. */
.mode-panel { margin: 3px 0 9px; padding: 9px; border: 1px solid #394456; border-radius: 8px; background: #101722; }
.mode-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.mode-heading label { color: var(--text); font-size: 10px; font-weight: 800; }
.mode-tag { color: #d4bd76; font-family: 'DM Mono', ui-monospace, monospace; font-size: 8px; letter-spacing: .7px; }
.mode-select { width: 100%; min-height: 32px; padding: 5px 8px; border: 1px solid #3d4859; border-radius: 6px; background: #171e2a; color: var(--text); font-size: 10px; }
.mode-select:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
.mode-panel p { margin: 6px 0 0; color: var(--quiet); font-size: 8px; line-height: 1.45; }
`;
  }
  write(file, source);
}

function patchAuditCore() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  source = replaceOnce(
    source,
    "    ['src/core/reconstructor.js', ['reconstructFromImages', 'getReconstructionStages', 'estimateModelDimensions', 'selectFacingView']],\n",
    "    ['src/core/reconstructor.js', ['reconstructFromImages', 'getReconstructionStages', 'estimateModelDimensions', 'selectFacingView']],\n    ['src/core/template-fitting.js', ['fitTemplateProfiles', 'fitContourComponentTracks', 'reconstructTemplateGuidedMesh']],\n",
    'template module export audit'
  );
  source = replaceOnce(
    source,
    "'src/ui/app.js', 'src/core/reconstructor.js',\n",
    "'src/ui/app.js', 'src/core/reconstructor.js', 'src/core/template-fitting.js', 'tests/template-fitting.test.js',\n",
    'template required-path audit'
  );
  const marker = `  try {
    const { runSilhouetteCleanupTests } = await import('./silhouette-cleanup.test.js');`;
  const testBlock = `  try {
    const { runTemplateFittingTests } = await import('./template-fitting.test.js');
    const result = await runTemplateFittingTests();
    console.log('✓ Template-guided component-profile fitting passed ('
      + result.views + ' genuine views; ' + result.samples + ' profile sections; '
      + result.components + ' closed components; ' + result.vertices.toLocaleString()
      + ' vertices; watertight=' + result.watertight + ').');
  } catch (error) { fail('Template-guided component-profile tests failed: ' + (error.stack || error.message)); }
`;
  source = replaceOnce(source, marker, testBlock + marker, 'template regression test registration');
  write(file, source);
}

function patchDocumentation() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  const readmeInsert = `
## v0.7.0 template-guided component profiles (experimental)

The optional **Template-guided components** method builds a procedural humanoid proxy from the selected foreground masks. It registers each genuine photo to a robust mid-body centerline, measures horizontal foreground sections, and fits independent width/depth radii from front, back, side, and diagonal azimuths. The generated proxy uses separate closed lofts for the head/hair envelope, neck, torso, lower-garment/hip envelope, both arms, and both legs. The default remains the v0.6.6 directional visual-hull/depth pipeline.

This is an initial parametric proxy, not a pre-rigged anime base mesh. It has no skeleton, semantic part recognition, hidden-anatomy inference, or UV texture atlas. Separate component shells can overlap at joints. Review its proportions from all supplied angles before treating the result as a final character model. The experiment is deterministic, browser-only, and uses no external API or model download.
`;
  if (!readme.includes('## v0.7.0 template-guided component profiles')) {
    readme = replaceOnce(readme, '\n## Photo setup', readmeInsert + '\n## Photo setup', 'README template mode documentation');
  }
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace('**Current application baseline:** `v0.6.6`', '**Current application baseline:** `v0.7.0`');
  const roadmapBlock = `## Implemented — v0.7.0 template-guided component-profile prototype (visual validation pending)

- [x] Add an opt-in reconstruction method selector; keep the directional visual hull as the default stable path.
- [x] Register genuine photos to a robust mid-body centerline and measure normalized horizontal silhouette sections.
- [x] Fit shared width/depth radii from front, back, side, and diagonal observations in one height-normalized scale.
- [x] Generate separate closed component lofts for head/hair envelope, neck, torso, lower garment/hips, arms, and legs rather than one global ellipse.
- [x] Project source-photo colors onto the generated proxy using the strongest available visible-facing camera sample.
- [x] Add deterministic profile-fit, component-count, color-array, and closed-shell regression coverage.
- [ ] Compare the proxy against the maintained character from front, diagonal, side, and rear angles; do not mark its proportions visually accepted from synthetic tests alone.
- [ ] Replace the procedural proxy with a properly licensed, deformable anime/humanoid base mesh when an appropriate asset is available and verified.
- [ ] Add a real skeletal rig and component-aware joint deformation; v0.7.0 does not contain bones or skin weights.
- [ ] Add part-aware contour/landmark fitting and reject overlapping component shells where source views do not support their connection.

`;
  if (!roadmap.includes('## Implemented — v0.7.0 template-guided component-profile prototype')) {
    const marker = '## Implemented — v0.6.6 graph-regularized observed-depth fitting';
    roadmap = replaceOnce(roadmap, marker, roadmapBlock + marker, 'roadmap v0.7.0 feature section');
  }
  roadmap = roadmap.replace(
    '## Next major target — globally regularized, part-aware 3D surface reconstruction',
    '## Next major target — licensed deformable template, part-aware fitting, and global surface optimization'
  );
  roadmap = roadmap.replace(
    '## Deferred — v0.7.0 textures and richer asset support',
    '## Deferred — v0.8.0 textures and richer asset support'
  );
  write(roadmapFile, roadmap);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace(
    '> **Application baseline:** v0.6.6',
    '> **Application baseline:** v0.7.0'
  );
  const invariantMarker = "- Reconstruction is free and local in the visitor's browser. Never introduce a hosted image upload, AI generation service, paid inference, API key, required account, or backend.\n";
  const templateRules = `- The v0.7.1 Template-guided components selector remains opt-in; the directional visual-hull path remains the default. The current template is a browser-generated proxy, not a licensed pre-rigged humanoid asset.
- Template profile measurements use only genuine views and a shared character-height scale. Mirrored photos must never be counted as independent observations.
- The v0.7.1 fitter derives left/right sleeve and leg centerlines from detached front/back foreground runs. Correct the rear-view horizontal sign before combining observations; side views constrain depth but do not independently establish lateral limb identity.
- Keep the torso-to-skirt as one continuous loft. Do not restore overlapping capped waist shells or fixed-offset appendage placement; hands, shoes, and the shallow face core remain separate proxy components.
- The v0.7.1 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Maintain the stable visual-hull fallback until maintained-character comparison verifies the new proportions.
`;
  handoff = replaceOnce(handoff, invariantMarker, invariantMarker + templateRules, 'template architecture invariants');
  handoff = handoff.replace('- None in v0.6.4.', '- None in v0.7.0.');
  const reconstructorEntry = '- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull/free-space carving, guarded depth fusion, Gaussian isosurface extraction, observed-depth mesh refinement, projected vertex color, and topology diagnostics.';
  handoff = replaceOnce(
    handoff,
    reconstructorEntry,
    reconstructorEntry + '\n- `src/core/template-fitting.js` — opt-in v0.7.0 silhouette-profile fitting and separate procedural humanoid component lofts.',
    'template module repository map'
  );
  write(handoffFile, handoff);

  const docsFile = 'docs/reconstruction-pipeline.md';
  let docs = read(docsFile);
  docs = docs.replace('# Unflatten reconstruction pipeline — v0.6.6', '# Unflatten reconstruction pipeline — v0.7.0');
  const docsSection = `## v0.7.0: template-guided component-profile proxy (experimental)

The optional template path starts from a procedural component template rather than carving a single volume from the silhouettes. Each genuine photo is registered to a robust mid-body centerline. At evenly spaced normalized vertical positions, the fitter measures the central foreground run and the outer foreground extent. For each section, the horizontal half-width observed at azimuth theta is modeled as:

\\[
r(\\theta)^2 = r_x^2\\cos^2(\\theta) + r_z^2\\sin^2(\\theta)
\\]

A bounded least-squares solve estimates independent front-width and side-depth radii in the common target-height coordinate system. The measurements include diagonal views instead of assuming that front and side images are the only constraints. A short one-dimensional smoothing pass reduces scanline jitter but does not replace source observations with a global body profile.

The profile is then used to generate separate closed loft shells for a head/hair envelope, neck, torso, lower-garment/hip envelope, left/right arms, and left/right legs. The arm/leg offsets and thicknesses are conservative procedural heuristics, not semantic detections. Source colors are projected from the strongest available camera-facing photo sample; the source photos remain in browser memory.

This path is deliberately opt-in and outputs a low-complexity geometry proxy. It does not import a licensed pre-rigged mesh, create bones or skin weights, infer unseen anatomy, unwrap UVs, or guarantee that the overlapping component shells form a single watertight anatomical object. The existing v0.6.6 visual-hull/depth pipeline remains the default fallback. Synthetic regressions prove profile math and closed component shells only; maintained-character visual review is required before accepting proportions.

---

`;
  if (!docs.includes('## v0.7.0: template-guided component-profile proxy')) {
    docs = replaceOnce(docs, '## v0.6.6: confidence-weighted mesh-graph regularization', docsSection + '## v0.6.6: confidence-weighted mesh-graph regularization', 'pipeline v0.7.0 section');
  }
  write(docsFile, docs);
}

patchIndexHtml();
patchApp();
patchStyles();
patchAuditCore();
patchDocumentation();
console.log('✓ v0.7.0 template-guided component-profile path patched (opt-in; stable reconstruction remains default).');
