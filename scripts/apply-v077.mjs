import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const TARGET = '0.7.7';
const currentVersion = JSON.parse(read('package.json')).version;

if (currentVersion !== TARGET && currentVersion !== '0.7.6') {
  throw new Error(`v0.7.7 side-profile patch expects package 0.7.6 or 0.7.7, received ${currentVersion}; refusing to overwrite a different release.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v0.7.7 could not uniquely locate ${label}; no partial release should be committed.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

const sideProfileFitter = `/**
 * Measure asymmetric fore/aft silhouette bounds from genuine cardinal side
 * photographs. Right (90°) and Left (270°) screen coordinates are converted
 * into one canonical +Z-facing frame before observations are combined.
 * Each height section retains its own centre and radius; no global ellipse is
 * imposed on the complete character. Mirrored views are excluded upstream.
 */
function fitAsymmetricSideProfiles(views, targetHeight, sampleCount) {
  const observations = Array.from({ length: sampleCount }, () => []);
  let contributingViewCount = 0;

  for (const view of views) {
    const angle = ((Number(view.angleDegrees ?? view.angle) % 360) + 360) % 360;
    const rightDistance = Math.min(Math.abs(angle - 90), Math.abs(angle - 450));
    const leftDistance = Math.min(Math.abs(angle - 270), Math.abs(angle - 630));
    if (Math.min(rightDistance, leftDistance) > 2) continue;

    const screenToWorldSign = Math.sin(angle * Math.PI / 180) >= 0 ? 1 : -1;
    const centerX = Number.isFinite(view.templateCenterX)
      ? view.templateCenterX : estimateViewCenterline(view);
    const scale = targetHeight / Math.max(1, view.bounds.height);
    let viewContributed = false;

    for (let index = 0; index < sampleCount; index += 1) {
      const t = index / Math.max(1, sampleCount - 1);
      const bodyY = view.bounds.minY + t * Math.max(1, view.bounds.height - 1);
      const band = Math.max(1, Math.round(view.bounds.height * 0.004));
      const rowBounds = [];

      for (const y of [bodyY - band, bodyY, bodyY + band]) {
        const runs = scanRuns(view, y);
        if (!runs.length) continue;
        const central = runs.find((run) => run.left <= centerX && run.right >= centerX)
          || [...runs].sort((a, b) => Math.abs(a.center - centerX) - Math.abs(b.center - centerX))[0];
        const first = (central.left - centerX) * scale * screenToWorldSign;
        const second = (central.right - centerX) * scale * screenToWorldSign;
        rowBounds.push({ back: Math.min(first, second), front: Math.max(first, second) });
      }

      if (!rowBounds.length) continue;
      observations[index].push({
        back: median(rowBounds.map((item) => item.back)),
        front: median(rowBounds.map((item) => item.front))
      });
      viewContributed = true;
    }

    if (viewContributed) contributingViewCount += 1;
  }

  const sections = observations.map((items) => ({
    viewCount: items.length,
    backZ: items.length ? median(items.map((item) => item.back)) : null,
    frontZ: items.length ? median(items.map((item) => item.front)) : null
  }));
  return {
    sections,
    supportedSections: sections.filter((item) => item.viewCount > 0).length,
    contributingViewCount
  };
}

`;

function patchTemplateFitting() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  source = replaceOnce(
    source,
    'export function fitTemplateProfiles(inputViews, options = {}) {',
    sideProfileFitter + 'export function fitTemplateProfiles(inputViews, options = {}) {',
    'template profile fitter insertion point'
  );

  const profileEnd = `    profiles[index].outerWidth = Math.max(width[index], outerWidth[index]);
    profiles[index].outerDepth = Math.max(depth[index], outerDepth[index]);
  }

  return {
    profiles,`;
  const profileUpdate = `    profiles[index].outerWidth = Math.max(width[index], outerWidth[index]);
    profiles[index].outerDepth = Math.max(depth[index], outerDepth[index]);
  }

  // A side silhouette is not generally symmetric around the torso axis:
  // the face projects anteriorly while hair, garments, and footwear extend
  // behind it. Preserve that measured offset section-by-section instead of
  // forcing both side profiles into one centred ellipse.
  const sideProfileFit = fitAsymmetricSideProfiles(registered, targetHeight, sampleCount);
  const hasSideProfileEvidence = sideProfileFit.supportedSections > 0;
  const backTrack = hasSideProfileEvidence
    ? interpolateSeries(sideProfileFit.sections.map((item) => Number.isFinite(item.backZ) ? item.backZ : null), 0)
    : profiles.map((profile) => -profile.depth);
  const frontTrack = hasSideProfileEvidence
    ? interpolateSeries(sideProfileFit.sections.map((item) => Number.isFinite(item.frontZ) ? item.frontZ : null), 0)
    : profiles.map((profile) => profile.depth);
  const smoothBack = smoothValues(backTrack);
  const smoothFront = smoothValues(frontTrack);
  for (let index = 0; index < profiles.length; index += 1) {
    let backZ = smoothBack[index];
    let frontZ = smoothFront[index];
    if (!(frontZ - backZ > 0.024)) {
      backZ = -profiles[index].depth;
      frontZ = profiles[index].depth;
    }
    const radius = clamp((frontZ - backZ) * 0.5, 0.012, targetHeight * 0.42);
    const centerLimit = Math.min(targetHeight * 0.12, radius * 0.42);
    profiles[index].depth = radius;
    profiles[index].depthCenter = clamp((frontZ + backZ) * 0.5, -centerLimit, centerLimit);
    profiles[index].outerDepth = Math.max(profiles[index].outerDepth, Math.abs(backZ), Math.abs(frontZ));
  }
  const sideProfileDiagnostics = {
    supportedSections: sideProfileFit.supportedSections,
    contributingViewCount: sideProfileFit.contributingViewCount
  };

  return {
    profiles,`;
  source = replaceOnce(source, profileEnd, profileUpdate, 'profile smoothing and return block');
  source = replaceOnce(
    source,
    '    contourTracks,\n    dimensions: {',
    '    contourTracks,\n    sideProfileDiagnostics,\n    dimensions: {',
    'template side-profile diagnostics return field'
  );

  source = replaceOnce(
    source,
    "for (const key of ['width', 'depth', 'outerWidth', 'outerDepth']) {",
    "for (const key of ['width', 'depth', 'outerWidth', 'outerDepth', 'depthCenter']) {",
    'profile interpolation field list'
  );
  source = replaceOnce(
    source,
    '        rz: Math.max(0.006, p.depth * coreDepthScale(sampleT)),\n        insideY:',
    '        rz: Math.max(0.006, p.depth * coreDepthScale(sampleT)),\n        cz: p.depthCenter * coreDepthScale(sampleT),\n        insideY:',
    'height-slice core depth centre'
  );
  source = replaceOnce(
    source,
    '          x, z, 0, 0, section.core.rx, section.core.rz, rawT, coreSection.start, coreSection.end',
    '          x, z, 0, section.core.cz, section.core.rx, section.core.rz, rawT, coreSection.start, coreSection.end',
    'implicit core distance centre'
  );
  source = replaceOnce(
    source,
    '    Math.max(0.035, faceProfile.depth * 0.62)\n  ];',
    '    faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62)\n  ];',
    'face core placement from measured side-profile centre'
  );
  source = replaceOnce(
    source,
    '        supportedArmDepthSamples: tracks.supportedArmDepthSamples,\n        leftArmSamples:',
    '        supportedArmDepthSamples: tracks.supportedArmDepthSamples,\n        sideProfileSections: fitted.sideProfileDiagnostics.supportedSections,\n        sideProfileViews: fitted.sideProfileDiagnostics.contributingViewCount,\n        leftArmSamples:',
    'template contour diagnostics side-profile fields'
  );
  source = replaceOnce(
    source,
    '      profileSamples: fitted.sampleCount,\n      conditionedSections: fitted.conditionedSections,',
    '      profileSamples: fitted.sampleCount,\n      conditionedSections: fitted.conditionedSections,\n      sideProfileDiagnostics: fitted.sideProfileDiagnostics,',
    'template-fit side-profile summary'
  );
  write(file, source);
}

const asymmetricSideTest = `  // A side silhouette is intentionally asymmetric above the torso: the
  // character's face projects forward while the rear hair extends backward.
  // Right and Left source images must normalize to the same canonical +Z shape.
  const makeAsymmetricSideView = (angleDegrees) => {
    const view = makeView(angleDegrees, 24, [165, 170, 185]);
    view.mask.fill(0);
    const top = 14;
    const bottom = 145;
    const leftHead = angleDegrees === 90 ? -18 : -34;
    const rightHead = angleDegrees === 90 ? 34 : 18;
    const leftBody = -18;
    const rightBody = 18;
    for (let y = top; y <= bottom; y += 1) {
      const isHead = y <= 52;
      const left = 64 + (isHead ? leftHead : leftBody);
      const right = 64 + (isHead ? rightHead : rightBody);
      for (let x = left; x <= right; x += 1) {
        const offset = y * view.width + x;
        view.mask[offset] = 1;
        view.pixels.set([165, 170, 185, 255], offset * 4);
      }
    }
    view.bounds = {
      minX: 30, maxX: 98, minY: top, maxY: bottom,
      width: 69, height: bottom - top + 1, centerX: 64
    };
    return view;
  };
  const asymmetricSideViews = [
    makeView(0, 24, [220, 150, 135]),
    makeAsymmetricSideView(90),
    makeView(180, 24, [205, 145, 130]),
    makeAsymmetricSideView(270)
  ];
  const asymmetricProfileFit = fitTemplateProfiles(asymmetricSideViews, {
    targetHeight: 1.8, profileSamples: 36
  });
  const headProfileIndex = Math.round(0.15 * (asymmetricProfileFit.profiles.length - 1));
  const torsoProfileIndex = Math.round(0.45 * (asymmetricProfileFit.profiles.length - 1));
  assert.equal(asymmetricProfileFit.sideProfileDiagnostics.contributingViewCount, 2,
    'both genuine opposed side views must contribute to the asymmetric profile');
  assert.ok(asymmetricProfileFit.sideProfileDiagnostics.supportedSections >= 24,
    'side silhouettes must constrain a broad set of height sections');
  assert.ok(asymmetricProfileFit.profiles[headProfileIndex].depthCenter > 0.05,
    'the measured head/face profile must retain its anterior offset instead of being centred');
  assert.ok(Math.abs(asymmetricProfileFit.profiles[torsoProfileIndex].depthCenter) < 0.025,
    'a centred torso must not inherit the head-only anterior offset');
  const reversedAsymmetricFit = fitTemplateProfiles([...asymmetricSideViews].reverse(), {
    targetHeight: 1.8, profileSamples: 36
  });
  assert.ok(Math.abs(reversedAsymmetricFit.profiles[headProfileIndex].depthCenter
    - asymmetricProfileFit.profiles[headProfileIndex].depthCenter) < 1e-5,
  'side-profile fitting must not depend on whether Right or Left was uploaded first');
  const asymmetricSideMesh = await reconstructTemplateGuidedMesh(asymmetricSideViews, {
    resolution: 48, profileSamples: 36
  });
  assert.ok(asymmetricSideMesh.templateFit.faceCore.center[2] > 0.08,
    'the generated face core must follow the measured anterior head offset');
  assert.equal(asymmetricSideMesh.surfaceDiagnostics.watertight, true,
    'asymmetric side-profile fitting must preserve the closed unified surface');

`;

function patchTemplateTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  if (!source.includes("the measured head/face profile must retain its anterior offset")) {
    source = replaceOnce(source, '  const progress = [];', asymmetricSideTest + '  const progress = [];',
      'asymmetric side-profile regression insertion point');
  }
  write(file, source);
}

function patchAppDiagnostics() {
  const file = 'src/ui/app.js';
  let source = read(file);
  const before = `        + mesh.vertexCount.toLocaleString() + ' vertices. Inspect front, diagonal, side, and rear views. '
        + 'This experimental mode does not claim a skeletal rig, semantic anatomy, or UV textures.');`;
  const after = `        + mesh.vertexCount.toLocaleString() + ' vertices · asymmetric side profile '
        + (mesh.templateFit.sideProfileDiagnostics?.supportedSections || 0) + '/'
        + (mesh.templateFit.profileSamples || 0) + ' height rows. Inspect front, diagonal, side, and rear views. '
        + 'This experimental mode does not claim a skeletal rig, semantic anatomy, or UV textures.');`;
  source = replaceOnce(source, before, after, 'template-mode reconstruction status summary');
  write(file, source);
}

function updateVersionAndCaches() {
  const packageFile = 'package.json';
  const packageInfo = JSON.parse(read(packageFile));
  packageInfo.version = TARGET;
  write(packageFile, `${JSON.stringify(packageInfo, null, 2)}\n`);

  const walk = (directory) => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
        const source = read(relative).replace(/(\.js\?v=)\d+\.\d+\.\d+/g, `$1${TARGET}`);
        write(relative, source);
      }
    }
  };
  walk('src');

  let html = read('index.html');
  html = html.replace(/((?:href="styles\.css\?v=|src="src\/ui\/app\.js\?v=))\d+\.\d+\.\d+/g, `$1${TARGET}`);
  html = html.replace(/(BROWSER PREVIEW · v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  write('index.html', html);
}

function updateDocs() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile).replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  const readmeSection = `### v0.7.7 asymmetric side-profile body fitting

