import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { reconstructFromImages } from '../core/reconstructor.js?v=0.9.10';
import { buildGuidedMesh } from '../core/guided-model.js?v=0.9.10';
import { pickLandmarks } from './landmark-picker.js?v=0.9.10';
import { reconstructTemplateGuidedMesh } from '../core/template-fitting.js?v=0.9.10';
import { analyzeMultiViewGeometry } from '../core/camera-geometry.js?v=0.9.10';
import { createSilhouetteMask, getMaskBounds } from '../utils/image-processing.js?v=0.9.10';
import { createBufferGeometry, createTextureAtlasTexture, downloadCompressedGLB, downloadCompressedOBJ, downloadGLB, downloadOBJ, downloadQuantizedGLB, optimizeMeshForExport } from '../utils/mesh-exporters.js?v=0.9.10';
import {
  VIEW_DIRECTIONS,
  assignPhotoDirection,
  getDirectionAngle,
  getDirectionLabel,
  getMissingSideMirror,
  inferViewDirectionFromFilename,
  getNextViewDirection,
  hasRequiredDirections,
  findDuplicatePhotoFiles,
  mergePhotoFiles,
  removePhotoAt
} from '../utils/photo-collection.js?v=0.9.10';

const AUTO_BACKGROUND_THRESHOLD = 26;
const MAX_PHOTOS = 8;
const SUPPORTS_COMPRESSED_OBJ = typeof CompressionStream === 'function'
  && typeof ReadableStream === 'function'
  && typeof Response === 'function';
const SUPPORTS_COMPRESSED_GLB = SUPPORTS_COMPRESSED_OBJ;

const elements = {
  picker: document.querySelector('#photo-picker'),
  reconstructionMode: document.querySelector('#reconstruction-mode'),
  fitStudio: document.querySelector('#fit-studio'),
  fitSliders: [...document.querySelectorAll('[data-fit-adjustment]')],
  fitApply: document.querySelector('#fit-apply'),
  fitReset: document.querySelector('#fit-reset'),
  fitNote: document.querySelector('#fit-note'),
  fileList: document.querySelector('#file-list'),
  maskEditor: document.querySelector('#mask-editor'),
  maskPhotoName: document.querySelector('#mask-photo-name'),
  maskCanvas: document.querySelector('#mask-canvas'),
  maskErase: document.querySelector('#mask-erase'),
  maskKeep: document.querySelector('#mask-keep'),
  maskReset: document.querySelector('#mask-reset'),
  maskClose: document.querySelector('#mask-close'),
  maskBrush: document.querySelector('#mask-brush'),
  maskBrushValue: document.querySelector('#mask-brush-value'),
  sensitivity: document.querySelector('#sensitivity'),
  sensitivityValue: document.querySelector('#sensitivity-value'),
  reconstruct: document.querySelector('#reconstruct-button'),
  inputHint: document.querySelector('#input-hint'),
  viewer: document.querySelector('#viewer'),
  placeholder: document.querySelector('#viewer-placeholder'),
  modelState: document.querySelector('#model-state'),
  meshStats: document.querySelector('#mesh-stats'),
  depthDiagnostics: document.querySelector('#depth-diagnostics'),
  progressTrack: document.querySelector('#progress-track'),
  progressFill: document.querySelector('#progress-fill'),
  progressNumber: document.querySelector('#progress-number'),
  statusMessage: document.querySelector('#status-message'),
  exportOBJ: document.querySelector('#export-obj'),
  exportOBJGzip: document.querySelector('#export-obj-gzip'),
  exportGLB: document.querySelector('#export-glb'),
  exportGLBCompact: document.querySelector('#export-glb-compact'),
  exportGLBGzip: document.querySelector('#export-glb-gzip'),
  stages: [...document.querySelectorAll('[data-stage]')]
};

let selectedPhotos = [];
let isProcessing = false;
let maskEditingIndex = -1;
let maskPaintMode = 'erase';
let maskPointerDown = false;
let lastMaskPoint = null;
let currentMesh = null;
let templateViewsForRefit = null;
let templateResolutionForRefit = null;
let modelObject = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;

function setStatus(message) {
  elements.statusMessage.textContent = message;
}

function setProgress(value) {
  const progress = Math.max(0, Math.min(100, Math.round(value)));
  elements.progressFill.style.width = `${progress}%`;
  elements.progressNumber.textContent = `${progress}%`;
  elements.progressTrack.setAttribute('aria-valuenow', String(progress));
}

function updateStageState(stageId, progress) {
  const currentStage = stageId === 'complete' ? 'mesh' : stageId;
  const stageOrder = ['segment', 'carve', 'mesh'];
  const activeIndex = stageOrder.indexOf(currentStage);
  elements.stages.forEach((item, index) => {
    item.classList.toggle('active', index === activeIndex && stageId !== 'complete');
    item.classList.toggle('done', stageId === 'complete' || (activeIndex >= 0 && index < activeIndex));
  });
  if (progress === 0 && stageId === 'error') elements.stages.forEach((item) => item.classList.remove('active'));
}

function clearModel() {
  if (!scene) return;
  if (modelObject) {
    scene.remove(modelObject);
    modelObject.geometry.dispose();
    if (modelObject.material.map) modelObject.material.map.dispose();
    modelObject.material.dispose();
    modelObject = null;
  }
}

function fitCamera() {
  if (!modelObject || !camera || !controls) return;
  const bounds = new THREE.Box3().setFromObject(modelObject);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const distance = Math.max(1.8, sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 1.45);
  camera.position.set(distance * 0.9, distance * 0.65, distance * 1.1);
  camera.near = Math.max(0.001, distance / 100);
  camera.far = distance * 30;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}

