import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '0.8.5';
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, content) => fs.writeFileSync(path.join(ROOT, file), content);
const info = JSON.parse(read('package.json'));
if (info.version !== VERSION) {
  throw new Error(`v${VERSION} Fit Studio patch expects package ${VERSION}; received ${info.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}; refusing a partial update.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function insertAfterOnce(source, anchor, addition, marker, label) {
  if (source.includes(marker)) return source;
  const first = source.indexOf(anchor);
  if (first < 0 || source.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}.`);
  }
  const end = first + anchor.length;
  return source.slice(0, end) + addition + source.slice(end);
}

function patchTemplateGeometry() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const helper = `const TEMPLATE_SHAPE_ADJUSTMENT_KEYS = [
  'headWidth', 'headDepth', 'shoulderWidth', 'torsoWidth', 'torsoDepth',
  'armThickness', 'skirtFlare', 'legGap', 'legThickness', 'handSize'
];

/** Normalize user-directed Fit Studio controls to small, bounded percentages. */
export function normalizeTemplateShapeAdjustments(input = {}) {
  const values = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(TEMPLATE_SHAPE_ADJUSTMENT_KEYS.map((key) => {
    const value = Number(values[key]);
    return [key, clamp(Number.isFinite(value) ? value : 0, -35, 35)];
  }));
}

`;
  const smoothMinimumBlock = `function smoothMinimum(a, b, radius) {
  if (!(radius > 0)) return Math.min(a, b);
  const blend = clamp(0.5 + 0.5 * (b - a) / radius, 0, 1);
  return b * (1 - blend) + a * blend - radius * blend * (1 - blend);
}

`;
  source = replaceOnce(
    source,
    smoothMinimumBlock,
    smoothMinimumBlock + helper,
    'template shape adjustment helper insertion point'
  );
  source = replaceOnce(
    source,
    'async function buildSmoothUnionSurface({ profiles, tracks, targetHeight, resolution, dimensions, onProgress }) {',
    'async function buildSmoothUnionSurface({ profiles, tracks, targetHeight, resolution, dimensions, shapeAdjustments, onProgress }) {',
    'smooth-union surface adjustment options'
  );
  source = replaceOnce(
    source,
    '  const halfX = Math.max(0.36, dimensions.width * 0.5 + 0.105);\n  const halfZ = Math.max(0.23, dimensions.depth * 0.5 + 0.09);',
    `  const scale = (key) => 1 + (shapeAdjustments[key] || 0) / 100;
  const widthExpansion = Math.max(1, scale('headWidth'), scale('shoulderWidth'),
    scale('torsoWidth'), scale('skirtFlare'), scale('armThickness'), scale('legThickness'), scale('handSize'));
  const depthExpansion = Math.max(1, scale('headDepth'), scale('torsoDepth'),
    scale('armThickness'), scale('legThickness'), scale('handSize'));
  const halfX = Math.max(0.36, dimensions.width * 0.5 * widthExpansion + 0.105);
  const halfZ = Math.max(0.23, dimensions.depth * 0.5 * depthExpansion + 0.09);`,
    'adjustment-aware implicit grid bounds'
  );
  source = replaceOnce(
    source,
    `  const coreDepthScale = (t) => {
    const neckIn = smoothStep(0.195, 0.275, t);
    const neckOut = smoothStep(0.245, 0.345, t);
    return 0.95 - 0.28 * neckIn + 0.29 * neckOut + 0.09 * bodyTransition(t);
  };
  const coreSection = {`,
    `  const coreDepthScale = (t) => {
    const neckIn = smoothStep(0.195, 0.275, t);
    const neckOut = smoothStep(0.245, 0.345, t);
    return 0.95 - 0.28 * neckIn + 0.29 * neckOut + 0.09 * bodyTransition(t);
  };
  // Height-localized correction weights keep each control focused on one
  // broad body region and fade smoothly into its neighbors.
  const headInfluence = (t) => 1 - smoothStep(0.19, 0.29, t);
  const shoulderInfluence = (t) => smoothStep(0.245, 0.325, t) * (1 - smoothStep(0.405, 0.485, t));
  const torsoInfluence = (t) => smoothStep(0.31, 0.40, t) * (1 - smoothStep(0.545, 0.625, t));
  const skirtInfluence = (t) => smoothStep(0.435, 0.515, t) * (1 - smoothStep(0.685, 0.775, t));
  const correctedCoreWidth = (t) => coreScale(t) * (1
    + (scale('headWidth') - 1) * headInfluence(t)
    + (scale('shoulderWidth') - 1) * shoulderInfluence(t)
    + (scale('torsoWidth') - 1) * torsoInfluence(t)
    + (scale('skirtFlare') - 1) * skirtInfluence(t));
  const correctedCoreDepth = (t) => coreDepthScale(t) * (1
    + (scale('headDepth') - 1) * headInfluence(t)
    + (scale('torsoDepth') - 1) * torsoInfluence(t));
  const armThicknessScale = scale('armThickness');
  const legThicknessScale = scale('legThickness');
  const handSizeScale = scale('handSize');
  const legGapOffset = targetHeight * 0.06 * (shapeAdjustments.legGap || 0) / 100;
  const coreSection = {`,
    'height-localized Fit Studio influence fields'
  );
  source = replaceOnce(
    source,
    `    rx: (p, t) => p.width * coreScale(t),
    rz: (p, t) => p.depth * coreDepthScale(t)`,
    `    rx: (p, t) => p.width * correctedCoreWidth(t),
    rz: (p, t) => p.depth * correctedCoreDepth(t)`,
    'core-section width and depth corrections'
  );
  source = replaceOnce(
    source,
    `    const radiusZ = Math.max(0.014, Math.min(0.075, priorRadius * (1 - support) + measuredRadius * support));`,
    `    const radiusZ = Math.max(0.014, Math.min(0.075, priorRadius * (1 - support) + measuredRadius * support)) * armThicknessScale;`,
    'arm depth thickness adjustment'
  );
  source = replaceOnce(
    source,
    `        return Math.max(0.012, measured * attach);`,
    `        return Math.max(0.012, measured * attach * armThicknessScale);`,
    'arm width thickness adjustment'
  );
  source = replaceOnce(
    source,
    `        return Math.max(0.014, measured * attach);`,
    `        return Math.max(0.014, measured * attach * legThicknessScale);`,
    'leg width thickness adjustment'
  );
  source = replaceOnce(
    source,
    `        return Math.max(0.020, Math.min(0.078, prior * (1 - support) + measured * support));`,
    `        return Math.max(0.020, Math.min(0.078, prior * (1 - support) + measured * support)) * legThicknessScale;`,
    'leg depth thickness adjustment'
  );
  source = replaceOnce(
    source,
    `      cx: (p, t) => sampleContourTrack(track, clamp(t, track.start, track.end), 'centerX'),
      cz: (p) => (side === 'left' ? -1 : 1) * Math.max(0.018, p.depth * 0.17)`,
    `      cx: (p, t) => sampleContourTrack(track, clamp(t, track.start, track.end), 'centerX')
        + (side === 'left' ? -legGapOffset : legGapOffset) * smoothStep(0.585, 0.72, t),
      cz: (p) => (side === 'left' ? -1 : 1) * Math.max(0.018, p.depth * 0.17)`,
    'bilateral lower-leg spacing adjustment'
  );
  source = replaceOnce(
    source,
    `  const faceRadii = [
    Math.max(0.045, faceProfile.width * 0.60),
    targetHeight * 0.052,
    Math.max(0.030, faceProfile.depth * 0.40)
  ];`,
    `  const faceRadii = [
    Math.max(0.045, faceProfile.width * 0.60 * scale('headWidth')),
    targetHeight * 0.052,
    Math.max(0.030, faceProfile.depth * 0.40 * scale('headDepth'))
  ];`,
    'face core width and depth adjustment'
  );
  source = replaceOnce(
    source,
    `    faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62)
  ];`,
    `    faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62) * (1 + (scale('headDepth') - 1) * 0.5)
  ];`,
    'face core depth-center adjustment'
  );
  source = replaceOnce(
    source,
    `      radii: [targetHeight * 0.022, targetHeight * 0.033, palmDepth]`,
    `      radii: [targetHeight * 0.022 * handSizeScale, targetHeight * 0.033 * handSizeScale, palmDepth * handSizeScale]`,
    'palm volume adjustment'
  );
  source = replaceOnce(
    source,
    `      radii: [targetHeight * 0.012, targetHeight * 0.019, Math.max(targetHeight * 0.014, depth.radiusZ * 0.58)]`,
    `      radii: [targetHeight * 0.012 * handSizeScale, targetHeight * 0.019 * handSizeScale, Math.max(targetHeight * 0.014, depth.radiusZ * 0.58) * handSizeScale]`,
    'thumb volume adjustment'
  );
  source = replaceOnce(
    source,
    `        rx: Math.max(0.006, p.width * coreScale(sampleT)),
        rz: Math.max(0.006, p.depth * coreDepthScale(sampleT)),`,
    `        rx: Math.max(0.006, p.width * correctedCoreWidth(sampleT)),
        rz: Math.max(0.006, p.depth * correctedCoreDepth(sampleT)),`,
    'height-slice core correction application'
  );
  source = replaceOnce(
    source,
    `    faceCore: { center: faceCenter, radii: faceRadii },
    bounds: { halfX, halfY, halfZ }`,
    `    faceCore: { center: faceCenter, radii: faceRadii },
    shapeAdjustments: { ...shapeAdjustments },
    bounds: { halfX, halfY, halfZ }`,
    'surface correction diagnostics'
  );

  const functionStart = source.indexOf('export async function reconstructTemplateGuidedMesh(');
  const functionEnd = source.indexOf('\n}', functionStart);
  if (functionStart < 0 || functionEnd < 0) throw new Error('Could not locate template reconstruction function.');
  let reconstruction = source.slice(functionStart, functionEnd + 2);
  reconstruction = replaceOnce(
    reconstruction,
    `  const { profiles, views, targetHeight, dimensions } = fitted;`,
    `  const { profiles, views, targetHeight, dimensions } = fitted;
  const shapeAdjustments = normalizeTemplateShapeAdjustments(options.shapeAdjustments);`,
    'normalized Fit Studio values in reconstruction'
  );
  reconstruction = replaceOnce(
    reconstruction,
    `    profiles, tracks, targetHeight, resolution, dimensions, onProgress: options.onProgress`,
    `    profiles, tracks, targetHeight, resolution, dimensions, shapeAdjustments, onProgress: options.onProgress`,
    'Fit Studio values passed to the unified surface builder'
  );
  reconstruction = replaceOnce(
    reconstruction,
    `        atlasDimensions: [textureProjection.textureAtlas.width, textureProjection.textureAtlas.height]`,
    `        atlasDimensions: [textureProjection.textureAtlas.width, textureProjection.textureAtlas.height],
        shapeAdjustments: { ...shapeAdjustments }`,
    'Fit Studio adjustment diagnostics'
  );
  reconstruction = replaceOnce(
    reconstruction,
    `      appendageDiagnostics: surface.appendageDiagnostics,`,
    `      appendageDiagnostics: surface.appendageDiagnostics,
      shapeAdjustments: { ...shapeAdjustments },`,
    'exported Fit Studio adjustment metadata'
  );
  source = source.slice(0, functionStart) + reconstruction + source.slice(functionEnd + 2);
  write(file, source);
}

