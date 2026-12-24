// boardKeys.js: which node an arrow key goes to on the Transcendence board.
const DIRECTION = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

/**
 * The nearest node that lies in the key's direction, a sideways step counting double; null when there is none.
 * @param {string} key
 * @param {{id: string, col: number, row: number}} from
 * @param {Array<{id: string, col: number, row: number}>} nodes  the nodes that take focus (rows grow downwards on screen)
 */
export function nodeInDirection(key, from, nodes) {
  const dir = DIRECTION[key];
  if (!dir) return null;
  let best = null;
  let bestScore = Infinity;
  for (const n of nodes) {
    const dx = n.col - from.col;
    const dy = n.row - from.row;
    const ahead = dx * dir[0] + dy * dir[1];
    const aside = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
    if (n.id === from.id || ahead <= 0 || aside > ahead * 2) continue;
    const score = ahead + aside * 2;
    if (score < bestScore) { best = n; bestScore = score; }
  }
  return best;
}
