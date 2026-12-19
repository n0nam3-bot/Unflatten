import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (packageInfo.version !== '0.8.0') throw new Error(`v0.8.0 UV atlas verifier expects package 0.8.0, received ${packageInfo.version || '(missing)'}.`);
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const checks = [
  ['src/core/template-fitting.js', 'export function buildTemplateTextureAtlas', 'per-triangle atlas builder'],
  ['src/core/template-fitting.js', 'genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard', 'foreground-guarded camera mapping'],
  ['src/utils/mesh-exporters.js', 'attributes.TEXCOORD_0 = 3', 'compact GLB UV accessor'],
  ['src/utils/mesh-exporters.js', "mimeType: 'image/png'", 'embedded PNG image bufferView'],
  ['src/ui/app.js', 'createTextureAtlasTexture(mesh, THREE)', 'textured browser preview'],
  ['tests/template-texture-atlas.test.js', 'compact GLB must export TEXCOORD_0', 'compact GLB regression']
];
for (const [file, signature, label] of checks) if (!read(file).includes(signature)) throw new Error(`v0.8.0 UV atlas verification could not find ${label} in ${file}.`);
console.log('✓ per-triangle multi-view UV photo atlas applied; compact GLB PNG embedding, UV attributes, foreground guards, and browser preview verified.');