function patchMarkupAndStyles() {
  const file = 'index.html';
  let html = read(file);
  const panel = `
        <section id="fit-studio" class="fit-studio" hidden aria-label="Model Fit Studio">
          <div class="fit-studio-heading">
            <div><p class="eyebrow">MODEL FIT STUDIO</p><strong>Refine proportions</strong></div>
            <span class="fit-local-tag">LOCAL</span>
          </div>
          <p class="fit-studio-intro">Adjust the experimental surface by region. Small changes work best; these controls reshape the proxy but do not invent hidden anatomy.</p>
          <details class="fit-group" open>
            <summary>Head and upper body</summary>
            <div class="fit-control"><label for="fit-head-width">Head width <output id="fit-head-width-value">0%</output></label><input id="fit-head-width" data-fit-adjustment="headWidth" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-head-depth">Head depth <output id="fit-head-depth-value">0%</output></label><input id="fit-head-depth" data-fit-adjustment="headDepth" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-shoulder-width">Shoulder width <output id="fit-shoulder-width-value">0%</output></label><input id="fit-shoulder-width" data-fit-adjustment="shoulderWidth" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-torso-width">Torso width <output id="fit-torso-width-value">0%</output></label><input id="fit-torso-width" data-fit-adjustment="torsoWidth" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-torso-depth">Torso depth <output id="fit-torso-depth-value">0%</output></label><input id="fit-torso-depth" data-fit-adjustment="torsoDepth" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
          </details>
          <details class="fit-group">
            <summary>Arms, hands and legs</summary>
            <div class="fit-control"><label for="fit-arm-thickness">Sleeve thickness <output id="fit-arm-thickness-value">0%</output></label><input id="fit-arm-thickness" data-fit-adjustment="armThickness" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-hand-size">Hand size <output id="fit-hand-size-value">0%</output></label><input id="fit-hand-size" data-fit-adjustment="handSize" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-leg-gap">Leg spacing <output id="fit-leg-gap-value">0%</output></label><input id="fit-leg-gap" data-fit-adjustment="legGap" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
            <div class="fit-control"><label for="fit-leg-thickness">Leg thickness <output id="fit-leg-thickness-value">0%</output></label><input id="fit-leg-thickness" data-fit-adjustment="legThickness" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
          </details>
          <details class="fit-group">
            <summary>Clothing silhouette</summary>
            <div class="fit-control"><label for="fit-skirt-flare">Skirt flare <output id="fit-skirt-flare-value">0%</output></label><input id="fit-skirt-flare" data-fit-adjustment="skirtFlare" class="range-control" type="range" min="-35" max="35" value="0" step="1"></div>
          </details>
          <div class="fit-studio-actions">
            <button id="fit-reset" class="secondary-button" type="button" disabled>Reset values</button>
            <button id="fit-apply" class="primary-button" type="button" disabled>Apply corrections</button>
          </div>
          <p id="fit-note" class="fit-note" aria-live="polite">Reconstruct using Template-guided mode to enable these controls.</p>
        </section>
`;
  html = replaceOnce(
    html,
    `        </section>\n\n        <div class="setting-row" hidden style="display:none">`,
    `        </section>\n${panel}\n        <div class="setting-row" hidden style="display:none">`,
    'Fit Studio panel insertion point'
  );
  write(file, html);

  const cssFile = 'styles.css';
  let css = read(cssFile);
  const styles = `

/* Bounded local Fit Studio controls for the opt-in template surface. */
.fit-studio { margin: 3px 0 9px; padding: 10px; border: 1px solid #50613d; border-radius: 9px; background: #111923; }
.fit-studio[hidden] { display: none; }
.fit-studio-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.fit-studio-heading .eyebrow { margin: 0 0 3px; }
.fit-studio-heading strong { font-size: 11px; }
.fit-local-tag { color: var(--accent); font: 8px 'DM Mono', ui-monospace, monospace; letter-spacing: .8px; }
.fit-studio-intro, .fit-note { margin: 6px 0 8px; color: var(--quiet); font-size: 8px; line-height: 1.45; }
.fit-group { margin-top: 6px; border: 1px solid #303b4b; border-radius: 7px; background: #151d28; }
.fit-group summary { padding: 8px 9px; color: #cbd3df; font-size: 9px; font-weight: 800; cursor: pointer; }
.fit-group[open] summary { border-bottom: 1px solid #303b4b; }
.fit-control { padding: 7px 9px 1px; }
.fit-control label { display: flex; justify-content: space-between; gap: 8px; color: #d6dce5; font-size: 9px; font-weight: 700; }
.fit-control output { color: var(--accent); font: 9px 'DM Mono', ui-monospace, monospace; }
.fit-control .range-control { margin: 7px 0 5px; }
.fit-studio-actions { display: grid; grid-template-columns: 1fr 1.35fr; gap: 7px; margin-top: 9px; }
.fit-studio-actions .primary-button, .fit-studio-actions .secondary-button { min-height: 36px; margin: 0; justify-content: center; font-size: 9px; }
.fit-studio-actions .secondary-button { border: 1px solid #3b4658; background: #1b2430; color: var(--text); }
.fit-studio-actions button:disabled, .fit-control input:disabled { opacity: .38; cursor: not-allowed; }
`;
  if (!css.includes('.fit-studio {')) css += styles;
  write(cssFile, css);
}

