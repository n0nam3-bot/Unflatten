import assert from 'node:assert/strict';
import {
  VIEW_DIRECTIONS,
  assignPhotoDirection,
  createNextViewAngle,
  getDirectionAngle,
  getMissingSideMirror,
  getNextViewDirection,
  hasRequiredDirections,
  inferViewDirectionFromFilename,
  mergePhotoFiles,
  normalizeViewAngles,
  removePhotoAt
} from '../src/utils/photo-collection.js';

export function runPhotoCollectionTests() {
  const first = { name: 'front.jpg', size: 1200, lastModified: 10, type: 'image/jpeg' };
  const second = { name: 'side.png', size: 2400, lastModified: 20, type: 'image/png' };
  const third = { name: 'back.webp', size: 3600, lastModified: 30, type: 'image/webp' };
  const duplicate = { ...first };
  const invalid = { name: 'notes.txt', size: 12, lastModified: 1, type: 'text/plain' };

  const firstPick = mergePhotoFiles([], [first]);
  assert.deepEqual(firstPick.files, [first], 'the first file selection should be retained');
  assert.equal(firstPick.addedCount, 1);
  const secondPick = mergePhotoFiles(firstPick.files, [second, duplicate, invalid]);
  assert.deepEqual(secondPick.files, [first, second], 'later picker selections append instead of replacing');
  assert.equal(secondPick.addedCount, 1);
  assert.equal(secondPick.duplicateCount, 1);
  assert.equal(secondPick.invalidCount, 1);
  const capped = mergePhotoFiles(secondPick.files, [third, { name: 'extra.jpg', size: 4, type: 'image/jpeg' }], 3);
  assert.deepEqual(capped.files, [first, second, third]);
  assert.equal(capped.limitCount, 1);
  assert.deepEqual(removePhotoAt([first, second, third], 1), [first, third], 'individual removal preserves other selections');
  assert.deepEqual(removePhotoAt([first], 9), [first]);

  assert.equal(VIEW_DIRECTIONS.length, 4);
  assert.deepEqual(VIEW_DIRECTIONS.map(({ id, angle }) => [id, angle]), [
    ['front', 0], ['right', 90], ['back', 180], ['left', 270]
  ], 'canonical direction slots must not depend on photo selection timing');
  const photos = [{ direction: 'front' }, { direction: 'right' }, { direction: 'back' }];
  assert.equal(getNextViewDirection(photos), 'left');
  assert.equal(getDirectionAngle('left'), 270);
  assert.equal(inferViewDirectionFromFilename('front facing.jpg'), 'front');
  assert.equal(inferViewDirectionFromFilename('right_facing.PNG'), 'right');
  assert.equal(inferViewDirectionFromFilename('back-view.webp'), 'back');
  assert.equal(inferViewDirectionFromFilename('left facing.jpg'), 'left');
  assert.equal(inferViewDirectionFromFilename('character.png'), null);
  const fourPhotoSet = [
    { file: 'f.jpg', direction: 'front' }, { file: 'r.jpg', direction: 'right' },
    { file: 'b.jpg', direction: 'back' }, { file: 'l.jpg', direction: 'left' }
  ];
  const swapped = assignPhotoDirection(fourPhotoSet, 0, 'right');
  assert.deepEqual(swapped.map((photo) => photo.direction), ['right', 'front', 'back', 'left'], 'changing a full set swaps assignments instead of blocking the user');
  assert.deepEqual(fourPhotoSet.map((photo) => photo.direction), ['front', 'right', 'back', 'left'], 'reassignment must not mutate the previous selection state');
  assert.equal(hasRequiredDirections(photos), true, 'front, back and one side are enough to reconstruct');
  assert.deepEqual(getMissingSideMirror(photos), { sourceIndex: 1, direction: 'left', angle: 270, flipX: true });
  assert.deepEqual(getMissingSideMirror([{ direction: 'front' }, { direction: 'back' }, { direction: 'left' }]), {
    sourceIndex: 2, direction: 'right', angle: 90, flipX: true
  });
  assert.equal(getMissingSideMirror([...photos, { direction: 'left' }]), null, 'no mirroring occurs when both sides exist');
  assert.equal(hasRequiredDirections([{ direction: 'front' }, { direction: 'right' }]), false, 'front, back and at least one side are required');

  assert.equal(createNextViewAngle([]), 0);
  assert.equal(createNextViewAngle([0]), 180);
  assert.equal(createNextViewAngle([0, 180]), 90);
  assert.deepEqual(normalizeViewAngles(3, null), [0, 120, 240]);
  assert.deepEqual(normalizeViewAngles(3, [0, 75, 210]), [0, 75, 210]);
  assert.deepEqual(normalizeViewAngles(2, [-10, 190]), [350, 190]);
  assert.throws(() => normalizeViewAngles(2, [0, 360]), /nearly identical/);
  assert.throws(() => normalizeViewAngles(3, [0, 120]), /one valid azimuth/);

  return {
    appendedPhotos: secondPick.addedCount,
    duplicatePhotosSkipped: secondPick.duplicateCount,
    directions: VIEW_DIRECTIONS.map((view) => view.id),
    defaultThreeViewAngles: normalizeViewAngles(3, null)
  };
}
