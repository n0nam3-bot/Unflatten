import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { reconstructFromImages } from '../core/reconstructor.js';
import { createBufferGeometry, downloadGLB, downloadOBJ } from '../utils/mesh-exporters.js';
import { createNextViewAngle, mergePhotoFiles, normalizeViewAngles, removePhotoAt } from '../utils/photo-collection.js';

const elements = {
  picker: document.querySelector('#photo-picker'),
  fileList: document.querySelector('#file-list'),
  sensitivity: document.querySelector('#sensitivity'),
  sensitivityValue: document.querySelector('#sensitivity-value'),
  reconstruct: document.querySelector('#reconstruct-button'),
  inputHint: document.querySelector('#input-hint'),
  viewer: document.querySelector('#viewer'),
  placeholder: document.querySelector('#viewer-placeholder'),
  modelState: document.querySelector('#model-state'),
  meshStats: document.querySelector('#mesh-stats'),
  progressTrack: document.querySelector('#progress-track'),
  progressFill: document.querySelector('#progress-fill'),
  progressNumber: document.querySelector('#progress-number'),
  statusMessage: document.querySelector('#status-message'),
  exportOBJ: document.querySelector('#export-obj'),
  exportGLB: document.querySelector('#export-glb'),
  stages: [...document.querySelectorAll('[data-stage]')]
};

let selectedFiles = [];
let viewAngles = [];
let isProcessing = false;
let currentMesh = null;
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
  if (progress === 0 && stageId === 'error') {
    elements.stages.forEach((item) => item.classList.remove('active'));
  }
}

function clearModel() {
  if (!modelObject || !scene) return;
  scene.remove(modelObject);
  modelObject.geometry.dispose();
  modelObject.material.dispose();
  modelObject = null;
}

function fitCamera() {
  if (!modelObject || !camera || !controls) return;
  const bounds = new THREE.Box3().setFromObject(modelObject);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const distance = Math.max(1.8, sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 1.35);
  camera.position.set(distance * 0.9, distance * 0.65, distance * 1.1);
  camera.near = Math.max(0.001, distance / 100);
  camera.far = distance * 30;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}

function showMesh(mesh) {
  clearModel();
  const geometry = createBufferGeometry(mesh, THREE);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.01,
    flatShading: true
  });
  modelObject = new THREE.Mesh(geometry, material);
  modelObject.castShadow = true;
  modelObject.receiveShadow = true;
  scene.add(modelObject);
  currentMesh = mesh;
  elements.placeholder.hidden = true;
  elements.modelState.textContent = 'MODEL READY';
  elements.modelState.classList.add('ready');
  elements.meshStats.textContent = `${mesh.voxelCount.toLocaleString()} voxels · ${mesh.faceCount.toLocaleString()} faces`;
  elements.exportOBJ.disabled = false;
  elements.exportGLB.disabled = false;
  fitCamera();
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
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    elements.viewer.prepend(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xe7efff, 0x303744, 2.05));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xc6f36b, 0.65);
    fillLight.position.set(-4, 1, -2);
    scene.add(fillLight);
    const grid = new THREE.GridHelper(3, 24, 0x465267, 0x283141);
    grid.position.y = -0.53;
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
  currentMesh = null;
  clearModel();
  elements.placeholder.hidden = false;
  elements.modelState.textContent = 'PHOTOS UPDATED';
  elements.modelState.classList.remove('ready');
  elements.meshStats.textContent = 'No mesh';
  elements.exportOBJ.disabled = true;
  elements.exportGLB.disabled = true;
  setProgress(0);
  updateStageState('segment', 0);
}