function patchViewerFitStudio() {
  const file = 'src/ui/app.js';
  let source = read(file);
  source = replaceOnce(
    source,
    `  reconstructionMode: document.querySelector('#reconstruction-mode'),\n`,
    `  reconstructionMode: document.querySelector('#reconstruction-mode'),
  fitStudio: document.querySelector('#fit-studio'),
  fitSliders: [...document.querySelectorAll('[data-fit-adjustment]')],
  fitApply: document.querySelector('#fit-apply'),
  fitReset: document.querySelector('#fit-reset'),
  fitNote: document.querySelector('#fit-note'),
`,
    'Fit Studio viewer elements'
  );
  source = replaceOnce(
    source,
    `let currentMesh = null;\n`,
    `let currentMesh = null;
let templateViewsForRefit = null;
let templateResolutionForRefit = null;
`,
    'cached template views for local refitting'
  );

  const helperBlock = `
function readTemplateFitAdjustments() {
  return Object.fromEntries(elements.fitSliders.map((slider) => [
    slider.dataset.fitAdjustment, Number(slider.value) || 0
  ]));
}

function updateFitSliderOutputs() {
  elements.fitSliders.forEach((slider) => {
    const output = document.getElementById(slider.id + '-value');
    if (output) output.value = (Number(slider.value) > 0 ? '+' : '') + slider.value + '%';
  });
}

function syncFitStudioState() {
  if (!elements.fitStudio) return;
  const selected = elements.reconstructionMode?.value === 'template-guided';
  elements.fitStudio.hidden = !selected;
  const available = selected && !!templateViewsForRefit && !!currentMesh?.templateFit?.active;
  const disabled = !available || isProcessing;
  elements.fitSliders.forEach((slider) => { slider.disabled = disabled; });
  if (elements.fitApply) elements.fitApply.disabled = disabled;
  if (elements.fitReset) elements.fitReset.disabled = disabled;
  if (elements.fitNote) {
    elements.fitNote.textContent = available
      ? 'Values are percentage offsets from the measured proxy. Apply rebuilds the template surface and keeps your source photos local.'
      : 'Reconstruct using Template-guided mode to enable these controls.';
  }
}

async function applyTemplateFitAdjustments() {
  if (isProcessing || !templateViewsForRefit || !renderer) return;
  const adjustments = readTemplateFitAdjustments();
  const resolution = templateResolutionForRefit || getQualitySettings().resolution;
  const cameraPosition = camera?.position.clone();
  const cameraTarget = controls?.target.clone();
  isProcessing = true;
  elements.picker.disabled = true;
  elements.reconstruct.disabled = true;
  elements.exportOBJ.disabled = true;
  elements.exportOBJGzip.disabled = true;
  elements.exportGLB.disabled = true;
  elements.exportGLBCompact.disabled = true;
  elements.exportGLBGzip.disabled = true;
  syncFitStudioState();
  setProgress(0);
  updateStageState('carve', 0);
  setStatus('Refitting the local template surface with your Fit Studio corrections…');
  try {
    const reconstructed = await reconstructTemplateGuidedMesh(templateViewsForRefit, {
      resolution,
      targetHeight: 1.8,
      shapeAdjustments: adjustments,
      onProgress: ({ stage, overall, message }) => {
        setProgress(overall);
        setStatus(message);
        updateStageState(stage, overall);
      }
    });
    const mesh = optimizeMeshForExport(reconstructed);
    showMesh(mesh, false);
    if (cameraPosition && camera && cameraTarget && controls) {
      camera.position.copy(cameraPosition);
      controls.target.copy(cameraTarget);
      controls.update();
    }
    setProgress(100);
    updateStageState('complete', 100);
    const changed = Object.entries(adjustments).filter(([, value]) => value !== 0).length;
    setStatus('Fit Studio applied ' + changed + ' non-zero shape correction' + (changed === 1 ? '' : 's')
      + ' · ' + mesh.vertexCount.toLocaleString() + ' vertices · topology '
      + (mesh.surfaceDiagnostics?.watertight ? 'closed' : 'needs review')
      + '. Inspect the full orbit before exporting.');
  } catch (error) {
    setProgress(0);
    updateStageState('error', 0);
    setStatus('Fit Studio could not rebuild the surface: ' + (error.message || 'unknown error'));
    elements.exportOBJ.disabled = !currentMesh;
    elements.exportOBJGzip.disabled = !currentMesh || !SUPPORTS_COMPRESSED_OBJ;
    elements.exportGLB.disabled = !currentMesh;
    elements.exportGLBCompact.disabled = !currentMesh;
    elements.exportGLBGzip.disabled = !currentMesh || !SUPPORTS_COMPRESSED_GLB;
  } finally {
    isProcessing = false;
    renderFileList();
    syncFitStudioState();
  }
}
`;
  source = replaceOnce(
    source,
    `function getQualitySettings() {`,
    helperBlock + `\nfunction getQualitySettings() {`,
    'Fit Studio helper insertion point'
  );

  source = replaceOnce(
    source,
    `function showMesh(mesh) {`,
    `function showMesh(mesh, refitCamera = true) {`,
    'optional camera preservation during Fit Studio rebuilds'
  );
  source = replaceOnce(
    source,
    `  fitCamera();\n}`,
    `  if (refitCamera) fitCamera();
}`,
    'conditional viewer camera reset'
  );
  source = replaceOnce(
    source,
    `  currentMesh = null;\n  clearModel();`,
    `  currentMesh = null;
  templateViewsForRefit = null;
  templateResolutionForRefit = null;
  clearModel();`,
    'clear stale photo-based refit cache after photo changes'
  );
  source = insertAfterOnce(
    source,
    `    const templateViews = preparedViews.map((view, index) => ({\n      ...view,\n      angleDegrees: viewAngles[index],\n      direction: directions[index],\n      mirrored: false\n    }));\n`,
    `    templateViewsForRefit = templateMode ? templateViews : null;
    templateResolutionForRefit = templateMode ? resolution : null;
`,
    'templateViewsForRefit = templateMode ? templateViews : null',
    'template view cache insertion'
  );
  source = replaceOnce(
    source,
    `        targetHeight: 1.8,\n        onProgress: onReconstructionProgress`,
    `        targetHeight: 1.8,
        shapeAdjustments: readTemplateFitAdjustments(),
        onProgress: onReconstructionProgress`,
    'initial Fit Studio values during template reconstruction'
  );
  source = replaceOnce(
    source,
    `    showMesh(mesh);\n    setProgress(100);`,
    `    showMesh(mesh);
    syncFitStudioState();
    setProgress(100);`,
    'enable Fit Studio after initial template generation'
  );
  source = replaceOnce(
    source,
    `    isProcessing = false;\n    renderFileList();\n  }\n}`, 
    `    isProcessing = false;
    renderFileList();
    syncFitStudioState();
  }
}`,
    'restore Fit Studio controls after reconstruction'
  );
  source = insertAfterOnce(
    source,
    `elements.reconstruct.addEventListener('click', runReconstruction);\n`,
    `elements.reconstructionMode.addEventListener('change', syncFitStudioState);
elements.fitSliders.forEach((slider) => slider.addEventListener('input', updateFitSliderOutputs));
elements.fitApply.addEventListener('click', applyTemplateFitAdjustments);
elements.fitReset.addEventListener('click', () => {
  elements.fitSliders.forEach((slider) => { slider.value = '0'; });
  updateFitSliderOutputs();
  setStatus('Fit Studio values reset to neutral. Apply corrections to rebuild the neutral template surface.');
});
updateFitSliderOutputs();
syncFitStudioState();
`,
    'elements.fitApply.addEventListener',
    'Fit Studio viewer event listeners'
  );
  write(file, source);
}

function patchTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  source = replaceOnce(
    source,
    `import { fitTemplateProfiles, fitContourComponentTracks, sampleTemplateViewColor, repairSmallBoundaryLoops, reconstructTemplateGuidedMesh } from '../src/core/template-fitting.js';`,
    `import { fitTemplateProfiles, fitContourComponentTracks, sampleTemplateViewColor, repairSmallBoundaryLoops, reconstructTemplateGuidedMesh, normalizeTemplateShapeAdjustments } from '../src/core/template-fitting.js';`,
    'Fit Studio unit-test import'
  );
  source = insertAfterOnce(
    source,
    `export async function runTemplateFittingTests() {\n`,
    `  const normalizedFitAdjustments = normalizeTemplateShapeAdjustments({ headWidth: 99, legGap: -99, handSize: 12, unknownKey: 20 });
  assert.equal(normalizedFitAdjustments.headWidth, 35, 'Fit Studio adjustments must clamp excessive positive values');
  assert.equal(normalizedFitAdjustments.legGap, -35, 'Fit Studio adjustments must clamp excessive negative values');
  assert.equal(normalizedFitAdjustments.handSize, 12);
  assert.equal(Object.hasOwn(normalizedFitAdjustments, 'unknownKey'), false, 'Fit Studio must ignore unknown adjustment fields');
`,
    'normalizedFitAdjustments',
    'Fit Studio bounded-value regressions'
  );
  source = replaceOnce(
    source,
    `    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {\n      resolution: 96, profileSamples: 36\n    });`,
    `    const neutralContourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 48, profileSamples: 36
    });
    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 48, profileSamples: 36,
      shapeAdjustments: { headWidth: 8, headDepth: 6, shoulderWidth: 5, torsoWidth: 4,
        torsoDepth: 7, armThickness: 8, skirtFlare: 12, legGap: 8, legThickness: 4, handSize: 10 }
    });
    let maximumFitDisplacement = 0;
    for (let index = 0; index < Math.min(neutralContourMesh.positions.length, contourMesh.positions.length); index += 1) {
      maximumFitDisplacement = Math.max(maximumFitDisplacement,
        Math.abs(neutralContourMesh.positions[index] - contourMesh.positions[index]));
    }
    assert.ok(maximumFitDisplacement > 0.001,
      'non-zero Fit Studio values must actually deform the generated surface, not only update labels');
    assert.equal(contourMesh.templateFit.shapeAdjustments.headWidth, 8,
      'the exported template diagnostics must preserve the applied Fit Studio head-width correction');
    assert.equal(contourMesh.templateFit.shapeAdjustments.skirtFlare, 12);
    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.shapeAdjustments.legGap, 8,
      'the implicit surface diagnostics must record bounded bilateral leg spacing');`,
    'Fit Studio geometry regression and exported settings'
  );
  write(file, source);

  const preflightFile = 'tests/release-preflight.test.js';
  let preflight = read(preflightFile);
  preflight = insertAfterOnce(
    preflight,
    `    assert.ok(templateQuality.includes('atlasLimitationPattern'),\n      'release preparation must preserve current and future v0.8.x UV-atlas Handoff labels on repeat runs');\n`,
    `    assert.ok(templateFitting.includes('normalizeTemplateShapeAdjustments'),
      'the template fitter must preserve bounded Fit Studio controls');
    assert.ok(templateFitting.includes("const correctedCoreWidth = (t) => coreScale(t)"),
      'Fit Studio width controls must be applied as smooth height-localized deformations');
    assert.ok(templateFitting.includes('legGapOffset'),
      'Fit Studio lower-limb spacing must remain independently adjustable');
    assert.ok(templateTests.includes('non-zero Fit Studio values must actually deform the generated surface'),
      'Fit Studio regressions must check generated geometry, not just the stored slider values');
    assert.match(html, /<option value="template-guided" selected>/,
      'Template-guided must be the browser default while the model is under active development');
    assert.match(html, /Directional visual hull · blocky legacy fallback/,
      'the blocky visual-hull path must be labeled as a legacy fallback, not stable');
`,
    'normalizeTemplateShapeAdjustments',
    'Fit Studio release-preflight assertions'
  );
  const baselineLists = [
    ["['0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4']", "['0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5']", 2],
    ["['0.8.1', '0.8.2', '0.8.3', '0.8.4']", "['0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5']", 2]
  ];
  for (const [before, after, expected] of baselineLists) {
    if (preflight.includes(after)) continue;
    const count = preflight.split(before).length - 1;
    if (count !== expected) throw new Error(`v${VERSION} found ${count} version guards instead of ${expected} for ${before}.`);
    preflight = preflight.replaceAll(before, after);
  }
  write(preflightFile, preflight);
}

