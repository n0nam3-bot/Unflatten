/**
 * Photo collection and eight-direction turntable helpers.
 * Kept browser-independent so the repository audit can test view assignment.
 */

export const VIEW_DIRECTIONS = Object.freeze([
  Object.freeze({ id: 'front', label: 'Front · 0°', angle: 0 }),
  Object.freeze({ id: 'front-right', label: 'Front-right · 45°', angle: 45 }),
  Object.freeze({ id: 'right', label: 'Right · 90°', angle: 90 }),
  Object.freeze({ id: 'back-right', label: 'Back-right · 135°', angle: 135 }),
  Object.freeze({ id: 'back', label: 'Back · 180°', angle: 180 }),
  Object.freeze({ id: 'back-left', label: 'Back-left · 225°', angle: 225 }),
  Object.freeze({ id: 'left', label: 'Left · 270°', angle: 270 }),
  Object.freeze({ id: 'front-left', label: 'Front-left · 315°', angle: 315 })
]);

const VIEW_BY_ID = new Map(VIEW_DIRECTIONS.map((view) => [view.id, view]));

function wrapDegrees(value) {
  const wrapped = Number(value) % 360;
  return (wrapped + 360) % 360;
}

function circularDistance(left, right) {
  const difference = Math.abs(wrapDegrees(left) - wrapDegrees(right));
  return Math.min(difference, 360 - difference);
}

function directionAtAngle(angle) {
  return VIEW_DIRECTIONS.find((view) => circularDistance(view.angle, angle) < 0.5) || null;
}

/** Infer eight canonical slots from explicit direction words in a filename. */
export function inferViewDirectionFromFilename(filename) {
  const name = String(filename || '').toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const diagonalPatterns = [
    [/\bfront\s+(?:right|rightward)\b|\bright\s+(?:front|forward)\b/, 'front-right'],
    [/\bback\s+right\b|\bright\s+back\b/, 'back-right'],
    [/\bback\s+left\b|\bleft\s+back\b/, 'back-left'],
    [/\bfront\s+left\b|\bleft\s+(?:front|forward)\b/, 'front-left']
  ];
  for (const [pattern, direction] of diagonalPatterns) {
    if (pattern.test(name)) return direction;
  }
  if (/\b(front|frontal)\b/.test(name)) return 'front';
  if (/\b(back|rear|behind)\b/.test(name)) return 'back';
  if (/\bleft\b/.test(name)) return 'left';
  if (/\bright\b/.test(name)) return 'right';
  return null;
}

export function getDirectionAngle(direction) {
  const match = VIEW_BY_ID.get(direction);
  if (!match) throw new RangeError(`Unknown photo direction: ${direction}`);
  return match.angle;
}

