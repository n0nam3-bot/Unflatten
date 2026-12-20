import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const VERSION = JSON.parse(read('package.json')).version;

function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Could not uniquely locate ${label} during v0.8.7 migration.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateFitting() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const importLine = "import { assignContinuousRunTrack } from './part-track-assignment.js';";
  if (!source.includes(importLine)) {
    source = replaceOnce(source,
      "import { estimateSilhouetteCenterX } from './turntable-coordinates.js';",
      "import { estimateSilhouetteCenterX } from './turntable-coordinates.js';\n" + importLine,
      'template-fitting module import');
  }

  if (!source.includes('collectDetachedRunCandidates') || !source.includes('continuity-regularized-dynamic-programming')) {
    const start = source.indexOf('function chooseDetachedRun(');
    const end = source.indexOf('/**\n * Fit bounded appendage depth radii', start);
    if (start < 0 || end < 0 || source.indexOf('function chooseDetachedRun(', start + 1) >= 0) {
      throw new Error('Could not uniquely locate the legacy detached-run selection block.');
    }
    const replacement = String.raw`function collectDetachedRunCandidates(view, centerX, t, screenSide, maxGapFraction) {
  const { bounds } = view;
  const bodyY = bounds.minY + clamp(t, 0, 1) * Math.max(1, bounds.height - 1);
  const band = Math.max(1, Math.round(bounds.height * 0.004));
  const rawCandidates = [];
  for (const y of [bodyY - band, bodyY, bodyY + band]) {
    const runs = scanRuns(view, y);
    if (!runs.length) continue;
    const central = runs.find((run) => run.left <= centerX && run.right >= centerX)
      || [...runs].sort((a, b) => Math.abs(a.center - centerX) - Math.abs(b.center - centerX))[0];
    const sideRuns = runs.filter((run) => screenSide < 0
      ? run.right < centerX : run.left > centerX);
    for (const run of sideRuns) {
      const gap = screenSide < 0
        ? central.left - run.right - 1 : run.left - central.right - 1;
      const offset = Math.abs(run.center - centerX);
      if (gap < 1 || gap > bounds.height * maxGapFraction) continue;
      if (offset > bounds.height * 0.30 || run.half < Math.max(1, bounds.height * 0.0025)) continue;
      rawCandidates.push({ center: run.center, half: run.half, gap });
    }
  }

  // The same physical run is usually encountered in all three sampled rows.
  // Merge those observations, but retain separate nearby runs as alternatives.
  rawCandidates.sort((a, b) => a.center - b.center);
  const groups = [];
  for (const candidate of rawCandidates) {
    const group = groups.find((item) => Math.abs(
      median(item.map((entry) => entry.center)) - candidate.center
    ) <= Math.max(1.5, bounds.height * 0.003));
    if (group) group.push(candidate);
    else groups.push([candidate]);
  }
  return groups.map((group) => ({
    center: median(group.map((item) => item.center)),
    half: median(group.map((item) => item.half)),
    gap: median(group.map((item) => item.gap))
  }));
}

function buildSideTrack(views, part, worldSide, targetHeight, sampleCount) {
  const start = part === 'arm' ? 0.29 : 0.585;
  const end = part === 'arm' ? 0.605 : 0.99;
  const centerValues = Array(sampleCount).fill(null);
  const radiusValues = Array(sampleCount).fill(null);
  const observations = Array(sampleCount).fill(0);
  let candidateObservationCount = 0;
  let ambiguousSampleCount = 0;

  for (const view of views) {
    const angle = ((view.angleDegrees % 360) + 360) % 360;
    const nearestCardinal = Math.min(
      Math.abs(angle), Math.abs(angle - 180), Math.abs(angle - 360)
    );
    if (nearestCardinal > 2) continue;
    const orientation = Math.cos(angle * Math.PI / 180) >= 0 ? 1 : -1;
    const screenSide = worldSide * orientation;
    const centerX = view.templateCenterX;
    const scale = targetHeight / Math.max(1, view.bounds.height);
    const candidateRows = [];
    for (let index = 0; index < sampleCount; index += 1) {
      const t = start + (end - start) * index / (sampleCount - 1);
      const candidates = collectDetachedRunCandidates(
        view, centerX, t, screenSide, part === 'arm' ? 0.105 : 0.13
      );
      candidateRows.push(candidates);
      candidateObservationCount += candidates.length;
      if (candidates.length > 1) ambiguousSampleCount += 1;
    }

    const expectedOffset = targetHeight * (part === 'arm' ? 0.17 : 0.075);
    const expectedHalf = targetHeight * (part === 'arm' ? 0.025 : 0.032);
    const selectedRuns = assignContinuousRunTrack(candidateRows, {
      imageHeight: view.bounds.height,
      expectedCenterX: centerX + screenSide * expectedOffset / scale,
      expectedHalf: expectedHalf / scale,
      maximumCandidates: 8
    });
    for (let index = 0; index < sampleCount; index += 1) {
      const run = selectedRuns[index];
      if (!run) continue;
      const center = (run.center - centerX) * scale * orientation;
      const radius = run.half * scale;
      centerValues[index] = Number.isFinite(centerValues[index])
        ? median([centerValues[index], center]) : center;
      radiusValues[index] = Number.isFinite(radiusValues[index])
        ? median([radiusValues[index], radius]) : radius;
      observations[index] += 1;
    }
  }

  const supportedSamples = observations.filter((count) => count > 0).length;
  const defaultCenter = worldSide * (part === 'arm' ? targetHeight * 0.17 : targetHeight * 0.075);
  const defaultRadius = part === 'arm' ? targetHeight * 0.025 : targetHeight * 0.032;
  const centers = interpolateSeries(centerValues, defaultCenter);
  const radii = interpolateSeries(radiusValues, defaultRadius).map((value) =>
    clamp(value, part === 'arm' ? 0.012 : 0.014, part === 'arm' ? 0.082 : 0.095)
  );
  return {
    part,
    side: worldSide < 0 ? 'left' : 'right',
    start,
    end,
    supportedSamples,
    observations: observations.reduce((sum, value) => sum + value, 0),
    candidateObservationCount,
    ambiguousSampleCount,
    assignmentMethod: 'continuity-regularized-dynamic-programming',
    points: centers.map((centerX, index) => ({
      t: start + (end - start) * index / (sampleCount - 1),
      centerX,
      radiusX: radii[index],
      observations: observations[index]
    }))
  };
}

`;
    source = source.slice(0, start) + replacement + source.slice(end);
  }

  if (!source.includes("trackAssignmentMethod: 'continuity-regularized-dynamic-programming'")) {
    source = replaceOnce(source,
      '    supportedLegDepthSamples: legDepth.supportedSamples,\n',
      "    supportedLegDepthSamples: legDepth.supportedSamples,\n    trackAssignmentMethod: 'continuity-regularized-dynamic-programming',\n",
      'contour-track diagnostics');
  }
  if (!source.includes("assignmentMethod: 'continuity-regularized-dynamic-programming'")) {
    throw new Error('The v0.8.7 contour-track assignment method was not installed.');
  }
  if (!source.includes('trackAssignmentMethod: tracks.trackAssignmentMethod')) {
    source = replaceOnce(source,
      '      contourDiagnostics: {\n        genuineCardinalViews: tracks.genuineCardinalViews,',
      '      contourDiagnostics: {\n        trackAssignmentMethod: tracks.trackAssignmentMethod,\n        genuineCardinalViews: tracks.genuineCardinalViews,',
      'exported contour diagnostics');
  }
  write(file, source);
}

function patchTemplateTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  const importLine = "import { assignContinuousRunTrack } from '../src/core/part-track-assignment.js';";
  if (!source.includes(importLine)) {
    const anchor = "import { fitTemplateProfiles, fitContourComponentTracks, sampleTemplateViewColor, repairSmallBoundaryLoops, reconstructTemplateGuidedMesh, normalizeTemplateShapeAdjustments } from '../src/core/template-fitting.js';";
    source = replaceOnce(source, anchor, anchor + '\n' + importLine, 'template-fitting test import');
  }
  const testAnchor = '  const normalizedFitAdjustments = normalizeTemplateShapeAdjustments({ headWidth: 99, legGap: -99, handSize: 12, unknownKey: 20 });';
  if (!source.includes('continuous part tracking must resist a nearer but discontinuous run')) {
    const assertions = String.raw`  const ambiguousRows = Array.from({ length: 16 }, (_, index) => {
    const trueRun = { center: 43 + index * 0.55, half: 4, gap: 2, label: 'arm' };
    const distractor = { center: 49 + (index % 2) * 0.3, half: 2, gap: 1, label: 'noise' };
    return index >= 4 && index <= 11 ? [trueRun, distractor] : [trueRun];
  });
  ambiguousRows[8] = [];
  const continuousRuns = assignContinuousRunTrack(ambiguousRows, {
    imageHeight: 100, expectedCenterX: 49, expectedHalf: 4
  });
  assert.ok(Math.abs(ambiguousRows[4][1].center - 49) < Math.abs(ambiguousRows[4][0].center - 49),
    'the distractor must be locally closer to the expected band so the test exercises global continuity');
  assert.equal(continuousRuns.length, ambiguousRows.length);
  assert.ok(continuousRuns.slice(0, 8).every((run) => run?.label === 'arm'),
    'continuous part tracking must resist a nearer but discontinuous run');
  assert.equal(continuousRuns[8], null,
    'continuous part tracking must preserve a genuinely missing row instead of inventing a measurement');
  assert.ok(continuousRuns.slice(9).every((run) => run?.label === 'arm'),
    'continuous part tracking must resume the same run after a short mask gap');

`;
    source = replaceOnce(source, testAnchor, assertions + testAnchor, 'continuous-run regression insertion point');
  }
  const tracksAnchor = '  const contourTracks = fitContourComponentTracks(fourCardinalViews, { targetHeight: 1.8 });';
  if (!source.includes("trackAssignmentMethod === 'continuity-regularized-dynamic-programming'")) {
    source = replaceOnce(source, tracksAnchor,
      tracksAnchor + "\n  assert.equal(contourTracks.trackAssignmentMethod, 'continuity-regularized-dynamic-programming',\n    'front/back appendage tracks must report their continuity-constrained run assignment');",
      'contour-track integration regression');
  }
  write(file, source);
}