function patchDocumentation() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = replaceOnce(
    readme,
    `> **Current baseline: v0.8.4.**`,
    `> **Current baseline: v0.8.5.**`,
    'README current release label'
  );
  const readmeFitStudio = `## v0.8.5 Fit Studio — bounded local shape corrections

The maintained v0.8.4 export still used one procedural smooth-union proxy whose broad torso/garment profile could not be corrected independently after reconstruction. v0.8.5 adds a local Fit Studio to the opt-in template mode. Its bounded controls adjust head width/depth, shoulder and torso proportions, sleeve thickness, hand size, skirt flare, leg spacing and leg thickness. Each control is applied through a smooth height-localized deformation in the implicit surface before remeshing, color projection and UV assignment. Corrections are stored in the exported mesh diagnostics and can be reset to neutral. The directional visual-hull default is unchanged. This is a deterministic editing aid, not AI, semantic part recognition, a rig or hidden-anatomy completion; inspect the model from every angle and use small adjustments.

`;
  if (!readme.includes('## v0.8.5 Fit Studio')) {
    const anchor = '### v0.8.3 portrait-correct depth and local UV occlusion guards\n';
    readme = replaceOnce(readme, anchor, readmeFitStudio + anchor, 'v0.8.5 README section');
  }
  const readme084 = `### v0.8.4 world-space winding and top-bottom-surface fallback

The v0.8.3 orbit review showed dark, torn-looking patches at the hair crown, shoulder joins, skirt underside and legs even though the generated mesh passed its closed-edge topology check. The implicit grid's row index increases downward while physical world Y increases upward, so its finite-difference gradient must negate the derivative along the row index before orienting triangles. v0.8.4 corrects that world-space Y gradient and adds outward-normal regressions.

The same review showed that near-horizontal-facing surfaces could receive photographs from grazing front/side cameras. v0.8.4 routes top/bottom-dominant atlas faces to the safe vertex-color fallback and selects the front or back axial sample according to the surface normal. This is a winding and texture-projection correction, not semantic face/hair/garment reconstruction or unseen-geometry completion.

`;
  if (!readme.includes('### v0.8.4 world-space winding')) {
    const anchor = '### v0.8.3 portrait-correct depth and local UV occlusion guards\n';
    readme = replaceOnce(readme, anchor, readme084 + anchor, 'v0.8.4 README section');
  }
  write(readmeFile, readme);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace('Application baseline:** v0.8.4', 'Application baseline:** v0.8.5');
  const v084Invariant = '- The v0.8.4 template mesher must convert the downward-increasing voxel-row derivative into a world-space upward Y gradient before orienting triangles. UV photo assignment is limited to horizon-facing faces; top/bottom-dominant surfaces use the front/back axial vertex-color fallback. These changes address visible winding and texture-projection artifacts, not semantic anatomy, missing-camera geometry, or unobserved detail.';
  const fitInvariant = '- v0.8.5 adds a local Fit Studio to the opt-in proxy with bounded head, shoulder, torso, sleeve, skirt, hand and leg corrections. Each slider applies a smooth height-localized deformation and rebuilds the same implicit surface before photo color/UV projection; values are included in mesh diagnostics. The editor is deterministic and user-directed, not AI or semantic anatomy recovery. The older blocky directional visual-hull remains available as a coarse legacy fallback, not the target model quality.';
  let handoffLines = handoff.split(/\r?\n/);
  if (!handoffLines.includes(v084Invariant)) {
    const v083Index = handoffLines.findIndex((line) => line.startsWith('- The v0.8.3 opt-in proxy includes'));
    if (v083Index < 0) throw new Error('Could not locate the v0.8.3 Handoff invariant for the v0.8.4 migration note.');
    handoffLines.splice(v083Index + 1, 0, v084Invariant);
  }
  if (!handoffLines.includes(fitInvariant)) {
    const v084Index = handoffLines.indexOf(v084Invariant);
    if (v084Index < 0) throw new Error('Could not locate the v0.8.4 Handoff invariant for Fit Studio insertion.');
    handoffLines.splice(v084Index + 1, 0, fitInvariant);
  }
  handoff = handoffLines.join('\n');
  if (!handoff.includes('scripts/apply-v085.mjs')) {
    handoff = handoff.replace('`scripts/apply-v084.mjs`', '`scripts/apply-v084.mjs`, `scripts/apply-v085.mjs`');
  }
  handoff = handoff.replace(/None in v\d+\.\d+\.\d+\./, 'None in v0.8.5.');
  write(handoffFile, handoff);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace('**Current application baseline:** `v0.8.4`', '**Current application baseline:** `v0.8.5`');
  const roadmap085 = `## Implemented — v0.8.5 local Fit Studio (bounded proxy corrections; visual review pending)

- [x] Add a mobile-friendly local editor panel to the experimental template-guided mode while making Template-guided the browser's default development path; the older blocky visual hull remains an optional fallback.
- [x] Expose bounded head width/depth, shoulder width, torso width/depth, sleeve thickness, hand size, skirt flare, leg spacing and leg thickness controls.
- [x] Apply corrections through smooth height-localized SDF dimensions and bilateral leg offsets before isosurface extraction, texture projection and UV assignment.
- [x] Keep source photos in memory, preserve the current orbit on a correction rebuild, and record applied values in mesh diagnostics.
- [x] Add regressions for adjustment bounds, geometry-path integration and diagnostics.
- [ ] Use the maintained character to tune the corrections and review silhouette, face, sleeves, skirt hem, hands and rear transitions. The controls are an editing aid, not an automatic anatomy solver.

`;
  const roadmap084 = `## Implemented — v0.8.4 world-space mesh winding and top/bottom-surface texture fallback (synthetic regressions added; maintained-character review pending)

- [x] Correct the Y component of the SDF finite-difference gradient for the grid whose row index increases downward in world space.
- [x] Keep upward/downward-dominant triangles off grazing horizontal-camera UV projection; preserve source vertex colors via the neutral atlas fallback.
- [x] Select the front or back axial color source by the top/bottom surface normal's Z direction.
- [x] Add regressions for outward top/bottom normals, top/bottom-facing color sampling, and top/bottom-dominant atlas fallback.
- [ ] Re-export and inspect crown, shoulder/underarm joins, skirt underside, and lower legs from the maintained four-photo character; synthetic orientation tests are not visual acceptance.
- [ ] Continue the larger geometry roadmap: semantic/part-aware fitting and a verified deformable humanoid template remain unresolved.

`;
  const roadmapAnchor = '## Implemented — v0.8.3 portrait-aware depth visibility and triangle-edge protection';
  if (!roadmap.includes('## Implemented — v0.8.5 local Fit Studio')) {
    const anchor = roadmap.includes('## Implemented — v0.8.4 world-space mesh winding')
      ? '## Implemented — v0.8.4 world-space mesh winding'
      : roadmapAnchor;
    roadmap = replaceOnce(roadmap, anchor, roadmap085 + anchor, 'v0.8.5 Roadmap section');
  }
  if (!roadmap.includes('## Implemented — v0.8.4 world-space mesh winding')) {
    roadmap = replaceOnce(roadmap, roadmapAnchor, roadmap084 + roadmapAnchor, 'v0.8.4 Roadmap section');
  }
  write(roadmapFile, roadmap);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile);
  pipeline = pipeline.replace(/^# Unflatten reconstruction pipeline — .*$/m, '# Unflatten reconstruction pipeline — 0.8.5');
  const pipeline085 = `## v0.8.5: local template Fit Studio

The maintained v0.8.4 export still used one procedural smooth-union proxy whose broad torso/garment profile could not be corrected independently after reconstruction. The opt-in template mode now exposes bounded local controls for head width/depth, shoulder and torso proportions, sleeves, hands, skirt flare and lower-limb spacing/thickness. Each value smoothly affects only its relevant height region or appendage before meshing, so topology, vertex colors and the UV atlas are rebuilt from the adjusted surface together. The editor reuses the already prepared foreground views in memory and preserves the current orbit. Template-guided is the selected browser-based development path; the older blocky visual hull remains an optional coarse fallback. All processing stays local in the browser. Fit Studio does not provide semantic anatomy recognition, AI generation, a rig or hidden-surface inference; user adjustments still require full-orbit review.

`;
  const pipeline084 = `## v0.8.4: world-space SDF winding and top/bottom-dominant texture fallback

The template implicit grid samples world Y from top to bottom: its row index increases while physical Y decreases. Its finite-difference gradient must therefore negate the derivative along the row index to recover the world-space Y derivative. The previous sign oriented some extracted faces against their outward SDF gradient. This could create locally reversed normals/backface-culling artifacts without producing boundary or non-manifold edges. v0.8.4 corrects the sign and adds regressions that top-pole normals point upward and bottom-pole normals point downward.

The template texture atlas now classifies triangles whose world-Y normal component dominates their horizontal component as top/bottom-dominant. Those faces do not borrow a front/side photo at a grazing angle; they use the neutral atlas tile with existing vertex-color data. The vertex-color sampler uses the closest axial front/back source according to the normal's Z direction. This reduces projection artifacts on crown/underside surfaces but does not infer missing geometry or replace genuine diagonal photos. The change is limited to the opt-in template path; all photo processing remains local and the directional visual-hull path remains the default.

`;
  const pipelineAnchor = '## v0.8.3: portrait-correct depth sampling and triangle-edge visibility';
  if (!pipeline.includes('## v0.8.5: local template Fit Studio')) {
    const anchor = pipeline.includes('## v0.8.4: world-space SDF winding')
      ? '## v0.8.4: world-space SDF winding'
      : pipelineAnchor;
    pipeline = replaceOnce(pipeline, anchor, pipeline085 + anchor, 'v0.8.5 pipeline section');
  }
  if (!pipeline.includes('## v0.8.4: world-space SDF winding')) {
    pipeline = replaceOnce(pipeline, pipelineAnchor, pipeline084 + pipelineAnchor, 'v0.8.4 pipeline section');
  }
  write(pipelineFile, pipeline);
}

