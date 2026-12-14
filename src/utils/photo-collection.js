/**
 * Photo collection and explicit four-direction turntable view helpers.
 * Kept browser-independent so GitHub Actions can regression-test the rules.
 */

export const VIEW_DIRECTIONS = Object.freeze([
  Object.freeze({ id: 'front', label: 'Front', angle: 0 }),
  Object.freeze({ id: 'right', label: 'Right side', angle: 90 }),
  Object.freeze({ id: 'back', label: 'Back', angle: 180 }),
  Object.freeze({ id: 'left', label: 'Left side', angle: 270 })
]);

/** Infer canonical slots from explicit direction words in a filename. */
export function inferViewDirectionFromFilename(filename) {
  const name = String(filename || '').toLowerCase().replace(/[._-]+/g, ' ');
  if (/\b(front|frontal)\b/.test(name)) return 'front';
  if (/\b(back|rear|behind)\b/.test(name)) return 'back';
  if (/\bleft\b/.test(name)) return 'left';
  if (/\bright\b/.test(name)) return 'right';
  return null;
}

export function getDirectionAngle(direction) {
  const match = VIEW_DIRECTIONS.find((view) => view.id === direction);
  if (!match) throw new RangeError(`Unknown photo direction: ${direction}`);
  return match.angle;
}

export function getDirectionLabel(direction) {
  return VIEW_DIRECTIONS.find((view) => view.id === direction)?.label || 'Unassigned';
}

/** Reassign one photo; when its target slot is occupied, swap the two slots. */
export function assignPhotoDirection(photos = [], index, direction) {
  if (!Array.isArray(photos) || !Number.isInteger(index) || index < 0 || index >= photos.length) {
    throw new RangeError('Choose an existing photo to reassign.');
  }
  getDirectionAngle(direction);
  const next = photos.map((photo) => ({ ...photo }));
  const previousDirection = next[index].direction;
  const occupiedIndex = next.findIndex((photo, photoIndex) => photoIndex !== index && photo.direction === direction);
  next[index].direction = direction;
  if (occupiedIndex >= 0) next[occupiedIndex].direction = previousDirection;
  return next;
}

/** Return the first unoccupied canonical direction, preserving stable slot order. */
export function getNextViewDirection(photos = []) {
  const used = new Set(photos.map((photo) => photo?.direction).filter(Boolean));
  return VIEW_DIRECTIONS.find((view) => !used.has(view.id))?.id || null;
}

/** A front and back plus at least one side produce a usable four-direction set. */
export function hasRequiredDirections(photos = []) {
  const used = new Set(photos.map((photo) => photo?.direction).filter(Boolean));
  return used.has('front') && used.has('back') && (used.has('right') || used.has('left'));
}

/**
 * If exactly one side profile exists, use its horizontally mirrored silhouette
 * as the opposite side constraint. The source photo itself is never modified.
 */
export function getMissingSideMirror(photos = []) {
  const rightIndex = photos.findIndex((photo) => photo?.direction === 'right');
  const leftIndex = photos.findIndex((photo) => photo?.direction === 'left');
  if (rightIndex >= 0 && leftIndex < 0) {
    return { sourceIndex: rightIndex, direction: 'left', angle: 270, flipX: true };
  }
  if (leftIndex >= 0 && rightIndex < 0) {
    return { sourceIndex: leftIndex, direction: 'right', angle: 90, flipX: true };
  }
  return null;
}

function clampPhotoLimit(value) {
  const limit = Math.floor(Number(value) || 4);
  return Math.min(8, Math.max(2, limit));
}

function isImageFile(file) {
  if (!file || typeof file !== 'object') return false;
  if (typeof file.type === 'string' && file.type.startsWith('image/')) return true;
  return /\.(?:avif|bmp|gif|jpe?g|png|tiff?|webp)$/i.test(String(file.name || ''));
}

function photoIdentity(file) {
  return [file.name || '', file.size ?? '', file.lastModified ?? '', file.type || ''].join('\u0000');
}

/** Merge newly selected files into the existing photo collection. */
export function mergePhotoFiles(existingFiles = [], incomingFiles = [], limit = 4) {
  const maximum = clampPhotoLimit(limit);
  const files = Array.isArray(existingFiles) ? [...existingFiles] : [];
  const seen = new Set(files.map(photoIdentity));
  let addedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  let limitCount = 0;

  for (const file of Array.from(incomingFiles || [])) {
    if (!isImageFile(file)) {
      invalidCount += 1;
      continue;
    }
    const identity = photoIdentity(file);
    if (seen.has(identity)) {
      duplicateCount += 1;
      continue;
    }
    if (files.length >= maximum) {
      limitCount += 1;
      continue;
    }
    seen.add(identity);
    files.push(file);
    addedCount += 1;
  }

  return { files, addedCount, duplicateCount, invalidCount, limitCount, limit: maximum };
}

export function removePhotoAt(files, index) {
  if (!Array.isArray(files) || !Number.isInteger(index) || index < 0 || index >= files.length) {
    return Array.isArray(files) ? [...files] : [];
  }
  return files.filter((_, itemIndex) => itemIndex !== index);
}

function wrapDegrees(value) {
  const wrapped = Number(value) % 360;
  return (wrapped + 360) % 360;
}

function circularDistance(left, right) {
  const difference = Math.abs(wrapDegrees(left) - wrapDegrees(right));
  return Math.min(difference, 360 - difference);
}

/** Generate a useful default by bisecting the largest currently empty arc. */
export function createNextViewAngle(existingAngles = []) {
  const angles = existingAngles.map(wrapDegrees).sort((a, b) => a - b);
  if (!angles.length) return 0;
  if (angles.length >= 8) throw new RangeError('A maximum of 8 view angles is supported.');

  let largestGap = -1;
  let midpoint = 0;
  for (let index = 0; index < angles.length; index += 1) {
    const start = angles[index];
    const end = index === angles.length - 1 ? angles[0] + 360 : angles[index + 1];
    const gap = end - start;
    if (gap > largestGap) {
      largestGap = gap;
      midpoint = wrapDegrees(start + gap / 2);
    }
  }
  return Math.round(midpoint * 10) / 10;
}

/** Validate and normalize one azimuth angle for every selected photo. */
export function normalizeViewAngles(count, suppliedAngles) {
  if (!Number.isInteger(count) || count < 2 || count > 8) {
    throw new RangeError('View angles require between 2 and 8 photos.');
  }
  const angles = suppliedAngles == null
    ? Array.from({ length: count }, (_, index) => index * (360 / count))
    : Array.from(suppliedAngles, wrapDegrees);
  if (angles.length !== count || angles.some((angle) => !Number.isFinite(angle))) {
    throw new TypeError('Provide one valid azimuth angle for each photo.');
  }
  for (let left = 0; left < angles.length; left += 1) {
    for (let right = left + 1; right < angles.length; right += 1) {
      if (circularDistance(angles[left], angles[right]) < 0.5) {
        throw new RangeError(`Photos ${left + 1} and ${right + 1} use nearly identical angles. Choose distinct views.`);
      }
    }
  }
  return angles;
}