function renderFileList() {
  elements.fileList.replaceChildren();
  if (!selectedFiles.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-files';
    empty.textContent = 'No photos selected yet.';
    elements.fileList.append(empty);
  } else {
    selectedFiles.forEach((file, index) => {
      const row = document.createElement('div');
      row.className = 'file-chip';

      const name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = `${String(index + 1).padStart(2, '0')} · ${file.name}`;
      name.title = file.name;

      const angleLabel = document.createElement('label');
      angleLabel.className = 'file-angle';
      angleLabel.title = 'Approximate horizontal camera azimuth';
      angleLabel.append(document.createTextNode('°'));
      const angleInput = document.createElement('input');
      angleInput.type = 'number';
      angleInput.min = '0';
      angleInput.max = '359';
      angleInput.step = '1';
      angleInput.inputMode = 'numeric';
      angleInput.value = String(Math.round(viewAngles[index] ?? createNextViewAngle(viewAngles.slice(0, index))));
      angleInput.setAttribute('aria-label', `Azimuth angle for photo ${index + 1}`);
      angleInput.disabled = isProcessing || selectedFiles.length < 2;
      angleInput.addEventListener('change', () => {
        const candidate = [...viewAngles];
        candidate[index] = Number(angleInput.value);
        try {
          viewAngles = normalizeViewAngles(selectedFiles.length, candidate);
          invalidateModelForPhotoChange();
          setStatus(`Photo ${index + 1} angle set to ${viewAngles[index]}°. Reconstruct to apply the change.`);
        } catch (error) {
          angleInput.value = String(Math.round(viewAngles[index]));
          setStatus(error.message);
        }
      });
      angleLabel.append(angleInput);

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'file-remove';
      removeButton.textContent = '×';
      removeButton.disabled = isProcessing;
      removeButton.setAttribute('aria-label', `Remove ${file.name}`);
      removeButton.addEventListener('click', () => {
        selectedFiles = removePhotoAt(selectedFiles, index);
        viewAngles = viewAngles.filter((_, angleIndex) => angleIndex !== index);
        invalidateModelForPhotoChange();
        renderFileList();
        setStatus(`${file.name} removed. Add more photos or reconstruct with the remaining views.`);
      });

      row.append(name, angleLabel, removeButton);
      elements.fileList.append(row);
    });
  }

  const validCount = selectedFiles.length >= 2 && selectedFiles.length <= 8;
  elements.reconstruct.disabled = !validCount || !renderer || isProcessing;
  elements.picker.disabled = isProcessing;
  if (!renderer) {
    elements.inputHint.textContent = 'The 3D viewer could not initialize. Enable WebGL or try another browser.';
  } else if (selectedFiles.length === 0) {
    elements.inputHint.textContent = 'Select 2–8 photos. You can add them in separate selections.';
  } else if (selectedFiles.length === 1) {
    elements.inputHint.textContent = '1 photo added. Select Add photos again to add another angle.';
  } else {
    elements.inputHint.textContent = `${selectedFiles.length} photos ready. Set each approximate azimuth angle before reconstructing.`;
  }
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
  if (selectedFiles.length < 2 || selectedFiles.length > 8 || !renderer) return;
  isProcessing = true;
  elements.picker.disabled = true;
  elements.reconstruct.disabled = true;
  elements.exportOBJ.disabled = true;
  elements.exportGLB.disabled = true;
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
    for (const file of selectedFiles) decoded.push(await decodeImage(file));
    const mesh = await reconstructFromImages(decoded, {
      resolution: window.innerWidth < 700 ? 34 : 42,
      backgroundThreshold: Number(elements.sensitivity.value),
      viewAngles,
      onProgress: ({ stage, overall, message }) => {
        setProgress(overall);
        setStatus(message);
        updateStageState(stage, overall);
      }
    });
    showMesh(mesh);
    setProgress(100);
    updateStageState('complete', 100);
    setStatus('Model ready. Drag in the viewport to inspect it, then export OBJ or GLB.');
  } catch (error) {
    elements.modelState.textContent = 'RECONSTRUCTION FAILED';
    elements.meshStats.textContent = 'No mesh';
    elements.placeholder.hidden = false;
    setProgress(0);
    updateStageState('error', 0);
    setStatus(error.message || 'Reconstruction failed. Try another set of photos.');
  } finally {
    decoded.forEach((image) => {
      if (typeof image.close === 'function') image.close();
    });
    isProcessing = false;
    elements.picker.disabled = false;
    renderFileList();
  }
}

elements.picker.addEventListener('change', () => {
  const incomingFiles = [...(elements.picker.files || [])];
  // Clear the native input after reading it so the same file can be selected
  // again later and each picker interaction behaves as an additive action.
  elements.picker.value = '';
  if (!incomingFiles.length) return;

  const result = mergePhotoFiles(selectedFiles, incomingFiles, 8);
  const addedFiles = result.files.slice(selectedFiles.length);
  selectedFiles = result.files;
  for (const file of addedFiles) viewAngles.push(createNextViewAngle(viewAngles));

  if (result.addedCount) {
    invalidateModelForPhotoChange();
    renderFileList();
  }

  const messages = [];
  if (result.addedCount) messages.push(`${result.addedCount} photo${result.addedCount === 1 ? '' : 's'} added`);
  if (result.duplicateCount) messages.push(`${result.duplicateCount} duplicate${result.duplicateCount === 1 ? '' : 's'} skipped`);
  if (result.invalidCount) messages.push(`${result.invalidCount} non-image file${result.invalidCount === 1 ? '' : 's'} skipped`);
  if (result.limitCount) messages.push(`8-photo limit reached; ${result.limitCount} file${result.limitCount === 1 ? '' : 's'} not added`);
  setStatus(messages.join('. ') || 'No new photos were added.');
});

elements.sensitivity.addEventListener('input', () => {
  elements.sensitivityValue.value = elements.sensitivity.value;
});
elements.reconstruct.addEventListener('click', runReconstruction);
elements.exportOBJ.addEventListener('click', () => {
  if (currentMesh) downloadOBJ(currentMesh);
});
elements.exportGLB.addEventListener('click', async () => {
  if (!currentMesh) return;
  elements.exportGLB.disabled = true;
  setStatus('Preparing binary GLB export…');
  try {
    await downloadGLB(currentMesh, THREE, GLTFExporter);
    setStatus('GLB export created.');
  } catch (error) {
    setStatus(`GLB export failed: ${error.message}`);
  } finally {
    elements.exportGLB.disabled = false;
  }
});

initializeViewer();
renderFileList();