export function getDirectionLabel(direction) {
  return VIEW_BY_ID.get(direction)?.label || 'Unassigned';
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

/** Return the first unoccupied canonical angle, preserving a stable ordering. */
export function getNextViewDirection(photos = []) {
  const used = new Set(photos.map((photo) => photo?.direction).filter(Boolean));
  return VIEW_DIRECTIONS.find((view) => !used.has(view.id))?.id || null;
}

/** Front and back plus at least one additional non-opposed view are required. */
export function hasRequiredDirections(photos = []) {
  const used = new Set(photos.map((photo) => photo?.direction).filter(Boolean));
  return used.has('front') && used.has('back')
    && [...used].some((direction) => {
      const angle = VIEW_BY_ID.get(direction)?.angle;
      return Number.isFinite(angle) && angle !== 0 && angle !== 180;
    });
}

/**
 * Mirror the best available view from one side of the turntable into the
 * opposite side only when that entire half has no real photograph. Diagonal
 * photos count as real constraints and prevent an unnecessary mirrored view.
 */
export function getMissingSideMirror(photos = []) {
  const rightViews = photos
    .map((photo, sourceIndex) => ({ photo, sourceIndex, view: VIEW_BY_ID.get(photo?.direction) }))
    .filter((item) => item.view && item.view.angle > 0 && item.view.angle < 180);
  const leftViews = photos
    .map((photo, sourceIndex) => ({ photo, sourceIndex, view: VIEW_BY_ID.get(photo?.direction) }))
    .filter((item) => item.view && item.view.angle > 180 && item.view.angle < 360);

  if (rightViews.length && !leftViews.length) {
    const source = rightViews.reduce((best, item) =>
      Math.abs(item.view.angle - 90) < Math.abs(best.view.angle - 90) ? item : best
    );
    const oppositeAngle = wrapDegrees(source.view.angle + 180);
    const opposite = directionAtAngle(oppositeAngle);
    return {
      sourceIndex: source.sourceIndex,
      direction: opposite?.id || 'opposite side',
      angle: oppositeAngle,
      flipX: true
    };
  }
  if (leftViews.length && !rightViews.length) {
    const source = leftViews.reduce((best, item) =>
      Math.abs(item.view.angle - 270) < Math.abs(best.view.angle - 270) ? item : best
    );
    const oppositeAngle = wrapDegrees(source.view.angle + 180);
    const opposite = directionAtAngle(oppositeAngle);
    return {
      sourceIndex: source.sourceIndex,
      direction: opposite?.id || 'opposite side',
      angle: oppositeAngle,
      flipX: true
    };
  }
  return null;
}

function clampPhotoLimit(value) {
  const limit = Math.floor(Number(value) || 8);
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

const DUPLICATE_SAMPLE_BYTES = 4096;
const DUPLICATE_COMPARE_CHUNK_BYTES = 256 * 1024;

/** Build a cheap content fingerprint from five evenly spaced file samples. */
async function imageFileSampleFingerprint(file) {
  const size = file.size;
  const lastStart = Math.max(0, size - DUPLICATE_SAMPLE_BYTES);
  const starts = [...new Set([
    0,
    Math.floor(lastStart * 0.25),
    Math.floor(lastStart * 0.5),
    Math.floor(lastStart * 0.75),
    lastStart
  ])];
  let firstHash = 2166136261;
  let secondHash = 0x9e3779b9;
  let sampleIndex = 0;
  for (const start of starts) {
    const bytes = new Uint8Array(await file.slice(start, Math.min(size, start + DUPLICATE_SAMPLE_BYTES)).arrayBuffer());
    for (const value of bytes) {
      firstHash = Math.imul(firstHash ^ value, 16777619) >>> 0;
      secondHash = Math.imul(secondHash ^ (value + (sampleIndex & 255)), 2246822519) >>> 0;
      sampleIndex += 1;
    }
  }
  return `${size}:${firstHash.toString(16)}:${secondHash.toString(16)}`;
}

/** Confirm candidate matches byte-for-byte so a fingerprint collision is harmless. */
async function imageFilesHaveIdenticalBytes(left, right) {
  if (left.size !== right.size) return false;
  for (let offset = 0; offset < left.size; offset += DUPLICATE_COMPARE_CHUNK_BYTES) {
    const end = Math.min(left.size, offset + DUPLICATE_COMPARE_CHUNK_BYTES);
    const [leftBuffer, rightBuffer] = await Promise.all([
      left.slice(offset, end).arrayBuffer(),
      right.slice(offset, end).arrayBuffer()
    ]);
    const leftBytes = new Uint8Array(leftBuffer);
    const rightBytes = new Uint8Array(rightBuffer);
    if (leftBytes.length !== rightBytes.length) return false;
    for (let index = 0; index < leftBytes.length; index += 1) {
      if (leftBytes[index] !== rightBytes[index]) return false;
    }
  }
  return true;
}

/**
 * Find byte-identical image files even when their names and timestamps differ.
 * Sampling keeps the normal scan inexpensive; every candidate match is then
 * compared in bounded chunks before it is reported. The first copy is kept.
 */
export async function findDuplicatePhotoFiles(files = []) {
  if (!Array.isArray(files)) throw new TypeError('Duplicate photo detection requires an array of files.');
  const buckets = new Map();
  const duplicates = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (!file || !Number.isSafeInteger(file.size) || file.size <= 0
      || typeof file.slice !== 'function') continue;
    const fingerprint = await imageFileSampleFingerprint(file);
    const candidates = buckets.get(fingerprint) || [];
    let duplicateOf = -1;
    for (const candidateIndex of candidates) {
      if (await imageFilesHaveIdenticalBytes(file, files[candidateIndex])) {
        duplicateOf = candidateIndex;
        break;
      }
    }
    if (duplicateOf >= 0) {
      duplicates.push({ index, duplicateOf });
    } else {
      candidates.push(index);
      buckets.set(fingerprint, candidates);
    }
  }
  return { duplicates, uniqueIndices: files.map((_, index) => index).filter((index) => !duplicates.some((item) => item.index === index)) };
}

/** Merge newly selected files into the existing photo collection. */
export function mergePhotoFiles(existingFiles = [], incomingFiles = [], limit = 8) {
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

/** Generate the next optional view by bisecting the largest empty angular arc. */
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
