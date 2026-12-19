import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const TARGET = '0.7.8';
const currentVersion = JSON.parse(read('package.json')).version;

if (!/^0\.7\.(?:7|8|9|\d{2,})$/.test(currentVersion)) {
  throw new Error(`v${TARGET} limb-depth patch expects package 0.7.7 or a later 0.7.x release, received ${currentVersion}; refusing to overwrite another baseline.`);
}
const superseded = Number(currentVersion.split('.')[2]) > 8;
if (superseded) {
  console.log(`✓ v${TARGET} limb-depth patch superseded by package ${currentVersion}; no files changed.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${TARGET} could not uniquely locate ${label}; refusing a partial release.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateFitting() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  source = replaceOnce(source,
`/**
 * Fit shared arm-depth magnitude from genuine side photographs. Side images
 * may contain one continuous torso/sleeve run, so use the full silhouette
 * envelope rather than requiring a detached component. The estimate is
 * unsigned and shared by both arms; only front/back images establish left/right.
 */`,
`/**
 * Fit bounded appendage depth radii from genuine side photographs. Arm and leg
 * calls use separate height intervals and independent radius bounds. A sleeve
 * touching the torso remains valid complete-envelope evidence; the side views
 * provide unsigned depth magnitude while front/back views retain left/right identity.
 */`,
    'appendage depth fitter documentation');

  source = replaceOnce(source,
`      const centerZ = clamp(silhouetteHalfDepth * 0.45,
        targetHeight * 0.025, targetHeight * 0.08);
      const radiusZ = clamp(silhouetteHalfDepth * 0.16,
        targetHeight * 0.010, targetHeight * 0.028);`,
`      // The v0.7.7 radius multiplier left sleeves and calves almost planar:
      // it frequently collapsed to the minimum clamp despite valid side data.
      // Use separate, bounded volumetric radii for the two appendage regions.
      // The side camera still supplies magnitude only, never left/right identity.
      const centerZ = part === 'arm'
        ? clamp(silhouetteHalfDepth * 0.36, targetHeight * 0.018, targetHeight * 0.065)
        : 0;
      const radiusFactor = part === 'arm' ? 0.34 : 0.36;
      const radiusMinimum = part === 'arm' ? targetHeight * 0.020 : targetHeight * 0.022;
      const radiusMaximum = part === 'arm' ? targetHeight * 0.040 : targetHeight * 0.042;
      const radiusZ = clamp(silhouetteHalfDepth * radiusFactor, radiusMinimum, radiusMaximum);`,
    'side-silhouette appendage depth scale');

  source = replaceOnce(source,
`  const centers = interpolateSeries(centerValues, targetHeight * 0.072);
  const radii = interpolateSeries(radiusValues, targetHeight * 0.018).map((value) =>
    clamp(value, 0.012, 0.04)
  );`,
`  const centers = interpolateSeries(centerValues, targetHeight * (part === 'arm' ? 0.060 : 0));
  const radii = interpolateSeries(radiusValues, targetHeight * (part === 'arm' ? 0.030 : 0.032)).map((value) =>
    clamp(value, targetHeight * 0.018, targetHeight * 0.042)
  );`,
    'appendage depth track fallbacks and bounds');

  source = replaceOnce(source,
`  const armDepth = buildFrontDepthTrack(views, 'arm', targetHeight, sampleCount);
  return {
    arms,
    legs,
    armDepth,
    sampleCount,`,
`  const armDepth = buildFrontDepthTrack(views, 'arm', targetHeight, sampleCount);
  const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount);
  return {
    arms,
    legs,
    armDepth,
    legDepth,
    sampleCount,`,
    'separate arm and leg side-depth tracks');

  source = replaceOnce(source,
`    supportedArmDepthSamples: armDepth.supportedSamples,
    genuineCardinalViews:`,
`    supportedArmDepthSamples: armDepth.supportedSamples,
    supportedLegDepthSamples: legDepth.supportedSamples,
    genuineCardinalViews:`,
    'leg-depth support diagnostic');

  source = replaceOnce(source,
`      rz: (p) => Math.max(0.018, Math.min(0.068, p.depth * 0.27)),`,
`      rz: (p, t) => {
        const depthTrack = tracks.legDepth;
        const clampedT = clamp(t, depthTrack.start, depthTrack.end);
        const support = sampleContourTrack(depthTrack, clampedT, 'support');
        const measured = sampleContourTrack(depthTrack, clampedT, 'radiusZ');
        const prior = p.depth * 0.30;
        return Math.max(0.020, Math.min(0.078, prior * (1 - support) + measured * support));
      },`,
    'leg side-depth radius in the implicit surface');

  source = replaceOnce(source,
`        armDepthSamples: tracks.supportedArmDepthSamples,
        shoulderBlend:`,
`        armDepthSamples: tracks.supportedArmDepthSamples,
        legDepthSamples: tracks.supportedLegDepthSamples,
        shoulderBlend:`,
    'implicit-grid leg-depth diagnostic');
  source = replaceOnce(source,
`        armBlend: 'side-silhouette-depth-and-extended-shoulder-taper',
        legBlend: 'left-right-depth-stagger-and-extended-hip-taper',`,
`        armBlend: 'measured-side-depth-volume-and-extended-shoulder-taper',
        legBlend: 'measured-side-depth-with-left-right-stagger-and-extended-hip-taper',`,
    'implicit-grid appendage blend identifiers');

  source = replaceOnce(source,
`        supportedArmDepthSamples: tracks.supportedArmDepthSamples,
        sideProfileSections: fitted.sideProfileDiagnostics.supportedSections,`,
`        supportedArmDepthSamples: tracks.supportedArmDepthSamples,
        supportedLegDepthSamples: tracks.supportedLegDepthSamples,
        sideProfileSections: fitted.sideProfileDiagnostics.supportedSections,`,
    'template contour leg-depth diagnostic');
  write(file, source);
}

function patchTemplateTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  source = replaceOnce(source,
`  assert.ok(contourTracks.supportedArmDepthSamples > 8,
    'genuine side silhouettes should constrain the fore/aft arm placement');`,
`  assert.ok(contourTracks.supportedArmDepthSamples > 8,
    'genuine side silhouettes should constrain the fore/aft arm placement');
  assert.ok(contourTracks.supportedLegDepthSamples > 8,
    'genuine side silhouettes should also constrain the lower-limb depth profile');
  const supportedArmDepthRadii = contourTracks.armDepth.points
    .filter((point) => point.observations > 0).map((point) => point.radiusZ);
  const supportedLegDepthRadii = contourTracks.legDepth.points
    .filter((point) => point.observations > 0).map((point) => point.radiusZ);
  assert.ok(supportedArmDepthRadii.length > 8 && Math.max(...supportedArmDepthRadii) >= 0.068,
    'side-supported sleeves must receive a genuinely volumetric, bounded depth radius');
  assert.ok(supportedLegDepthRadii.length > 8 && Math.max(...supportedLegDepthRadii) >= 0.050,
    'side-supported lower limbs must use measured depth instead of a thin fixed fraction');`,
    'side-depth radius regression coverage');

  source = replaceOnce(source,
`  assert.ok(connectedSideTracks.armDepth.points.some((point) => point.observations > 0 && point.centerZ > 0),
    'connected side silhouettes must produce a positive, measured anterior arm-depth track');`,
`  assert.ok(connectedSideTracks.armDepth.points.some((point) => point.observations > 0 && point.centerZ > 0),
    'connected side silhouettes must produce a positive, measured anterior arm-depth track');
  assert.ok(Math.max(...connectedSideTracks.armDepth.points.filter((point) => point.observations > 0)
    .map((point) => point.radiusZ)) >= 0.068,
  'connected sleeve/torso masks must still produce a rounded arm-depth envelope');`,
    'connected-mask volumetric arm regression');

  source = replaceOnce(source,
`    assert.equal(mesh.surfaceDiagnostics.implicitGrid.legBlend, 'left-right-depth-stagger-and-extended-hip-taper');`,
`    assert.equal(mesh.surfaceDiagnostics.implicitGrid.legBlend, 'measured-side-depth-with-left-right-stagger-and-extended-hip-taper');`,
    'leg-depth surface identity regression');
  source = replaceOnce(source,
`    assert.equal(mesh.surfaceDiagnostics.implicitGrid.armBlend, 'side-silhouette-depth-and-extended-shoulder-taper');`,
`    assert.equal(mesh.surfaceDiagnostics.implicitGrid.armBlend, 'measured-side-depth-volume-and-extended-shoulder-taper');`,
    'arm-depth surface identity regression');
  source = replaceOnce(source,
`    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.armDepthSamples >= 8, 'side-image depth measurements must reach generated geometry');`,
`    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.armDepthSamples >= 8, 'side-image depth measurements must reach generated geometry');
    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.legDepthSamples >= 8,
      'measured leg depth must reach the generated lower-limb geometry');`,
    'generated leg-depth integration assertion');
  source = replaceOnce(source,
`      armDepthSamples: contourTracks.supportedArmDepthSamples,`,
`      armDepthSamples: contourTracks.supportedArmDepthSamples,
      legDepthSamples: contourTracks.supportedLegDepthSamples,`,
    'template test result leg-depth metric');
  write(file, source);
}

function patchViewerDiagnostics() {
  const file = 'src/ui/app.js';
  let source = read(file);
  source = replaceOnce(source,
`        + (mesh.templateFit.profileSamples || 0) + ' height rows. Inspect front, diagonal, side, and rear views. '`,
`        + (mesh.templateFit.profileSamples || 0) + ' height rows · limb depth arms '
        + (mesh.templateFit.contourDiagnostics?.supportedArmDepthSamples || 0) + ' / legs '
        + (mesh.templateFit.contourDiagnostics?.supportedLegDepthSamples || 0) + '. Inspect front, diagonal, side, and rear views. '`,
    'template reconstruction status limb-depth summary');
  write(file, source);

  const qualityFile = 'scripts/apply-template-quality.mjs';
  let quality = read(qualityFile);
  quality = replaceOnce(quality,
`        + ' · connected side-depth rows ' + depthFit + ' · '`,
`        + ' · limb depth rows arms ' + depthFit + ' / legs '
        + (contours.supportedLegDepthSamples || 0) + ' · '`,
    'template quality panel side-depth summary');
  write(qualityFile, quality);
}

function patchReleasePreflightTests() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const anchor = `    assert.ok(surfaceRefinementTests.includes('next unsupported ring must remain exactly anchored'),
      'mesh graph fitting must not propagate beyond one edge-connected neighbor ring');`;
  const after = `${anchor}
    const templateFitting = fs.readFileSync(path.join(temporaryRoot, 'src/core/template-fitting.js'), 'utf8');
    const templateTests = fs.readFileSync(path.join(temporaryRoot, 'tests/template-fitting.test.js'), 'utf8');
    assert.ok(templateFitting.includes("const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount)"),
      'release preparation must preserve the independent measured lower-limb depth track');
    assert.ok(templateFitting.includes('supportedLegDepthSamples'),
      'release preparation must preserve lower-limb depth diagnostics');
    assert.ok(templateTests.includes('side-supported lower limbs must use measured depth'),
      'the limb-depth patch must retain its volumetric side-profile regression');
    assert.ok(templateTests.includes('connected sleeve/torso masks must still produce a rounded arm-depth envelope'),
      'connected side masks must retain volumetric sleeve coverage');
    assert.ok(firstPrepare.includes('side-view limb volume fitting applied')
      || secondPrepare.includes('side-view limb volume fitting applied'),
    'release preparation must invoke the v0.7.8 limb-depth patcher');`;
  source = replaceOnce(source, anchor, after, 'release preflight limb-depth assertions');
  source = replaceOnce(source,
`      preservedMeshGraphRegularization: true,
      releaseLabelsSynchronized: true`,
`      preservedMeshGraphRegularization: true,
      preservedTemplateLimbDepth: true,
      releaseLabelsSynchronized: true`,
    'release preflight result summary');
  write(file, source);
}

function updateReleaseLabels() {
  const packageFile = 'package.json';
  const info = JSON.parse(read(packageFile));
  info.version = TARGET;
  write(packageFile, `${JSON.stringify(info, null, 2)}\n`);

  const walk = (directory) => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
        write(relative, read(relative).replace(/(\.js\?v=)\d+\.\d+\.\d+/g, `$1${TARGET}`));
      }
    }
  };
  walk('src');

  let html = read('index.html');
  html = html.replace(/((?:href="styles\.css\?v=|src="src\/ui\/app\.js\?v=))\d+\.\d+\.\d+/g, `$1${TARGET}`);
  html = html.replace(/(BROWSER PREVIEW · v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  write('index.html', html);
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file).replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  const heading = '### v0.7.7 asymmetric side-profile body fitting';
  const section = `### v0.7.8 measured volumetric arm and leg depth