function showMesh(mesh, refitCamera = true) {
  clearModel();
  const geometry = createBufferGeometry(mesh, THREE);
  const texture = createTextureAtlasTexture(mesh, THREE);
  const material = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    map: texture,
    roughness: 0.82,
    metalness: 0,
    flatShading: false
  });
  modelObject = new THREE.Mesh(geometry, material);
  modelObject.castShadow = true;
  modelObject.receiveShadow = true;
  scene.add(modelObject);
  currentMesh = mesh;
  elements.placeholder.hidden = true;
  elements.modelState.textContent = mesh.depthFusion?.active
    ? (mesh.depthFusion?.partRegionDiagnostics?.regionConstrainedDepthSampleCount ? 'MULTI-VIEW DEPTH HULL' : 'DEPTH-ASSISTED HULL')
    : 'SILHOUETTE HULL';
  elements.modelState.title = mesh.depthFusion?.active
    ? `Localized orthographic depth used ${mesh.depthFusion.sharedTrackCount.toLocaleString()} globally fitted 3+ view tracks and ${mesh.depthFusion.pairwiseLocalTrackCount.toLocaleString()} guarded 2-view local tracks across ${mesh.depthFusion.acceptedPairCount} camera pairs / ${mesh.depthFusion.supportedViewCount} views. Pair-only tracks do not assign shared part identity.`
    : `Turntable depth was not fused: ${mesh.depthFusion?.reason || 'insufficient reliable overlap'}. The silhouette-hull fallback was preserved. Experimental head/profile shaping is withdrawn.`;
  if (elements.depthDiagnostics) {
    elements.depthDiagnostics.dataset.active = mesh.depthFusion?.active ? 'true' : 'false';
    elements.depthDiagnostics.textContent = (mesh.depthFusion?.active
      ? `Local depth active · ${mesh.depthFusion.sharedTrackCount.toLocaleString()} global 3+ view tracks · ${mesh.depthFusion.pairwiseLocalTrackCount.toLocaleString()} guarded 2-view local tracks · ${mesh.depthFusion.acceptedPairCount} camera pairs · ${mesh.depthFusion.supportedViewCount} views · ${mesh.depthFusion.carvedVoxelCount.toLocaleString()} voxels carved as corroborated free space.`
      : `No depth fusion · ${mesh.depthFusion?.reason || 'insufficient reliable overlap'} The current model is a silhouette hull, not a complete photogrammetry reconstruction.`)
      + ' Profile-shape experiments remain disabled; part IDs are linked only when independent 3D tracks agree across views.';
  }
  if (elements.depthDiagnostics && mesh.depthFusion?.cameraAngleCalibration) {
    const calibration = mesh.depthFusion.cameraAngleCalibration;
    elements.depthDiagnostics.textContent += calibration.applied
      ? ' Global turntable yaw calibration · ' + calibration.trackCount + ' shared tracks · reprojection '
        + calibration.rmsBeforePixels.toFixed(2) + ' → ' + calibration.rmsAfterPixels.toFixed(2) + ' px · '
        + Math.max(0, ...calibration.corrections.map((item) => Math.abs(item.correctionDegrees))).toFixed(2)
        + '° maximum correction; first genuine camera anchored.'
      : ' Global turntable yaw calibration withheld · ' + (calibration.reason || 'insufficient independent angle evidence');
  }
  if (mesh.templateFit?.active) {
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
  elements.modelState.classList.add('ready');

  if (elements.depthDiagnostics && mesh.surfaceDiagnostics && !mesh.templateFit?.active) {
    const visibility = mesh.surfaceDiagnostics;
    elements.depthDiagnostics.textContent += ' Visible-surface projection · '
      + (visibility.visibilityBufferViewCount || 0) + ' / ' + (mesh.effectiveViewCount || mesh.viewCount || 0)
      + ' camera depth buffers · ' + (visibility.colorOcclusionRejectedCount || 0).toLocaleString()
      + ' hidden color samples rejected. Back-facing/occluded photo pixels are not used to paint the mesh.';
  }

  const mirrorText = mesh.mirroredViews.length ? ` · ${mesh.mirroredViews.length} mirrored view(s)` : '';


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

  const dimensions = mesh.dimensions;
  const sizeText = dimensions ? ` · W×H×D ${dimensions.width.toFixed(2)}×${dimensions.height.toFixed(2)}×${dimensions.depth.toFixed(2)}` : '';
  const surfaceText = mesh.surfaceMethod === 'gaussian-isosurface-marching-tetrahedra' ? ' · smooth iso' : '';
  const optimizedText = mesh.exportOptimization?.applied ? ` · export optimized ${Math.round((1 - mesh.faceCount / mesh.exportOptimization.originalTriangleCount) * 100)}%` : '';
  const topologyText = mesh.surfaceDiagnostics
    ? mesh.surfaceDiagnostics.watertight
      ? ' · manifold/closed · capped ' + (mesh.surfaceDiagnostics.boundaryCappedLoopCount || 0) + ' tiny loops'
      : ' · topology: ' + (mesh.surfaceDiagnostics.boundaryEdgeCount || 0)
        + ' open, ' + (mesh.surfaceDiagnostics.nonManifoldEdgeCount || 0)
        + ' non-manifold, ' + (mesh.surfaceDiagnostics.degenerateTriangleCount || 0) + ' degenerate'
    : '';
  elements.meshStats.textContent = `${mesh.vertexCount.toLocaleString()} verts · ${mesh.faceCount.toLocaleString()} tris · ${mesh.resolution}³${sizeText}${mirrorText}${surfaceText}${topologyText}${optimizedText}`;
  elements.exportOBJ.disabled = false;
  elements.exportOBJGzip.disabled = !SUPPORTS_COMPRESSED_OBJ;
  elements.exportOBJGzip.title = SUPPORTS_COMPRESSED_OBJ
    ? 'Download a full-resolution gzip-compressed OBJ archive for GitHub.'
    : 'This browser does not support built-in gzip compression. Use a current version of Chrome, Edge, Firefox, or Safari.';
  elements.exportGLB.disabled = false;
  elements.exportGLBCompact.disabled = false;
  elements.exportGLBGzip.disabled = !SUPPORTS_COMPRESSED_GLB;
  elements.exportGLBGzip.title = SUPPORTS_COMPRESSED_GLB
    ? 'Download a gzip archive of the compact quantized GLB for GitHub. Decompress it before importing.'
    : 'This browser does not support built-in gzip compression. Use a current version of Chrome, Edge, Firefox, or Safari.';
  if (refitCamera) fitCamera();
}

