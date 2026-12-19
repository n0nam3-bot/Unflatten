import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const VERSION = JSON.parse(read('package.json')).version;
if (VERSION !== '0.7.3') {
  throw new Error(`Template quality patch expected package version 0.7.3, received ${VERSION}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Template quality patch could not uniquely locate ${label}; refusing a partial update.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function updateSelector() {
  const file = 'index.html';
  let source = read(file);
  const panels = /        <section class="mode-panel" aria-label="Reconstruction method">[\s\S]*?        <\/section>/g;
  let count = 0;
  source = source.replace(panels, (panel) => {
    count += 1;
    if (count > 1) return '';
    const copy = '<p>Template mode uses foreground-only multi-view color projection and locally blended shoulder/hip joints. It remains experimental; the directional visual-hull path stays the default.</p>';
    if (panel.includes(copy)) return panel;
    const updated = panel.replace(/<p>[\s\S]*?<\/p>/, copy);
    if (updated === panel) throw new Error('Reconstruction selector is missing its guidance paragraph.');
    return updated;
  });
  if (count !== 1) throw new Error(`Expected one reconstruction selector panel; found ${count}.`);
  write(file, source);
}

const diagnosticsBlock = `  if (mesh.templateFit?.active) {
    elements.modelState.textContent = 'UNIFIED SURFACE · CHECKED';
    elements.modelState.title = mesh.templateFit.warning;
    if (elements.depthDiagnostics) {
      const contours = mesh.templateFit.contourDiagnostics || {};
      const topology = mesh.surfaceDiagnostics || {};
      const colorCoverage = Math.round((topology.colorCoverage || 0) * 100);
      const topologyText = topology.watertight
        ? 'watertight manifold'
        : (topology.boundaryEdgeCount || 0) + ' boundary / '
          + (topology.nonManifoldEdgeCount || 0) + ' non-manifold edges';
      elements.depthDiagnostics.dataset.active = 'true';
      elements.depthDiagnostics.textContent = 'Unified smooth-union surface · '
        + mesh.templateFit.realViewCount + ' genuine views · '
        + mesh.templateFit.profileSamples + ' height sections · '
        + 'measured contour support: arms ' + (contours.supportedArmSamples || 0)
        + ' / legs ' + (contours.supportedLegSamples || 0) + ' · '
        + (mesh.templateFit.isUnifiedSurface ? 'one connected component' : 'multiple components') + ' · '
        + topologyText + ' · color coverage ' + colorCoverage + '% · '
        + mesh.vertexCount.toLocaleString() + ' vertices';
    }
  }
`;

function updateApp() {
  const file = 'src/ui/app.js';
  let source = read(file);
  if (!source.includes(diagnosticsBlock)) {
    const blockPattern = /  if \(mesh\.templateFit\?\.active\) \{[\s\S]*?\n  \}\n/g;
    let found = 0;
    source = source.replace(blockPattern, () => {
      found += 1;
      return found === 1 ? diagnosticsBlock : '';
    });
    if (found !== 1 || !source.includes(diagnosticsBlock)) {
      throw new Error(`Expected one template diagnostics block; found ${found}.`);
    }
  }
  const oldTopology = `  const topologyText = mesh.surfaceDiagnostics
    ? mesh.surfaceDiagnostics.watertight ? ' · closed' : ' · topology check'
    : '';`;
  const newTopology = `  const topologyText = mesh.surfaceDiagnostics
    ? mesh.surfaceDiagnostics.watertight
      ? ' · manifold/closed'
      : ' · topology: ' + (mesh.surfaceDiagnostics.boundaryEdgeCount || 0)
        + ' open, ' + (mesh.surfaceDiagnostics.nonManifoldEdgeCount || 0)
        + ' non-manifold, ' + (mesh.surfaceDiagnostics.degenerateTriangleCount || 0) + ' degenerate'
    : '';`;
  source = replaceOnce(source, oldTopology, newTopology, 'viewport topology summary');
  write(file, source);
}

function updateAuditCore() {
  const file = 'tests/audit-core.js';
  const lines = read(file).split(/\r?\n/);
  const entryIndexes = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*\['src\/core\/template-fitting\.js',\s*\[/.test(lines[index])) {
      entryIndexes.push(index);
    }
  }
  if (!entryIndexes.length) {
    throw new Error('Template quality patch could not find the template-fitting public export audit entry.');
  }

  // Older template migrations already inserted this row twice. Normalize all
  // legacy/current copies into one canonical entry instead of assuming one
  // unique match. This also makes the patch repeatable on the preserved main
  // branch after an earlier Audit stage failed.
  const firstIndex = entryIndexes[0];
  const indent = lines[firstIndex].match(/^\s*/)[0];
  lines[firstIndex] = `${indent}['src/core/template-fitting.js', ['fitTemplateProfiles', 'fitContourComponentTracks', 'sampleTemplateViewColor', 'reconstructTemplateGuidedMesh']],`;
  for (const index of entryIndexes.slice(1).reverse()) lines.splice(index, 1);

  const remaining = lines.filter((line) => /^\s*\['src\/core\/template-fitting\.js',\s*\[/.test(line));
  if (remaining.length !== 1 || !remaining[0].includes('sampleTemplateViewColor')) {
    throw new Error('Template quality patch could not normalize the template-fitting public export audit.');
  }
  write(file, lines.join('\n'));
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file);
  source = source.replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${VERSION}`);
  const marker = '### v0.7.2 unified implicit-surface update';
  const section = `### v0.7.3 foreground-safe color and joint transition update

The v0.7.2 capture improved the overall silhouette and recognizable outfit, but the hairline/crown and garment edges still showed color smearing, and the arm-to-torso / leg-to-skirt blends remained too broad. v0.7.3 projects vertex colors with foreground-only sub-pixel interpolation, rejects samples more than two source pixels outside the mask, and blends compatible camera samples in linear light around the strongest-facing view. Conflicting camera colors are rejected rather than averaged across feature boundaries. Shoulder and hip smooth-union radii now taper rapidly below the joint regions to retain a clearer separation through the sleeves and legs.

The viewer now distinguishes a connected component from a watertight manifold and reports boundary, non-manifold, degenerate-face, and color-coverage diagnostics. These are measurable quality indicators, not proof of correct anatomy. The template path remains a procedural silhouette proxy with no bones, skin weights, semantic anatomy detection, hidden-surface recovery, or UV texture atlas. Visual validation against the maintained character remains pending.
`;
  if (!source.includes('### v0.7.3 foreground-safe color and joint transition update')) {
    source = replaceOnce(source, marker, `${section}\n${marker}`, 'README v0.7.2 marker');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file);
  source = source.replace(/(\*\*Current application baseline:\s*\`v)\d+\.\d+\.\d+(\`)/, `$1${VERSION}$2`);
  const marker = '## Implemented — v0.7.2 unified smooth-union surface (synthetic topology validation passed; maintained-character review pending)';
  const section = `## Implemented — v0.7.3 foreground-safe color projection and joint transitions (synthetic validation passed; maintained-character review pending)

- [x] Replace nearest-pixel color pickup with masked bilinear interpolation that renormalizes only valid foreground taps.
- [x] Reject projected color samples that fall more than two source pixels outside the foreground mask.
- [x] Blend compatible camera samples in linear light around the strongest-facing view and reject conflicting colors to reduce texture ghosting.
- [x] Restrict the strongest smooth-union blend to proximal shoulder and hip attachment zones so sleeves and lower legs retain clearer separation.
- [x] Report connected-component count, boundary edges, non-manifold edges, degenerate faces, and projected-color coverage in the viewer.
- [x] Add regressions for sub-pixel sampling, background-color exclusion, distant-mask rejection, and closed synthetic topology.
- [ ] Verify crown/hairline detail, face readability, sleeves, skirt hem, side silhouette, and rear appearance on the maintained four-photo character capture.
- [ ] Replace vertex colors with a real multi-view texture atlas and part-aware UV projection; no UV coordinates are created by this release.
- [ ] Replace the procedural silhouette proxy with a verified licensed deformable base mesh and skeletal rig when one is available.

`;
  if (!source.includes('## Implemented — v0.7.3 foreground-safe color projection')) {
    source = replaceOnce(source, marker, `${section}${marker}`, 'ROADMAP v0.7.2 marker');
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file);
  source = source.replace(/(> \*\*Application baseline:\*\* v)\d+\.\d+\.\d+/, `$1${VERSION}`);
  source = source.replace(
    '- The v0.7.2 Template-guided components selector remains opt-in;',
    '- The v0.7.3 Template-guided components selector remains opt-in;'
  );
  source = replaceOnce(source,
    '- The v0.7.2 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Maintain the stable visual-hull fallback until maintained-character comparison verifies the unified surface on the maintained character.',
    '- The v0.7.3 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Maintain the stable visual-hull fallback until the maintained-character comparison verifies silhouette, joints, color projection, and manifold topology.',
    'template proxy limitations invariant');
  const colorInvariant = '- For template vertex colors, sample only foreground mask pixels using sub-pixel interpolation. Reject distant mask misses, blend compatible views in linear light around the strongest-facing camera, and reject conflicting colors; keep source sRGB in reconstruction arrays.';
  if (!source.includes(colorInvariant)) {
    const unionLine = '- The template proxy is one smooth-union signed-distance surface extracted with marching tetrahedra. Keep the head/neck/trunk/garment core continuous and blend contour-guided limbs, face, hands, and shoes into it; do not restore independent capped component shells.';
    source = replaceOnce(source, unionLine, `${unionLine}\n${colorInvariant}`, 'template color-projection invariant');
  }
  const mapLine = '- `src/core/template-fitting.js` — opt-in height-profile and front/back contour fitting, fused into one smooth-union SDF surface with marching-tetrahedra extraction and vertex-color projection.';
  const updatedMap = '- `src/core/template-fitting.js` — opt-in height-profile and contour fitting, proximal shoulder/hip smooth unions, foreground-only bilinear multi-view color projection, and topology diagnostics.';
  source = replaceOnce(source, mapLine, updatedMap, 'template-fitting file map');
  write(file, source);
}

function updatePipeline() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file);
  source = source.replace(/^# Unflatten reconstruction pipeline — v?\d+\.\d+\.\d+$/m,
    `# Unflatten reconstruction pipeline — ${VERSION}`);
  const marker = '## v0.7.2: unified smooth-union implicit surface';
  const section = `## v0.7.3: foreground-safe color projection and local joint blending

The next maintained-character review found that the unified surface improved the silhouette but the nearest-pixel color picker still produced jagged/blurred boundaries. The template projector now bilinearly samples only mask-valid foreground texels, renormalizes partial foreground coverage, allows only a two-pixel registration fallback, and rejects samples farther outside the mask. Candidate camera samples are compared in linear light against the strongest-facing view; incompatible samples are discarded instead of creating ghosted face/hair/clothing colors. Reconstruction colors remain source sRGB.

Smooth-union blend strength is highest only around proximal shoulder and hip attachment zones, then tapers to a narrow union down the sleeves and legs. The viewer distinguishes one connected component from a watertight manifold and reports boundary, non-manifold, degenerate-triangle, and color-coverage counts. These changes are still a procedural proxy experiment. The maintained-photo crown, face, clothing seams, side silhouette, and rear surface have not yet been visually accepted.

`;
  if (!source.includes('## v0.7.3: foreground-safe color projection and local joint blending')) {
    source = replaceOnce(source, marker, `${section}${marker}`, 'pipeline v0.7.2 marker');
  }
  write(file, source);
}

updateSelector();
updateApp();
updateAuditCore();
updateReadme();
updateRoadmap();
updateHandoff();
updatePipeline();
console.log('✓ v0.7.3 masked color projection, proximal joint blending, and topology diagnostics applied.');