The v0.7.7 capture still showed narrow, sheet-like sleeves and lower limbs. Their front/back widths were contour-fitted, but the side silhouette supplied only a very small arm radius and the legs used a fixed fraction of the central body depth. v0.7.8 fits independent arm and leg depth tracks from genuine Right (90°) and Left (270°) silhouettes. The side-camera screen directions are used only to measure a shared unsigned radius; they never assign anatomical left/right identity. The arm depth remains partially embedded at the shoulder, while the legs retain their existing mirrored near/far stagger.

The measured radii are bounded by target height and use conservative priors where side rows are missing. This changes the opt-in template proxy geometry only; the directional visual-hull default, mobile grid dimensions, smooth-union topology, and fallback behavior remain unchanged. Synthetic checks cover both side directions, connected sleeve/torso masks, measured lower-limb depth, and a watertight integrated output. The maintained character still needs a new multi-angle visual review.
`;
  if (!source.includes('### v0.7.8 measured volumetric arm and leg depth')) {
    source = replaceOnce(source, heading, `${section}\n${heading}`, 'README v0.7.7 insertion point');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file).replace(/(\*\*Current application baseline:\*\* `v)\d+\.\d+\.\d+(`)/, `$1${TARGET}$2`);
  const heading = '## Implemented — v0.7.7 asymmetric side-profile body fitting (synthetic regression passed; maintained-character visual review pending)';
  const section = `## In progress — v0.7.8 measured volumetric arm and leg depth (regressions added; full audit and maintained-character visual review pending)

- [x] Replace the very small side-derived sleeve radius with a bounded, height-normalized arm-depth track from genuine 90° / 270° silhouettes.
- [x] Fit a separate lower-limb depth track rather than using only a fixed fraction of the central body depth.
- [x] Keep side-view depth unsigned and shared; front/back images remain the only source of bilateral limb identity.
- [x] Keep sleeve volumes embedded at the shoulder and preserve the existing left/right leg stagger and smooth-union topology.
- [x] Report arm and leg side-depth support separately and test continuous sleeve/torso masks.
- [ ] Review arm thickness, wrist/hand transitions, thigh/calf proportions, and side silhouette in a fresh maintained-character export.
- [ ] Continue toward a verified deformable humanoid base mesh, semantic part-aware fitting, and a multi-view UV texture atlas.

`;
  if (!source.includes('## Implemented — v0.7.8 measured volumetric arm and leg depth')) {
    source = replaceOnce(source, heading, `${section}${heading}`, 'ROADMAP v0.7.7 insertion point');
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file).replace(/(> \*\*Application baseline:\*\* v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  source = source.replace('The v0.7.5 Template-guided components selector remains opt-in;', 'The v0.7.8 Template-guided components selector remains opt-in;');
  const invariant = '- For template appendages, fit separate bounded side-depth radii for arms and legs from genuine 90° / 270° silhouettes. Side views constrain unsigned depth magnitude only; front/back views retain bilateral left/right identity. Keep the arm radius partially embedded at the shoulder, preserve the mirrored leg stagger, interpolate unsupported rows only, and retain bounded priors where side evidence is absent.';
  if (!source.includes(invariant)) {
    source = replaceOnce(source,
      '- For template arms, front/back photos determine canonical left/right X tracks. Genuine 90°/270° side photos constrain only a bounded, unsigned silhouette half-depth; include the complete side foreground row when the sleeve touches the torso, and never require a detached side run. Do not infer anatomical left/right arms or front/back side sign from a profile image.',
      '- For template arms, front/back photos determine canonical left/right X tracks. Genuine 90°/270° side photos constrain only a bounded, unsigned silhouette half-depth; include the complete side foreground row when the sleeve touches the torso, and never require a detached side run. Do not infer anatomical left/right arms or front/back side sign from a profile image.\n' + invariant,
      'template limb-depth architecture invariant');
  }
  source = source.replace('The v0.7.5 proxy has no licensed base mesh,', 'The v0.7.8 proxy has no licensed base mesh,');
  source = source.replace('Maintain the stable visual-hull fallback until maintained-character comparison verifies connected-side depth, shoulder placement, face envelope, and topology.', 'Maintain the stable visual-hull fallback until maintained-character comparison verifies side-depth appendages, shoulder placement, face envelope, and topology.');
  source = source.replace('- None in v0.7.7.', '- None in v0.7.8.');
  write(file, source);
}

function updatePipelineDocs() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file).replace(/(# Unflatten reconstruction pipeline — )0\.7\.7/, `$1${TARGET}`);
  const heading = '## v0.7.7: asymmetric side-profile body fitting';
  const section = `## v0.7.8: measured volumetric arm and leg depth

The v0.7.7 maintained-character screenshot still showed narrow sleeves and lower limbs. The front/back contour tracks supplied lateral radii, but side-derived arm depth used only 16% of the complete silhouette half-depth and was commonly clamped to its minimum. Lower limbs used a fixed 27% of the core depth radius, so the side photos did not independently shape their cross-sections. v0.7.8 raises the bounded measured sleeve-depth contribution and builds a separate lower-limb depth track from the genuine 90° / 270° rows. Both opposed camera directions are converted into unsigned depth magnitude before combination. A side image never assigns a named left/right limb.

For each sampled height, the fitter takes the robust median of a three-row band and the complete side foreground envelope, then converts pixel extent into target-height units. Arm and leg multipliers and maximum radii are independent; arm centres remain a small positive anterior offset so the sleeves intersect the shoulder/body, while legs preserve their existing opposite depth stagger. Missing side evidence falls back to the existing bounded body-depth prior. The field remains one smooth-union SDF on the same mobile/desktop grid, with the same marching-tetrahedra extraction and topology checks.

This is a controlled volumetric thickness correction, not semantic arm separation, joint articulation, hidden-anatomy recovery, or a rig. Connected side masks remain valid evidence but cannot distinguish a sleeve from an overlapping torso. Synthetic tests cover both side camera labels, arm/leg support, connected masks, bounded radii, and closed integrated geometry; the maintained output still needs visual review.

`;
  if (!source.includes('## v0.7.8: measured volumetric arm and leg depth')) {
    source = replaceOnce(source, heading, `${section}${heading}`, 'pipeline v0.7.7 insertion point');
  }
  write(file, source);
}

if (!superseded) {
  patchTemplateFitting();
  patchTemplateTests();
  patchViewerDiagnostics();
  patchReleasePreflightTests();
  updateReleaseLabels();
  updateReadme();
  updateRoadmap();
  updateHandoff();
  updatePipelineDocs();
  console.log('✓ v0.7.8 applied bounded measured arm/leg side-depth tracks, UI diagnostics, regressions, documentation, and release labels.');
}
