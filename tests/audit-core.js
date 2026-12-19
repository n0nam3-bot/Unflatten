import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'n0nam3-bot';
const REPOSITORY = 'Unflatten';
const BRANCH = 'main';
const INDEX_START = '<!-- RAW_FILE_URL_INDEX:START -->';
const INDEX_END = '<!-- RAW_FILE_URL_INDEX:END -->';
const errors = [];

function walk(directory, relative = '') {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const output = [];
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '_site' || entry.name === 'node_modules' || entry.name === 'temp') continue;
    const absolute = path.join(directory, entry.name);
    const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) output.push(...walk(absolute, nextRelative));
    else if (entry.isFile() && !(nextRelative.startsWith('uploads/') && entry.name.endsWith('.zip'))) output.push(nextRelative);
  }
  return output;
}
function fail(message) { errors.push(message); }
function isExternal(reference) {
  return /^(?:[a-z]+:)?\/\//i.test(reference) || /^(?:data|blob|mailto|tel):/i.test(reference) || reference.startsWith('#');
}
function resolveLocalReference(fromFile, reference) {
  const cleanReference = reference.split(/[?#]/, 1)[0];
  if (!cleanReference || isExternal(reference)) return;
  const resolved = cleanReference.startsWith('/')
    ? path.join(ROOT, cleanReference.slice(1))
    : path.resolve(path.dirname(fromFile), cleanReference);
  if (!fs.existsSync(resolved)) fail(`Broken local reference: ${path.relative(ROOT, fromFile)} -> ${reference}`);
}
function validateBalanced(source, file) {
  let braces = 0, parentheses = 0, brackets = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index], next = source[index + 1];
    if (lineComment) { if (current === '\n') lineComment = false; continue; }
    if (blockComment) { if (current === '*' && next === '/') { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (current === '\\') escaped = true;
      else if (current === quote) quote = null;
      continue;
    }
    if (current === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (current === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (current === '"' || current === "'" || current === '`') { quote = current; continue; }
    if (current === '{') braces += 1;
    if (current === '}') braces -= 1;
    if (current === '(') parentheses += 1;
    if (current === ')') parentheses -= 1;
    if (current === '[') brackets += 1;
    if (current === ']') brackets -= 1;
    if (braces < 0 || parentheses < 0 || brackets < 0) break;
  }
  if (braces !== 0 || parentheses !== 0 || brackets !== 0 || quote || blockComment) fail(`Unbalanced syntax delimiters in ${path.relative(ROOT, file)}`);
}
function buildFileIndexEntries(allFiles) {
  return [...allFiles].sort((a, b) => a.localeCompare(b))
    .map((file) => `- \`${file}\` — https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/${file}`).join('\n');
}
function updateFileIndex(allFiles) {
  const indexPath = path.join(ROOT, 'FILE_INDEX.md');
  if (!fs.existsSync(indexPath)) { fail('FILE_INDEX.md is missing; cannot regenerate the raw URL index.'); return; }
  const source = fs.readFileSync(indexPath, 'utf8');
  const start = source.indexOf(INDEX_START), end = source.indexOf(INDEX_END);
  if (start < 0 || end < 0 || end <= start) { fail('FILE_INDEX.md raw URL markers are missing or out of order.'); return; }
  const replacement = `${INDEX_START}\n${buildFileIndexEntries(allFiles)}\n${INDEX_END}`;
  fs.writeFileSync(indexPath, `${source.slice(0, start)}${replacement}${source.slice(end + INDEX_END.length)}`);
}
function validateFileIndex(allFiles) {
  const indexPath = path.join(ROOT, 'FILE_INDEX.md');
  if (!fs.existsSync(indexPath)) { fail('FILE_INDEX.md is missing; raw URL index cannot be verified.'); return; }
  const source = fs.readFileSync(indexPath, 'utf8');
  const start = source.indexOf(INDEX_START), end = source.indexOf(INDEX_END);
  if (start < 0 || end < 0 || end <= start) { fail('FILE_INDEX.md raw URL markers are missing or out of order.'); return; }
  const actual = source.slice(start + INDEX_START.length, end).trim();
  if (actual !== buildFileIndexEntries(allFiles)) fail('FILE_INDEX.md is stale. Run node tests/audit.js --update-file-index to regenerate it.');
}
function validateHtml(html, htmlPath) {
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) resolveLocalReference(htmlPath, match[1]);
  const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]);
  if (new Set(ids).size !== ids.length) fail('index.html contains duplicate element IDs.');
  if (!/<html\b/i.test(html) || !/<\/html>/i.test(html)) fail('index.html is missing its document boundary.');
  const expectedVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const appVersion = html.match(/src="src\/ui\/app\.js\?v=([^"]+)"/)?.[1];
  const stylesheetVersion = html.match(/href="styles\.css\?v=([^"]+)"/)?.[1];
  if (appVersion !== expectedVersion) fail('index.html app module cache version must match package.json (' + expectedVersion + ').');
  if (stylesheetVersion !== expectedVersion) fail('index.html stylesheet cache version must match package.json (' + expectedVersion + ').');
  for (const relative of walk(ROOT).filter((file) => file.startsWith('src/'))) {
    if (!relative.endsWith('.js') && !relative.endsWith('.mjs')) continue;
    const moduleSource = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    for (const match of moduleSource.matchAll(/(?:from\s*|import\s*)['\"]((?:\.\.?\/)[^'\"]+\.js)\?v=([^'\"]+)['\"]/g)) {
      if (match[2] !== expectedVersion) fail(`${relative} internal module cache versions must match package.json (${expectedVersion}).`);
    }
  }
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const tagStack = [];
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi)) {
    if (match[0].startsWith('<!--')) continue;
    const tag = match[1].toLowerCase();
    if (/^<\//.test(match[0])) {
      const openTag = tagStack.pop();
      if (openTag !== tag) fail(`HTML tag mismatch in index.html: expected </${openTag || 'none'}> but found </${tag}>.`);
    } else if (!/\/>$/.test(match[0]) && !voidTags.has(tag)) tagStack.push(tag);
  }
  if (tagStack.length) fail(`index.html has unclosed HTML tags: ${tagStack.join(', ')}.`);
  const importMap = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!importMap) fail('index.html is missing its Three.js import map.');
  else { try { JSON.parse(importMap[1]); } catch (error) { fail(`Invalid import map JSON: ${error.message}`); } }
}
async function validateModuleExports() {
  const expected = [
    ['src/core/reconstructor.js', ['reconstructFromImages', 'getReconstructionStages', 'estimateModelDimensions', 'selectFacingView']],
    ['src/core/template-fitting.js', ['fitTemplateProfiles', 'fitContourComponentTracks', 'sampleTemplateViewColor', 'repairSmallBoundaryLoops', 'reconstructTemplateGuidedMesh']],
    ['src/core/surface-refinement.js', ['refineMeshToObservedDepth']],
    ['src/core/depth-fusion.js', ['estimateDenseDepthFusion', 'isDepthCarvingWithinSafetyLimit', 'isVoxelOccludedByDepth', 'triangulateDepthMatch']],
    ['src/core/turntable-depth.js', ['estimateTurntableDepthFusion', 'isVoxelInFrontOfTurntableDepth', 'isVoxelOccludedByTurntableDepth', 'triangulateTurntableFeatureMatch', 'triangulateLocalDepthSamples', 'fitOrthographicLandmarkTrack', 'optimizeTurntableAzimuths']],
    ['src/core/turntable-coordinates.js', ['estimateSilhouetteCenterX', 'imagePixelToHeightNormalizedPoint', 'projectHeightNormalizedPoint', 'normalizedVolumePointToHeightUnits']],
    ['src/core/front-side-wrap.js', ['buildFrontCenteredSideWrap']],
    ['src/core/part-regions.js', ['buildPartRegionMap', 'getPartRegionAt', 'balanceFeaturesByPartRegions', 'buildCrossViewPartTracks']],
    ['src/core/profile-fusion.js', ['createHorizontalProfileDistanceMap', 'createCrossViewProfileField', 'isHeadProfileWithinSafetyLimit', 'smoothCrossViewIntersection']],
    ['src/core/camera-geometry.js', ['detectBriefFeatures', 'matchBriefFeatures', 'estimateFundamentalMatrixRansac', 'estimateRelativeCameraPose', 'analyzeMultiViewGeometry', 'optimizeCameraPoseGraph']],
    ['src/utils/image-processing.js', ['createSilhouetteMask', 'prepareViewSilhouettes', 'cleanSilhouetteMask', 'getMaskBounds', 'mirrorSilhouetteView', 'createBorderBackgroundMask']],
    ['src/utils/photo-collection.js', ['mergePhotoFiles', 'removePhotoAt', 'createNextViewAngle', 'normalizeViewAngles', 'inferViewDirectionFromFilename', 'findDuplicatePhotoFiles']],
    ['src/utils/color-projection.js', ['blendFacingViewColors']],
    ['src/utils/view-visibility.js', ['createViewDepthBuffer', 'isPointVisibleInView']],
    ['src/utils/negative-space.js', ['createProtectedNegativeSpaceMask', 'preserveProtectedAirChannels']],
    ['src/utils/mesh-exporters.js', ['meshToOBJ', 'createBufferGeometry', 'createTextureAtlasTexture', 'downloadOBJ', 'downloadCompressedOBJ', 'createCompressedOBJBlob', 'createGLBBlob', 'downloadGLB', 'downloadCompressedGLB', 'createQuantizedGLBBlob', 'downloadQuantizedGLB', 'srgbToLinearChannel', 'srgbColorsToLinear', 'optimizeMeshForExport']]
  ];
  for (const [relative, exportsNeeded] of expected) {
    try {
      const loaded = await import(pathToFileURL(path.join(ROOT, relative)).href);
      for (const name of exportsNeeded) if (!(name in loaded)) fail(`${relative} is missing expected export: ${name}`);
    } catch (error) { fail(`Could not import ${relative}: ${error.message}`); }
  }
}
async function runTests() {
  try {
    const { runReleasePreflightTests } = await import('./release-preflight.test.js');
    const result = runReleasePreflightTests();
    console.log(`✓ Release preflight is repeatable (${result.version}; prepare ${result.prepareRuns}×; legacy compatibility ${result.legacyRuns}×; visible-surface and pairwise-depth patches preserved).`);
  } catch (error) { fail(`Release preflight regression tests failed: ${error.stack || error.message}`); }
  try {
    const { runTemplateFittingTests } = await import('./template-fitting.test.js');
    const result = await runTemplateFittingTests();
    console.log('✓ Template-guided component-profile fitting passed ('
      + result.views + ' genuine views; ' + result.samples + ' profile sections; '
      + result.components + ' closed components; ' + result.vertices.toLocaleString()
      + ' vertices; watertight=' + result.watertight + ').');
  } catch (error) { fail('Template-guided component-profile tests failed: ' + (error.stack || error.message)); }
  try {
    const { runTextureAtlasTests } = await import('./template-texture-atlas.test.js');
    const result = await runTextureAtlasTests();
    console.log(`✓ Per-triangle multi-view UV atlas passed (${result.views} genuine views; ${result.atlas} atlas; ${result.texturedTriangles} textured triangles; ${result.exportedVertices.toLocaleString()} seam-preserving vertices; embedded PNG ${result.embeddedPngBytes} bytes).`);
  } catch (error) { fail(`Multi-view UV texture atlas tests failed: ${error.stack || error.message}`); }
  try {
    const { runSilhouetteCleanupTests } = await import('./silhouette-cleanup.test.js');
    const result = await runSilhouetteCleanupTests();
    console.log(`✓ Silhouette and reconstruction tests passed (${result.componentCount} components, ${result.removedPixelCount} noise pixels removed, ${result.filledHolePixels} pinhole pixels filled).`);
  } catch (error) { fail(`Silhouette cleanup tests failed: ${error.stack || error.message}`); }
  try {
    const { runPhotoCollectionTests } = await import('./photo-collection.test.js');
    const result = await runPhotoCollectionTests();
    console.log(`✓ Photo collection and directional slot tests passed (${result.directions.join(', ')}).`);
  } catch (error) { fail(`Photo collection unit tests failed: ${error.stack || error.message}`); }
  try {
    const { runReconstructionQualityTests } = await import('./reconstruction-quality.test.js');
    const result = runReconstructionQualityTests();
    console.log(`✓ Reconstruction quality regressions passed (${Object.keys(result).join(', ')}).`);
  } catch (error) { fail(`Reconstruction quality tests failed: ${error.stack || error.message}`); }
  try {
    const { runNegativeSpaceTests, runNegativeSpaceIntegrationTests } = await import('./negative-space.test.js');
    const unit = runNegativeSpaceTests();
    const integration = await runNegativeSpaceIntegrationTests();
    console.log(`✓ Feature-preserving negative-space tests passed (${unit.horizontalGapPixels} horizontal pixels, ${unit.verticalGapPixels} vertical pixels, ${integration.protectedVoxels} protected volume voxels; watertight=${integration.watertight}).`);
  } catch (error) { fail(`Negative-space preservation tests failed: ${error.stack || error.message}`); }
  try {
    const { runDepthFusionTests } = await import('./depth-fusion.test.js');
    const result = await runDepthFusionTests();
    console.log(`✓ Legacy perspective-stereo helpers passed (${result.semiDenseSamples} synthetic samples; ${result.densePixels} supported pixels; ${result.supportedViews} views; safety fallback verified).`);
  } catch (error) { fail(`Legacy depth utility tests failed: ${error.stack || error.message}`); }
  try {
    const { runTurntableDepthTests, runTurntableDepthIntegrationTests, runSparseTurntableDepthIntegrationTests, runTurntableCameraCalibrationIntegrationTests } = await import('./turntable-depth.test.js');
    const result = await runTurntableDepthTests();
    const integration = await runTurntableDepthIntegrationTests();
    const sparseIntegration = await runSparseTurntableDepthIntegrationTests();
    const calibrationIntegration = await runTurntableCameraCalibrationIntegrationTests();
    console.log(`✓ Orthographic turntable depth fusion passed (${result.depthSamples} global landmarks; ${result.pairwiseOnlyLocalTracks} guarded pair-only tracks / ${result.pairwiseOnlyTriangles} bounded local triangles / ${result.pairwiseCarvedVoxels} production voxels carved; sparse case ${result.sparseDepthSamples} landmarks / ${result.sparsePairCount} pairs / ${result.sparseDensePixels} local pixels; ${result.sparseSupportedViews} views; standard production ${integration.carvedVoxels} voxels carved; sparse production ${sparseIntegration.carvedVoxels} voxels carved; ${sparseIntegration.triangles.toLocaleString()} triangles; watertight=${sparseIntegration.watertight}; calibrated yaw ${calibrationIntegration.rmsBeforePixels.toFixed(2)} → ${calibrationIntegration.rmsAfterPixels.toFixed(2)} px / ${calibrationIntegration.carvedVoxels} voxels / watertight=${calibrationIntegration.watertight}; weak-view fallback verified).`);
  } catch (error) { fail(`Turntable depth fusion tests failed: ${error.stack || error.message}`); }
  try {
    const { runTurntableCalibrationTests } = await import('./turntable-calibration.test.js');
    const result = runTurntableCalibrationTests();
    console.log(`✓ Constrained turntable yaw bundle adjustment passed (${result.tracks} global tracks; reprojection ${result.rmsBeforePixels.toFixed(2)} → ${result.rmsAfterPixels.toFixed(2)} px; cardinal-only underconstrained fallback; robust outlier fit; fixed-camera observation coverage guard).`);
  } catch (error) { fail(`Turntable camera calibration tests failed: ${error.stack || error.message}`); }
  try {
    const { runPartRegionTests } = await import('./part-regions.test.js');
    const result = runPartRegionTests();
    console.log('✓ Part-region segmentation and cross-view identity passed ' + result.regions + ' regions, ' + result.linkedParts + ' shared part groups, ' + result.supportedPointTracks + ' supported 3D tracks.');
  } catch (error) { fail('Part-region correspondence tests failed: ' + (error.stack || error.message)); }
  try {
    const { runSurfaceRefinementTests } = await import('./surface-refinement.test.js');
    const result = runSurfaceRefinementTests();
    console.log(`✓ Graph-regularized observed-depth fitting passed (${result.movedVertices} directly measured vertices; ${result.graphRegularizedVertices} graph-adjusted vertices; ${result.graphHaloVertices} one-ring halo vertices; halo max ${result.graphMaximumHaloDisplacement.toFixed(4)} units; hidden/distant vertices preserved; triangle geometry retained).`);
  } catch (error) { fail(`Observed-depth surface refinement tests failed: ${error.stack || error.message}`); }
  try {
    const { runSurfaceRefinementProductionIntegrationTests } = await import('./surface-refinement.test.js');
    const result = await runSurfaceRefinementProductionIntegrationTests();
    console.log(`✓ Production graph-regularized depth fitting passed (${result.supportedViews} supported views; ${result.globalTracks} global tracks; ${result.visibleDepthObservations} raw depth samples / ${result.measuredMapRefinedVertices} moved vertices; controlled coherent surface ${result.directlyMovedVertices} measured + ${result.graphHaloVertices} one-ring halo vertices moved (halo max ${result.graphMaximumHaloDisplacement.toFixed(4)} units) / ${result.topologyRejectedVertices} local corrections rejected; ${result.triangles.toLocaleString()} triangles; watertight=${result.watertight}).`);
  } catch (error) { fail(`Production observed-depth surface fitting tests failed: ${error.stack || error.message}`); }
  try {
    const { runViewVisibilityTests } = await import('./view-visibility.test.js');
    const result = runViewVisibilityTests();
    console.log('✓ Occlusion-aware multi-view surface projection passed (' + result.rasterizedPixels.toLocaleString() + ' rasterized pixels; hidden rear surfaces rejected; non-square shared-scale projection verified).');
  } catch (error) { fail('Visible-surface projection tests failed: ' + (error.stack || error.message)); }
  try {
    const { runFrontSideWrapTests } = await import('./front-side-wrap.test.js');
    const result = runFrontSideWrapTests();
    console.log(`✓ Side-to-front wrap experiment passed (${result.sideAngles.join('° / ')}° views; ${result.vertices.toLocaleString()} overlay vertices; ${result.triangles.toLocaleString()} triangles; ${result.frontOverlapVertices} front-center overlaps).`);
  } catch (error) { fail(`Side-to-front wrap tests failed: ${error.stack || error.message}`); }
  try {
    const { runProfileFusionTests, runProfileFusionIntegrationTests } = await import('./profile-fusion.test.js');
    const unit = runProfileFusionTests();
    const integration = await runProfileFusionIntegrationTests();
    console.log(`✓ Experimental profile math remains isolated (${unit.cardinalViews} cardinal views); production profile shaping withdrawn=${integration.profileShapingWithdrawn}; restored mesh watertight=${integration.watertight}.`);
  } catch (error) { fail(`Cross-view profile fusion tests failed: ${error.stack || error.message}`); }
  try {
    const { runCameraGeometryTests, runCameraGeometryIntegrationTests } = await import('./camera-geometry.test.js');
    const unit = runCameraGeometryTests();
    const integration = await runCameraGeometryIntegrationTests();
    console.log(`✓ Camera geometry tests passed (${unit.poseGraphEdges} pose-graph edges, ${integration.pairCount} all-pairs checks).`);
  } catch (error) { fail(`Camera geometry tests failed: ${error.stack || error.message}`); }
  try {
    const { runIsosurfaceTopologyTests } = await import('./isosurface-topology.test.js');
    const result = await runIsosurfaceTopologyTests();
    console.log(`✓ High-resolution isosurface topology tests passed (${result.triangles.toLocaleString()} triangles; ${result.boundaryEdges} boundary edges; watertight=true).`);
  } catch (error) { fail(`Isosurface topology tests failed: ${error.stack || error.message}`); }
  try {
    const { runExportOptimizationTests } = await import('./export-optimization.test.js');
    const result = await runExportOptimizationTests();
    console.log(`✓ Export optimization and compression round-trip tests passed (${result.originalTriangles} → ${result.optimizedTriangles} triangles; OBJ ${(result.fullResolutionOBJBytes / (1024 * 1024)).toFixed(2)} MiB → ${(result.compressedOBJBytes / (1024 * 1024)).toFixed(2)} MiB gzip; float GLB test ${(result.sourceGLBBytes / (1024 * 1024)).toFixed(2)} MiB → ${(result.compressedGLBBytes / (1024 * 1024)).toFixed(2)} MiB gzip; compact GLB ${(result.compactGLBBytes / (1024 * 1024)).toFixed(2)} MiB (${(result.compactGLBReduction * 100).toFixed(1)}% smaller combined geometry payload) → ${(result.compactGLBGzipBytes / (1024 * 1024)).toFixed(2)} MiB gzip; watertight=${result.watertight}).`);
  } catch (error) { fail(`Export optimization tests failed: ${error.stack || error.message}`); }
}
async function main() {
  const allFiles = walk(ROOT).sort((a, b) => a.localeCompare(b));
  const updateIndex = process.argv.includes('--update-file-index') || process.argv.includes('--update-handoff-index');
  const required = [
    '.github/workflows/deploy-and-audit.yml', 'uploads/.gitkeep', 'HANDOFF.md', 'README.md', 'ROADMAP.md', 'scripts/apply-depth-free-space-carving.mjs',
    'FILE_INDEX.md', 'index.html', 'styles.css', 'src/ui/app.js', 'src/core/reconstructor.js', 'src/core/template-fitting.js', 'tests/template-fitting.test.js',
    'src/utils/image-processing.js', 'src/utils/mesh-exporters.js', 'src/utils/photo-collection.js', 'src/utils/color-projection.js', 'tests/audit.js',
    'src/utils/view-visibility.js', 'src/utils/negative-space.js', 'src/core/depth-fusion.js', 'src/core/turntable-depth.js', 'src/core/turntable-coordinates.js', 'src/core/front-side-wrap.js', 'src/core/part-regions.js', 'src/core/profile-fusion.js', 'src/core/surface-refinement.js',
    'tests/release-preflight.test.js', 'tests/template-texture-atlas.test.js', 'tests/turntable-calibration.test.js', 'tests/surface-refinement.test.js', 'tests/silhouette-cleanup.test.js', 'tests/photo-collection.test.js', 'tests/reconstruction-quality.test.js', 'tests/negative-space.test.js', 'tests/depth-fusion.test.js', 'tests/turntable-depth.test.js', 'tests/part-regions.test.js', 'tests/view-visibility.test.js', 'tests/front-side-wrap.test.js', 'tests/profile-fusion.test.js', 'tests/isosurface-topology.test.js', 'tests/export-optimization.test.js', 'package.json'
  ];
  for (const file of required) if (!fs.existsSync(path.join(ROOT, file))) fail(`Required project file is missing: ${file}`);
  const htmlPath = path.join(ROOT, 'index.html');
  if (fs.existsSync(htmlPath)) validateHtml(fs.readFileSync(htmlPath, 'utf8'), htmlPath);
  const cssPath = path.join(ROOT, 'styles.css');
  if (fs.existsSync(cssPath)) {
    const css = fs.readFileSync(cssPath, 'utf8');
    validateBalanced(css, cssPath);
    for (const match of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) resolveLocalReference(cssPath, match[1].trim());
    for (const match of css.matchAll(/@import\s+["']([^"']+)["']/gi)) resolveLocalReference(cssPath, match[1]);
  }
  for (const relative of allFiles.filter((file) => file.endsWith('.js') || file.endsWith('.mjs'))) {
    const absolute = path.join(ROOT, relative);
    const syntax = spawnSync(process.execPath, ['--check', absolute], { encoding: 'utf8' });
    if (syntax.status !== 0) fail(`JavaScript syntax error in ${relative}: ${(syntax.stderr || syntax.stdout).trim()}`);
    const source = fs.readFileSync(absolute, 'utf8');
    // Release patchers embed import-shaped source snippets in template strings.
    // Their output targets are verified by preflight execution and the complete
    // source audit; a regex over the patcher's string literals is not an import parser.
    if (relative.startsWith('scripts/apply-') || relative === 'scripts/prepare-audit.mjs') continue;
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*)["']([^"']+)["']/g)) {
      const specifier = match[1];
      if (specifier.startsWith('.') || specifier.startsWith('/')) resolveLocalReference(absolute, specifier);
    }
  }
  if (updateIndex) updateFileIndex(allFiles);
  validateFileIndex(allFiles);
  await validateModuleExports();
  await runTests();
  if (errors.length) {
    console.error(`\nUNFLATTEN AUDIT FAILED (${errors.length} error(s))`);
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`UNFLATTEN AUDIT PASSED — ${allFiles.length} repository files checked.`);
  console.log('✓ Required files, HTML references, CSS delimiters, JavaScript syntax, relative imports, module exports, and FILE_INDEX.md are valid.');
  if (updateIndex) console.log('✓ FILE_INDEX.md raw URL index regenerated.');
}
main().catch((error) => { console.error(`Audit runner failed: ${error.stack || error.message}`); process.exitCode = 1; });
