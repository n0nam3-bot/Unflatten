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
    throw new Error(`Template-improvement patch could not uniquely locate ${label}; refusing a partial patch.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}


function updateAppDiagnostics() {
  const file = 'src/ui/app.js';
  let source = read(file);
  const oldBlock = `  if (mesh.templateFit?.active) {
    elements.modelState.textContent = 'TEMPLATE-FITTED PROXY';
    elements.modelState.title = mesh.templateFit.warning;
    if (elements.depthDiagnostics) {
      elements.depthDiagnostics.dataset.active = 'true';
      elements.depthDiagnostics.textContent = 'Experimental component-profile fit · '
        + mesh.templateFit.realViewCount + ' genuine views · '
        + mesh.templateFit.profileSamples + ' vertical profile sections · '
        + mesh.templateFit.componentNames.join(', ')
        + '. This is a procedural proxy, not a rigged or UV-textured character.';
    }
  }
`;
  const newBlock = `  if (mesh.templateFit?.active) {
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
  if (source.includes(oldBlock)) source = source.replace(oldBlock, newBlock);
  if (!source.includes(newBlock)) {
    throw new Error('Template-improvement patch could not verify the contour-fit preview diagnostics block.');
  }
  write(file, source);
}

function updateIndex() {
  const file = 'index.html';
  let source = read(file);
  const oldCopy = '<p>Template mode fits separate head, torso, garment, arm, and leg profiles to the supplied views. The stable visual-hull path remains the default.</p>';
  const previousCopy = '<p>Template mode traces separate sleeve and leg contours from front/back photos, builds one continuous torso-to-skirt surface, and adds hands and shoes. The stable visual-hull path remains the default.</p>';
  const newCopy = '<p>Template mode blends the head, torso, limbs, hands, and shoes into one connected surface. Front/back contours guide appendage placement; the default visual-hull path remains stable.</p>';
  const panelPattern = /        <section class="mode-panel" aria-label="Reconstruction method">[\s\S]*?        <\/section>/g;
  let count = 0;
  source = source.replace(panelPattern, (block) => {
    count += 1;
    return count === 1 ? block.replace(oldCopy, newCopy).replace(previousCopy, newCopy) : '';
  });
  if (!count || !source.includes(newCopy)) {
    throw new Error('Template-improvement patch could not verify the reconstruction-mode guidance text.');
  }
  write(file, source);
}

function updateAuditRegistration() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  const oldExport = "['src/core/template-fitting.js', ['fitTemplateProfiles', 'reconstructTemplateGuidedMesh']],";
  const newExport = "['src/core/template-fitting.js', ['fitTemplateProfiles', 'fitContourComponentTracks', 'reconstructTemplateGuidedMesh']],";
  if (source.includes(oldExport)) source = source.replace(oldExport, newExport);
  if (!source.includes(newExport)) {
    throw new Error('Template-improvement patch could not verify template-fitting export audit registration.');
  }
  write(file, source);
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file);
  const heading = '## v0.7.0 template-guided component profiles (experimental)';
  const section = `### v0.7.1 contour-fitted component update

The first browser test showed that fixed lateral offsets did not reproduce the character's sleeves or legs, and the overlapping torso/garment lofts created a visible cap seam. v0.7.1 traces detached left/right foreground runs in genuine front and back masks, converts their centers and widths into the shared character-height scale, and uses those measurements to curve and taper the arm and leg lofts. The rear camera's horizontal orientation is corrected before left/right tracks are combined. Side photographs continue to constrain depth; they are not treated as independent lateral limb evidence.

The torso and lower garment now share one continuous loft with a fitted jacket-to-skirt width transition. A shallow front face volume is fitted over the head envelope, and hands and shoes receive separate rounded proxy geometry. Head and trunk tessellation is increased to preserve more vertex-color detail. This remains vertex-color projection, not a UV texture atlas; the model is still a procedural proxy without bones, skin weights, semantic recognition, or hidden-anatomy inference. The stable visual-hull mode remains the default.
`;
  if (!source.includes('### v0.7.1 contour-fitted component update')) {
    source = replaceOnce(source, heading, `${heading}\n\n${section}`, 'README template update section');
  }
  source = source.replace(/\*\*Current baseline: v\d+\.\d+\.\d+\./, '**Current baseline: v0.7.1.');
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file);
  source = source.replace('**Current application baseline:** `v0.7.0`', '**Current application baseline:** `v0.7.1`');
  const marker = '## Implemented — v0.7.0 template-guided component-profile prototype (visual validation pending)';
  const section = `## Implemented — v0.7.1 contour-fitted component proxy (maintained-character validation pending)

- [x] Replace fixed arm/leg lateral offsets with measured detached foreground-run centerlines from genuine front/back silhouettes.
- [x] Correct the rear-view horizontal orientation before assigning canonical left/right contour tracks.
- [x] Retune vertical profile ranges to the maintained turnaround: short jacket/torso, skirt ending above the thighs, and legs beginning at the observed hem transition.
- [x] Replace the overlapping torso and lower-garment lofts with one continuous jacket-to-skirt surface to remove the exposed waist cap seam.
- [x] Add a shallow front-face volume, rounded hand/footwear proxy geometry, and increased head/trunk tessellation for denser vertex-color sampling.
- [x] Add four-cardinal-view regressions for measured limb traces, rear-camera side assignment, closed component topology, and generated mesh validity.
- [ ] Inspect the maintained character from front, both profiles, rear, and any genuine diagonal photos. Synthetic contour fixtures do not prove the real photo masks produce correct limb traces.
- [ ] Replace the procedural proxy with a properly licensed deformable base mesh and a real skeletal rig; v0.7.1 still has no bones, skin weights, or UV textures.
- [ ] Add texture-atlas projection for facial and clothing detail; increased vertex density is an interim improvement only.

`;
  if (!source.includes('## Implemented — v0.7.1 contour-fitted component proxy')) {
    source = replaceOnce(source, marker, `${section}${marker}`, 'roadmap v0.7.1 feature section');
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file);
  source = source.replace('> **Application baseline:** v0.7.0', '> **Application baseline:** v0.7.1');
  source = source.replace('None in v0.7.0.', 'None in v0.7.1.');
  const obsoleteRules = [
    '- The v0.7.0 Template-guided components selector is opt-in; the directional visual-hull path remains the default. The current template is generated procedurally from measured silhouettes and is a proxy, not a licensed pre-rigged humanoid asset.\n',
    '- Keep head/hair envelope, neck, torso, lower garment/hips, arms, and legs as separate component lofts. Do not collapse them into one global ellipse; do not claim semantic part identity from their names.\n',
    '- The v0.7.0 template proxy has no skeletal rig, skin weights, UV coordinates, or hidden-anatomy inference. Maintain the stable visual-hull fallback until the maintained-character comparison proves a template improvement.\n'
  ];
  for (const rule of obsoleteRules) source = source.replace(rule, '');
  if (!source.includes('v0.7.1 fitter derives left/right sleeve and leg centerlines')) {
    throw new Error('Template-improvement patch could not verify the current v0.7.1 handoff architecture invariants.');
  }
  if (!source.includes('detached front/back foreground runs')) {
    throw new Error('Template-improvement patch could not verify the handoff contour-fitting invariant.');
  }
  const legacyMapEntry = '- `src/core/template-fitting.js` — opt-in v0.7.0 silhouette-profile fitting and separate procedural humanoid component lofts.';
  const currentMapEntry = '- `src/core/template-fitting.js` — opt-in silhouette-profile fitting, front/back contour-traced arms and legs, a continuous torso/garment loft, and hand/foot proxy components.';
  source = source.replaceAll(legacyMapEntry, '');
  const reconstructorEntry = '- `src/core/reconstructor.js` — silhouette preparation, directional visual-hull/free-space carving, guarded depth fusion, Gaussian isosurface extraction, observed-depth mesh refinement, projected vertex color, and topology diagnostics.';
  if (!source.includes(currentMapEntry)) {
    source = replaceOnce(source, reconstructorEntry, `${reconstructorEntry}\n${currentMapEntry}`, 'template module repository map');
  }
  const mapStart = source.indexOf(reconstructorEntry);
  const mapEnd = source.indexOf(currentMapEntry, mapStart + reconstructorEntry.length);
  if (mapStart >= 0 && mapEnd > mapStart) {
    const between = source.slice(mapStart + reconstructorEntry.length, mapEnd);
    if (/^\s*$/.test(between)) {
      source = source.slice(0, mapStart) + reconstructorEntry + '\n'
        + currentMapEntry + source.slice(mapEnd + currentMapEntry.length);
    }
  }
  write(file, source);
}

