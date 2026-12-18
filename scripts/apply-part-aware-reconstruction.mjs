import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, source) => fs.writeFileSync(path.join(ROOT, relative), source);
const version = JSON.parse(read('package.json')).version;

function insertAfterOnce(source, marker, addition, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(marker);
  if (first < 0 || source.indexOf(marker, first + marker.length) >= 0) {
    throw new Error(`Part-aware preflight could not uniquely locate ${label}.`);
  }
  const end = first + marker.length;
  return `${source.slice(0, end)}${addition}${source.slice(end)}`;
}

function replaceOnce(source, before, after, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Part-aware preflight could not uniquely locate ${label}.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchPrepareAudit() {
  const file = 'scripts/prepare-audit.mjs';
  let source = read(file);
  source = insertAfterOnce(
    source,
    "await import('./apply-front-side-wrap.mjs');\n",
    "await import('./apply-part-aware-reconstruction.mjs');\n",
    'apply-part-aware-reconstruction.mjs',
    'audit preflight extension point'
  );
  write(file, source);
}

function patchTurntableDepth() {
  const file = 'src/core/turntable-depth.js';
  let source = read(file);
  // v0.6.2 keeps global 3+ view identities while adding a separately gated
  // two-view local-surface path. Its complete marker set means the source has
  // already passed through the newer patch; do not try to reapply the v0.6.0
  // textual insertion sequence over a newer geometry pipeline.
  const hasGuardedPairwiseDepth = source.includes('const pairwiseEdgesByPair = new Map();')
    && source.includes('pairwiseOnlyDepthSampleCount')
    && source.includes("global-three-view-identities-plus-guarded-two-view-local-depth");
  if (hasGuardedPairwiseDepth) {
    console.log('✓ Preserved audited guarded pair-local depth implementation; 3+ view region identity rules remain unchanged.');
    return;
  }
  const matcherImport = source.match(/^import \{ matchPartAwareFeatures \} from '\.\/part-correspondence\.js\?v=\d+\.\d+\.\d+';\n/m)?.[0];
  if (!matcherImport) throw new Error('Could not find the part-correspondence import in turntable-depth.js.');
  source = insertAfterOnce(
    source,
    matcherImport,
    "import { buildPartRegionMap, balanceFeaturesByPartRegions, buildCrossViewPartTracks } " + "fr" + "om './part-regions.js?v=" + version + "';\n",
    'buildPartRegionMap',
    'part-region module import'
  );

  const groupLine = "    const key = `${sample.pairKey || 'legacy'}|${sample.partKey || 'unknown'}`;\n";
  source = replaceOnce(
    source,
    groupLine,
    "    const correspondenceKey = sample.partTrackId ? `part:${sample.partTrackId}` : (sample.partKey || 'unknown');\n"
      + "    const key = `${sample.pairKey || 'legacy'}|${correspondenceKey}`;\n",
    'const correspondenceKey = sample.partTrackId',
    'local depth-map grouping key'
  );

  const pairMarker = '  const pairs = [];\n';
  const segmentationStage = `  // Segment genuine views and balance the feature budget across components.
  const partRegions = new Map();
  const balancedFeatureSets = new Map();
  let segmentedRegionCount = 0;
  let regionBoundaryPixelCount = 0;
  for (let regionIndex = 0; regionIndex < usableViews.length; regionIndex += 1) {
    const view = usableViews[regionIndex];
    const regionMap = buildPartRegionMap(view, {
      maxSide: options.partRegionOptions?.maxSide ?? 192,
      scaleThreshold: options.partRegionOptions?.scaleThreshold ?? 22,
      minimumRegionSize: options.partRegionOptions?.minimumRegionSize ?? 8
    });
    partRegions.set(view.index, regionMap);
    segmentedRegionCount += regionMap.regionCount;
    regionBoundaryPixelCount += regionMap.boundaryPixelCount;
    balancedFeatureSets.set(view.index, balanceFeaturesByPartRegions(
      featureSets[view.index] || [], regionMap, options.maxFeatures ?? 480
    ));
    options.onProgress?.({
      overall: (regionIndex + 1) / usableViews.length,
      message: 'Segmenting view ' + (regionIndex + 1) + ' of ' + usableViews.length + ' into edge-bounded parts and balancing landmarks…'
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const partSegmentationStats = {
    segmentedViewCount: partRegions.size,
    segmentedRegionCount,
    boundaryPixelCount: regionBoundaryPixelCount,
    featureCounts: usableViews.map((view) => ({
      angleDegrees: view.angleDegrees,
      detected: (featureSets[view.index] || []).length,
      balanced: (balancedFeatureSets.get(view.index) || []).length
    }))
  };

`;
  source = insertAfterOnce(source, pairMarker, segmentationStage, 'const partRegions = new Map();', 'camera-pair matching stage');

  source = replaceOnce(
    source,
    '    const firstFeatures = featureSets[a.index] || [];\n    const secondFeatures = featureSets[b.index] || [];\n',
    '    const firstFeatures = balancedFeatureSets.get(a.index) || [];\n    const secondFeatures = balancedFeatureSets.get(b.index) || [];\n',
    'balancedFeatureSets.get(a.index)',
    'balanced pair feature selection'
  );
  source = insertAfterOnce(
    source,
    '    const matches = matching.matches;\n',
    '    for (const match of matches) {\n'
      + '      match.firstRegionId = Number.isInteger(match.first.regionId) ? match.first.regionId : -1;\n'
      + '      match.secondRegionId = Number.isInteger(match.second.regionId) ? match.second.regionId : -1;\n'
      + '    }\n',
    'match.firstRegionId',
    'matched feature region attribution'
  );
  source = replaceOnce(
    source,
    'firstNode: { id: `${a.index}:${match.firstIndex}`, view: a, featureIndex: match.firstIndex, feature: match.first },\n'
      + '        secondNode: { id: `${b.index}:${match.secondIndex}`, view: b, featureIndex: match.secondIndex, feature: match.second },',
    'firstNode: { id: `${a.index}:${match.firstIndex}`, view: a, featureIndex: match.firstIndex, feature: match.first, regionId: match.firstRegionId },\n'
      + '        secondNode: { id: `${b.index}:${match.secondIndex}`, view: b, featureIndex: match.secondIndex, feature: match.second, regionId: match.secondRegionId },',
    'regionId: match.firstRegionId',
    'multi-view landmark region IDs'
  );

  const validTrackEnd = '    reprojectionErrorSum += fitted.rmsReprojectionPixels;\n  }\n\n  const samplesByView =';
  source = replaceOnce(
    source,
    validTrackEnd,
    '    reprojectionErrorSum += fitted.rmsReprojectionPixels;\n  }\n\n'
      + '  // Shared region identity needs two independent 3+ view point tracks.\n'
      + '  const partTrackInfo = buildCrossViewPartTracks(validTracks, { minimumSharedPointTracks: 2 });\n\n'
      + '  const samplesByView =',
    'const partTrackInfo = buildCrossViewPartTracks',
    'post-fit region-track graph'
  );

  source = replaceOnce(
    source,
    "          trackId: track.fitted.point.join(':')\n",
    "          trackId: track.fitted.point.join(':'),\n"
      + '          regionId: Number.isInteger(node.regionId) ? node.regionId : -1,\n'
      + '          partTrackId: Number.isInteger(node.regionId) && node.regionId >= 0\n'
      + '            ? (partTrackInfo.regionTrackByNode.get(`${node.view.index}:${node.regionId}`) || null)\n'
      + '            : null\n',
    'partTrackInfo.regionTrackByNode.get',
    'region-specific depth sample metadata'
  );

  source = replaceOnce(
    source,
    '  const sampleCount = validTracks.length;\n',
    `  const sampleCount = validTracks.length;
  const partRegionDiagnostics = {
    method: 'edge-aware-cielab-regions-with-three-view-track-links',
    ...partSegmentationStats,
    partTrackCount: partTrackInfo.partTrackCount,
    trackedRegionCount: partTrackInfo.trackedRegionCount,
    candidateRegionLinkCount: partTrackInfo.candidateRegionLinkCount,
    acceptedRegionLinkCount: partTrackInfo.acceptedRegionLinkCount,
    eligiblePointTrackCount: partTrackInfo.eligiblePointTrackCount,
    supportedPointTrackCount: partTrackInfo.supportedPointTrackCount,
    regionConstrainedDepthSampleCount: [...samplesByView.values()].reduce((sum, samples) => sum + samples.filter((sample) => sample.partTrackId).length, 0),
    minimumSharedPointTracks: partTrackInfo.minimumSharedPointTracks
  };
`,
    'const partRegionDiagnostics =',
    'part-region reconstruction diagnostics'
  );

  source = replaceOnce(
    source,
    '      candidatePairCount: pairs.length\n    });\n',
    '      candidatePairCount: pairs.length,\n'
      + '      partRegionDiagnostics: { ...partSegmentationStats, partTrackCount: 0, trackedRegionCount: 0 }\n'
      + '    });\n',
    'partRegionDiagnostics: { ...partSegmentationStats',
    'insufficient camera-pair diagnostics'
  );
  source = replaceOnce(
    source,
    '        triangulatedPixelCount,\n        pairDiagnostics\n',
    '        triangulatedPixelCount,\n        pairDiagnostics,\n        partRegionDiagnostics\n',
    '        partRegionDiagnostics\n',
    'depth-fusion fallback diagnostics'
  );
  source = insertAfterOnce(
    source,
    '    acceptedPairCount,\n    pairDiagnostics,\n',
    '    partRegionDiagnostics,\n',
    '    partRegionDiagnostics,',
    'successful depth-fusion diagnostics'
  );
  source = replaceOnce(
    source,
    "    reason: 'Appearance-region-consistent landmarks were globally fitted across three or more genuine views before local depth patches were accepted.',\n",
    "    reason: 'Edge-bounded image regions were linked only by independent, globally fitted 3+ view landmark tracks before part-constrained local depth patches were accepted.',\n",
    'Edge-bounded image regions were linked only',
    'depth-fusion success reason'
  );
  write(file, source);
}

function patchReconstructor() {
  const file = 'src/core/reconstructor.js';
  let source = read(file);
  source = source.replace(/^import \{ buildFrontCenteredSideWrap \} from '\.\/front-side-wrap\.js\?v=\d+\.\d+\.\d+';\n/m, '');
  source = source.replace(/^    \/\/ Viewport-only test: curve genuine side profiles onto the Front centerline\.\n    const sideWrapExperiment = buildFrontCenteredSideWrap\(views, dimensions, \{ maxSide: 192 \}\);\n/m, '');
  source = source.replace(/^      sideWrapExperiment,\n/m, '');
  if (source.includes('buildFrontCenteredSideWrap') || source.includes('sideWrapExperiment')) {
    throw new Error('Side-wrap preview could not be fully disconnected from production reconstruction.');
  }
  source = replaceOnce(
    source,
    '      pairDiagnostics: depthFusionStatus.pairDiagnostics || []\n',
    '      pairDiagnostics: depthFusionStatus.pairDiagnostics || [],\n'
      + '      partRegionDiagnostics: depthFusionStatus.partRegionDiagnostics || null\n',
    'partRegionDiagnostics: depthFusionStatus.partRegionDiagnostics',
    'reconstruction part-region result field'
  );
  source = source.replace('maxFeatures: options.depthFeatureOptions?.maxFeatures ?? 360,', 'maxFeatures: options.depthFeatureOptions?.maxFeatures ?? 480,');
  const replacementLimitation = "'Global and head-only profile shaping remain withdrawn. Part-region correspondences now constrain supported local depth patches, but do not claim semantic labels or complete hidden-surface recovery.',";
  source = source.replace(
    "'Experimental global and head-only profile shaping were withdrawn after the maintained character comparisons showed distorted face/body contours; production uses the original silhouette/depth hull until component-aware face correspondences are available.',",
    replacementLimitation
  );
  source = source.replace(
    "'Experimental global and head-only profile shaping were withdrawn after the maintained character comparisons showed distorted face/body contours; production uses the original silhouette/depth hull until component-aware correspondences are available.',",
    replacementLimitation
  );
  write(file, source);
}

function patchViewer() {
  const file = 'src/ui/app.js';
  let source = read(file);
  source = source.replace('let wrapObject = null;\n', '');
  source = source.replace(/\n  if \(wrapObject\) \{\n    scene\.remove\(wrapObject\);\n    wrapObject\.geometry\.dispose\(\);\n    wrapObject\.material\.dispose\(\);\n    wrapObject = null;\n  \}/, '');
  source = source.replace(/\n  \/\/ SIDE_WRAP_EXPERIMENT_OVERLAY:[\s\S]*?\n  \}\n(?=  currentMesh = mesh;)/, '\n');
  source = source.replace("  if (mesh.sideWrapExperiment?.active) elements.modelState.textContent += ' + SIDE WRAP TEST';\n", '');
  source = source.replace(/  if \(mesh\.sideWrapExperiment\?\.active && elements\.depthDiagnostics\) \{[\s\S]*?\n  \}\n\n(?=  const mirrorText =)/, '');
  source = source.replace("  if (mesh.sideWrapExperiment?.active) elements.meshStats.textContent += ` · side-wrap ${mesh.sideWrapExperiment.vertexCount.toLocaleString()}v/${mesh.sideWrapExperiment.triangleCount.toLocaleString()}t`;\n", '');
  source = source.replace(/(elements\.modelState\.classList\.add\('ready'\);)\s*(?=const mirrorText =)/, '$1\n\n  ');
  if (/wrapObject|sideWrapExperiment|SIDE_WRAP_EXPERIMENT_OVERLAY/.test(source)) {
    throw new Error('Side-wrap preview could not be fully disconnected from the production viewer.');
  }
  source = source.replace(
    "  elements.modelState.textContent = mesh.depthFusion?.active ? 'DEPTH-ASSISTED HULL' : 'SILHOUETTE HULL';",
    "  elements.modelState.textContent = mesh.depthFusion?.active\n"
      + "    ? (mesh.depthFusion?.partRegionDiagnostics?.regionConstrainedDepthSampleCount ? 'PART-AWARE DEPTH HULL' : 'DEPTH-ASSISTED HULL')\n"
      + "    : 'SILHOUETTE HULL';"
  );
  source = source.replace(
    "      + ' Experimental cross-view profile shaping is disabled after the v0.5.5/v0.5.6 character regressions.';",
    "      + ' Profile-shape experiments remain disabled; part IDs are linked only when independent 3D tracks agree across views.';"
  );
  const diagnosticsMarker = "  const mirrorText = mesh.mirroredViews.length ? ` · ${mesh.mirroredViews.length} mirrored view(s)` : '';\n";
  const partDiagnostics = `
  if (elements.depthDiagnostics && mesh.depthFusion?.partRegionDiagnostics) {
    const parts = mesh.depthFusion.partRegionDiagnostics;
    const featureSummary = (parts.featureCounts || [])
      .map((item) => item.angleDegrees + '° ' + item.balanced + ' / ' + item.detected)
      .join(', ');
    elements.depthDiagnostics.textContent += ' Part-aware regions · ' + (parts.segmentedRegionCount || 0)
      + ' components across ' + (parts.segmentedViewCount || 0) + ' real views · '
      + (parts.partTrackCount || 0) + ' shared part-region groups · '
      + (parts.supportedPointTrackCount || 0) + ' 3D landmark tracks assigned · '
      + (parts.regionConstrainedDepthSampleCount || 0) + ' part-constrained depth samples. '
      + 'Balanced features by angle (selected / detected): ' + (featureSummary || 'not available')
      + '. Components are image regions, not guessed anatomical names.';
  }
`;
  source = insertAfterOnce(source, diagnosticsMarker, `\n${partDiagnostics}\n`, 'Part-aware regions ·', 'part-region viewer diagnostics');
  write(file, source);
}

