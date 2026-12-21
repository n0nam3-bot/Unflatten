import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const VERSION = JSON.parse(read('package.json')).version;
if (!/^0\.(?:7\.(?:[5-9]|\d{2,})|8\.\d+|9\.\d+)$/.test(VERSION)) {
  throw new Error(`Template quality patch expected package 0.7.5+ or 0.8.x, received ${VERSION}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Template depth-fit patch could not uniquely locate ${label}; refusing a partial update.`);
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
    const copy = '<p>Template-guided is the active browser development path. The older blocky visual-hull remains available only as a coarse fallback, not the target model quality. This procedural surface and its photo atlas are still experimental; they do not infer hidden anatomy or create a rig.</p>';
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
      const atlasCoverage = Math.round((mesh.textureAtlasDiagnostics?.texturedTriangleCoverage || 0) * 100);
      const topologyText = topology.watertight
        ? 'watertight manifold'
        : (topology.boundaryEdgeCount || 0) + ' open / '
          + (topology.nonManifoldEdgeCount || 0) + ' non-manifold edges';
      const depthFit = contours.supportedArmDepthSamples || 0;
      const repairedLoops = topology.boundaryCappedLoopCount || 0;
      elements.depthDiagnostics.dataset.active = 'true';
      elements.depthDiagnostics.textContent = 'Unified smooth-union surface · '
        + mesh.templateFit.realViewCount + ' genuine views · '
        + mesh.templateFit.profileSamples + ' height sections · '
        + 'measured contours: arms ' + (contours.supportedArmSamples || 0)
        + ' / legs ' + (contours.supportedLegSamples || 0)
        + ' · limb depth rows arms ' + depthFit + ' / legs '
        + (contours.supportedLegDepthSamples || 0) + ' · '
        + (mesh.templateFit.isUnifiedSurface ? 'one connected component' : 'multiple components') + ' · '
        + topologyText + ' · capped tiny loops ' + repairedLoops + ' · '
        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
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
      ? ' · manifold/closed · capped ' + (mesh.surfaceDiagnostics.boundaryCappedLoopCount || 0) + ' tiny loops'
      : ' · topology: ' + (mesh.surfaceDiagnostics.boundaryEdgeCount || 0)
        + ' open, ' + (mesh.surfaceDiagnostics.nonManifoldEdgeCount || 0)
        + ' non-manifold, ' + (mesh.surfaceDiagnostics.degenerateTriangleCount || 0) + ' degenerate'
    : '';`;
  const currentV073Topology = `  const topologyText = mesh.surfaceDiagnostics
    ? mesh.surfaceDiagnostics.watertight
      ? ' · manifold/closed'
      : ' · topology: ' + (mesh.surfaceDiagnostics.boundaryEdgeCount || 0)
        + ' open, ' + (mesh.surfaceDiagnostics.nonManifoldEdgeCount || 0)
        + ' non-manifold, ' + (mesh.surfaceDiagnostics.degenerateTriangleCount || 0) + ' degenerate'
    : '';`;
  if (!source.includes(newTopology)) {
    if (source.includes(currentV073Topology)) {
      source = source.replace(currentV073Topology, newTopology);
    } else {
      source = replaceOnce(source, oldTopology, newTopology, 'viewport topology summary');
    }
  }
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
    throw new Error('Template depth-fit patch could not find the template-fitting public export audit entry.');
  }
  const firstIndex = entryIndexes[0];
  const indent = lines[firstIndex].match(/^\s*/)[0];
  lines[firstIndex] = `${indent}['src/core/template-fitting.js', ['fitTemplateProfiles', 'fitContourComponentTracks', 'sampleTemplateViewColor', 'repairSmallBoundaryLoops', 'reconstructTemplateGuidedMesh']],`;
  for (const index of entryIndexes.slice(1).reverse()) lines.splice(index, 1);
  const remaining = lines.filter((line) => /^\s*\['src\/core\/template-fitting\.js',\s*\[/.test(line));
  if (remaining.length !== 1 || !remaining[0].includes('sampleTemplateViewColor') || !remaining[0].includes('repairSmallBoundaryLoops')) {
    throw new Error('Template depth-fit patch could not normalize the template-fitting public export audit.');
  }
  write(file, lines.join('\n'));
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file);
  source = source.replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${VERSION}`);
  const marker = '### v0.7.2 unified implicit-surface update';
  const section = `### v0.7.4 side-fitted limb depth and tiny-hole repair

The v0.7.3 side-view capture showed that front/back photos successfully controlled lateral sleeve tracks, but the generated arm tubes still sat on the body's center-depth plane. In profile this allowed the sleeves and hands to disappear into the torso. v0.7.4 derives a shared anterior arm-depth track from genuine 90° and 270° side masks, corrects the image-horizontal sign for each camera, and applies a bounded depth scale so the sleeves remain connected to the shoulder instead of being pushed outside the torso. The left/right arm identity still comes only from front/back photos; side views constrain shared fore/aft placement, not anatomical left/right.

The legs now receive a small mirrored front/back stagger so the two lower limbs do not occupy exactly the same side-view plane. Shoes follow those offsets. A conservative surface-repair pass closes only small, closed boundary loops (at most eight edges and within 4.5 grid cells). Branched or larger openings are not concealed and remain visible in the reported topology. The synthetic regression covers side-camera orientation, measured arm-depth influence, tiny-loop capping, and manifold closure.

This improves the geometric placement of appendages, but does not provide a skeleton, semantic anatomy, hidden-surface reconstruction, or a UV texture atlas. The face, hair, skirt hem, and maintained four-photo likeness still require visual validation.
`;
  const v073Marker = '### v0.7.3 foreground-safe color and joint transition update';
  if (!source.includes('### v0.7.4 side-fitted limb depth and tiny-hole repair')) {
    if (source.includes(v073Marker)) {
      source = replaceOnce(source, v073Marker, `${section}\n${v073Marker}`, 'README v0.7.3 marker');
    } else {
      source = replaceOnce(source, marker, `${section}\n${marker}`, 'README v0.7.2 marker');
    }
  }
  const v073Heading = '### v0.7.3 foreground-safe color and joint transition update';
  const firstV073 = source.indexOf(v073Heading);
  if (firstV073 >= 0) {
    let searchFrom = firstV073 + v073Heading.length;
    while (true) {
      const duplicateAt = source.indexOf(v073Heading, searchFrom);
      if (duplicateAt < 0) break;
      const duplicateStart = source.lastIndexOf('\n', duplicateAt - 1) + 1;
      const nextSection = source.indexOf('\n### ', duplicateAt + v073Heading.length);
      const duplicateEnd = nextSection < 0 ? source.length : nextSection + 1;
      source = source.slice(0, duplicateStart) + source.slice(duplicateEnd);
      searchFrom = firstV073 + v073Heading.length;
    }
  }
  const v074Heading = '### v0.7.4 side-fitted limb depth and tiny-hole repair';
  const v075Section = `### v0.7.5 connected side-silhouette fitting and compact face envelope

The v0.7.4 maintained-character capture reported **zero side arm-depth samples**. Its fitter required a detached sleeve run in the side mask, but the supplied profile photos merge the hanging sleeve into the jacket/torso foreground. v0.7.5 measures the full side silhouette's half-depth across the arm-height band instead, including rows with a single continuous foreground run. This contributes a bounded shared depth magnitude to both arms; front/back photos remain the only source of canonical left/right arm identity. The fit is intentionally conservative and does not pretend that a side outline separates the sleeve from the torso anatomically.

The shallow face volume is reduced and kept close to the head envelope so it does not protrude as a large secondary mask in oblique views. Shoulder and hip blend radii retain their conservative caps but fade across a longer vertical interval for less abrupt upper-arm and upper-thigh transitions. These changes remain a procedural proxy: they do not add a skeletal rig, semantic anatomy, hidden-surface inference, or UV texture atlas. Maintained-photo validation is still required.
`;
  if (!source.includes('### v0.7.5 connected side-silhouette fitting')) {
    source = replaceOnce(source, v074Heading, `${v075Section}\n${v074Heading}`, 'README v0.7.4 marker');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file);
  source = source.replace(/(\*\*Current application baseline:\s*`v)\d+\.\d+\.\d+(`)/, `$1${VERSION}$2`);
  const marker = '## Implemented — v0.7.2 unified smooth-union surface (synthetic topology validation passed; maintained-character review pending)';
  const v073 = `## Implemented — v0.7.3 foreground-safe color projection and joint transitions (synthetic validation passed; maintained-character review pending)

- [x] Replace nearest-pixel color pickup with masked bilinear interpolation that renormalizes only valid foreground taps.
- [x] Reject projected color samples that fall more than two source pixels outside the foreground mask.
- [x] Blend compatible camera samples in linear light around the strongest-facing view and reject conflicting colors to reduce texture ghosting.
- [x] Restrict the strongest smooth-union blend to proximal shoulder and hip attachment zones so sleeves and lower legs retain clearer separation.
- [x] Report connected-component count, boundary edges, non-manifold edges, degenerate faces, and projected-color coverage in the viewer.
- [x] Add regressions for sub-pixel sampling, background-color exclusion, distant-mask rejection, and closed synthetic topology.
- [ ] Verify crown/hairline detail, face readability, sleeves, skirt hem, side silhouette, and rear appearance on the maintained four-photo character capture.
- [ ] Replace vertex colors with a real multi-view texture atlas and part-aware UV projection; no UV coordinates are created by this release.
- [ ] Replace the procedural proxy with a verified licensed base mesh and skeletal rig when one is available.

`;
  if (!source.includes('## Implemented — v0.7.3 foreground-safe color projection')) {
    source = replaceOnce(source, marker, `${v073}${marker}`, 'ROADMAP v0.7.2 marker');
  }
  const v073Marker = '## Implemented — v0.7.3 foreground-safe color projection and joint transitions (synthetic validation passed; maintained-character review pending)';
  const v074 = `## Implemented — v0.7.4 side-fitted limb depth and conservative boundary repair (synthetic validation passed; maintained-character review pending)

- [x] Prototype side-view arm-depth fitting from detached sleeve runs; the maintained v0.7.4 capture produced zero support because its sleeve masks were connected, so v0.7.5 replaces this with full-row silhouette depth.
- [x] Keep anatomical left/right arm assignment tied to front/back contour tracks; side photos only constrain shared fore/aft placement.
- [x] Add a restrained mirrored depth stagger to left/right legs and propagate it into footwear placement.
- [x] Cap only tiny closed boundary loops up to eight edges and within 4.5 grid cells; preserve diagnostics for larger or branched openings.
- [x] Add synthetic regressions for side-view depth orientation, arm-depth support, triangular boundary repair, and watertight topology.
- [ ] Recheck the maintained character's arm silhouette, hand placement, leg separation, crown closure, face, and clothing detail from all available angles.
- [ ] Add a genuine multi-view texture atlas and part-aware projection; this release still uses vertex colors and has no UVs.
- [ ] Replace the procedural proxy with a verified licensed deformable humanoid base mesh and skeletal rig.

`;
  if (!source.includes('## Implemented — v0.7.4 side-fitted limb depth')) {
    source = replaceOnce(source, v073Marker, `${v074}${v073Marker}`, 'ROADMAP v0.7.3 marker');
  }
  const v074Marker = '## Implemented — v0.7.4 side-fitted limb depth and conservative boundary repair (synthetic validation passed; maintained-character review pending)';
  const v075Section = `## Implemented — v0.7.5 connected-side depth fitting and contained face proxy (synthetic regression passed; maintained-photo review pending)

- [x] Measure side-view depth from the complete foreground half-width at arm heights, including sleeves that touch the torso in a single continuous mask run.
- [x] Keep the side depth estimate unsigned and bounded; front/back contour tracks remain the source of left/right arm identity.
- [x] Reduce the protruding face-core depth and width so the facial proxy remains near the head envelope.
- [x] Extend the conservative shoulder/hip blend falloff without increasing the maximum smooth-union radius.
- [x] Add regressions for connected side masks, positive bounded depth tracks, manifold output, and the compact face-core envelope.
- [ ] Verify nonzero side-depth support and improved shoulder/face appearance in a new browser export from the maintained four photographs.
- [ ] Replace coarse vertex colors with a real multi-view texture atlas and part-aware UV projection; no UVs are introduced here.
- [ ] Replace the procedural proxy with a verified licensed deformable humanoid base mesh and skeletal rig.

`;
  if (!source.includes('## Implemented — v0.7.5 connected-side depth fitting')) {
    source = replaceOnce(source, v074Marker, `${v075Section}${v074Marker}`, 'ROADMAP v0.7.4 marker');
  }
  source = source.replace(
    '- [x] Derive shared anterior arm-depth centerlines and widths from genuine 90° / 270° side silhouettes, with camera-sign correction and bounded scaling.',
    '- [x] Prototype detached-sleeve side-depth fitting; the maintained v0.7.4 capture showed zero support because its sleeve masks were connected, so v0.7.5 replaces this with full-row silhouette depth.'
  );
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file);
  source = source.replace(/(> \*\*Application baseline:\*\* v)\d+\.\d+\.\d+/, `$1${VERSION}`);
  source = source.replace(/- The v\d+\.\d+\.\d+ Template-guided components selector remains opt-in;/,
    `- The v${VERSION} Template-guided components selector remains opt-in;`);
  const limitations = /- The v(\d+\.\d+\.\d+) proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas\. Keep the older blocky visual-hull as an optional legacy fallback until [^\n]+\./;
  const limitationMatch = source.match(limitations);
  const atlasLimitationPattern = /^- The v(\d+\.\d+\.\d+) opt-in proxy includes [^\n]*$/m;
  const atlasLimitationMatch = source.match(atlasLimitationPattern);
  if (!limitationMatch && !(/^(?:0\.8|0\.9)\./.test(VERSION) && atlasLimitationMatch)) {
    throw new Error('Could not locate template proxy limitations invariant.');
  }
  const limitationVersion = limitationMatch?.[1].split('.').map(Number);
  if (limitationVersion && limitationVersion[0] === 0 && limitationVersion[1] === 7 && limitationVersion[2] < 5) {
    source = source.replace(limitations,
      '- The v0.7.5 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Keep the older blocky visual-hull as an optional legacy fallback until maintained-character comparison verifies connected-side depth, shoulder placement, face envelope, and topology.');
  }
  const oldSideInvariant = '- For template arms, front/back photos determine canonical left/right X tracks and genuine 90°/270° side photos determine only shared anterior Z placement. Correct the horizontal sign for each side camera and clamp the fit toward the torso; do not assign side-view pixels to anatomical left/right arms.';
  const newSideInvariant = '- For template arms, front/back photos determine canonical left/right X tracks. Genuine 90°/270° side photos constrain only a bounded, unsigned silhouette half-depth; include the complete side foreground row when the sleeve touches the torso, and never require a detached side run. Do not infer anatomical left/right arms or front/back side sign from a profile image.';
  if (source.includes(oldSideInvariant)) source = source.replace(oldSideInvariant, newSideInvariant);
  if (!source.includes(newSideInvariant)) {
    const colorInvariant = '- For template vertex colors, sample only foreground mask pixels using sub-pixel interpolation. Reject distant mask misses, blend compatible views in linear light around the strongest-facing camera, and reject conflicting colors; keep source sRGB in reconstruction arrays.';
    source = replaceOnce(source, colorInvariant, `${colorInvariant}\n${newSideInvariant}`, 'connected-side depth invariant');
  }
  const faceInvariant = '- Keep the template face core shallow and mostly inside the measured head envelope; do not use a large forward-projecting ellipsoid as a substitute for facial landmarks or texture detail.';
  if (!source.includes(faceInvariant)) source = replaceOnce(source, newSideInvariant, `${newSideInvariant}\n${faceInvariant}`, 'compact face-envelope invariant');
  const oldAtlasInvariant = '- For the opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded: the triangle centroid and all three corners must project within a genuine source view or its two-pixel foreground dilation. Duplicate vertices by source-view UV seam only; retain the original surface positions and normals, keep unsupported faces on a white atlas tile with original vertex colors, and do not let spatial clustering rewrite UV seams. This is a photo-projection heuristic, not a geometric occlusion test or anatomy estimator.';
  const newAtlasInvariant = '- For the v0.8.2 opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded: the triangle centroid and all three corners must project within a genuine source view or its two-pixel foreground dilation, and each point must pass that camera\'s bounded orthographic mesh z-buffer frontmost-surface check. Use the greatest camera-space depth as frontmost; missing depth coverage fails closed. Duplicate vertices by source-view UV seam only; retain original positions/normals, place unsupported or occluded faces on the neutral atlas tile with original vertex colors, and never let export clustering rewrite UV seams. This is a conservative visibility gate for photo projection, not photogrammetry or an anatomy estimator.';
  source = replaceOnce(source, oldAtlasInvariant, newAtlasInvariant, 'Handoff UV visibility invariant');
  const oldCenterRule = '- Use one shared physical scale for front width and side depth: express horizontal world coordinates in units of half character height and project pixels with each view\'s half-height scale. Never normalize a front landmark by the front image half-width and a side landmark by the side image half-width before intersecting their rays. Register horizontal origin to the robust median center of the widest foreground run across mid-body rows, not the full bounding-box center, so asymmetric hair and arms do not shift the torso axis.';
  const newCenterRule = `${oldCenterRule}\n- For all optional template profiles, arm/leg contour tracks, asymmetric side-profile measurements, and template UV projections, use the same shared widest-mid-body foreground-run registration implemented by estimateSilhouetteCenterX from turntable-coordinates.js. Do not seed this centerline from the full foreground bounding-box midpoint or select an arbitrary detached arm/hair run. Report each genuine view's registered center and bbox-center offset in template diagnostics.`;
  source = replaceOnce(source, oldCenterRule, newCenterRule, 'Handoff shared template centerline rule');
  const proxyPattern = /^- The v0\.8\.1 opt-in proxy includes a genuine-view, foreground-guarded UV photo atlas[^\n]*$/m;
  if (proxyPattern.test(source)) {
    source = source.replace(proxyPattern,
      '- The v0.8.2 opt-in proxy includes a genuine-view UV photo atlas with foreground guards and per-camera frontmost-surface depth checks, plus shared mid-body profile registration and bounded appendage geometry. It remains a procedural proxy without semantic anatomy recognition, a licensed rigged base mesh, skin weights, finger articulation, or hidden-anatomy inference; maintain the stable visual-hull fallback until maintained-character comparison verifies centering, side/rear geometry, and texture visibility.');
  }
  const templateMap = source.split(/\r?\n/).find((line) => line.startsWith('- `src/core/template-fitting.js`'));
  if (templateMap) {
    source = source.replace(templateMap,
      '- `src/core/template-fitting.js` — opt-in height profiles, shared mid-body view registration, connected silhouette/depth contours, compact face core, foreground- and depth-guarded per-triangle UV atlas projection, and smooth-union surface extraction.');
  }
  write(file, source);
}