function updatePipelineDocs() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file);
  source = source.replace('# Unflatten reconstruction pipeline — v0.7.0', '# Unflatten reconstruction pipeline — v0.7.1');
  const marker = '## v0.7.0: template-guided component-profile proxy (experimental)';
  const section = `## v0.7.1: front/back contour-fitted component proxy

The v0.7.0 browser capture exposed two structural errors in the first proxy: arms and legs were placed at fixed fractions of the torso width, and the torso/garment were two closed lofts whose overlap produced a visible cap seam. The maintained turnaround also showed that the v0.7.0 vertical bands placed the lower garment too low and began the legs below the thigh region.

v0.7.1 traces detached horizontal foreground runs in genuine front and back masks. For each side and normalized height, a candidate run must be separated from the central body run, remain within a bounded image-space gap, and have a minimum visible width. Its center and half-width are converted using that view's foreground half-height scale. Back-facing views reverse the screen-horizontal sign; that sign is corrected before combining observations into canonical left/right tracks. Missing rows are interpolated only between supported samples and lightly smoothed. If a part has too little support, the previous conservative procedural placement remains as an explicit fallback. Mirrored views are never treated as independent evidence.

The vertical fitting ranges are retuned around the maintained reference: the jacket/torso ends above the skirt hem, the skirt ends above the thighs, and each leg starts at the observed thigh transition. The torso and lower garment share one loft, so the jacket-to-skirt profile changes continuously without an internal capped shell. The face has a shallow front proxy volume; hands and shoes are separate rounded proxy components. The head and continuous body loft use denser rings to preserve more vertex-color detail.

This remains an image-contour proxy. The run tracker does not recognize named anatomy, side photographs do not prove left/right limb identity, and disconnected contour evidence is not invented. The system still has no licensed deformable base mesh, bones, skin weights, UVs, or texture atlas. A four-cardinal synthetic regression verifies the math and topology; visual acceptance still requires a new maintained-character browser export from the real four photos.

---

`;
  if (!source.includes('## v0.7.1: front/back contour-fitted component proxy')) {
    source = replaceOnce(source, marker, `${section}${marker}`, 'pipeline v0.7.1 explanation');
  }
  write(file, source);
}

updateAppDiagnostics();
updateIndex();
updateAuditRegistration();
updateReadme();
updateRoadmap();
updateHandoff();
updatePipelineDocs();
console.log('✓ v0.7.1 contour-fit documentation, guidance, and audit registration synchronized.');
