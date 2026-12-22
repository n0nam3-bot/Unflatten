import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function isVersionAtLeast(current, minimum) {
  const parse = (value) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
    return match ? match.slice(1).map((part) => Number(part)) : null;
  };
  const currentParts = parse(current);
  const minimumParts = parse(minimum);
  if (!currentParts || !minimumParts
    || [...currentParts, ...minimumParts].some((part) => !Number.isSafeInteger(part) || part < 0)) return false;
  for (let index = 0; index < 3; index += 1) {
    if (currentParts[index] !== minimumParts[index]) return currentParts[index] > minimumParts[index];
  }
  return true;
}

function runNode(projectRoot, relativeScript) {
  const result = spawnSync(process.execPath, [relativeScript], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024
  });
  assert.equal(
    result.status,
    0,
    `${relativeScript} must be repeatable.\n${result.stdout || ''}\n${result.stderr || ''}`
  );
  return result.stdout;
}

/** Verify the actual release patchers on an isolated copy, without altering the audit workspace. */
export function runReleasePreflightTests() {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'unflatten-preflight-'));
  try {
    fs.cpSync(ROOT, temporaryRoot, {
      recursive: true,
      filter(source) {
        const relative = path.relative(ROOT, source).split(path.sep).join('/');
        if (!relative) return true;
        if (['.git', 'node_modules', '_site', 'temp'].some((name) =>
          relative === name || relative.startsWith(`${name}/`))) return false;
        if (relative.startsWith('uploads/') && relative.endsWith('.zip')) return false;
        return true;
      }
    });

    const firstPrepare = runNode(temporaryRoot, 'scripts/prepare-audit.mjs');
    const secondPrepare = runNode(temporaryRoot, 'scripts/prepare-audit.mjs');
    const firstLegacy = runNode(temporaryRoot, 'scripts/apply-v048.mjs');
    const secondLegacy = runNode(temporaryRoot, 'scripts/apply-v048.mjs');

    const packageVersion = JSON.parse(
      fs.readFileSync(path.join(temporaryRoot, 'package.json'), 'utf8')
    ).version;
    const html = fs.readFileSync(path.join(temporaryRoot, 'index.html'), 'utf8');
    const readme = fs.readFileSync(path.join(temporaryRoot, 'README.md'), 'utf8');
    const roadmap = fs.readFileSync(path.join(temporaryRoot, 'ROADMAP.md'), 'utf8');
    const handoff = fs.readFileSync(path.join(temporaryRoot, 'HANDOFF.md'), 'utf8');
    const roadmapInput = fs.readFileSync(path.join(ROOT, 'ROADMAP.md'), 'utf8');
    const handoffInput = fs.readFileSync(path.join(ROOT, 'HANDOFF.md'), 'utf8');
    const roadmapCapability = roadmapInput.match(/^\*\*Current application baseline:\*\* `v\d+\.\d+\.\d+`(.*)$/m)?.[1];
    const handoffCapability = handoffInput.match(/^> \*\*Application baseline:\*\* v\d+\.\d+\.\d+(.*)$/m)?.[1];
    const reconstructor = fs.readFileSync(path.join(temporaryRoot, 'src/core/reconstructor.js'), 'utf8');
    const depth = fs.readFileSync(path.join(temporaryRoot, 'src/core/turntable-depth.js'), 'utf8');
    const depthTests = fs.readFileSync(path.join(temporaryRoot, 'tests/turntable-depth.test.js'), 'utf8');
    const surfaceRefinement = fs.readFileSync(path.join(temporaryRoot, 'src/core/surface-refinement.js'), 'utf8');
    const surfaceRefinementTests = fs.readFileSync(path.join(temporaryRoot, 'tests/surface-refinement.test.js'), 'utf8');

    assert.match(html, new RegExp(`styles\\.css\\?v=${packageVersion.replaceAll('.', '\\.')}"`));
    assert.ok(readme.includes(`Current baseline: v${packageVersion}.`));
    assert.ok(html.includes('Template-guided GLB exports include the multi-view UV photo atlas')
      && html.includes('OBJ remains vertex-color-only'),
    'the export guidance must distinguish photo-textured GLB from vertex-color OBJ output');
    assert.ok(roadmap.includes(`Current application baseline:** ` + '`v' + packageVersion + '`'));
    assert.ok(handoff.includes(`Application baseline:** v${packageVersion}`));
    assert.ok(handoff.includes('world-space upward Y gradient'),
      'the Handoff must preserve the physical SDF gradient orientation invariant');
    const proxyInvariantPattern = /^- The v\d+\.\d+\.\d+ (?:proxy has no licensed base mesh,|opt-in proxy includes [^\n]*)$/m;
    const initialProxyInvariant = handoffInput.match(proxyInvariantPattern)?.[0];
    const preparedProxyInvariant = handoff.match(proxyInvariantPattern)?.[0];
    assert.ok(initialProxyInvariant, 'the source Handoff must contain its current template-proxy invariant');
    assert.equal(preparedProxyInvariant, initialProxyInvariant,
      'repeated release preparation must not downgrade the current template-proxy invariant');
    assert.ok(roadmap.includes(roadmapCapability),
      'preflight patchers must preserve the newer roadmap capability summary');
    assert.ok(handoff.includes(handoffCapability),
      'preflight patchers must preserve the newer handoff capability summary');
    const pairDepthHeadings = roadmap.match(/^## Implemented — v\d+\.\d+\.\d+ guarded pair-local depth\b/gm) || [];
    assert.equal(pairDepthHeadings.length, 1,
      'repeated audit preparation must not duplicate the guarded pair-local depth roadmap section');
    assert.equal((handoff.match(/ZIP extraction is runner-local/g) || []).length, 1,
      'repeated audit preparation must preserve exactly one ZIP extraction invariant');
    assert.ok(roadmap.includes('constrained yaw-only camera-angle refinement'),
      'release preparation must not roll the roadmap back to the v0.6.2 summary');
    assert.ok(handoff.includes('constrained yaw-only camera-angle refinement'),
      'release preparation must not roll the handoff back to the v0.6.2 summary');
    assert.ok(reconstructor.includes('sampleVisibleColorPixel'),
      'legacy color patch must not remove the visible-surface sampler');
    assert.ok(depth.includes('pairwiseLocalTrackCount'),
      'part-aware preflight must not overwrite guarded pair-local depth');
    assert.ok(depth.includes('global-three-view-identities-plus-guarded-two-view-local-depth'));
    assert.ok(depth.includes('isVoxelInFrontOfTurntableDepth'),
      'production depth carving must use the explicit first-visible free-space predicate');
    assert.ok(depth.includes('const inFrontOfSurface = map.nearIsMaximum'),
      'a first-visible sample may carve only points in front of the observed surface');
    assert.ok(depth.includes('return isVoxelInFrontOfTurntableDepth(point, depthFusion)'),
      'the legacy predicate export must remain a compatibility alias');
    assert.ok(depthTests.includes('must not be carved away'),
      'depth regressions must prove that interior points are preserved');
    assert.ok(reconstructor.includes('refineMeshToObservedDepth'),
      'release patchers must preserve the production observed-depth mesh refinement call');
    assert.ok(surfaceRefinement.includes('findInvalidGeometryVertices'),
      'surface projection must keep the local geometric triangle validity gate');
    assert.ok(surfaceRefinement.includes('regularizeSurfaceCorrections'),
      'release preparation must preserve confidence-weighted mesh-graph regularization');
    assert.ok(surfaceRefinement.includes('maximumHaloFraction'),
      'unsupported transition vertices must retain a strict one-ring displacement cap');
    assert.ok(surfaceRefinement.includes('minimumFaceVertexNormalDot'),
      'graph regularization must reject edges that cross a sharp face-normal crease');
    assert.ok(surfaceRefinementTests.includes('perpendicular sheet must not receive halo movement'),
      'surface-refinement tests must keep a folded unobserved side sheet fixed');
    assert.ok(surfaceRefinementTests.includes('topologyRejectedVertexCount'),
      'production surface refinement must reject locally unsafe corrections without rolling back safe regions');
    assert.ok(surfaceRefinementTests.includes('hidden rear layer'),
      'surface-refinement tests must prove occluded geometry is not dragged onto a visible surface');
    assert.ok(surfaceRefinementTests.includes('next unsupported ring must remain exactly anchored'),
      'mesh graph fitting must not propagate beyond one edge-connected neighbor ring');
    const templateFitting = fs.readFileSync(path.join(temporaryRoot, 'src/core/template-fitting.js'), 'utf8');
    const templateTests = fs.readFileSync(path.join(temporaryRoot, 'tests/template-fitting.test.js'), 'utf8');
    const atlasTests = fs.readFileSync(path.join(temporaryRoot, 'tests/template-texture-atlas.test.js'), 'utf8');
    const templateQuality = fs.readFileSync(path.join(temporaryRoot, 'scripts/apply-template-quality.mjs'), 'utf8');
    if (isVersionAtLeast(packageVersion, '0.9.0')) {
      assert.ok(templateFitting.includes('buildViewSectionPlanes')
        && templateFitting.includes('evaluateViewConstrainedSectionDistance')
        && templateFitting.includes('genuine-view-projection-strip-intersection'),
      'v0.9.0+ releases must retain the genuine-view-constrained core cross-section implementation');
      assert.ok(templateTests.includes('camera silhouette support')
        && templateTests.includes('asymmetric right-side silhouette bounds'),
      'v0.9.0+ must test measured camera-bound preservation and asymmetric section fitting');
      assert.ok(templateFitting.includes('cappedViewConstrainedDistance(x, z, section.core.planes')
        && templateFitting.includes('const corePlanes = buildViewSectionPlanes(profile.viewBounds')
        && templateFitting.includes('photoX = inverseScalePoint(x, 0, coreWidthFactor)'),
      'v0.9.0+ must feed the measured section constraints into both production SDF geometry and inverse photo mapping');
    }
    assert.ok(templateQuality.includes('atlasLimitationPattern'),
      'release preparation must preserve current and future v0.8.x UV-atlas Handoff labels on repeat runs');
    assert.ok(templateFitting.includes('normalizeTemplateShapeAdjustments'),
      'the template fitter must preserve bounded Fit Studio controls');
    assert.ok(templateFitting.includes('const correctedCoreWidth = (t) => 1')
      && templateFitting.includes('buildViewSectionPlanes'),
      'Fit Studio width controls must scale genuine-view cross-section constraints rather than restore fixed ellipse shaping');
    assert.ok(templateFitting.includes('legGapOffset'),
      'Fit Studio lower-limb spacing must remain independently adjustable');
    assert.ok(templateTests.includes('non-zero Fit Studio values must actually deform the generated surface'),
      'Fit Studio regressions must check generated geometry, not just the stored slider values');
    assert.ok(html.includes('Template-guided is the active browser development path')
      && !html.includes('the stable visual hull stays the default'),
      'the browser must identify Template-guided as the active path and never advertise the blocky hull as stable/default');
    assert.ok(handoff.includes('Current development path:** Template-guided'),
      'the engineering handoff must describe Template-guided as the current development path');
    assert.ok(!readme.includes('default directional visual hull')
      && !readme.includes('the directional visual-hull default is unchanged'),
      'current README text must not describe the blocky visual hull as the default');
    assert.match(html, /<option value="template-guided" selected>/,
      'Template-guided must be the browser default while the model is under active development');
    assert.match(html, /Directional visual hull · blocky legacy fallback/,
      'the blocky visual-hull path must be labeled as a legacy fallback, not stable');
    assert.ok(templateFitting.includes('photoProjectionPositions')
      && templateFitting.includes('pre-adjustment-measured-photo-space'),
      'Fit Studio releases must preserve inverse-mapped photo coordinates after shape changes');
    assert.ok(templateFitting.includes('buildTemplateViewDepthBuffer(projectionMesh'),
      'UV visibility must be tested in the same original camera coordinate space as the source image');
    assert.ok(templateFitting.includes('Math.round(resolution * 0.90 * widthExpansion)')
      && templateFitting.includes('Math.round(resolution * 0.66 * depthExpansion)'),
      'horizontal grid counts must grow with the adjusted envelope to preserve voxel spacing');
    assert.ok(templateFitting.includes('48, 156') && templateFitting.includes('32, 116'),
      'grid caps must leave room for the full positive Fit Studio adjustment range on desktop');
    assert.ok(templateFitting.includes('gridSpacing'),
      'Fit Studio must report its actual world-space voxel spacing');
    assert.ok(fs.readFileSync(path.join(temporaryRoot, 'tests/template-texture-atlas.test.js'), 'utf8').includes('original photo-space coordinates'),
      'atlas regressions must check that deformation does not move texture sample coordinates');
    assert.ok(templateFitting.includes("const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount)"),
      'release preparation must preserve the independent measured lower-limb depth track');
    assert.ok(templateFitting.includes('supportedLegDepthSamples'),
      'release preparation must preserve lower-limb depth diagnostics');
    assert.ok(templateTests.includes('side-supported lower limbs must use measured depth'),
      'the limb-depth patch must retain its volumetric side-profile regression');
    assert.ok(templateTests.includes('connected sleeve/torso masks must still produce a rounded arm-depth envelope'),
      'connected side masks must retain volumetric sleeve coverage');
    assert.ok(firstPrepare.includes('side-view limb volume fitting applied')
      || secondPrepare.includes('side-view limb volume fitting applied')
      || templateFitting.includes("const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount)"),
    'release preparation must invoke or preserve the v0.7.8 limb-depth implementation');
    assert.ok(templateFitting.includes('const maximumEdgeDistance = 0.22'),
      'release preparation must preserve contrast-aware foreground color interpolation');
    assert.ok(templateTests.includes('high-contrast source texels must not be averaged into a grey fringe'),
      'template color regressions must protect crisp face and line-art boundaries');
    assert.ok(firstPrepare.includes('edge-preserving template color sampling applied')
      || secondPrepare.includes('edge-preserving template color sampling applied')
      || (isVersionAtLeast(packageVersion, '0.8.0') && templateFitting.includes('const maximumEdgeDistance = 0.22')),
    'release preparation must invoke or preserve the v0.7.9 edge-preserving color implementation');
    assert.ok(templateFitting.includes('const maximumEdgeDistance = 0.22'),
      'release preparation must preserve contrast-aware foreground color interpolation');
    assert.ok(templateTests.includes('high-contrast source texels must not be averaged into a grey fringe'),
      'template color regressions must protect crisp face and line-art boundaries');
    assert.ok(firstPrepare.includes('edge-preserving template color sampling applied')
      || secondPrepare.includes('edge-preserving template color sampling applied')
      || (isVersionAtLeast(packageVersion, '0.8.0') && templateFitting.includes('const maximumEdgeDistance = 0.22')),
    'release preparation must invoke or preserve the v0.7.9 edge-preserving color implementation');
    assert.ok(templateFitting.includes('buildTemplateTextureAtlas')
      && (templateFitting.includes('genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard')
        || templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')
        || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')
        || templateFitting.includes('pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation')),

    'the optional proxy must retain camera-facing, foreground- and depth-guarded per-triangle UV projection');
    assert.ok(templateFitting.includes('estimateSilhouetteCenterX')
      && templateFitting.includes('shared-widest-mid-body-foreground-run'),
    'template profiles and photo projections must share the production mid-body registration rule');
    assert.ok(templateFitting.includes('buildTemplateViewDepthBuffer')
      && templateFitting.includes('isTemplatePointFrontmost'),
    'template UV assignment must reject occluded mesh layers with a camera depth buffer');
    assert.ok(templateTests.includes('side registration must use the torso run instead of the bbox-centred detached arm'),
    'side-profile registration must cover a bounding-box offset regression');
    
    assert.ok(templateFitting.includes('armDepthCenterSeparation'),
      'release preparation must preserve side-view sleeve separation diagnostics');
    assert.ok(templateTests.includes('bounded depth stagger instead of collapsing into one side-view ribbon'),
      'release preparation must preserve the mirrored sleeve-depth regression');
    assert.ok(templateFitting.includes("const thumbShapes = ['left', 'right']"),
      'release preparation must preserve fused thumb volume construction');
    assert.ok(templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')
      || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')
      || templateFitting.includes('pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation'),
      'release preparation must preserve aspect-correct, seven-sample, bidirectional UV visibility');
    assert.ok(templateFitting.includes('tolerancePerSourcePixel') && templateFitting.includes('maximumSourceDistance'),
      'UV visibility must use source-pixel-aware depth tolerances and bounded sample lookup');

    assert.ok(templateFitting.includes('bounded-local-observed-surface-color-with-neutral-unsupported-core')
      && templateTests.includes('front/back photographs must not be projected onto an unobserved top-facing surface')
      && templateTests.includes('distant unsupported underside must remain neutral'),
    'release preparation must preserve conservative local color continuation and neutral unsupported crown/underside regressions');
    assert.ok(templateFitting.includes("shape: 'anterior-head-face-band'")
      && templateFitting.includes('front-camera-owns-temple-to-chin-anterior-head-band')
      && templateFitting.includes('fillUnobservedFaceColors')
      && templateFitting.includes('retainedFaceRelief')
      && templateTests.includes('lateral temple surface of the same face')
      && templateTests.includes('nose-tip protrusion')
      && atlasTests.includes('lateral temple beyond the narrow central face ellipse')
      && templateTests.includes('posterior depth track'),
    'release preparation must preserve posterior arm placement, temple-to-chin facial ownership, and measured nose-profile relief');

    const meshExporters = fs.readFileSync(path.join(temporaryRoot, 'src/utils/mesh-exporters.js'), 'utf8');
    assert.ok(meshExporters.includes('attributes.TEXCOORD_0 = 3')
      && meshExporters.includes('baseColorTexture = { index: 0, texCoord: 0 }')
      && meshExporters.includes("mimeType: 'image/png'"),
    'the compact GLB must embed the UV atlas image and TEXCOORD_0 accessor');
    assert.ok(firstPrepare.includes('per-triangle multi-view UV photo atlas applied')
      || secondPrepare.includes('per-triangle multi-view UV photo atlas applied')
      || (isVersionAtLeast(packageVersion, '0.8.1') && templateFitting.includes('buildTemplateTextureAtlas')),
    'release preparation must invoke or preserve the v0.8.0 UV atlas implementation');
    assert.ok(firstPrepare.includes('v0.8.1 mirrored sleeve depth separation')
      || secondPrepare.includes('v0.8.1 mirrored sleeve depth separation')
      || (isVersionAtLeast(packageVersion, '0.8.1') && templateFitting.includes('armDepthCenterSeparation')),
    'release preparation must invoke or preserve the v0.8.1 appendage geometry implementation');
    assert.ok(atlasTests.includes('occluded triangles must use the neutral fallback tile'),
      'the UV atlas must cover hidden-layer rejection');
    assert.ok(atlasTests.includes('compact GLB must export TEXCOORD_0')
      && atlasTests.includes('the atlas PNG must be embedded inside the GLB binary chunk'),
    'release regressions must cover compact GLB UV and PNG embedding');
    assert.ok(firstPrepare.includes('guarded pair-local depth') || secondPrepare.includes('guarded pair-local depth'));
    assert.ok(firstLegacy.includes('Preserved existing color-consensus')
      || secondLegacy.includes('Preserved existing color-consensus'));

    return {
      version: packageVersion,
      prepareRuns: 2,
      legacyRuns: 2,
      preservedVisibleSurfaceProjection: true,
      preservedPairwiseDepth: true,
      preservedFirstVisibleFreeSpaceSemantics: true,
      preservedObservedDepthSurfaceRefinement: true,
      preservedMeshGraphRegularization: true,
      preservedTemplateLimbDepth: true,
      preservedEdgeAwareTemplateColor: true,
      preservedPerTriangleUVAtlas: true,
      releaseLabelsSynchronized: true
    };
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
