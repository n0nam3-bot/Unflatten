import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const VERSION = JSON.parse(read('package.json')).version;
if (VERSION !== '0.7.2') throw new Error(`Smooth-union patch expected package version 0.7.2, received ${VERSION}.`);

function replaceRequired(source, oldText, newText, label) {
  if (source.includes(newText)) return source;
  const first = source.indexOf(oldText);
  if (first < 0 || source.indexOf(oldText, first + oldText.length) >= 0) {
    throw new Error(`Smooth-union patch could not uniquely locate ${label}; refusing a partial update.`);
  }
  return source.slice(0, first) + newText + source.slice(first + oldText.length);
}

const selectorCopy = '<p>Template mode blends the head, torso, limbs, hands, and shoes into one connected surface. Front/back contours guide appendage placement; the default visual-hull path remains stable.</p>';
function updateSelector() {
  const file = 'index.html';
  let source = read(file);
  const panels = /        <section class="mode-panel" aria-label="Reconstruction method">[\s\S]*?        <\/section>/g;
  let count = 0;
  source = source.replace(panels, (panel) => {
    count += 1;
    if (count > 1) return '';
    const copy = /<p>[\s\S]*?<\/p>/;
    if (!copy.test(panel)) throw new Error('Reconstruction selector is missing its guidance paragraph.');
    return panel.replace(copy, selectorCopy);
  });
  source = source.replaceAll('Template-guided components · experimental', 'Template-guided unified surface · experimental');
  if (count !== 1 || !source.includes(selectorCopy)) {
    throw new Error(`Expected one reconstruction selector panel; found ${count}.`);
  }
  write(file, source);
}

const diagnosticsBlock = `  if (mesh.templateFit?.active) {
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

function updateApp() {
  const file = 'src/ui/app.js';
  let source = read(file);
  const blockPattern = /  if \(mesh\.templateFit\?\.active\) \{[\s\S]*?\n  \}\n/g;
  let found = 0;
  source = source.replace(blockPattern, (block) => {
    found += 1;
    return found === 1 ? diagnosticsBlock : '';
  });
  if (!found || !source.includes(diagnosticsBlock)) {
    throw new Error('Could not locate and normalize the template diagnostics block.');
  }
  source = source.replace("mesh: 'Build components'", "mesh: 'Build unified surface'");
  source = replaceRequired(source,
    "+ mesh.templateFit.componentNames.length + ' separate closed component shells · '",
    "+ (mesh.templateFit.isUnifiedSurface ? 'one connected surface' : 'surface topology check') + ' · '",
    'template reconstruction status');
  source = source.replace(
    "'Template-guided proxy ready · '",
    "'Template-guided unified surface ready · '");
  write(file, source);
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file);
  source = source.replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${VERSION}`);
  const marker = '### v0.7.1 contour-fitted component update';
  const section = `### v0.7.2 unified implicit-surface update

The v0.7.1 test still exported twelve intersecting closed shells. Those overlaps left hard seams at the neck, sleeves, waist, and skirt/leg junction even though each shell was individually closed. v0.7.2 replaces those separate shells with one smooth-union signed-distance surface. The head/neck/trunk/garment profile is continuous, and contour-guided arms and legs, the face core, hands, and shoes are blended into that same surface. Marching tetrahedra extracts the single mesh; coincident near-zero intersections are welded and manifold closure is regression-tested.

The implicit grid is bounded by the existing mobile/desktop resolution presets and yields during field construction, surface extraction, and color projection so the browser can update progress. Source-photo vertex colors remain projected from genuine views. This is a structural mesh improvement, not a completed anime character: it still has no skeletal rig, skin weights, semantic anatomy recognition, hidden-geometry recovery, or UV texture atlas. Maintained-character visual validation is still required before treating the new proportions or face as accepted.
`;
  if (!source.includes('### v0.7.2 unified implicit-surface update')) {
    source = replaceRequired(source, marker, `${section}\n${marker}`, 'README v0.7.1 feature marker');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file);
  source = source.replace(/(\*\*Current application baseline:\s*`v)\d+\.\d+\.\d+(`)/, `$1${VERSION}$2`);
  const marker = '## Implemented — v0.7.1 contour-fitted component proxy (maintained-character validation pending)';
  const section = `## Implemented — v0.7.2 unified smooth-union surface (synthetic topology validation passed; maintained-character review pending)

- [x] Replace twelve independently capped component shells with one smooth-union signed-distance surface.
- [x] Blend the head/neck/torso/garment core into one continuous profile and union the contour-guided arms, legs, face core, hands, and shoes.
- [x] Extract the implicit surface with marching tetrahedra and weld near-coincident zero crossings to preserve closed manifold topology.
- [x] Keep measured front/back limb contours, rear-view left/right correction, shared height-normalized silhouette profiles, and the default visual-hull path unchanged.
- [x] Yield between grid slices, extraction bands, and color-projection batches to avoid one long blocking browser task.
- [x] Add a four-cardinal and eight-direction synthetic regression requiring one connected component, zero boundary edges, zero non-manifold edges, and finite color/geometry attributes.
- [ ] Compare the new export against the maintained character from front, back, both profiles, and diagonals; synthetic closure tests do not verify anatomy or likeness.
- [ ] Add a real UV texture atlas and detail-preserving face/hair projection; current colors are still vertex-projected.
- [ ] Replace the procedural proxy with a properly licensed deformable base mesh and skeletal rig when an appropriate asset is verified.

`;
  if (!source.includes('## Implemented — v0.7.2 unified smooth-union surface')) {
    source = replaceRequired(source, marker, `${section}${marker}`, 'ROADMAP v0.7.1 marker');
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file);
  source = source.replace('> **Application baseline:** v0.7.1', '> **Application baseline:** v0.7.2');
  source = source.replaceAll('None in v0.7.1.', 'None in v0.7.2.');
  source = source.replace(
    '- The v0.7.1 Template-guided components selector remains opt-in;',
    '- The v0.7.2 Template-guided components selector remains opt-in;'
  );
  source = replaceRequired(source,
    '- Keep the torso-to-skirt as one continuous loft. Do not restore overlapping capped waist shells or fixed-offset appendage placement; hands, shoes, and the shallow face core remain separate proxy components.',
    '- The template proxy is one smooth-union signed-distance surface extracted with marching tetrahedra. Keep the head/neck/trunk/garment core continuous and blend contour-guided limbs, face, hands, and shoes into it; do not restore independent capped component shells.',
    'single-surface geometry invariant');
  source = replaceRequired(source,
    '- The v0.7.1 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Maintain the stable visual-hull fallback until maintained-character comparison verifies the new proportions.',
    '- The v0.7.2 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Maintain the stable visual-hull fallback until maintained-character comparison verifies the unified surface on the maintained character.',
    'proxy limitations invariant');
  const oldMap = '- `src/core/template-fitting.js` — opt-in silhouette-profile fitting, front/back contour-traced arms and legs, a continuous torso/garment loft, and hand/foot proxy components.';
  const newMap = '- `src/core/template-fitting.js` — opt-in height-profile and front/back contour fitting, fused into one smooth-union SDF surface with marching-tetrahedra extraction and vertex-color projection.';
  if (source.includes(oldMap)) source = source.replace(oldMap, newMap);
  if (!source.includes(newMap)) {
    const mapLine = source.split(/\r?\n/).find((line) => line.startsWith('- `src/core/template-fitting.js`'));
    if (mapLine) source = source.replace(mapLine, newMap);
    else {
      const reconstructorEntry = '- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull/free-space carving, guarded depth fusion, Gaussian isosurface extraction, observed-depth mesh refinement, projected vertex color, and topology diagnostics.';
      source = replaceRequired(source, reconstructorEntry, `${reconstructorEntry}\n${newMap}`, 'template fitter file-map entry');
    }
  }
  source = source.replace(/^- `src\/core\/template-fitting\.js` — .*$/gm, newMap);
  write(file, source);
}