function patchDocumentation() {
  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace(
    /^> \*\*Application baseline:\*\* v\d+\.\d+\.\d+ · \*\*Current development path:\*\*[^\n]*$/m,
    '> **Application baseline:** v0.8.7 · **Current development path:** Template-guided unified surface with local Fit Studio, inverse-mapped photo coordinates, guarded multi-view UV projection, and continuity-regularized front/back limb contour tracks. The v0.6.3 constrained yaw-only camera-angle refinement remains active where identifiable. The older blocky visual-hull is only a coarse optional fallback and is not the target output.'
  );
  const handoffInvariant = '- v0.8.7 front/back limb contour fitting gathers all plausible detached runs at each height and assigns one height-continuous path with bounded center, thickness, and torso-gap changes. This reduces run switching when nearby foreground fragments compete; it is geometric trajectory regularization, not semantic body-part recognition. Side views still constrain unsigned depth only.';
  if (!handoff.includes(handoffInvariant)) {
    const anchor = '- v0.8.6 Fit Studio deformations must retain two coordinate streams:';
    const at = handoff.indexOf(anchor);
    if (at < 0) throw new Error('Could not locate the v0.8.6 Handoff invariant for v0.8.7 insertion.');
    const lineEnd = handoff.indexOf('\n', at);
    handoff = handoff.slice(0, lineEnd + 1) + handoffInvariant + '\n' + handoff.slice(lineEnd + 1);
  }
  if (!handoff.includes('src/core/part-track-assignment.js')) {
    handoff = replaceOnce(handoff,
      '- `src/core/template-fitting.js` — opt-in height profiles, shared mid-body view registration, connected silhouette/depth contours, compact face core, foreground- and depth-guarded per-triangle UV atlas projection, and smooth-union surface extraction.\n',
      '- `src/core/template-fitting.js` — opt-in height profiles, shared mid-body view registration, continuity-regularized limb contours, connected silhouette/depth measurements, compact face core, guarded UV atlas projection, and smooth-union surface extraction.\n- `src/core/part-track-assignment.js` — dynamic-programming assignment of competing foreground runs to continuous limb tracks.\n',
      'Handoff repository map');
  }
  handoff = handoff.replace(/None in v0\.8\.6\./, 'None in v0.8.7.');
  write(handoffFile, handoff);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace('**Current application baseline:** `v0.8.6`', '**Current application baseline:** `v0.8.7`');
  const section = `## Implemented — v0.8.7 continuity-regularized limb contour assignment (synthetic regression added; maintained-character review pending)

- [x] Retain all plausible detached front/back silhouette runs at each sampled height instead of greedily taking the nearest run independently.
- [x] Assign each arm and leg contour through a bounded dynamic-programming path that penalizes abrupt center, thickness, and torso-gap changes.
- [x] Allow missing mask rows without forcing a switch to an unrelated foreground fragment; interpolate only after the selected observations are collected.
- [x] Keep front/back views as the only source of bilateral limb identity; side views continue to constrain unsigned depth only.
- [x] Add regressions for competing nearby runs, a short missing-row gap, and integration into the template contour fitter.
- [ ] Re-export the maintained character and inspect arm/sleeve paths, wrists, hands, legs, and skirt transitions from front, back, and diagonal views. Synthetic tracking tests do not prove the selected runs correspond to anatomy in every illustration.

`;
  if (!roadmap.includes('## Implemented — v0.8.7 continuity-regularized limb contour assignment')) {
    const marker = '## Implemented — v0.8.6 photo-space-preserving Fit Studio deformation';
    roadmap = replaceOnce(roadmap, marker, section + marker, 'v0.8.6 roadmap insertion point');
  }
  write(roadmapFile, roadmap);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile);
  pipeline = pipeline.replace('# Unflatten reconstruction pipeline — 0.8.6', '# Unflatten reconstruction pipeline — 0.8.7');
  const pipelineSection = `## v0.8.7: continuity-regularized part contour assignment

Front/back limb measurements can contain multiple detached foreground runs at the same height. Selecting the nearest run independently at every row can switch between a sleeve, hand, stray hair, or another nearby fragment. v0.8.7 keeps the plausible candidates and uses a bounded dynamic-programming path to favor a consistent centerline, thickness, and gap from the central torso run. Short missing rows remain missing and are interpolated only after path selection. The method improves geometric track consistency but does not label pixels semantically or guarantee anatomical identity. Genuine side views still contribute unsigned depth magnitude only; they do not determine named near/far limbs. The unified SDF, Fit Studio inverse photo coordinates, foreground masks, multi-view UV visibility checks, mobile grid limits, and zero-API browser processing remain unchanged.

`;
  if (!pipeline.includes('## v0.8.7: continuity-regularized part contour assignment')) {
    const marker = '## ZIP upload and audit persistence semantics';
    pipeline = replaceOnce(pipeline, marker, pipelineSection + marker, 'pipeline ZIP semantics insertion point');
  }
  write(pipelineFile, pipeline);
}

if (VERSION === '0.8.7') {
  patchTemplateFitting();
  patchTemplateTests();
  patchDocumentation();
  console.log('✓ v0.8.7 continuity-regularized limb contour assignment applied.');
} else {
  console.log(`✓ Skipped v0.8.7 part-track migration (repository version ${VERSION}).`);
}