function updatePipeline() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file);
  source = source.replace(/^# Unflatten reconstruction pipeline — v?\d+\.\d+\.\d+$/m,
    `# Unflatten reconstruction pipeline — ${VERSION}`);
  const marker = '## v0.7.2: unified smooth-union implicit surface';
  const v073 = `## v0.7.3: foreground-safe color projection and local joint blending

The next maintained-character review found that the unified surface improved the silhouette but the nearest-pixel color picker still produced jagged/blurred boundaries. The template projector now bilinearly samples only mask-valid foreground texels, renormalizes partial foreground coverage, allows only a two-pixel registration fallback, and rejects samples farther outside the mask. Candidate camera samples are compared in linear light against the strongest-facing view; incompatible samples are discarded instead of creating ghosted face/hair/clothing colors. Reconstruction colors remain source sRGB.

Smooth-union blend strength is highest only around proximal shoulder and hip attachment zones, then tapers to a narrow union down the sleeves and legs. The viewer distinguishes one connected component from a watertight manifold and reports boundary, non-manifold, degenerate-triangle, and color-coverage counts. These changes are still a procedural proxy experiment. The maintained-photo crown, face, clothing seams, side silhouette, and rear surface have not yet been visually accepted.

`;
  if (!source.includes('## v0.7.3: foreground-safe color projection and local joint blending')) {
    source = replaceOnce(source, marker, `${v073}${marker}`, 'pipeline v0.7.2 marker');
  }
  const v073Marker = '## v0.7.3: foreground-safe color projection and local joint blending';
  const v074 = `## v0.7.4: side-fitted appendage depth and tiny boundary-loop repair

Front/back silhouettes determine the two arm centerlines in canonical X, but they cannot tell how far the sleeves sit in front of or behind the torso. v0.7.4 adds a shared +Z arm-depth profile from genuine side views at 90° and 270°. Each side camera uses the opposite image-horizontal sign; supported detached sleeve runs are height-normalized and then conservatively scaled/clamped to avoid turning camera/pose offsets into detached arm geometry. The same depth profile is used by both arms because a side photograph cannot establish anatomical left/right identity. Missing side-depth support falls back to an anterior prior derived from the measured body depth.

The two legs receive a small opposite fore/aft prior and their shoes inherit that offset, giving the side view a visible near/far distinction while front/back images continue to determine left/right. This is an explicit symmetry prior, not a claim that the side photos identify which named leg is forward.

Marching tetrahedra can leave tiny closed boundary loops when several samples land extremely close to an exact zero crossing. The post-extraction repair walks indexed boundary edges and caps only simple closed loops of at most eight edges and a radius no greater than 4.5 grid cells. It does not bridge branches or larger holes. The final topology diagnostic is recomputed after capping; open edges that remain are still reported. Synthetic regressions cover side-camera sign, supported arm-depth influence, a triangular cap, and watertight reconstruction. Real-photo review remains required.

`;
  if (!source.includes('## v0.7.4: side-fitted appendage depth')) {
    source = replaceOnce(source, v073Marker, `${v074}${v073Marker}`, 'pipeline v0.7.3 marker');
  }
  const v074Marker = '## v0.7.4: side-fitted appendage depth and tiny boundary-loop repair';
  const v075Section = `## v0.7.5: connected side-silhouette depth and compact face envelope

The v0.7.4 capture reported zero side arm-depth samples because the fitter required a detached sleeve run. In the maintained side photographs, the hanging sleeve touches the jacket/torso and the segmentation mask therefore contains one continuous foreground run. v0.7.5 instead measures the full row's half-depth from the robust side-view centerline to the farther silhouette edge. It samples a three-row vertical band, normalizes by foreground height, and clamps the resulting shared arm depth and radius. The value is unsigned by design: opposite side-camera labels and front/back-facing screen orientation cannot be resolved reliably from a profile silhouette alone. Front/back images still determine bilateral X positions; side images do not assign left/right identity.

The generated arms are placed partially inside the body envelope, with the measured side half-depth used as a bounded constraint rather than an independently reconstructed sleeve. The maximum smooth-union radius is not increased; its shoulder and hip falloff extends over a longer vertical interval. The face ellipsoid is reduced from a forward extension of roughly 1.23 side-profile radii to a compact core near 1.02 radii, limiting the large second-mask appearance in oblique views. These remain geometric priors, not facial landmarks, skinning, UV textures, or semantic part recognition.

Synthetic tests explicitly cover continuous side masks, both 90°/270° camera labels, bounded measured depth, compact face-core proportions, and a closed connected output. A maintained-photo browser render is still required before claiming a visual improvement.

`;
  if (!source.includes('## v0.7.5: connected side-silhouette depth')) {
    source = replaceOnce(source, v074Marker, `${v075Section}${v074Marker}`, 'pipeline v0.7.4 marker');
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
if (VERSION === '0.8.2') await import('./apply-v082.mjs');
console.log('✓ v0.7.5 connected-side silhouette depth, compact face-core geometry, and smooth joint falloff applied.');
