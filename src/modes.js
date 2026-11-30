import {getLevel} from './levels.js';

export const MODES = Object.freeze(['classic', 'shapes']);
export const SHAPES = Object.freeze(['triangle', 'square', 'star', 'diamond']);

function requireMode(mode) {
  if (!MODES.includes(mode)) throw new RangeError(`Unknown game mode: ${String(mode)}.`);
}

export function modeLabel(mode = 'classic') {
  requireMode(mode);
  return mode === 'shapes' ? 'Shapes' : 'Classic';
}

export function getModeLevel(number, mode = 'classic') {
  requireMode(mode);
  const level = getLevel(number);
  // In particular, do not add metadata to classic discs or targets: existing
  // saved-game signatures must remain identical to the original catalogue.
  if (mode === 'classic') return level;

  const counts = new Map();
  for (const disc of level.start) counts.set(disc.color, (counts.get(disc.color) || 0) + 1);
  const offsets = new Map();
  let nextOffset = (number - 1) % SHAPES.length;
  for (const color of [...counts.keys()].sort((a, b) => a - b)) {
    offsets.set(color, nextOffset);
    nextOffset += counts.get(color);
  }
  const occurrences = new Map();
  const start = level.start.map(disc => {
    const occurrence = occurrences.get(disc.color) || 0;
    occurrences.set(disc.color, occurrence + 1);
    return {...disc, shape: SHAPES[(offsets.get(disc.color) + occurrence) % SHAPES.length]};
  });

  // Shape is attached to a disc's identity. Carry those same identities along
  // the known solution, so every target symbol is reachable by the original
  // sequence of legal moves. Assigning target symbols independently would not
  // preserve this guarantee.
  const occupancy = new Map(start.map(disc => [disc.node, disc]));
  for (const move of level.solution) {
    const disc = occupancy.get(move.from);
    if (!disc || disc.id !== move.discId || occupancy.has(move.to)) {
      throw new Error(`Cannot derive shape target for level ${number}: invalid solution.`);
    }
    occupancy.delete(move.from);
    occupancy.set(move.to, disc);
  }
  const target = level.target.map(goal => {
    const disc = occupancy.get(goal.node);
    if (!disc || disc.color !== goal.color) {
      throw new Error(`Cannot derive shape target for level ${number}: target mismatch.`);
    }
    return {...goal, shape: disc.shape};
  });

  return {...level, start, target};
}
