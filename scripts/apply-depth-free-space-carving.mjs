import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, source) => fs.writeFileSync(path.join(ROOT, relative), source);

function replaceOnce(source, before, after, marker, label) {
  if (source.includes(marker)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Depth free-space patch could not uniquely locate ${label}.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchDepthModule() {
  const file = 'src/core/turntable-depth.js';
  let source = read(file);
  source = replaceOnce(
    source,
    '/** Remove voxels lying behind a locally supported turntable depth sample. */',
    '/**\n * Identify candidate free-space voxels in front of a locally supported visible\n * surface. Voxels behind that first-visible sample are interior or unobserved;\n * they are not evidence of empty space and must remain in the solid volume.\n */',
    'Voxels behind that first-visible sample are interior or unobserved',
    'depth predicate documentation'
  );
  source = replaceOnce(
    source,
    'export function isVoxelOccludedByTurntableDepth(point, depthFusion) {',
    'export function isVoxelInFrontOfTurntableDepth(point, depthFusion) {',
    'export function isVoxelInFrontOfTurntableDepth(point, depthFusion)',
    'production free-space predicate name'
  );
  source = replaceOnce(
    source,
    `    const behindSurface = map.nearIsMaximum\n      ? projected.depth < map.depth[index] - map.margin\n      : projected.depth > map.depth[index] + map.margin;\n    if (behindSurface) occlusionVotes += 1;\n  }\n  // One map cannot punch a hole: two independent genuine cameras must agree.\n  return occlusionVotes >= 2;`,
    `    // The map stores the first visible surface along this camera ray. Space\n    // nearer to the camera than that surface is observed free space; space\n    // behind it belongs to the solid interior or remains unknown.\n    const inFrontOfSurface = map.nearIsMaximum\n      ? projected.depth > map.depth[index] + map.margin\n      : projected.depth < map.depth[index] - map.margin;\n    if (inFrontOfSurface) occlusionVotes += 1;\n  }\n  // One map cannot punch a hole: two independent genuine cameras must agree\n  // that this voxel lies in front of their measured surfaces.\n  return occlusionVotes >= 2;`,
    'const inFrontOfSurface = map.nearIsMaximum',
    'first-visible depth sign convention'
  );
  if (!source.includes('export function isVoxelOccludedByTurntableDepth(point, depthFusion) {')) {
    source += `\n\n/** @deprecated Use isVoxelInFrontOfTurntableDepth; retained for compatibility. */\nexport function isVoxelOccludedByTurntableDepth(point, depthFusion) {\n  return isVoxelInFrontOfTurntableDepth(point, depthFusion);\n}\n`;
  }
  if (!source.includes('inFrontOfSurface') || !source.includes('return isVoxelInFrontOfTurntableDepth(point, depthFusion)')) {
    throw new Error('Depth free-space preflight did not produce the expected first-visible surface contract.');
  }
  write(file, source);
}

function patchReconstructor() {
  const file = 'src/core/reconstructor.js';
  let source = read(file);
  const currentImport = "import { estimateTurntableDepthFusion, isVoxelInFrontOfTurntableDepth }";
  if (!source.includes(currentImport)) {
    const oldImport = source.match(/^import \{ estimateTurntableDepthFusion, isVoxelOccludedByTurntableDepth \} from ('\.\/turntable-depth\.js\?v=\d+\.\d+\.\d+');$/m)?.[0];
    if (!oldImport) throw new Error('Depth free-space patch could not locate the reconstructor depth import.');
    source = source.replace(oldImport, oldImport.replace('isVoxelOccludedByTurntableDepth', 'isVoxelInFrontOfTurntableDepth'));
  }
  source = replaceOnce(
    source,
    'if (isVoxelOccludedByTurntableDepth(modelPoint, depthFusion)) {',
    'if (isVoxelInFrontOfTurntableDepth(modelPoint, depthFusion)) {',
    'if (isVoxelInFrontOfTurntableDepth(modelPoint, depthFusion))',
    'production free-space carving call'
  );
  write(file, source);
}

patchDepthModule();
patchReconstructor();
console.log('✓ v0.6.4 first-visible-surface free-space carving applied or safely recognized.');
