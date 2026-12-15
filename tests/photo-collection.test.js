import assert from 'node:assert/strict';
import { runCameraGeometryIntegrationTests, runCameraGeometryTests } from './camera-geometry.test.js';
import {
  VIEW_DIRECTIONS,
  assignPhotoDirection,
  createNextViewAngle,
  getDirectionAngle,
  getMissingSideMirror,
  getNextViewDirection,
  hasRequiredDirections,
  inferViewDirectionFromFilename,
  findDuplicatePhotoFiles,
  mergePhotoFiles,
  normalizeViewAngles,
  removePhotoAt
} from '../src/utils/photo-collection.js';

export async function runPhotoCollectionTests() {
  const first = { name: 'front.jpg', size: 1200, lastModified: 10, type: 'image/jpeg' };
  const second = { name: 'side.png', size: 2400, lastModified: 20, type: 'image/png' };
  const third = { name: 'back.webp', size: 3600, lastModified: 30, type: 'image/webp' };
  const duplicate = { ...first };
  const invalid = { name: 'notes.txt', size: 12, lastModified: 1, type: 'text/plain' };

  const makeBlobFile = (name, content, lastModified = 1) => {
    const blob = new Blob([content], { type: 'image/jpeg' });
    return {
      name,
      size: blob.size,
      lastModified,
      type: 'image/jpeg',
      slice: blob.slice.bind(blob)
    };
  };
  const byteIdenticalA = makeBlobFile('left-facing.jpg', 'same-side-profile-image');
  const byteIdenticalB = makeBlobFile('front-left-copy.jpg', 'same-side-profile-image', 999);
  const sameSizeDifferentImage = makeBlobFile('real-diagonal.jpg', 'same-side-profile-imagf');
  const duplicateScan = await findDuplicatePhotoFiles([byteIdenticalA, sameSizeDifferentImage, byteIdenticalB]);
  assert.deepEqual(duplicateScan.duplicates, [{ index: 2, duplicateOf: 0 }],
    'byte-identical photo copies must be detected even when filename and timestamp differ');
  assert.deepEqual(duplicateScan.uniqueIndices, [0, 1],
    'a same-sized but different image must remain a real candidate view');
  const longBytes = Uint8Array.from({ length: 600000 }, (_, index) => (index * 31) & 255);
  const longCopyA = makeBlobFile('long-a.png', longBytes);
  const longCopyB = makeBlobFile('long-b.png', longBytes, 1000);
  const longDifferentBytes = new Uint8Array(longBytes);
  longDifferentBytes[599999] ^= 1;
  const longDifferent = makeBlobFile('long-c.png', longDifferentBytes);
  const chunkedScan = await findDuplicatePhotoFiles([longCopyA, longCopyB, longDifferent]);
  assert.deepEqual(chunkedScan.duplicates, [{ index: 1, duplicateOf: 0 }],
    'duplicate confirmation must compare complete files across bounded chunks');
  assert.deepEqual(await findDuplicatePhotoFiles([]), { duplicates: [], uniqueIndices: [] });

  const originalLeft = makeBlobFile('left-facing.jpg', 'left-profile-bytes');
  const originalBack = makeBlobFile('back-facing.jpg', 'back-view-bytes');
  const originalRight = makeBlobFile('right-facing.jpg', 'right-profile-bytes');
  const originalFront = makeBlobFile('front-facing.jpg', 'front-view-bytes');
  const copiedLeft = makeBlobFile('left-facing-copy.jpg', 'left-profile-bytes', 200);
  const copiedRight = makeBlobFile('right-facing-copy.jpg', 'right-profile-bytes', 300);
  const duplicateAngleExperiment = [
    { file: originalLeft, direction: 'left' },
    { file: originalBack, direction: 'back' },
    { file: originalRight, direction: 'right' },
    { file: originalFront, direction: 'front' },
    { file: copiedLeft, direction: 'front-left' },
    { file: copiedRight, direction: 'front-right' }
  ];
  const experimentScan = await findDuplicatePhotoFiles(duplicateAngleExperiment.map((photo) => photo.file));
  const uniqueExperimentPhotos = duplicateAngleExperiment.filter((_, index) => experimentScan.uniqueIndices.includes(index));
  assert.deepEqual(experimentScan.duplicates, [{ index: 4, duplicateOf: 0 }, { index: 5, duplicateOf: 2 }],
    'copied side profiles assigned to diagonal slots must be recognized as duplicate image content');
  assert.deepEqual(uniqueExperimentPhotos.map((photo) => photo.direction), ['left', 'back', 'right', 'front'],
    'the duplicate side-profile experiment must reduce to its four genuine directional inputs');
  assert.equal(hasRequiredDirections(uniqueExperimentPhotos), true);
  assert.equal(uniqueExperimentPhotos.some((photo) => photo.direction.includes('front-') || photo.direction.includes('back-')), false,
    'copied files must not create false diagonal coverage');
  assert.equal(getMissingSideMirror(uniqueExperimentPhotos), null,
    'the original left/right photographs already cover both real sides');

  const firstPick = mergePhotoFiles([], [first]);
  assert.deepEqual(firstPick.files, [first]);
  assert.equal(firstPick.addedCount, 1);
  assert.equal(firstPick.limit, 8);
  const secondPick = mergePhotoFiles(firstPick.files, [second, duplicate, invalid]);
  assert.deepEqual(secondPick.files, [first, second]);
  assert.equal(secondPick.addedCount, 1);
  assert.equal(secondPick.duplicateCount, 1);
  assert.equal(secondPick.invalidCount, 1);
  const capped = mergePhotoFiles(secondPick.files, [third, { name: 'extra.jpg', size: 4, type: 'image/jpeg' }], 3);
  assert.deepEqual(capped.files, [first, second, third]);
  assert.equal(capped.limitCount, 1);
  const eightFiles = Array.from({ length: 8 }, (_, index) => ({
    name: `view-${index}.jpg`, size: index + 10, lastModified: index, type: 'image/jpeg'
  }));
  assert.equal(mergePhotoFiles([], eightFiles).files.length, 8, 'all eight turntable views should be accepted');
  assert.equal(mergePhotoFiles([], [...eightFiles, { name: 'ninth.jpg', size: 99, type: 'image/jpeg' }]).limitCount, 1);
  assert.deepEqual(removePhotoAt([first, second, third], 1), [first, third]);
  assert.deepEqual(removePhotoAt([first], 9), [first]);

  assert.equal(VIEW_DIRECTIONS.length, 8);
  assert.deepEqual(VIEW_DIRECTIONS.map(({ id, angle }) => [id, angle]), [
    ['front', 0], ['front-right', 45], ['right', 90], ['back-right', 135],
    ['back', 180], ['back-left', 225], ['left', 270], ['front-left', 315]
  ], 'eight canonical view slots should be evenly distributed around the subject');
  assert.equal(getNextViewDirection([]), 'front');
  assert.equal(getNextViewDirection([{ direction: 'front' }, { direction: 'right' }]), 'front-right');
  assert.equal(getDirectionAngle('front-left'), 315);
  assert.equal(inferViewDirectionFromFilename('front facing.jpg'), 'front');
  assert.equal(inferViewDirectionFromFilename('right_facing.PNG'), 'right');
  assert.equal(inferViewDirectionFromFilename('back-view.webp'), 'back');
  assert.equal(inferViewDirectionFromFilename('left facing.jpg'), 'left');
  assert.equal(inferViewDirectionFromFilename('front-right 45.jpg'), 'front-right');
  assert.equal(inferViewDirectionFromFilename('back left view.png'), 'back-left');
  assert.equal(inferViewDirectionFromFilename('front_left_3q.jpg'), 'front-left');
  assert.equal(inferViewDirectionFromFilename('character.png'), null);

  const photos = [{ direction: 'front' }, { direction: 'right' }, { direction: 'back' }];
  assert.equal(hasRequiredDirections(photos), true);
  assert.deepEqual(getMissingSideMirror(photos), { sourceIndex: 1, direction: 'left', angle: 270, flipX: true });
  assert.deepEqual(getMissingSideMirror([{ direction: 'front' }, { direction: 'back' }, { direction: 'left' }]), {
    sourceIndex: 2, direction: 'right', angle: 90, flipX: true
  });
  assert.equal(getMissingSideMirror([...photos, { direction: 'left' }]), null);
  assert.equal(hasRequiredDirections([{ direction: 'front' }, { direction: 'right' }]), false);
  assert.equal(hasRequiredDirections([{ direction: 'front' }, { direction: 'back' }, { direction: 'front-right' }]), true,
    'a real diagonal silhouette counts as an additional side constraint');
  assert.equal(getMissingSideMirror([
    { direction: 'front' }, { direction: 'back' }, { direction: 'front-right' }, { direction: 'front-left' }
  ]), null, 'real diagonal views on both sides should prevent synthetic mirroring');
  assert.deepEqual(getMissingSideMirror([
    { direction: 'front' }, { direction: 'back' }, { direction: 'front-right' }
  ]), { sourceIndex: 2, direction: 'back-left', angle: 225, flipX: true });

  const fourPhotoSet = [
    { file: 'f.jpg', direction: 'front' }, { file: 'r.jpg', direction: 'right' },
    { file: 'b.jpg', direction: 'back' }, { file: 'l.jpg', direction: 'left' }
  ];
  const swapped = assignPhotoDirection(fourPhotoSet, 0, 'front-right');
  assert.deepEqual(swapped.map((photo) => photo.direction), ['front-right', 'right', 'back', 'left']);
  assert.deepEqual(fourPhotoSet.map((photo) => photo.direction), ['front', 'right', 'back', 'left']);

  assert.equal(createNextViewAngle([]), 0);
  assert.equal(createNextViewAngle([0]), 180);
  assert.equal(createNextViewAngle([0, 180]), 90);
  assert.deepEqual(normalizeViewAngles(3, null), [0, 120, 240]);
  assert.deepEqual(normalizeViewAngles(8, null), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.deepEqual(normalizeViewAngles(8, [0, 45, 90, 135, 180, 225, 270, 315]), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.deepEqual(normalizeViewAngles(3, [0, 75, 210]), [0, 75, 210]);
  assert.deepEqual(normalizeViewAngles(2, [-10, 190]), [350, 190]);
  assert.throws(() => normalizeViewAngles(2, [0, 360]), /nearly identical/);
  assert.throws(() => normalizeViewAngles(3, [0, 120]), /one valid azimuth/);
  assert.throws(() => normalizeViewAngles(9, null), /between 2 and 8/);

  const cameraGeometry = runCameraGeometryTests();
  const cameraIntegration = await runCameraGeometryIntegrationTests();

  return {
    cameraGeometry,
    cameraIntegration,
    appendedPhotos: secondPick.addedCount,
    exactDuplicateFiles: duplicateScan.duplicates.length + chunkedScan.duplicates.length,
    directions: VIEW_DIRECTIONS.map((view) => view.id),
    supportedViews: VIEW_DIRECTIONS.length,
    defaultEightViewAngles: normalizeViewAngles(8, null)
  };
}