function patchAuditCore() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  const wrapExport = "    ['src/core/front-side-wrap.js', ['buildFrontCenteredSideWrap']],\n";
  source = insertAfterOnce(
    source,
    wrapExport,
    "    ['src/core/part-regions.js', ['buildPartRegionMap', 'getPartRegionAt', 'balanceFeaturesByPartRegions', 'buildCrossViewPartTracks']],\n",
    "'src/core/part-regions.js'",
    'part-region module export expectation'
  );
  source = replaceOnce(
    source,
    "'src/core/front-side-wrap.js', 'src/core/profile-fusion.js',",
    "'src/core/front-side-wrap.js', 'src/core/part-regions.js', 'src/core/profile-fusion.js',",
    "'src/core/part-regions.js', 'src/core/profile-fusion.js'",
    'required core file list'
  );
  source = insertAfterOnce(
    source,
    "'tests/turntable-depth.test.js',",
    " 'tests/part-regions.test.js',",
    "'tests/part-regions.test.js'",
    'required part-region test path'
  );
  const turntableCatch = '  } catch (error) { fail(`Turntable depth fusion tests failed: ${error.stack || error.message}`); }\n';
  const regionTest = `  try {
    const { runPartRegionTests } = await import('./part-regions.test.js');
    const result = runPartRegionTests();
    console.log('✓ Part-region segmentation and cross-view identity passed ' + result.regions + ' regions, ' + result.linkedParts + ' shared part groups, ' + result.supportedPointTracks + ' supported 3D tracks.');
  } catch (error) { fail('Part-region correspondence tests failed: ' + (error.stack || error.message)); }
`;
  source = insertAfterOnce(source, turntableCatch, regionTest, 'runPartRegionTests', 'part-region unit-test stage');
  write(file, source);
}