function updatePipelineDocs() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file);
  source = source.replace(/^# Unflatten reconstruction pipeline — v\d+\.\d+\.\d+$/m,
    `# Unflatten reconstruction pipeline — ${VERSION}`);
  const marker = '## v0.7.1: front/back contour-fitted component proxy';
  const section = `## v0.7.2: unified smooth-union implicit surface

The v0.7.1 browser capture showed that twelve individually closed lofts still intersected as visible seams. v0.7.2 now evaluates one signed-distance field from the measured body profile, the contour-fitted arms and legs, a shallow face core, hand volumes, and footwear volumes. Smooth-min blending joins overlapping regions before surface extraction, so the neck/shoulder, sleeves/torso, waist, and skirt/thigh junctions no longer depend on independently capped shells.

A bounded anisotropic grid follows the mobile/desktop quality preset. The field is sampled in height slices, sign-changing cells are extracted with a consistent six-tetrahedron cube decomposition, and a shared edge-vertex cache preserves adjacency. Near-coincident zero crossings are spatially welded at a fraction of one grid cell; the regression then checks one connected component, zero boundary edges, zero non-manifold edges, and no degenerate triangles. Normal accumulation and the existing strongest-facing source-photo color projection run on the extracted surface.

The field is based on profile measurements and front/back detached-run tracks, not a semantic skeleton. Its topology is not evidence that hidden anatomy or accurate facial detail has been recovered. The path remains opt-in, the production visual hull remains default, and visual validation against the maintained photos is required.

---

`;
  if (!source.includes('## v0.7.2: unified smooth-union implicit surface')) {
    source = replaceRequired(source, marker, `${section}${marker}`, 'pipeline v0.7.1 marker');
  }
  write(file, source);
}

updateSelector();
updateApp();
updateReadme();
updateRoadmap();
updateHandoff();
updatePipelineDocs();
console.log('✓ v0.7.2 unified smooth-union geometry, diagnostics, and documentation synchronized.');