function initializeViewer() {
  try {
    scene = new THREE.Scene();
    scene.background = new THREE.Color('#101621');
    camera = new THREE.PerspectiveCamera(43, 1, 0.01, 100);
    camera.position.set(2.1, 1.65, 2.5);
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    elements.viewer.prepend(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xe7efff, 0x303744, 0.72));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.22);
    fillLight.position.set(-4, 1, -2);
    scene.add(fillLight);
    const grid = new THREE.GridHelper(3, 24, 0x465267, 0x283141);
    grid.position.y = -0.96;
    scene.add(grid);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 0.65;
    controls.maxDistance = 14;
    controls.target.set(0, 0, 0);
    controls.update();

    const resize = () => {
      const width = elements.viewer.clientWidth;
      const height = elements.viewer.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(elements.viewer);
    else window.addEventListener('resize', resize);
    resize();
    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });
  } catch (error) {
    elements.modelState.textContent = 'VIEWER UNAVAILABLE';
    setStatus(`3D viewer could not start: ${error.message}`);
    elements.viewer.classList.add('viewer-error');
  }
}

function invalidateModelForPhotoChange() {
  selectedPhotos.forEach((photo) => { delete photo.duplicateOfName; });
  currentMesh = null;
  templateViewsForRefit = null;
  templateResolutionForRefit = null;
  clearModel();
  elements.placeholder.hidden = false;
  elements.modelState.textContent = 'PHOTOS UPDATED';
  elements.modelState.classList.remove('ready');
  elements.meshStats.textContent = 'No mesh';
  if (elements.depthDiagnostics) { elements.depthDiagnostics.textContent = 'Depth diagnostics will appear after reconstruction.'; elements.depthDiagnostics.dataset.active = 'false'; }
  elements.exportOBJ.disabled = true;
  elements.exportOBJGzip.disabled = true;
  elements.exportGLB.disabled = true;
  elements.exportGLBCompact.disabled = true;
  elements.exportGLBGzip.disabled = true;
  setProgress(0);
  updateStageState('segment', 0);
}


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

function getQualitySettings() {
  const mobile = window.innerWidth < 700;
  return {
    resolution: mobile ? 96 : 128,
    maskSize: mobile ? 480 : 512
  };
}

async function ensurePhotoMask(photo, force = false, sourceImage = null) {
  const { maskSize } = getQualitySettings();
  const threshold = AUTO_BACKGROUND_THRESHOLD;
  const needsRefresh = force || !photo.maskData
    || (!photo.maskManuallyEdited
      && (photo.maskData.width !== maskSize || photo.maskThreshold !== threshold));
  if (!needsRefresh) return photo.maskData;
  const image = sourceImage || await decodeImage(photo.file);
  try {
    photo.maskData = createSilhouetteMask(image, { size: maskSize, threshold });
    photo.maskSize = maskSize;
    photo.maskThreshold = threshold;
    photo.maskManuallyEdited = false;
  } finally {
    if (!sourceImage && typeof image.close === 'function') image.close();
  }
  return photo.maskData;
}

function renderMaskCanvas() {
  const photo = selectedPhotos[maskEditingIndex];
  if (!photo?.maskData) return;
  const { width, height, mask, pixels } = photo.maskData;
  const canvas = elements.maskCanvas;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return;
  const preview = new ImageData(new Uint8ClampedArray(pixels), width, height);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    preview.data[pixel * 4 + 3] = mask[pixel] ? 255 : 0;
  }
  context.putImageData(preview, 0, 0);
  elements.maskPhotoName.textContent = photo.file.name;
  elements.maskBrushValue.value = `${elements.maskBrush.value} px`;
}

function closeMaskEditor() {
  maskEditingIndex = -1;
  maskPointerDown = false;
  lastMaskPoint = null;
  elements.maskEditor.hidden = true;
}

async function openMaskEditor(index) {
  if (isProcessing || !selectedPhotos[index]) return;
  maskEditingIndex = index;
  elements.maskEditor.hidden = false;
  elements.maskPhotoName.textContent = 'Preparing mask…';
  setStatus(`Preparing automatic cutout for ${selectedPhotos[index].file.name}…`);
  try {
    await ensurePhotoMask(selectedPhotos[index]);
    if (maskEditingIndex !== index || !selectedPhotos[index]) return;
    renderMaskCanvas();
    setStatus('Automatic cutout ready. Manual mask refinement is optional.');
  } catch (error) {
    setStatus(`Could not prepare mask preview: ${error.message}`);
    closeMaskEditor();
  }
}

function setMaskPaintMode(mode) {
  maskPaintMode = mode;
  elements.maskErase.classList.toggle('active', mode === 'erase');
  elements.maskKeep.classList.toggle('active', mode === 'keep');
}

function paintMaskCircle(photo, centerX, centerY, radius) {
  const mask = photo.maskData.mask;
  const width = photo.maskData.width;
  const height = photo.maskData.height;
  const minX = Math.max(0, Math.floor(centerX - radius));
  const maxX = Math.min(width - 1, Math.ceil(centerX + radius));
  const minY = Math.max(0, Math.floor(centerY - radius));
  const maxY = Math.min(height - 1, Math.ceil(centerY + radius));
  const value = maskPaintMode === 'keep' ? 1 : 0;
  const radiusSquared = radius * radius;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      if (dx * dx + dy * dy <= radiusSquared) mask[y * width + x] = value;
    }
  }
  photo.maskData.foregroundCount = mask.reduce((sum, pixel) => sum + pixel, 0);
  photo.maskData.bounds = getMaskBounds(mask, width, height);
  photo.maskManuallyEdited = true;
}