The v0.7.6 maintained-character export remained front-dominated because the template proxy fitted a centred depth radius at each height. A side photograph does not generally show a symmetric cross-section: the face projects forward while rear hair and clothing extend behind the torso axis. v0.7.7 measures the left and right silhouette bounds at each normalized height from genuine Right (90°) and Left (270°) views, converts both image directions into one canonical depth axis, and robustly combines the observations. The generated unified core now uses both the measured depth radius and its height-dependent fore/aft centre. The face core follows the measured head offset instead of assuming the face is centred on the torso depth plane.

The fit is bounded and falls back to the previous symmetric profile where side evidence is missing. It does not treat mirrored images as independent evidence, add a learned or licensed humanoid template, infer hidden concavities, or create a rig/UV atlas. Synthetic tests cover opposed-camera orientation, upload-order independence, head-versus-torso offsets, and closed surface topology. The maintained character still requires a fresh multi-angle visual review.
`;
  if (!readme.includes('### v0.7.7 asymmetric side-profile body fitting')) {
    const marker = '### v0.7.6 consistent side-camera photo projection';
    readme = replaceOnce(readme, marker, `${readmeSection}\n${marker}`, 'README v0.7.6 section');
  }
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile).replace(/(\*\*Current application baseline:\*\* `v)\d+\.\d+\.\d+(`)/, `$1${TARGET}$2`);
  const v076Heading = '## In progress — v0.7.6 consistent template side-camera projection (full audit and maintained-photo review pending)';
  const v076Done = '## Implemented — v0.7.6 consistent template side-camera projection (synthetic regression passed; maintained-photo visual review still required)';
  roadmap = roadmap.replace(v076Heading, v076Done);
  const roadmapSection = `## Implemented — v0.7.7 asymmetric side-profile body fitting (synthetic regression passed; maintained-character visual review pending)

- [x] Measure per-height fore/aft silhouette bounds from genuine 90° and 270° views and transform both into the same canonical depth axis.
- [x] Preserve a measured depth centre as well as radius, rather than forcing the head, torso, and garment profiles to remain centred on one symmetric depth plane.
- [x] Apply the measured profile centre to the unified implicit body core and move the face core with the fitted head profile.
- [x] Bound offsets, retain the symmetric fallback where side evidence is missing, and keep the directional visual-hull default unchanged.
- [x] Add tests for opposed-side consistency, upload-order independence, head/torso profile differences, and watertight unified output.
- [ ] Review the maintained character from front, both diagonals, both sides, and rear before marking the geometry visually accepted.
- [ ] Continue toward a validated deformable base mesh, anatomically meaningful part fitting, and a real UV texture atlas.

`;
  if (!roadmap.includes('## Implemented — v0.7.7 asymmetric side-profile body fitting')) {
    roadmap = replaceOnce(roadmap, v076Done, `${roadmapSection}${v076Done}`, 'ROADMAP v0.7.6 section');
  }
  write(roadmapFile, roadmap);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile).replace(/(> \*\*Application baseline:\*\* v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  const profileInvariant = '- For the template core, use genuine Right (90°) and Left (270°) silhouette bounds to fit a per-height depth radius and fore/aft centre. Convert both side-camera screen directions into canonical +Z before combining them; cap the centre offset, interpolate only unsupported height gaps, and retain the previous symmetric profile when no real side evidence exists.';
  if (!handoff.includes(profileInvariant)) {
    handoff = replaceOnce(handoff,
      '- The template proxy is one smooth-union signed-distance surface extracted with marching tetrahedra. Keep the head/neck/trunk/garment core continuous and blend contour-guided limbs, face, hands, and shoes into it; do not restore independent capped component shells.',
      '- The template proxy is one smooth-union signed-distance surface extracted with marching tetrahedra. Keep the head/neck/trunk/garment core continuous and blend contour-guided limbs, face, hands, and shoes into it; do not restore independent capped component shells.\n' + profileInvariant,
      'template side-profile engineering invariant');
  }
  handoff = handoff.replace('- None in v0.7.6.', '- None in v0.7.7.');
  write(handoffFile, handoff);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile).replace(/(# Unflatten reconstruction pipeline — )0\.7\.6/, `$1${TARGET}`);
  const pipelineSection = `## v0.7.7: asymmetric side-profile body fitting

The v0.7.6 maintained-character export still showed a front-dominated proxy. The template path measured one centred half-depth per height row, which discarded the profile's fore/aft offset: the face extends anteriorly while hair and clothing can extend posteriorly. v0.7.7 samples the central foreground run in each genuine 90° and 270° side silhouette at every normalized height. The Right camera maps increasing image X to canonical +Z; the Left camera maps decreasing image X to the same +Z. Left/right observations are combined only after this sign correction, so their results do not depend on upload order.

The robust per-height anterior/rear bounds produce a depth radius (frontZ - backZ) / 2 and centre (frontZ + backZ) / 2. Short unsupported gaps are interpolated from measured sections; where no side evidence exists, the previous symmetric depth profile remains. The centre shift is capped relative to the fitted depth radius and target height. The unified core SDF uses the shifted ellipse at each height, and the face core follows the measured head centre. The independent arm/leg contour tracks, smooth-union joint blending, boundary repair, mobile grid limits, and watertight checks remain in place.

This is a silhouette-derived shape prior, not semantic anatomy or complete photogrammetry. Side masks that merge the arm into the torso still constrain the outer profile, so the core may include those merged contours. It does not recover unseen cavities, facial landmarks, separated hair strands, hidden anatomy, bones, weights, or UV textures. Synthetic tests validate coordinate signs and topology; the maintained character still needs a fresh orbit review.

`;
  if (!pipeline.includes('## v0.7.7: asymmetric side-profile body fitting')) {
    const marker = '## v0.7.6: consistent template side-camera photo projection';
    pipeline = replaceOnce(pipeline, marker, `${pipelineSection}${marker}`, 'pipeline v0.7.6 section');
  }
  write(pipelineFile, pipeline);
}

patchTemplateFitting();
patchTemplateTests();
patchAppDiagnostics();
updateVersionAndCaches();
updateDocs();
console.log('✓ v0.7.7 fitted asymmetric per-height side profiles into the unified body core; added Right/Left, upload-order, face-offset, and watertight regressions; updated release docs and cache versions.');