function patchDocumentation() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = readme.replace(/\*\*Current baseline: v\d+\.\d+\.\d+\.\*\*/, `**Current baseline: v${version}.**`);
  if (!readme.toLowerCase().includes('part-aware region correspondence')) {
    const anchor = '- Uses v0.5.9 multi-view landmark tracks for production orthographic depth support.';
    const at = readme.indexOf(anchor);
    if (at >= 0) {
      const end = readme.indexOf('\n', at);
      const bullet = '- Adds **part-aware region correspondence**: edge-bounded CIELab components are segmented in each genuine view, landmark features are balanced across those components, and a shared region identity is accepted only when at least two independent 3D point tracks connect it across three or more views. Local depth triangles are constrained to those shared region groups; uncertain regions retain the existing conservative fallback. This remains deterministic image segmentation, not semantic AI or anatomical naming.\n';
      readme = `${readme.slice(0, end + 1)}${bullet}${readme.slice(end + 1)}`;
    }
  }
  if (!readme.toLowerCase().includes('guarded pair-local depth')) {
    const marker = '- Requires at least two independent depth maps to agree before carving behind a measured surface.';
    const at = readme.indexOf(marker);
    if (at >= 0) {
      const bullet = '- Adds **guarded pair-local depth**: camera-pair matches that cannot be assembled into a 3+ view track may contribute only when at least six matches in the same two-view image-region group form at least two bounded local triangles. These patches receive reduced confidence, remain tied to their exact camera pair, and never create shared part identities. The two-map vote, 45% carving cap, and watertight fallback remain in force. This is additional measured local geometry, not a complete model.\n';
      readme = `${readme.slice(0, at)}${bullet}${readme.slice(at)}`;
    }
  }
  readme = readme.replace(
    '- Adds a **Side-to-front wrap preview**: genuine Right/Left side silhouettes are bent along quarter-circle arcs that start on the Front centerline. The two translucent sheets intentionally overlap the front-facing surface. This is a viewport-only experiment and is excluded from OBJ/GLB exports; it does not change the production hull.',
    '- Retires the previous viewport-only side-wrap overlay; it was not part of the exported geometry and did not improve reconstruction.'
  );
  readme = readme.replace(
    '- Coarse color/height regions are not semantic labels. The system does not yet know what constitutes a face, hair mass, arm, hand, garment, or connected body component.',
    '- Part-region identities are based on edge-bounded image components linked by consistent 3D landmarks. They are not human-readable labels such as eye, nose, hair, hand, or sleeve, and cannot infer hidden anatomy without image evidence.'
  );
  readme = readme.replace(
    'The v0.5.10 side-wrap preview is an explicit geometry visualization, not a quality claim. A fresh browser result must be reviewed at front, diagonal, side, and rear rotations before describing the maintained character output as improved.',
    'The v0.6.0 part-region stage changes which evidence can contribute to local depth geometry; it is not yet a verified complete character reconstruction. A fresh browser result must be reviewed at front, diagonal, side, and rear rotations before describing the maintained character output as improved.'
  );
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace(/^\*\*Current application baseline:\*\*.*$/m,
    `**Current application baseline:** ` + '`v' + version + '`' + ` — retains globally fitted 3+ view tracks for shared region identity and adds guarded 2-view local depth patches only when a camera-pair / image-region group forms multiple bounded triangles. The pair-local path never creates a shared part identity; occupancy changes still require independent camera-map agreement, the 45% carving cap, and a watertight result. Visual validation on the maintained character remains pending.`);
  roadmap = roadmap.replace('## Experiment — v0.5.10 side-to-front wrap preview', '## Withdrawn — v0.5.10 side-to-front wrap preview');
  roadmap = roadmap.replace('## Upcoming — v0.6.0: part-aware shape reconstruction and global alignment', '## Next major target — globally regularized, part-aware 3D surface reconstruction');
  if (!roadmap.includes('## Implemented — v0.6.2 guarded pair-local depth')) {
    const section = `## Implemented — v${version} guarded pair-local depth (synthetic validation passed; maintained character review pending)

- [x] Preserve the strict 3+ genuine-view fitter for shared landmark tracks and cross-view part-region identity.
- [x] Retain otherwise-unlinked, mutual pair matches only when they pass the existing appearance, vertical, triangulation, and all-silhouette checks.
- [x] Require at least six matches in the same two-view segmented-region pair and at least two bounded local Delaunay triangles before admitting pair-only depth.
- [x] Keep pair-only samples separate from 3+ view identities, lower their confidence, and key them to the exact camera pair and local source regions.
- [x] Preserve the two-independent-map carving vote, 45% volume-loss limit, and watertight-mesh fallback.
- [x] Add regression tests proving pair-only local patches alter the production occupancy volume while keeping the exported mesh closed.
- [ ] Review the maintained character at front, diagonal, side, and rear angles. Synthetic tests do not prove that its face, hair, limbs, or clothing are correct.
- [ ] Build a globally regularized, connected, part-aware surface only after real multi-angle captures support stable component identity and depth.

`;
    const anchor = '## Implemented — v0.6.0 part-region correspondence foundation';
    if (roadmap.includes(anchor)) roadmap = roadmap.replace(anchor, `${section}${anchor}`);
    else roadmap = `${section}\n${roadmap}`;
  }
  if (!roadmap.includes('## Implemented — v0.6.0 part-region correspondence foundation')) {
    const anchor = '## Completed — v0.4.8 multi-view color continuity';
    const section = `## Implemented — v0.6.0 part-region correspondence foundation (visual validation pending)

- [x] Segment each genuine foreground view into deterministic CIELab edge-bounded image components at a mobile-safe working resolution.
- [x] Balance FAST/BRIEF feature selection over image components so high-frequency clothing patterns cannot monopolize the correspondence budget.
- [x] Link components across views only through at least two independent, globally fitted 3+ view 3D landmark tracks.
- [x] Reject region-graph unions that would assign two different components from the same view to one shared part identity.
- [x] Constrain local Delaunay depth groups to a shared cross-view part-region identity when one is supported; preserve the prior appearance-region fallback elsewhere.
- [x] Report segmented component counts, linked region groups, supporting 3D tracks, and per-view feature balancing in the viewer.
- [x] Retire the viewport-only side-wrap overlay from production; it never altered exported geometry.
- [ ] Inspect the maintained character's head, face/hair boundary, torso, sleeves, skirt, and legs from front, diagonal, side, and rear angles. Synthetic graph tests do not prove these components are anatomically correct.
- [ ] Extend stable part-region boundaries into a globally regularized connected surface only after the maintained-character evidence confirms region identity is reliable.

`;
    if (roadmap.includes(anchor)) roadmap = roadmap.replace(anchor, `${section}${anchor}`);
  }
  write(roadmapFile, roadmap);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace(/^> \*\*Application baseline:\*\*.*$/m,
    `> **Application baseline:** v${version} · **Current capability:** the production mesh remains a silhouette hull refined by guarded orthographic local depth. 3+ view landmark tracks alone assign shared part-region identities. Separate 2-view tracks may add depth only when at least six matches in the same local region produce multiple bounded Delaunay triangles; they never create a global part identity. Two independent depth-map views must still agree, and the 45% occupancy cap plus watertight fallback remain mandatory. This is deterministic image geometry, not semantic AI or complete anatomy. Visual validation remains mandatory.`);
  if (!handoff.includes('**v0.6.0 part-region correspondence rule:**')) {
    const anchor = '- **v0.5.9 shared landmark-track rule:**';
    const at = handoff.indexOf(anchor);
    if (at >= 0) {
      const end = handoff.indexOf('\n', at);
      const rule = '- **v0.6.0 part-region correspondence rule:** `src/core/part-regions.js` builds edge-bounded CIELab image components per genuine view and balances the feature budget across them. A shared region identity requires at least two independent, globally fitted 3+ view landmark tracks and a one-region-per-view conflict check. Only region groups meeting this rule can constrain local Delaunay depth groups; unsupported samples keep the v0.5.9 appearance/height grouping. These identities are image components, not labels such as eye, nose, hair, or arm.\n';
      handoff = `${handoff.slice(0, end + 1)}${rule}${handoff.slice(end + 1)}`;
    }
  }
  handoff = handoff.replace(
    '- `src/core/part-correspondence.js` — foreground-patch Lab appearance descriptors, conservative color-aware feature matching, and non-semantic appearance-region keys.',
    '- `src/core/part-correspondence.js` — foreground-patch Lab appearance descriptors and conservative color-aware feature matching.\n- `src/core/part-regions.js` — edge-bounded CIELab image segmentation, region-balanced feature sampling, and conflict-safe multi-view part-region identity graph.'
  );
  handoff = handoff.replace(
    '- `src/core/front-side-wrap.js` — viewport-only quarter-arc side-profile sheets that intentionally meet/overlap at the Front centerline.',
    '- `src/core/front-side-wrap.js` — retired viewport-only side-wrap experiment; it is isolated from production geometry.'
  );
  if (!handoff.includes('**v0.6.2 guarded pair-local depth rule:**')) {
    const ruleAnchor = '- **v0.6.1 visible-surface projection rule:**';
    const at = handoff.indexOf(ruleAnchor);
    if (at >= 0) {
      const end = handoff.indexOf('\n', at);
      const rule = '- **v0.6.2 guarded pair-local depth rule:** retain only pair matches that cannot be assembled into a 3+ view candidate for the separate local path. Require at least six matches in the same two-view region group and at least two bounded local triangles; limit them to the exact camera pair and source foreground mask. Use reduced confidence, keep the pair-only count separate from global 3+ view tracks, and preserve the two-map vote, 45% carving cap, and watertight fallback. Pair-only matches never assign shared part identity.\n';
      handoff = `${handoff.slice(0, end + 1)}${rule}${handoff.slice(end + 1)}`;
    }
  }
  write(handoffFile, handoff);

  const docsFile = 'docs/reconstruction-pipeline.md';
  let docs = read(docsFile);
  docs = docs.replace(/^# Unflatten reconstruction pipeline — v\d+\.\d+\.\d+$/m, `# Unflatten reconstruction pipeline — v${version}`);
  const title = `# Unflatten reconstruction pipeline — v${version}\n`;
  if (!docs.includes('## v0.6.0: edge-bounded part-region graph')) {
    const section = `
## v0.6.0: edge-bounded part-region graph

The previous side-wrap overlay has been removed from the production viewer because it never changed the exported mesh. The new stage changes the evidence used by orthographic depth fusion instead of drawing a separate diagnostic sheet.

For each genuine foreground view, buildPartRegionMap downsamples to a bounded working resolution and constructs a four-neighbor CIELab pixel graph. A Felzenszwalb-Huttenlocher component criterion preserves strong color/line-art boundaries and merges weak neighboring differences. The compact region labels remain at working resolution; source-photo feature coordinates are mapped into that grid on demand to keep mobile memory bounded. The feature budget is then distributed round-robin across detected regions so plaid, repeated linework, or other high-frequency textures cannot monopolize the FAST/BRIEF matches.

A component does not receive a shared identity merely because two patches have similar color. Candidate 3D landmark tracks must first pass the existing three-genuine-view requirement, least-squares orthographic fit, vertical/reprojection limits, and all-silhouette containment. The region graph then counts independent accepted 3D point tracks between component pairs. It accepts a link only with at least two independent point tracks and refuses any union that would place two different components from one image in the same group. Only groups spanning three or more views become shared part-region tracks.

When building local Delaunay depth maps, samples with a verified shared part-region identity are grouped by that identity and exact camera-pair key. This prevents a triangle from bridging unrelated image components merely because they share a broad hue/height band. Samples without enough component evidence retain the previous appearance/height grouping; weak new evidence cannot disable the silhouette fallback or force a guessed part identity. The viewer reports detected components, linked groups, supporting 3D tracks, and balanced feature counts per direction.

This is a deterministic, local image-vision stage—not semantic AI. The identities do not intrinsically mean eye, eyebrow, nose, face, hair, sleeve, or leg. Semantic naming, reliable part-boundary correspondence, dense continuous surface fitting, and maintained-character visual acceptance remain future work. A region count or watertight mesh is not proof of correct anatomy.
`;
    docs = docs.replace(title, `${title}${section}`);
  }
  if (!docs.includes('## Guarded pair-local depth evidence (v0.6.2)')) {
    const pairwiseSection = `
## Guarded pair-local depth evidence (v${version})

The 3+ genuine-view landmark fitter remains the only route to a shared cross-view region identity. A separate local path now retains mutually matched feature pairs that cannot be assembled into a 3+ view candidate. These pair-only matches are not upgraded into global tracks and cannot assign anatomical or shared part labels.

A camera pair contributes pair-only depth only when at least six matches survive descriptor uniqueness, foreground appearance checks, normalized-height tolerance, turntable triangulation, and containment inside every genuine silhouette. The matches must belong to one bounded pair of per-view CIELab components and form at least two local Delaunay triangles under the same edge-length and depth-spread limits used by the depth-map rasterizer. Pair-only samples receive a reduced confidence weight and remain keyed to their exact camera pair and local image region. The rasterizer stays inside the source foreground mask.

Pair-only maps do not bypass the two-independent-camera occlusion vote, the maximum 45% occupancy-loss guard, or the requirement that the extracted surface remain watertight. When the evidence cannot satisfy all gates, the original silhouette volume is restored. Diagnostics keep 3+ view shared tracks and pair-only local tracks separate so a larger sample count cannot be mistaken for stronger global correspondence.

This improves the use of measured geometry where a surface is visible in two adjacent views, but it is still sparse orthographic depth over a visual hull—not full photogrammetry, semantic reconstruction, or a learned image-to-3D model. Hidden concavities, unseen back-side details, facial anatomy, and continuous gaming/sculpting-grade surfaces remain unobserved unless the source images provide evidence. Synthetic regression fixtures verify that pair-only patches alter the volume without breaking topology; the maintained character still requires visual review.
`;
    docs += pairwiseSection;
  }
  write(docsFile, docs);
}

patchPrepareAudit();
patchTurntableDepth();
patchReconstructor();
patchViewer();
patchAuditCore();
patchDocumentation();
console.log(`✓ v${version} reconstruction preflight applied: edge-bounded regions, conflict-safe 3+ view identities, and guarded pair-local depth.`);