function paintMaskTo(clientX, clientY) {
  const photo = selectedPhotos[maskEditingIndex];
  if (!photo?.maskData) return;
  const rect = elements.maskCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (clientX - rect.left) * elements.maskCanvas.width / rect.width;
  const y = (clientY - rect.top) * elements.maskCanvas.height / rect.height;
  const radius = Number(elements.maskBrush.value) * 0.5 * elements.maskCanvas.width / rect.width;
  if (lastMaskPoint) {
    const distance = Math.hypot(x - lastMaskPoint.x, y - lastMaskPoint.y);
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.35)));
    for (let step = 1; step <= steps; step += 1) {
      const amount = step / steps;
      paintMaskCircle(photo, lastMaskPoint.x + (x - lastMaskPoint.x) * amount,
        lastMaskPoint.y + (y - lastMaskPoint.y) * amount, radius);
    }
  } else {
    paintMaskCircle(photo, x, y, radius);
  }
  lastMaskPoint = { x, y };
  renderMaskCanvas();
}

function updateInputGuidance() {
  const hasFront = selectedPhotos.some((photo) => photo.direction === 'front');
  const hasBack = selectedPhotos.some((photo) => photo.direction === 'back');
  const hasSide = selectedPhotos.some((photo) => !['front', 'back'].includes(photo.direction));
  if (!renderer) {
    elements.inputHint.textContent = 'The 3D viewer could not initialize. Enable WebGL or try another browser.';
  } else if (!selectedPhotos.length) {
    elements.inputHint.textContent = 'Add Front, Back, and at least one side or diagonal view.';
  } else if (!hasFront || !hasBack || !hasSide) {
    const missing = [];
    if (!hasFront) missing.push('Front');
    if (!hasBack) missing.push('Back');
    if (!hasSide) missing.push('a side view');
    elements.inputHint.textContent = `Still needed: ${missing.join(' and ')}. The opposite half-view can be mirrored automatically.`;
  } else if (selectedPhotos.length < 8) {
    elements.inputHint.textContent = 'Ready. Add genuine diagonal photos at 45°, 135°, 225° and 315°. Reusing a side-profile image does not create a new camera view.';
  } else {
    elements.inputHint.textContent = 'Eight angles assigned. Confirm every slot uses a genuine different viewpoint; exact duplicate files are ignored during reconstruction.';
  }
}

function renderFileList() {
  elements.fileList.replaceChildren();
  if (!selectedPhotos.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-files';
    empty.textContent = 'No photos selected yet.';
    elements.fileList.append(empty);
  } else {
    selectedPhotos.forEach((photo, index) => {
      const row = document.createElement('div');
      row.className = 'file-chip';

      const name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = photo.duplicateOfName
        ? `${String(index + 1).padStart(2, '0')} · Duplicate image (ignored)`
        : `${String(index + 1).padStart(2, '0')} · ${photo.file.name}`;
      name.title = photo.duplicateOfName
        ? `${photo.file.name} is byte-identical to ${photo.duplicateOfName} and is ignored as a separate camera view.`
        : photo.file.name;

      const directionSelect = document.createElement('select');
      directionSelect.className = 'file-direction';
      directionSelect.setAttribute('aria-label', `View direction for ${photo.file.name}`);
      for (const direction of VIEW_DIRECTIONS) {
        const option = document.createElement('option');
        option.value = direction.id;
        option.textContent = direction.label;
        option.selected = photo.direction === direction.id;
        directionSelect.append(option);
      }
      directionSelect.disabled = isProcessing || Boolean(photo.duplicateOfName);
      directionSelect.addEventListener('change', () => {
        const nextDirection = directionSelect.value;
        const conflictingPhoto = selectedPhotos.find((other, otherIndex) => otherIndex !== index && other.direction === nextDirection);
        const previousDirection = photo.direction;
        selectedPhotos = assignPhotoDirection(selectedPhotos, index, nextDirection);
        invalidateModelForPhotoChange();
        renderFileList();
        setStatus(conflictingPhoto
          ? `Direction swapped: ${photo.file.name} is ${getDirectionLabel(nextDirection)}; ${conflictingPhoto.file.name} is ${getDirectionLabel(previousDirection)}.`
          : `${photo.file.name} assigned to ${getDirectionLabel(nextDirection)}.`);
      });

      const maskButton = document.createElement('button');
      maskButton.type = 'button';
      maskButton.className = 'file-mask';
      maskButton.textContent = photo.maskManuallyEdited ? 'Adjusted' : 'Refine';
      maskButton.title = 'Optional touch-up. Automatic background removal runs without it.';
      maskButton.setAttribute('aria-label', `Optional mask refinement for ${photo.file.name}`);
      maskButton.disabled = isProcessing || Boolean(photo.duplicateOfName);
      maskButton.addEventListener('click', () => openMaskEditor(index));

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'file-remove';
      removeButton.textContent = '×';
      removeButton.disabled = isProcessing;
      removeButton.setAttribute('aria-label', `Remove ${photo.file.name}`);
      removeButton.addEventListener('click', () => {
        selectedPhotos = removePhotoAt(selectedPhotos, index);
        if (maskEditingIndex === index) closeMaskEditor();
        else if (maskEditingIndex > index) maskEditingIndex -= 1;
        invalidateModelForPhotoChange();
        renderFileList();
        setStatus(`${photo.file.name} removed. Other selected photos were kept.`);
      });

      row.append(name, maskButton, directionSelect, removeButton);
      elements.fileList.append(row);
    });
  }
  elements.reconstruct.disabled = !hasRequiredDirections(selectedPhotos) || !renderer || isProcessing;
  elements.picker.disabled = isProcessing || selectedPhotos.length >= MAX_PHOTOS;
  updateInputGuidance();
}

