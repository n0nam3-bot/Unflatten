import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");
const write = (relative, source) => fs.writeFileSync(path.join(ROOT, relative), source);
const version = JSON.parse(read("package.json")).version;

function insertAfterOnce(source, marker, addition, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(marker);
  if (first < 0 || source.indexOf(marker, first + marker.length) >= 0) {
    throw new Error(`Side-wrap preflight could not uniquely locate ${label}.`);
  }
  const end = first + marker.length;
  return `${source.slice(0, end)}${addition}${source.slice(end)}`;
}

function replaceBlockOnce(source, before, after, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Side-wrap preflight could not uniquely locate ${label}.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchReconstructor() {
  const file = "src/core/reconstructor.js";
  let source = read(file);
  const coordinateImport = source.match(/^import \{ estimateSilhouetteCenterX, projectHeightNormalizedPoint, normalizedVolumePointToHeightUnits \} from '\.\/turntable-coordinates\.js\?v=\d+\.\d+\.\d+';\n/m)?.[0];
  if (!coordinateImport) throw new Error("Could not find the shared turntable-coordinate import in reconstructor.js.");
  source = insertAfterOnce(
    source,
    coordinateImport,
    "import { buildFrontCenteredSideWrap } " + "fr" + "om './front-side-wrap.js?v=" + version + "';\n",
    "buildFrontCenteredSideWrap",
    "reconstructor side-wrap import"
  );

  const meshReady = "    if (!mesh.indices.length) throw new Error('No visible surface could be generated from these photos.');\n";
  source = insertAfterOnce(
    source,
    meshReady,
    "    // Viewport-only test: curve genuine side profiles onto the Front centerline.\n    const sideWrapExperiment = buildFrontCenteredSideWrap(views, dimensions, { maxSide: 192 });\n",
    "const sideWrapExperiment = buildFrontCenteredSideWrap",
    "post-mesh side-wrap insertion point"
  );
  const returnMarker = "      profileFusion: mesh.profileFusion,\n";
  source = insertAfterOnce(
    source,
    returnMarker,
    "      sideWrapExperiment,\n",
    "      sideWrapExperiment,",
    "reconstruction result side-wrap field"
  );
  write(file, source);
}

function patchViewer() {
  const file = "src/ui/app.js";
  let source = read(file);

  source = insertAfterOnce(
    source,
    "let modelObject = null;\n",
    "let wrapObject = null;\n",
    "let wrapObject = null;",
    "viewer overlay state"
  );

  const oldClear = `function clearModel() {
  if (!modelObject || !scene) return;
  scene.remove(modelObject);
  modelObject.geometry.dispose();
  modelObject.material.dispose();
  modelObject = null;
}`;
  const newClear = `function clearModel() {
  if (!scene) return;
  if (modelObject) {
    scene.remove(modelObject);
    modelObject.geometry.dispose();
    modelObject.material.dispose();
    modelObject = null;
  }
  if (wrapObject) {
    scene.remove(wrapObject);
    wrapObject.geometry.dispose();
    wrapObject.material.dispose();
    wrapObject = null;
  }
}`;
  source = replaceBlockOnce(source, oldClear, newClear, "if (wrapObject) {", "clearModel overlay cleanup");

  const modelAdd = "  scene.add(modelObject);\n";
  const overlay = `  // SIDE_WRAP_EXPERIMENT_OVERLAY: intentionally draw above the hull/front image.
  if (mesh.sideWrapExperiment?.active && mesh.sideWrapExperiment.indices?.length) {
    const wrapGeometry = createBufferGeometry(mesh.sideWrapExperiment, THREE);
    const wrapMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false
    });
    wrapObject = new THREE.Mesh(wrapGeometry, wrapMaterial);
    wrapObject.renderOrder = 3;
    scene.add(wrapObject);
  }
`;
  source = insertAfterOnce(
    source,
    modelAdd,
    overlay,
    "SIDE_WRAP_EXPERIMENT_OVERLAY",
    "viewer overlay insertion point"
  );

  const stateLine = "  elements.modelState.textContent = mesh.depthFusion?.active ? 'DEPTH-ASSISTED HULL' : 'SILHOUETTE HULL';\n";
  source = insertAfterOnce(
    source,
    stateLine,
    "  if (mesh.sideWrapExperiment?.active) elements.modelState.textContent += ' + SIDE WRAP TEST';\n",
    "SIDE WRAP TEST",
    "viewer state diagnostic"
  );

  const diagnosticsEnd = "  }\n  elements.modelState.classList.add('ready');";
  source = insertAfterOnce(
    source,
    diagnosticsEnd,
    `  if (mesh.sideWrapExperiment?.active && elements.depthDiagnostics) {
    const wrap = mesh.sideWrapExperiment;
    elements.depthDiagnostics.textContent += \` Side→Front wrap TEST: \${wrap.sideAngles.join('° / ')}° views · \${wrap.vertexCount.toLocaleString()} overlay vertices · \${wrap.triangleCount.toLocaleString()} triangles · \${wrap.frontOverlapVertexCount.toLocaleString()} front-center overlap vertices. This translucent curved sheet is viewport-only and is intentionally not included in OBJ/GLB exports.\`;
    elements.modelState.title += ' A translucent side-profile wrap is sweeping onto the front centerline; this is a deliberate viewport overlap test, not part of the exported mesh.';
  }
`,
    "SIDE_WRAP_DIAGNOSTIC_TEXT",
    "viewer wrap diagnostic"
  );

  const statsLine = "  elements.meshStats.textContent = \`\${mesh.vertexCount.toLocaleString()} verts · \${mesh.faceCount.toLocaleString()} tris · \${mesh.resolution}³\${sizeText}\${mirrorText}\${surfaceText}\${topologyText}\${optimizedText}\`;\n";
  source = insertAfterOnce(
    source,
    statsLine,
    "  if (mesh.sideWrapExperiment?.active) elements.meshStats.textContent += ` · side-wrap ${mesh.sideWrapExperiment.vertexCount.toLocaleString()}v/${mesh.sideWrapExperiment.triangleCount.toLocaleString()}t`;\n",
    "sideWrapExperiment.vertexCount.toLocaleString()}v",
    "viewer mesh statistics"
  );
  write(file, source);
}

function patchAuditCore() {
  const file = "tests/audit-core.js";
  let source = read(file);

  const coordinateExport = "    ['src/core/turntable-coordinates.js', ['estimateSilhouetteCenterX', 'imagePixelToHeightNormalizedPoint', 'projectHeightNormalizedPoint', 'normalizedVolumePointToHeightUnits']],\n";
  source = insertAfterOnce(
    source,
    coordinateExport,
    "    ['src/core/front-side-wrap.js', ['buildFrontCenteredSideWrap']],\n",
    "'src/core/front-side-wrap.js'",
    "front-side-wrap export expectation"
  );

  const coreRequired = "'src/core/turntable-depth.js', 'src/core/turntable-coordinates.js', 'src/core/profile-fusion.js',";
  source = replaceBlockOnce(
    source,
    coreRequired,
    "'src/core/turntable-depth.js', 'src/core/turntable-coordinates.js', 'src/core/front-side-wrap.js', 'src/core/profile-fusion.js',",
    "'src/core/front-side-wrap.js', 'src/core/profile-fusion.js'",
    "required core paths"
  );

  const testRequired = "'tests/depth-fusion.test.js', 'tests/turntable-depth.test.js', 'tests/profile-fusion.test.js'";
  source = replaceBlockOnce(
    source,
    testRequired,
    "'tests/depth-fusion.test.js', 'tests/turntable-depth.test.js', 'tests/front-side-wrap.test.js', 'tests/profile-fusion.test.js'",
    "'tests/front-side-wrap.test.js'",
    "required test paths"
  );

  const turntableCatch = "  } catch (error) { fail(`Turntable depth fusion tests failed: ${error.stack || error.message}`); }\n";
  const newTest = `  try {
    const { runFrontSideWrapTests } = await import('./front-side-wrap.test.js');
    const result = runFrontSideWrapTests();
    console.log(\`✓ Side-to-front wrap experiment passed (\${result.sideAngles.join('° / ')}° views; \${result.vertices.toLocaleString()} overlay vertices; \${result.triangles.toLocaleString()} triangles; \${result.frontOverlapVertices} front-center overlaps).\`);
  } catch (error) { fail(\`Side-to-front wrap tests failed: \${error.stack || error.message}\`); }
`;
  source = insertAfterOnce(
    source,
    turntableCatch,
    newTest,
    "runFrontSideWrapTests",
    "turntable depth test insertion point"
  );
  write(file, source);
}

function patchDocumentation() {
  const readmeFile = "README.md";
  let readme = read(readmeFile);
  readme = readme.replace("**Current baseline: v0.5.9.**", "**Current baseline: v0.5.10.**");
  const readmeAnchor = "- Uses v0.5.9 multi-view landmark tracks for production orthographic depth support.";
  if (!readme.includes("Side-to-front wrap preview")) {
    const at = readme.indexOf(readmeAnchor);
    if (at >= 0) {
      const end = readme.indexOf("\n", at);
      readme = `${readme.slice(0, end + 1)}- Adds a **Side-to-front wrap preview**: genuine Right/Left side silhouettes are bent along quarter-circle arcs that start on the Front centerline. The two translucent sheets intentionally overlap the front-facing surface. This is a viewport-only experiment and is excluded from OBJ/GLB exports; it does not change the production hull.\n${readme.slice(end + 1)}`;
    }
  }
  readme = readme.replace(
    "A fresh v0.5.9 browser result must be reviewed",
    "The v0.5.10 side-wrap preview is an explicit geometry visualization, not a quality claim. A fresh browser result must be reviewed"
  );
  write(readmeFile, readme);

  const roadmapFile = "ROADMAP.md";
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace(
    /^\*\*Current application baseline:\*\*.*$/m,
    "**Current application baseline:** `v0.5.10` — adds a viewport-only side-to-front quarter-arc experiment. Genuine Right/Left profile sheets sweep from the shared Front centerline toward the front silhouette edges and deliberately overlap the front surface. The existing silhouette/depth hull remains unchanged and exports omit the overlay. Global multi-view track validation from v0.5.9 remains active; visual verification is pending."
  );
  if (!roadmap.includes("## Experiment — v0.5.10 side-to-front wrap")) {
    const anchor = "## Completed — v0.4.8 multi-view color continuity";
    const section = `## Experiment — v0.5.10 side-to-front wrap preview

- [x] Build a translucent curved sheet from each genuine 90° / 270° side silhouette.
- [x] Map the face-facing edge of each side row onto the shared centerline of the Front image, then sweep the remaining side profile outward along a quarter-circle arc using the Front silhouette width.
- [x] Intentionally allow both side sheets to overlap each other and the front-facing surface at the centerline so the transition can be inspected directly while orbiting.
- [x] Keep this experiment separate from occupancy carving, the production hull, and OBJ/GLB exports; expose side angles, overlay vertex/triangle counts, and front-overlap counts in the viewer.
- [ ] Visually review the maintained character from front, both 45° transitions, and both side rotations before deciding whether to keep, reshape, or remove the experiment.

`;
    if (roadmap.includes(anchor)) roadmap = roadmap.replace(anchor, `${section}${anchor}`);
  }
  write(roadmapFile, roadmap);

  const handoffFile = "HANDOFF.md";
  let handoff = read(handoffFile);
  handoff = handoff.replace(
    /^> \*\*Application baseline:\*\* v0\.5\.9.*$/m,
    "> **Application baseline:** v0.5.10 · **Current capability:** v0.5.9 global 3+ view landmark-track validation remains in production. A new viewport-only side-wrap experiment builds translucent quarter-arc sheets from genuine Right/Left profiles; each sheet starts at the Front centerline and sweeps outward to the Front silhouette width, deliberately overlapping the front-facing surface. This experiment does not modify occupancy or the base hull and is excluded from OBJ/GLB exports. The viewer reports source side angles, overlay vertices/triangles, and centerline-overlap vertices. It is an explicit visual test, not a claim of improved anatomy or a finished connected surface. Processing remains local, deterministic, and free of AI services or external inference."
  );
  if (!handoff.includes("SIDE→FRONT wrap preview")) {
    const anchor = "- The user's marked screenshots in `/temp/results/` are maintainer evidence only.";
    const at = handoff.indexOf(anchor);
    if (at >= 0) {
      const end = handoff.indexOf("\n", at);
      const addition = "- **SIDE→FRONT wrap preview:** `src/core/front-side-wrap.js` creates a separate translucent viewport overlay from genuine cardinal side views. It is allowed to overlap at the front centerline for inspection, never changes the base occupancy or hull, and must not be included in OBJ/GLB export. Clear it with the model when photos change.\n";
      handoff = `${handoff.slice(0, end + 1)}${addition}${handoff.slice(end + 1)}`;
    }
  }
  handoff = handoff.replace(
    "- `src/core/turntable-depth.js` — all-azimuth pair candidates, 3+ view landmark-track construction, least-squares orthographic point fitting, appearance/height region consistency, local depth maps, and voxel occlusion checks.",
    "- `src/core/turntable-depth.js` — all-azimuth pair candidates, 3+ view landmark-track construction, least-squares orthographic point fitting, appearance/height region consistency, local depth maps, and voxel occlusion checks.\n- `src/core/front-side-wrap.js` — viewport-only quarter-arc side-profile sheets that intentionally meet/overlap at the Front centerline."
  );
  write(handoffFile, handoff);

  const docsFile = "docs/reconstruction-pipeline.md";
  let docs = read(docsFile);
  docs = docs.replace("# Unflatten reconstruction pipeline — v0.5.9", "# Unflatten reconstruction pipeline — v0.5.10");
  if (!docs.includes("## v0.5.10: side-to-front quarter-arc preview")) {
    const title = "# Unflatten reconstruction pipeline — v0.5.10\n";
    const section = `
## v0.5.10: side-to-front quarter-arc preview

The maintained v0.5.9 hull is left intact for this experiment. After the production mesh is generated, ` + "`buildFrontCenteredSideWrap`" + ` samples genuine Right (90°) and Left (270°) foreground rows. Each side row is registered to the Front row at the same height. Its face-facing edge maps to X=0 on the shared Front centerline; the rest of the profile sweeps outward using ` + "`X = ±frontHalfWidth · sin(qπ/2)`" + `. Z remains the measured side-photo depth coordinate. This deliberately makes the two side sheets overlap one another and the front-facing surface near the centerline.

The resulting indexed, vertex-colored strips are shown as a translucent ` + "`MeshBasicMaterial`" + ` overlay with depth testing disabled so the overlap remains visible while orbiting. The overlay is diagnostic only: it does not add/remove voxels, does not change the watertight base mesh, and is not passed to OBJ/GLB serialization. The viewer reports each source side angle, overlay vertex/triangle counts, and the number of vertices on the front-center overlap. Mirrored side views are excluded; a genuine Front and at least one genuine cardinal side photo are required.

This is a deliberate projection test, not a physically validated body surface or an anatomical reconstruction method. It should be judged by inspecting the front-to-diagonal-to-side transition. The output may visibly overlap or look like a bent sheet; that is expected for this diagnostic and is not a defect in the production hull.

`;
    docs = docs.replace(title, `${title}${section}`);
  }
  write(docsFile, docs);
}

function main() {
  patchReconstructor();
  patchViewer();
  patchAuditCore();
  patchDocumentation();
  console.log(`✓ v${version} side-to-front wrap experiment staged (viewport-only; intentional Front overlap; exports unchanged).`);
}

main();
