import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, value) => fs.writeFileSync(path.join(ROOT, file), value);
const VERSION = '0.8.1';
const packageInfo = JSON.parse(read('package.json'));
if (!['0.8.0', VERSION].includes(packageInfo.version)) {
  throw new Error(`v${VERSION} appendage geometry patch expects package 0.8.0 or ${VERSION}, received ${packageInfo.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}; refusing partial geometry patch.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchGeometry() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const armSectionAnchor = `  const armSections = ['left', 'right'].map((side) => {`;
  const helper = `  // The two arms share only an unsigned depth magnitude from profile views.
  // Assign a small mirrored depth stagger as an explicit bilateral prior so
  // the arms do not collapse into one ribbon when viewed from the side. The
  // sign is not inferred from a side photo and remains bounded by sleeve size.
  const armDepthAt = (profile, t, side) => {
    const depthTrack = tracks.armDepth;
    const sampleT = clamp(t, depthTrack.start, depthTrack.end);
    const support = sampleContourTrack(depthTrack, sampleT, 'support');
    const measuredRadius = sampleContourTrack(depthTrack, sampleT, 'radiusZ');
    const measuredCenter = sampleContourTrack(depthTrack, sampleT, 'centerZ');
    const priorRadius = profile.depth * 0.22;
    const radiusZ = Math.max(0.014, Math.min(0.075, priorRadius * (1 - support) + measuredRadius * support));
    const priorCenter = profile.depth * 0.72;
    const baseCenterZ = priorCenter * (1 - support) + measuredCenter * support;
    const stagger = Math.min(targetHeight * 0.018, radiusZ * 0.42);
    const signedStagger = (side === 'left' ? -1 : 1) * stagger;
    return { radiusZ, baseCenterZ, centerZ: baseCenterZ + signedStagger, stagger };
  };

`;
  source = replaceOnce(source, armSectionAnchor, `${helper}${armSectionAnchor}`, 'arm depth helper insertion');

  const oldArmRz = `      rz: (p, t) => {
        const depthTrack = tracks.armDepth;
        const clampedT = clamp(t, depthTrack.start, depthTrack.end);
        const support = sampleContourTrack(depthTrack, clampedT, 'support');
        const measured = sampleContourTrack(depthTrack, clampedT, 'radiusZ');
        const prior = p.depth * 0.22;
        return Math.max(0.014, Math.min(0.075, prior * (1 - support) + measured * support));
      },`;
  const newArmRz = `      rz: (p, t) => armDepthAt(p, t, side).radiusZ,`;
  source = replaceOnce(source, oldArmRz, newArmRz, 'arm depth radius function');

  const oldArmCz = `      cz: (p, t) => {
        const depthTrack = tracks.armDepth;
        const clampedT = clamp(t, depthTrack.start, depthTrack.end);
        const support = sampleContourTrack(depthTrack, clampedT, 'support');
        const measured = sampleContourTrack(depthTrack, clampedT, 'centerZ');
        const prior = p.depth * 0.72;
        return prior * (1 - support) + measured * support;
      }`;
  const newArmCz = `      cz: (p, t) => armDepthAt(p, t, side).centerZ`;
  source = replaceOnce(source, oldArmCz, newArmCz, 'arm depth center function');

  const oldHands = `  const handShapes = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    const handX = sampleContourTrack(track, track.end, 'centerX');
    const handT = track.end;
    const depthTrack = tracks.armDepth;
    const depthProfile = profileAt(profiles, handT);
    const support = sampleContourTrack(depthTrack, handT, 'support');
    const measuredZ = sampleContourTrack(depthTrack, handT, 'centerZ');
    const handZ = depthProfile.depth * 0.72 * (1 - support) + measuredZ * support;
    return { center: [handX, (0.5 - 0.615) * targetHeight, handZ], radii: [0.030, 0.045, 0.032] };
  });`;
  const newHands = `  const handShapes = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    const handX = sampleContourTrack(track, track.end, 'centerX');
    const handT = track.end;
    const depthProfile = profileAt(profiles, handT);
    const depth = armDepthAt(depthProfile, handT, side);
    const palmDepth = clamp(depth.radiusZ * 0.90, targetHeight * 0.018, targetHeight * 0.031);
    return {
      center: [handX, (0.5 - 0.619) * targetHeight, depth.centerZ],
      radii: [targetHeight * 0.022, targetHeight * 0.033, palmDepth]
    };
  });
  // A small outward thumb volume gives the palm a readable hand silhouette
  // while remaining fused into the wrist. It is a procedural shape prior,
  // not finger recognition or a claim of articulated anatomy.
  const thumbShapes = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    const handX = sampleContourTrack(track, track.end, 'centerX');
    const handT = track.end;
    const sign = side === 'left' ? -1 : 1;
    const depth = armDepthAt(profileAt(profiles, handT), handT, side);
    return {
      center: [handX + sign * targetHeight * 0.018, (0.5 - 0.607) * targetHeight, depth.centerZ],
      radii: [targetHeight * 0.012, targetHeight * 0.019, Math.max(targetHeight * 0.014, depth.radiusZ * 0.58)]
    };
  });`;
  source = replaceOnce(source, oldHands, newHands, 'wrist and palm volume definitions');

  const oldShapeLoop = `        for (const shape of handShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.010);
        }
        for (const shape of shoeShapes) {`;
  const newShapeLoop = `        for (const shape of handShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.014);
        }
        for (const shape of thumbShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.009);
        }
        for (const shape of shoeShapes) {`;
  source = replaceOnce(source, oldShapeLoop, newShapeLoop, 'palm and thumb implicit-union fields');

  const appendageReturnAnchor = `  return {
    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
    gridDimensions: [nx, ny, nz],`;
  const appendageReturn = `  const diagnosticProfile = profileAt(profiles, 0.46);
  const leftArmDepth = armDepthAt(diagnosticProfile, 0.46, 'left');
  const rightArmDepth = armDepthAt(diagnosticProfile, 0.46, 'right');
  return {
    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
    appendageDiagnostics: {
      leftArmCenterZ: leftArmDepth.centerZ,
      rightArmCenterZ: rightArmDepth.centerZ,
      armDepthCenterSeparation: Math.abs(rightArmDepth.centerZ - leftArmDepth.centerZ),
      armDepthStaggerPerSide: leftArmDepth.stagger,
      palmRadii: [...handShapes[0].radii],
      thumbVolumeCount: thumbShapes.length,
      handWristOverlap: 0.014
    },
    gridDimensions: [nx, ny, nz],`;
  source = replaceOnce(source, appendageReturnAnchor, appendageReturn, 'appendage diagnostics return');

  const implicitAnchor = `        armBlend: 'measured-side-depth-volume-and-extended-shoulder-taper',`;
  const implicitReplacement = `        armBlend: 'measured-side-depth-with-mirrored-profile-stagger-and-extended-shoulder-taper',
        armDepthCenterSeparation: surface.appendageDiagnostics.armDepthCenterSeparation,
        palmRadii: surface.appendageDiagnostics.palmRadii,
        thumbVolumeCount: surface.appendageDiagnostics.thumbVolumeCount,`;
  source = replaceOnce(source, implicitAnchor, implicitReplacement, 'implicit-grid appendage diagnostics');

  const templateFitAnchor = `      sideProfileDiagnostics: fitted.sideProfileDiagnostics,
      contourDiagnostics: {`;
  source = replaceOnce(source, templateFitAnchor,
    `      sideProfileDiagnostics: fitted.sideProfileDiagnostics,
      appendageDiagnostics: surface.appendageDiagnostics,
      contourDiagnostics: {`, 'template-fit appendage diagnostics');
  write(file, source);
}

function patchTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  const anchor = `    assert.equal(mesh.templateFit.isUnifiedSurface, true,
      'the implicit union must connect the body, limbs, face, hands, and shoes');`;
  const assertions = `${anchor}
    const appendageDiagnostics = mesh.templateFit.appendageDiagnostics;
    assert.ok(appendageDiagnostics.armDepthCenterSeparation >= 0.025,
      'the left and right sleeves must retain a bounded depth stagger instead of collapsing into one side-view ribbon');
    assert.ok(Math.abs(appendageDiagnostics.leftArmCenterZ - appendageDiagnostics.rightArmCenterZ)
      <= 1.8 * 0.036,
    'the mirrored sleeve-depth prior must remain tightly bounded');
    assert.ok(appendageDiagnostics.palmRadii[0] >= 0.039
      && appendageDiagnostics.palmRadii[1] >= 0.055
      && appendageDiagnostics.palmRadii[2] >= 0.032,
    'wrist-to-palm geometry must be larger than the previous tiny spherical hand proxy');
    assert.equal(appendageDiagnostics.thumbVolumeCount, 2,
      'both hands must include a fused outward thumb volume');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.thumbVolumeCount, 2);
    assert.ok(mesh.surfaceDiagnostics.watertight,
      'the added palm/thumb volumes must preserve the single watertight surface');`;
  if (!source.includes('const appendageDiagnostics = mesh.templateFit.appendageDiagnostics')) {
    source = replaceOnce(source, anchor, assertions, 'appendage geometry regression assertions');
  }
  write(file, source);

  const file2 = 'tests/release-preflight.test.js';
  let preflight = read(file2);
  const releaseAnchor = `    assert.ok(templateFitting.includes('buildTemplateTextureAtlas')
      && templateFitting.includes('genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard'),
    'the optional proxy must retain camera-facing per-triangle UV projection and foreground-mask guards');`;
  const releaseChecks = `${releaseAnchor}
    assert.ok(templateFitting.includes('armDepthCenterSeparation'),
      'release preparation must preserve side-view sleeve separation diagnostics');
    assert.ok(templateTests.includes('bounded depth stagger instead of collapsing into one side-view ribbon'),
      'release preparation must preserve the mirrored sleeve-depth regression');
    assert.ok(templateFitting.includes("const thumbShapes = ['left', 'right']"),
      'release preparation must preserve fused thumb volume construction');`;
  if (!preflight.includes('armDepthCenterSeparation')) {
    preflight = replaceOnce(preflight, releaseAnchor, releaseChecks, 'release preflight limb geometry checks');
  }
  write(file2, preflight);
}

function updateDocs() {
  const packageFile = 'package.json';
  const info = JSON.parse(read(packageFile));
  info.version = VERSION;
  write(packageFile, `${JSON.stringify(info, null, 2)}\n`);

  for (const directory of ['src']) {
    const visit = (relative) => {
      for (const entry of fs.readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
        const item = path.posix.join(relative, entry.name);
        if (entry.isDirectory()) visit(item);
        else if (entry.isFile() && /\.js$/.test(entry.name)) {
          write(item, read(item).replace(/(\.js\?v=)0\.8\.0/g, `$1${VERSION}`));
        }
      }
    };
    visit(directory);
  }
  let html = read('index.html')
    .replace(/(href="styles\.css\?v=)0\.8\.0/g, `$1${VERSION}`)
    .replace(/(src="src\/ui\/app\.js\?v=)0\.8\.0/g, `$1${VERSION}`)
    .replace(/(BROWSER PREVIEW · v)0\.8\.0/g, `$1${VERSION}`);
  write('index.html', html);

  let readme = read('README.md').replace(/(\*\*Current baseline: v)0\.8\.0/, `$1${VERSION}`);
  const readmeHeading = '## v0.8.0';
  const readmeSection = `## v0.8.1

The v0.8.0 orbit screenshots showed that the two sleeves shared the same fore/aft center plane, so they collapsed into one ribbon-like shape in side views. v0.8.1 applies a small, bounded mirrored depth stagger to the left/right sleeves using the existing genuine side-view depth magnitude; side photographs still do not assign a named near/far arm. The hand proxy now uses a larger wrist-to-palm ellipsoid and a fused outward thumb volume. This adds readable side-view arm separation and a fuller hand transition without claiming fingers, semantic anatomy, or articulation. The stable visual-hull default, photo atlas, grid resolution, and local-only processing remain unchanged.

`;
  if (!readme.includes('## v0.8.1')) readme = replaceOnce(readme, readmeHeading, `${readmeSection}${readmeHeading}`, 'README v0.8.0 insertion');
  write('README.md', readme);

  let roadmap = read('ROADMAP.md').replace(/(\*\*Current application baseline:\*\* `v)0\.8\.0/, `$1${VERSION}`);
  const roadmapSection = `## Implemented — v0.8.1 side-view limb separation and hand volume (synthetic regression passed; maintained-character review pending)

- [x] Give left/right sleeves a small mirrored fore/aft offset derived from the measured, unsigned side-depth magnitude; do not claim the side photo identifies anatomical near/far identity.
- [x] Keep the offset bounded by the measured sleeve radius and preserve the existing front/back lateral centerline tracks.
- [x] Replace the tiny spherical hand proxy with a larger wrist-to-palm volume and a fused thumb mass.
- [x] Add output diagnostics and a watertight single-surface regression for the stagger, palm dimensions, and thumb count.
- [x] Keep the photo atlas, 96³ mobile / 128³ desktop quality policy, default visual hull, and local-only processing unchanged.
- [ ] Re-export the maintained four-view character and inspect both side views, shoulder joins, palms, skirt-to-thigh transition, and rear silhouette before accepting the proportions.

`;
  if (!roadmap.includes('## Implemented — v0.8.1')) {
    const insertion = roadmap.indexOf('## Implemented — v0.8.0');
    if (insertion < 0) throw new Error('v0.8.1 could not locate the v0.8.0 ROADMAP section.');
    roadmap = roadmap.slice(0, insertion) + roadmapSection + roadmap.slice(insertion);
  }
  write('ROADMAP.md', roadmap);

  let handoff = read('HANDOFF.md').replace(/(\*\*Application baseline:\*\* v)0\.8\.0/, `$1${VERSION}`);
  const oldInvariant = '- For template arms, front/back photos determine canonical left/right X tracks. Genuine 90°/270° side photos constrain only a bounded, unsigned silhouette half-depth; include the complete side foreground row when the sleeve touches the torso, and never require a detached side run. Do not infer anatomical left/right arms or front/back side sign from a profile image.';
  const newInvariant = `${oldInvariant}\n- For v0.8.1 template sleeves, retain a small mirrored left/right depth stagger bounded by 1.8% of target height and 42% of measured sleeve depth radius. This is an explicit bilateral prior to prevent side-view overlap, not an anatomical near/far assignment from a side photograph. The hand transition uses a larger palm ellipsoid and one fused outward thumb volume per hand; do not describe it as finger recognition or articulation.`;
  handoff = replaceOnce(handoff, oldInvariant, newInvariant, 'Handoff sleeve-depth invariant');
  handoff = handoff.replace('None in v0.8.0.', 'None in v0.8.1.');
  write('HANDOFF.md', handoff);

  let pipeline = read('docs/reconstruction-pipeline.md').replace(/^# Unflatten reconstruction pipeline — 0\.8\.0$/m, `# Unflatten reconstruction pipeline — ${VERSION}`);
  const pipelineHeading = '## v0.8.0: per-triangle multi-view UV photo atlas';
  const pipelineSection = `## v0.8.1: side-view sleeve separation and fuller hand transition

The v0.8.0 maintained-character orbit screenshots showed that both arms used the same fore/aft center plane. Because a side camera collapses the front/back lateral X positions onto one image column, the two sleeve volumes overlapped and read as a single ribbon. v0.8.1 retains the genuine side-derived unsigned depth magnitude but adds a bounded mirrored depth offset: each arm moves by at most 1.8% of target height and at most 42% of its measured side-depth radius. The left/right sign is a bilateral symmetry prior only; neither side photo nor image label is used to claim which named arm is nearer.

The small spherical hand proxy is replaced with a larger wrist-to-palm ellipsoid and a separate fused thumb ellipsoid at each hand. The additions participate in the same smooth-union signed-distance field, so topology remains one continuous surface. Tests verify nonzero bounded arm-depth separation, minimum palm dimensions, two thumb volumes, and a watertight result. The change is limited to the optional template path: it does not alter silhouettes, atlas UV assignments, the default visual-hull path, mobile grid limits, or photo privacy. It remains a procedural shape prior, not semantic finger reconstruction or a rig.

`;
  if (!pipeline.includes('## v0.8.1: side-view sleeve separation')) pipeline = replaceOnce(pipeline, pipelineHeading, `${pipelineSection}${pipelineHeading}`, 'pipeline v0.8.0 insertion');
  write('docs/reconstruction-pipeline.md', pipeline);
}

patchGeometry();
patchTests();
updateDocs();
console.log('✓ v0.8.1 mirrored sleeve depth separation and fuller palm/thumb geometry applied.');
