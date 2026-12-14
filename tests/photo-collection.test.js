import assert from 'node:assert/strict';
import {
  createNextViewAngle,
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
  assert.deepEqual(secondPick.files, [first, second], 'later picker selections should append without replacing earlier photos');
  assert.equal(secondPick.addedCount, 1);
  assert.equal(secondPick.duplicateCount, 1, 'the same file should not be inserted twice');
  assert.equal(secondPick.invalidCount, 1, 'non-image files should be skipped');

  const capped = mergePhotoFiles(secondPick.files, [third, { name: 'extra.jpg', size: 4, type: 'image/jpeg' }], 3);
  assert.deepEqual(capped.files, [first, second, third], 'the picker should stop at its configured photo limit');
  assert.equal(capped.limitCount, 1);

  assert.deepEqual(removePhotoAt([first, second, third], 1), [first, third], 'removing a photo should preserve the remaining order');
  assert.deepEqual(removePhotoAt([first], 9), [first], 'an invalid removal index should be harmless');

  assert.equal(createNextViewAngle([]), 0, 'the first photo defaults to zero degrees');
  assert.equal(createNextViewAngle([0]), 180, 'the second photo bisects the full turntable arc');
  assert.equal(createNextViewAngle([0, 180]), 90, 'the third photo bisects the first largest empty arc');
  assert.equal(createNextViewAngle([0, 180, 90]), 270, 'the fourth photo fills the remaining half-turn');
  assert.deepEqual(normalizeViewAngles(3, null), [0, 120, 240], 'default angles should be evenly distributed');
  assert.deepEqual(normalizeViewAngles(3, [0, 75, 210]), [0, 75, 210], 'manual angles should be retained');
  assert.deepEqual(normalizeViewAngles(2, [-10, 190]), [350, 190], 'angles should normalize into the 0–360 degree range');
  assert.throws(() => normalizeViewAngles(2, [0, 360]), /nearly identical/, 'duplicate directions should be rejected');
  assert.throws(() => normalizeViewAngles(3, [0, 120]), /one valid azimuth/, 'angle count must match photo count');

  return {
    appendedPhotos: secondPick.addedCount,
    duplicatePhotosSkipped: secondPick.duplicateCount,
    defaultThreeViewAngles: normalizeViewAngles(3, null)
  };
}