function patchBrowserFocusAndTerminology() {
  const htmlFile = 'index.html';
  let html = read(htmlFile);
  html = html.replace(
    /<option value="visual-hull"(?: selected)?>(?:Directional visual hull · stable|Directional visual hull · blocky legacy fallback)<\/option>/,
    '<option value="visual-hull">Directional visual hull · blocky legacy fallback</option>'
  );
  html = html.replace(
    /<option value="template-guided"(?: selected)?>(?:Template-guided unified surface · experimental|Template-guided unified surface · active development)<\/option>/,
    '<option value="template-guided" selected>Template-guided unified surface · experimental</option>'
  );
  html = html.replace(
    /          <p>Template mode[\s\S]*?<\/p>/,
    '          <p>Template-guided is the current browser-based development path and includes the local Fit Studio. The older visual-hull method remains available as a coarse, potentially blocky fallback; it is not the target model quality. Template-guided is still experimental and does not infer hidden anatomy or create a rig.</p>'
  );
  if (!html.includes('<option value="template-guided" selected>Template-guided unified surface · experimental</option>')
    || !html.includes('Directional visual hull · blocky legacy fallback')
    || !html.includes('it is not the target model quality')) {
    throw new Error('v0.8.5 could not set Template-guided as the browser default or update the legacy fallback label.');
  }
  write(htmlFile, html);

  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = readme.replace(
    /^> \*\*Current baseline: v0\.8\.5\.\*\*.*$/m,
    '> **Current baseline: v0.8.5.** Template-guided is the selected browser-based development path, with local Fit Studio corrections. The older directional visual-hull method remains available only as a coarse, potentially blocky fallback; it is not the target model quality. Reconstruction and editing stay entirely in the browser, with no backend, hosted AI or paid service.'
  );
  readme = readme.replace(/The stable visual-hull default[^.]*\./g, 'The older blocky visual-hull method remains an optional coarse fallback, not the target model quality.');
  readme = readme.replace(/the stable visual hull stays the default/gi, 'the older blocky visual-hull method remains an optional coarse fallback');
  readme = readme.replace(/the stable directional visual-hull path remains the default/gi, 'Template-guided is the selected browser development path; the older blocky visual-hull remains an optional fallback');
  readme = readme.replace(/the directional visual-hull path remains the stable default/gi, 'the older blocky directional visual-hull remains an optional coarse fallback, not the target output');
  readme = readme.replace(/The stable visual-hull mode remains the default/gi, 'The older blocky visual-hull remains an optional legacy fallback');
  write(readmeFile, readme);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace(
    '- The directional visual-hull path remains the default. Template-guided reconstruction is opt-in and remains an experimental procedural proxy, not a licensed or rigged humanoid.',
    '- Template-guided is the selected browser-based development path and remains an experimental procedural proxy, not a licensed or rigged humanoid. The older blocky directional visual-hull method remains available only as a coarse legacy fallback; it is not the target model quality.'
  );
  handoff = handoff.replace(/maintain the stable visual-hull fallback/gi, 'keep the older blocky visual-hull only as an optional legacy fallback');
  handoff = handoff.replace(/The stable directional visual-hull path remains unchanged\./g, 'The older blocky directional visual-hull remains a coarse optional fallback, not the target model quality.');
  write(handoffFile, handoff);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace(
    /^\*\*Current application baseline:\*\* `v0\.8\.5`.*$/m,
    '**Current application baseline:** `v0.8.5` — Template-guided is the selected browser-based development path with local Fit Studio corrections. The older directional visual-hull method remains available as a coarse, potentially blocky fallback; it is not the target model quality. The v0.6.3 constrained yaw-only camera-angle refinement remains active where identifiable. The template proxy remains experimental and requires maintained-character visual validation.'
  );
  roadmap = roadmap.replace(/keep the directional visual hull as the default/gi, 'keep the older blocky directional visual hull as an optional fallback');
  roadmap = roadmap.replace(/keep visual hull as default/gi, 'retain the older blocky visual-hull as an optional fallback');
  write(roadmapFile, roadmap);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile);
  pipeline = pipeline.replace(/the stable visual-hull default/gi, 'the older blocky visual-hull fallback');
  pipeline = pipeline.replace(/the directional visual-hull path remains the default/gi, 'Template-guided is the selected browser development path; the older blocky visual-hull is an optional fallback');
  pipeline = pipeline.replace(/the directional visual-hull path remains default/gi, 'Template-guided is the selected browser development path; the older blocky visual-hull is an optional fallback');
  write(pipelineFile, pipeline);

  const prepareFile = 'scripts/prepare-audit.mjs';
  let prepare = read(prepareFile);
  prepare = prepare.replace(/Maintain the stable visual-hull fallback/gi, 'Keep the older blocky visual-hull as an optional legacy fallback');
  prepare = prepare.replace(/stable visual-hull, unified-template/gi, 'legacy blocky visual-hull, unified-template');
  write(prepareFile, prepare);
}

patchTemplateGeometry();
patchMarkupAndStyles();
patchViewerFitStudio();
patchTests();
patchDocumentation();
patchBrowserFocusAndTerminology();
console.log('✓ v0.8.5 local Fit Studio applied: bounded local corrections, Template-guided browser default, legacy blocky hull relabeled as fallback, and repeatable regressions.');