function decodeImage(file) {
  if ('createImageBitmap' in window) return createImageBitmap(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not open ${file.name}.`));
    };
    image.src = url;
  });
}

async function runReconstruction() {
  if (!hasRequiredDirections(selectedPhotos) || !renderer) return;
  closeMaskEditor();
  isProcessing = true;
  elements.picker.disabled = true;
  elements.reconstruct.disabled = true;
  elements.exportOBJ.disabled = true;
  elements.exportOBJGzip.disabled = true;
  elements.exportGLB.disabled = true;
  elements.exportGLBCompact.disabled = true;
  elements.exportGLBGzip.disabled = true;
  elements.modelState.textContent = 'PROCESSING';
  elements.modelState.classList.remove('ready');
  elements.meshStats.textContent = 'Working…';
  clearModel();
  currentMesh = null;
  elements.placeholder.hidden = false;
  setProgress(0);
  updateStageState('segment', 0);
  setStatus('Opening reference photos…');

  const decoded = [];
  try {
    setStatus('Checking reference photos for exact duplicate image files…');
    const duplicateScan = await findDuplicatePhotoFiles(selectedPhotos.map((photo) => photo.file));
    const duplicateIndexSet = new Set(duplicateScan.duplicates.map((item) => item.index));
    selectedPhotos.forEach((photo) => { delete photo.duplicateOfName; });
    for (const duplicate of duplicateScan.duplicates) {
      selectedPhotos[duplicate.index].duplicateOfName = selectedPhotos[duplicate.duplicateOf].file.name;
    }
    const activePhotos = selectedPhotos.filter((_, index) => !duplicateIndexSet.has(index));
    if (!hasRequiredDirections(activePhotos)) {
      throw new Error('Some selected directions are byte-identical copies of other photos. After ignoring those copies, Front, Back and a genuine side or diagonal view are still required. Add real angle-specific photos instead of assigning a copied profile to another direction.');
    }
    if (duplicateScan.duplicates.length) renderFileList();
    setStatus(`Opening ${activePhotos.length} unique reference photo${activePhotos.length === 1 ? '' : 's'}…`);
    for (const photo of activePhotos) decoded.push(await decodeImage(photo.file));
    const directions = activePhotos.map((photo) => photo.direction);
    const viewAngles = directions.map(getDirectionAngle);
    const backgroundThreshold = AUTO_BACKGROUND_THRESHOLD;
    for (let index = 0; index < activePhotos.length; index += 1) {
      const photo = activePhotos[index];
      if (!photo.maskManuallyEdited && photo.maskThreshold !== backgroundThreshold) photo.maskData = null;
      await ensurePhotoMask(photo, false, decoded[index]);
    }
    const preparedViews = activePhotos.map((photo) => photo.maskData);
    const templateMode = elements.reconstructionMode?.value === 'template-guided';
    const stageLabels = templateMode
      ? { segment: 'Remove background', carve: 'Fit profiles', mesh: 'Build unified surface' }
      : { segment: 'Remove background', carve: 'Carve', mesh: 'Smooth mesh' };
    elements.stages.forEach((item) => { item.textContent = stageLabels[item.dataset.stage] || item.textContent; });
    let cameraGeometry = null;
    if (templateMode || elements.reconstructionMode?.value === 'guided') {
      setStatus('Using your photo outlines; skipping camera-pose feature matching.');
    } else try {
      setStatus('Matching foreground features and estimating relative camera geometry…');
      cameraGeometry = await analyzeMultiViewGeometry(
        preparedViews.map((view, index) => ({
          ...view,
          angleDegrees: viewAngles[index],
          direction: directions[index]
        })),
        {
          maxFeatures: window.innerWidth < 700 ? 260 : 420,
          threshold: window.innerWidth < 700 ? 12 : 14,
          matchRatio: 0.90,
          maxDescriptorDistance: 100,
          ransacIterations: window.innerWidth < 700 ? 70 : 110,
          onProgress: ({ message }) => setStatus(message)
        }
      );
    } catch (geometryError) {
      // Keep the visual-hull fallback available on low-memory and low-texture devices.
      setStatus(`Camera geometry check skipped: ${geometryError.message || 'insufficient image data'}. Building the silhouette fallback…`);
    }
    const mirroredSide = getMissingSideMirror(activePhotos);
    const mirroredViews = mirroredSide ? [mirroredSide] : [];
    const { resolution } = getQualitySettings();
    const onReconstructionProgress = ({ stage, overall, message }) => {
      setProgress(overall);
      setStatus(message);
      updateStageState(stage, overall);
    };
    const templateViews = preparedViews.map((view, index) => ({
      ...view,
      angleDegrees: viewAngles[index],
      direction: directions[index],
      mirrored: false
    }));
    templateViewsForRefit = templateMode ? templateViews : null;
    templateResolutionForRefit = templateMode ? resolution : null;
    const guided = elements.reconstructionMode?.value === 'guided';
    let guidedMarks = null;
    if (guided) {
      guidedMarks = await pickLandmarks(preparedViews.map((view, index) => ({ ...view, angleDegrees: viewAngles[index], mirrored: false }))
        );
      if (!guidedMarks) throw new Error('Point marking was cancelled.');
    }
    const reconstructedMesh = guided
      ? await buildGuidedMesh(preparedViews.map((view, index) => ({ ...view, angleDegrees: viewAngles[index], mirrored: false })),
        guidedMarks, { targetHeight: 1.8, resolution })
      : templateMode
      ? await reconstructTemplateGuidedMesh(templateViews, {
        resolution,
        targetHeight: 1.8,
        shapeAdjustments: readTemplateFitAdjustments(),
        onProgress: onReconstructionProgress
      })
      : await reconstructFromImages(decoded, {
        resolution,
        backgroundThreshold,
        viewAngles,
        preparedViews,
        mirroredViews,
        cameraGeometry,
        onProgress: onReconstructionProgress
      });
    setStatus('Preparing a compact, topology-checked mesh for preview and export…');
    const mesh = optimizeMeshForExport(reconstructedMesh);
    showMesh(mesh);
    if (guided) {
      setProgress(100);
      updateStageState('complete', 100);
      setStatus(`Guided model ready: ${mesh.parts.length} separate parts built from your marked points. Drag to inspect and export.`);
      return;
    }
    syncFitStudioState();
    setProgress(100);
    updateStageState('complete', 100);
    const mirrorMessage = mirroredSide
      ? ` The ${mirroredSide.direction} view was mirrored from your ${directions[mirroredSide.sourceIndex]} photo.`
      : '';
    const graph = cameraGeometry?.poseGraph;
    const geometryMessage = cameraGeometry
      ? ` Camera matching: ${cameraGeometry.reliablePairCount}/${cameraGeometry.pairCount} all-view pairs reliable (${cameraGeometry.reliableAdjacentPairCount}/${cameraGeometry.adjacentPairCount} adjacent); ${cameraGeometry.totalMatches} candidate matches. ${graph?.connectedViewCount ?? 0}/${cameraGeometry.viewCount} views connected in ${graph?.connectedComponentCount ?? cameraGeometry.viewCount} camera components.`
      : ' Camera geometry was unavailable; the visual-hull fallback was used.';
    const graphError = Number.isFinite(graph?.meanRotationErrorDegrees)
      ? ` Mean pose-graph rotation residual ${graph.meanRotationErrorDegrees.toFixed(1)}°.` : '';
    const cameraCoverageWarning = cameraGeometry && (cameraGeometry.reliablePairCount === 0 || (graph?.connectedComponentCount ?? 1) > 1)
      ? ' NOTE: the perspective camera-pose graph has no reliable connected solution. The orthographic turntable depth check is independent; see its separate result below. A weak pose graph does not itself prove that turntable depth failed.'
      : '';
    const optimizationMessage = mesh.exportOptimization?.applied
      ? ` Mesh optimization reduced triangles from ${mesh.exportOptimization.originalTriangleCount.toLocaleString()} to ${mesh.faceCount.toLocaleString()} while retaining a closed surface.`
      : ' Mesh optimization kept the original topology because no safe reduction was found.';
    const surfaceDiagnostics = mesh.surfaceDiagnostics;
    const surfaceMessage = surfaceDiagnostics
      ? ` Surface topology: ${surfaceDiagnostics.watertight ? 'closed' : 'review needed'} (${surfaceDiagnostics.boundaryEdgeCount} boundary edges, ${surfaceDiagnostics.nonManifoldEdgeCount} non-manifold edges); photo color coverage ${Math.round(surfaceDiagnostics.colorCoverage * 100)}%.`
      : '';
    const negativeSpaceMessage = surfaceDiagnostics
      ? ` Negative-space filter: preserved ${(surfaceDiagnostics.protectedNegativeSpaceVoxelCount || 0).toLocaleString()} volume voxels from ${(surfaceDiagnostics.protectedNegativeSpacePixelCount || 0).toLocaleString()} supported image pixels; ignored ${(surfaceDiagnostics.rejectedNegativeSpacePixelCount || 0).toLocaleString()} unstable gap candidates.`
      : '';
    const depthFusionMessage = mesh.depthFusion?.active
      ? ` Local orthographic depth ACTIVE: ${(mesh.depthFusion.sharedTrackCount || 0).toLocaleString()} globally fitted 3+ view tracks plus ${(mesh.depthFusion.pairwiseLocalTrackCount || 0).toLocaleString()} guarded 2-view local tracks from ${mesh.depthFusion.acceptedPairCount} camera pairs; ${(mesh.depthFusion.triangulatedTriangleCount || 0).toLocaleString()} bounded triangles cover ${(mesh.depthFusion.triangulatedPixelCount || 0).toLocaleString()} foreground pixels across ${mesh.depthFusion.supportedViewCount} views; ${mesh.depthFusion.carvedVoxelCount.toLocaleString()} voxels carved as corroborated free space. Pair-only matches never assign a shared part identity. Unobserved regions remain silhouette-hull estimates.`
      : ` Orthographic turntable depth fusion withheld: ${mesh.depthFusion?.reason || 'insufficient reliable overlap'}. The silhouette fallback was preserved.`;
    const yawCalibrationMessage = mesh.depthFusion?.cameraAngleCalibration?.applied
      ? ` Global yaw calibration refined ${mesh.depthFusion.cameraAngleCalibration.trackCount} shared landmark tracks; reprojection ${mesh.depthFusion.cameraAngleCalibration.rmsBeforePixels.toFixed(2)} → ${mesh.depthFusion.cameraAngleCalibration.rmsAfterPixels.toFixed(2)} px with a fixed first-camera reference.`
      : '';
    const profileFusionMessage = ' Experimental global and head-only profile shaping are withdrawn after the v0.5.5/v0.5.6 visual regressions; the original silhouette/depth hull is retained.';
    const hasGenuineDiagonalViews = viewAngles.some((angle) => {
      const normalized = ((angle % 360) + 360) % 360;
      return ![0, 90, 180, 270].some((cardinal) => Math.min(Math.abs(normalized - cardinal), 360 - Math.abs(normalized - cardinal)) <= 0.5);
    });
    const faceCoverageMessage = hasGenuineDiagonalViews
      ? ''
      : ' Only cardinal views were supplied: the front-to-side face transition is underconstrained. Genuine diagonal photos are needed to observe that surface between the two profiles.';
    const duplicateMessage = duplicateScan.duplicates.length
      ? ` Ignored ${duplicateScan.duplicates.length} byte-identical duplicate photo${duplicateScan.duplicates.length === 1 ? '' : 's'}: ${duplicateScan.duplicates.map(({ index, duplicateOf }) => `${selectedPhotos[index].file.name} duplicates ${selectedPhotos[duplicateOf].file.name}`).join('; ')}. A copied image does not create a new camera angle; use genuine diagonal photographs for additional shape coverage.`
      : '';
    setStatus(`Model ready from ${mesh.effectiveViewCount} unique directional silhouettes. Drag to inspect and export.${duplicateMessage}${mirrorMessage}${geometryMessage}${graphError}${cameraCoverageWarning}${surfaceMessage}${negativeSpaceMessage}${profileFusionMessage}${depthFusionMessage}${yawCalibrationMessage}${faceCoverageMessage}${optimizationMessage} Unobserved regions remain silhouette-hull estimates.`);
    if (templateMode && mesh.templateFit?.active) {
      setStatus('Template-guided unified surface ready · '
        + (mesh.templateFit.isUnifiedSurface ? 'one connected surface' : 'surface topology check') + ' · '
        + mesh.vertexCount.toLocaleString() + ' vertices · asymmetric side profile '
        + (mesh.templateFit.sideProfileDiagnostics?.supportedSections || 0) + '/'
        + (mesh.templateFit.profileSamples || 0) + ' height rows · limb depth arms '
        + (mesh.templateFit.contourDiagnostics?.supportedArmDepthSamples || 0) + ' / legs '
        + (mesh.templateFit.contourDiagnostics?.supportedLegDepthSamples || 0) + ' · UV photo atlas '
        + Math.round((mesh.textureAtlasDiagnostics?.texturedTriangleCoverage || 0) * 100)
        + '% of faces. Inspect front, diagonal, side, and rear views. '
        + 'The atlas preserves source-photo detail; it does not add a skeletal rig or infer hidden anatomy.');
    }
  } catch (error) {
    elements.modelState.textContent = 'RECONSTRUCTION FAILED';
    elements.meshStats.textContent = 'No mesh';
    elements.placeholder.hidden = false;
    setProgress(0);
    updateStageState('error', 0);
    setStatus(error.message || 'Automatic reconstruction failed. Try evenly lit photos with clear subject outlines.');
  } finally {
    decoded.forEach((image) => {
      if (typeof image.close === 'function') image.close();
    });
    isProcessing = false;
    renderFileList();
  }
}

elements.picker.addEventListener('change', () => {
  const incomingFiles = [...(elements.picker.files || [])];
  elements.picker.value = '';
  if (!incomingFiles.length) return;

  const existingFiles = selectedPhotos.map((photo) => photo.file);
  const result = mergePhotoFiles(existingFiles, incomingFiles, MAX_PHOTOS);
  const addedFiles = result.files.slice(existingFiles.length);
  for (const file of addedFiles) {
    const inferredDirection = inferViewDirectionFromFilename(file.name);
    const directionInUse = inferredDirection && selectedPhotos.some((photo) => photo.direction === inferredDirection);
    const direction = inferredDirection && !directionInUse
      ? inferredDirection
      : getNextViewDirection(selectedPhotos);
    if (direction) selectedPhotos.push({ file, direction });
  }

  if (result.addedCount) {
    invalidateModelForPhotoChange();
    renderFileList();
  }
  const messages = [];
  if (result.addedCount) messages.push(`${result.addedCount} photo${result.addedCount === 1 ? '' : 's'} added. Direction words were detected where possible; verify each angle before reconstructing.`);
  if (result.duplicateCount) messages.push(`${result.duplicateCount} duplicate${result.duplicateCount === 1 ? '' : 's'} skipped`);
  if (result.invalidCount) messages.push(`${result.invalidCount} non-image file${result.invalidCount === 1 ? '' : 's'} skipped`);
  if (result.limitCount) messages.push(`8-view limit reached; ${result.limitCount} additional file${result.limitCount === 1 ? '' : 's'} not added`);
  setStatus(messages.join('. ') || 'No new photos were added.');
});

// Background tolerance is automatic in this release. Retain the hidden field
// only so the optional Refine UI keeps its established mask-data contract.
elements.sensitivity.value = String(AUTO_BACKGROUND_THRESHOLD);
if (elements.sensitivityValue) elements.sensitivityValue.value = 'Auto';
elements.sensitivity.addEventListener('input', () => {
  elements.sensitivity.value = String(AUTO_BACKGROUND_THRESHOLD);
});

elements.maskErase.addEventListener('click', () => setMaskPaintMode('erase'));
elements.maskKeep.addEventListener('click', () => setMaskPaintMode('keep'));
elements.maskClose.addEventListener('click', closeMaskEditor);
elements.maskReset.addEventListener('click', async () => {
  const index = maskEditingIndex;
  if (index < 0 || !selectedPhotos[index]) return;
  try {
    await ensurePhotoMask(selectedPhotos[index], true);
    if (maskEditingIndex === index) renderMaskCanvas();
    renderFileList();
    setStatus('Automatic background mask restored for this photo.');
  } catch (error) {
    setStatus(`Could not reset mask: ${error.message}`);
  }
});
elements.maskBrush.addEventListener('input', () => {
  elements.maskBrushValue.value = `${elements.maskBrush.value} px`;
});
elements.maskCanvas.addEventListener('pointerdown', (event) => {
  if (maskEditingIndex < 0) return;
  invalidateModelForPhotoChange();
  maskPointerDown = true;
  lastMaskPoint = null;
  elements.maskCanvas.setPointerCapture(event.pointerId);
  paintMaskTo(event.clientX, event.clientY);
  setStatus('Optional mask refinement saved. Reconstruction will use this adjustment.');
});
elements.maskCanvas.addEventListener('pointermove', (event) => {
  if (maskPointerDown) paintMaskTo(event.clientX, event.clientY);
});
const stopMaskPaint = () => {
  const wasPainting = maskPointerDown;
  maskPointerDown = false;
  lastMaskPoint = null;
  if (wasPainting) renderFileList();
};
elements.maskCanvas.addEventListener('pointerup', stopMaskPaint);
elements.maskCanvas.addEventListener('pointercancel', stopMaskPaint);
elements.reconstruct.addEventListener('click', runReconstruction);
elements.reconstructionMode.addEventListener('change', syncFitStudioState);
elements.fitSliders.forEach((slider) => slider.addEventListener('input', updateFitSliderOutputs));
elements.fitApply.addEventListener('click', applyTemplateFitAdjustments);
elements.fitReset.addEventListener('click', () => {
  elements.fitSliders.forEach((slider) => { slider.value = '0'; });
  updateFitSliderOutputs();
  setStatus('Fit Studio values reset to neutral. Apply corrections to rebuild the neutral template surface.');
});
updateFitSliderOutputs();
syncFitStudioState();
elements.exportOBJ.addEventListener('click', () => {
  if (!currentMesh) return;
  try {
    const result = downloadOBJ(currentMesh);
    setStatus(`Uncompressed OBJ exported: ${(result.bytes / (1024 * 1024)).toFixed(2)} MiB · ${result.vertexCount.toLocaleString()} vertices · ${result.triangleCount.toLocaleString()} triangles.`);
  } catch (error) {
    setStatus(`OBJ export failed: ${error.message}`);
  }
});
elements.exportOBJGzip.addEventListener('click', async () => {
  if (!currentMesh || !SUPPORTS_COMPRESSED_OBJ) return;
  elements.exportOBJGzip.disabled = true;
  setStatus('Compressing full-resolution OBJ with built-in gzip…');
  try {
    const result = await downloadCompressedOBJ(currentMesh);
    const originalMiB = result.originalBytes / (1024 * 1024);
    const compressedMiB = result.bytes / (1024 * 1024);
    const reduction = Math.max(0, (1 - result.compressionRatio) * 100);
    setStatus(`Full-resolution OBJ archive exported: ${compressedMiB.toFixed(2)} MiB from ${originalMiB.toFixed(2)} MiB (${reduction.toFixed(1)}% smaller). Upload the .obj.gz archive to GitHub; decompress it before importing as OBJ.`);
  } catch (error) {
    setStatus(`Compressed OBJ export failed: ${error.message}`);
  } finally {
    elements.exportOBJGzip.disabled = !SUPPORTS_COMPRESSED_OBJ;
  }
});
elements.exportGLBGzip.addEventListener('click', async () => {
  if (!currentMesh || !SUPPORTS_COMPRESSED_GLB) return;
  elements.exportGLBGzip.disabled = true;
  elements.exportGLB.disabled = true;
  elements.exportGLBCompact.disabled = true;
  setStatus('Building compact quantized GLB and streaming it through native gzip…');
  try {
    const result = await downloadCompressedGLB(currentMesh, THREE, GLTFExporter);
    const originalMiB = result.originalBytes / (1024 * 1024);
    const compressedMiB = result.bytes / (1024 * 1024);
    const reduction = Math.max(0, (1 - result.compressionRatio) * 100);
    setStatus(`Compact GLB archive exported: ${compressedMiB.toFixed(2)} MiB from ${originalMiB.toFixed(2)} MiB (${reduction.toFixed(1)}% gzip reduction after 16-bit quantization)${currentMesh.textureAtlas ? ' · embedded multi-view UV photo atlas' : ''}. Upload the .glb.gz archive to GitHub; decompress it before importing.`);
  } catch (error) {
    setStatus(`Compressed GLB export failed: ${error.message}`);
  } finally {
    elements.exportGLBGzip.disabled = !SUPPORTS_COMPRESSED_GLB || !currentMesh;
    elements.exportGLB.disabled = !currentMesh;
    elements.exportGLBCompact.disabled = !currentMesh;
  }
});
elements.exportGLBCompact.addEventListener('click', async () => {
  if (!currentMesh) return;
  elements.exportGLBCompact.disabled = true;
  setStatus('Building compact GLB with 16-bit quantized geometry and colors…');
  try {
    const result = await downloadQuantizedGLB(currentMesh);
    setStatus(`Compact GLB exported: ${(result.bytes / (1024 * 1024)).toFixed(2)} MiB · ${result.vertexCount.toLocaleString()} vertices · ${result.triangleCount.toLocaleString()} triangles${currentMesh.textureAtlas ? ' · includes multi-view UV photo atlas' : ''}. It uses KHR_mesh_quantization; the full-precision GLB remains available for older importers.`);
  } catch (error) {
    setStatus(`Compact GLB export failed: ${error.message}`);
  } finally {
    elements.exportGLBCompact.disabled = !currentMesh;
  }
});

elements.exportGLB.addEventListener('click', async () => {
  if (!currentMesh) return;
  elements.exportGLB.disabled = true;
  elements.exportGLBCompact.disabled = true;
  elements.exportGLBGzip.disabled = true;
  setStatus('Preparing binary GLB export…');
  try {
    const result = await downloadGLB(currentMesh, THREE, GLTFExporter);
    setStatus(`Optimized GLB exported: ${(result.bytes / (1024 * 1024)).toFixed(2)} MiB · ${result.vertexCount.toLocaleString()} vertices · ${result.triangleCount.toLocaleString()} triangles.`);
  } catch (error) {
    setStatus(`GLB export failed: ${error.message}`);
  } finally {
    elements.exportGLB.disabled = !currentMesh;
    elements.exportGLBCompact.disabled = !currentMesh;
    elements.exportGLBGzip.disabled = !SUPPORTS_COMPRESSED_GLB || !currentMesh;
  }
});

initializeViewer();
renderFileList();
