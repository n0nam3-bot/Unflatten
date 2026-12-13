function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function meshToOBJ(mesh) {
  const lines = [
    '# Unflatten browser visual-hull reconstruction',
    '# Vertex colors are stored as the common OBJ RGB extension',
    'o UnflattenModel'
  ];
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const color = mesh.colors;
    lines.push(`v ${mesh.positions[index]} ${mesh.positions[index + 1]} ${mesh.positions[index + 2]} ${color[index]} ${color[index + 1]} ${color[index + 2]}`);
  }
  for (let index = 0; index < mesh.indices.length; index += 3) {
    lines.push(`f ${mesh.indices[index] + 1} ${mesh.indices[index + 1] + 1} ${mesh.indices[index + 2] + 1}`);
  }
  return `${lines.join('\n')}\n`;
}

export function createBufferGeometry(mesh, THREE) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function downloadOBJ(mesh, filename = 'unflatten-model.obj') {
  const contents = meshToOBJ(mesh);
  triggerDownload(new Blob([contents], { type: 'text/plain;charset=utf-8' }), filename);
}

export async function downloadGLB(mesh, THREE, GLTFExporter, filename = 'unflatten-model.glb') {
  const geometry = createBufferGeometry(mesh, THREE);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.02
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const exporter = new GLTFExporter();
  try {
    const result = await new Promise((resolve, reject) => {
      exporter.parse(scene, resolve, reject, { binary: true, onlyVisible: true });
    });
    triggerDownload(new Blob([result], { type: 'model/gltf-binary' }), filename);
  } finally {
    geometry.dispose();
    material.dispose();
  }
}
