/**
 * Assign silhouette-run candidates to one height-continuous part track.
 *
 * This is geometric path regularization, not semantic body-part recognition.
 * It prefers candidates near the expected lateral band and penalizes abrupt
 * changes in center, thickness, or separation from the torso. Missing rows are
 * allowed so short mask gaps do not force a switch to unrelated foreground.
 */
export function assignContinuousRunTrack(candidateRows, options = {}) {
  if (!Array.isArray(candidateRows) || candidateRows.length === 0) return [];

  const imageHeight = Math.max(1, Number(options.imageHeight) || 1);
  const expectedCenterX = Number.isFinite(options.expectedCenterX)
    ? options.expectedCenterX : 0;
  const expectedHalf = Math.max(0, Number(options.expectedHalf) || 0);
  const maximumCandidates = Math.max(1, Math.min(12, Math.floor(Number(options.maximumCandidates) || 8)));
  const missingCost = Math.max(0.01, Math.min(1, Number(options.missingCost) || 0.16));
  const rows = candidateRows.map((row) => {
    const candidates = (Array.isArray(row) ? row : []).filter((candidate) =>
      candidate && Number.isFinite(candidate.center)
      && Number.isFinite(candidate.half) && candidate.half > 0
      && Number.isFinite(candidate.gap) && candidate.gap >= 0
    );
    candidates.sort((a, b) => candidateCost(a) - candidateCost(b));
    return candidates.slice(0, maximumCandidates);
  });

  function candidateCost(candidate) {
    const positionError = Math.abs(candidate.center - expectedCenterX) / imageHeight;
    const gap = candidate.gap / imageHeight;
    const radiusError = Math.abs(candidate.half - expectedHalf) / imageHeight;
    return -0.20 + positionError * 0.80 + gap * 0.15 + radiusError * 0.20;
  }

  function transitionCost(previous, current) {
    if (!previous && !current) return 0;
    if (!previous || !current) return 0.12;
    const centerStep = Math.abs(current.center - previous.center) / imageHeight;
    const radiusStep = Math.abs(current.half - previous.half) / imageHeight;
    const gapStep = Math.abs(current.gap - previous.gap) / imageHeight;
    return centerStep * 2.2
      + radiusStep * 0.9
      + gapStep * 0.65
      + Math.max(0, centerStep - 0.025) * 3.5;
  }

  // State zero is the explicit missing-observation state; remaining states are
  // the candidate runs for this height section.
  const states = rows.map((candidates) => [null, ...candidates]);
  const costs = [];
  const parents = [];

  for (let rowIndex = 0; rowIndex < states.length; rowIndex += 1) {
    const rowStates = states[rowIndex];
    const rowCosts = new Float64Array(rowStates.length);
    const rowParents = new Int16Array(rowStates.length);
    rowParents.fill(-1);

    for (let stateIndex = 0; stateIndex < rowStates.length; stateIndex += 1) {
      const current = rowStates[stateIndex];
      const unary = current
        ? candidateCost(current)
        : (rowStates.length > 1 ? missingCost : 0);
      if (rowIndex === 0) {
        rowCosts[stateIndex] = unary;
        continue;
      }

      let bestCost = Infinity;
      let bestParent = 0;
      const previousStates = states[rowIndex - 1];
      for (let previousIndex = 0; previousIndex < previousStates.length; previousIndex += 1) {
        const candidateCostTotal = costs[rowIndex - 1][previousIndex]
          + transitionCost(previousStates[previousIndex], current) + unary;
        if (candidateCostTotal < bestCost) {
          bestCost = candidateCostTotal;
          bestParent = previousIndex;
        }
      }
      rowCosts[stateIndex] = bestCost;
      rowParents[stateIndex] = bestParent;
    }
    costs.push(rowCosts);
    parents.push(rowParents);
  }

  let stateIndex = 0;
  const finalCosts = costs[costs.length - 1];
  for (let index = 1; index < finalCosts.length; index += 1) {
    if (finalCosts[index] < finalCosts[stateIndex]) stateIndex = index;
  }

  const selected = new Array(states.length).fill(null);
  for (let rowIndex = states.length - 1; rowIndex >= 0; rowIndex -= 1) {
    selected[rowIndex] = states[rowIndex][stateIndex];
    if (rowIndex > 0) stateIndex = parents[rowIndex][stateIndex];
  }
  return selected;
}
