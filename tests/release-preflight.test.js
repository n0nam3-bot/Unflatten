import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
    assert.ok(roadmap.includes(`Current application baseline:** ` + '`v' + packageVersion + '`'));
    assert.ok(handoff.includes(`Application baseline:** v${packageVersion}`));
    const initialProxyVersion = handoffInput.match(/^- The v(\d+\.\d+\.\d+) proxy has no licensed base mesh,/m)?.[1];
    const preparedProxyVersion = handoff.match(/^- The v(\d+\.\d+\.\d+) proxy has no licensed base mesh,/m)?.[1];
    assert.ok(initialProxyVersion, 'the source Handoff must contain its current template-proxy invariant');
    assert.equal(preparedProxyVersion, initialProxyVersion,
      'repeated release preparation must not downgrade the current template-proxy invariant');
    assert.ok(roadmap.includes(roadmapCapability),
      'preflight patchers must preserve the newer roadmap capability summary');
    assert.ok(handoff.includes(handoffCapability),
      'preflight patchers must preserve the newer handoff capability summary');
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
      || secondPrepare.includes('edge-preserving template color sampling applied'),
    'release preparation must invoke the v0.7.9 edge-preserving color patcher');
    assert.ok(templateFitting.includes('const maximumEdgeDistance = 0.22'),
      'release preparation must preserve contrast-aware foreground color interpolation');
    assert.ok(templateTests.includes('high-contrast source texels must not be averaged into a grey fringe'),
      'template color regressions must protect crisp face and line-art boundaries');
    assert.ok(firstPrepare.includes('edge-preserving template color sampling applied')
      || secondPrepare.includes('edge-preserving template color sampling applied'),
    'release preparation must invoke the v0.7.9 edge-preserving color patcher');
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
      releaseLabelsSynchronized: true
    };
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
