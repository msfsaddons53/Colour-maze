// All distances are board units, independent of screen size.
export const PITCH = 100;
export const RADIUS = 34;
export const DIAMETER = RADIUS * 2;
export const TURN_RADIUS = 24;
const EPS = 0.00001;

export function createGraph(lanes, depth) {
  const nodes = [], edges = [], goalNodes = [], parkingNodes = [];
  const nodeById = new Map(), edgeById = new Map();
  function node(id, x, y, goal = false) {
    const n = { id, x, y, neighbors: [], goal };
    nodes.push(n); nodeById.set(id, n); return n;
  }
  function edge(a, b) {
    const A = nodeById.get(a), B = nodeById.get(b);
    const e = { id: `${a}:${b}`, a, b, length: Math.hypot(B.x - A.x, B.y - A.y) };
    edges.push(e); edgeById.set(e.id, e);
    A.neighbors.push({ node: b, edge: e.id }); B.neighbors.push({ node: a, edge: e.id });
  }
  for (let r = 0; r < depth; r++) for (let c = 0; c < lanes; c++) {
    const id = `c${c}r${r}`;
    node(id, 150 + c * PITCH, 150 + r * PITCH, true); goalNodes.push(id);
  }
  for (let c = 0; c < lanes; c++) {
    if (c) edge(`c${c - 1}r0`, `c${c}r0`);
    for (let r = 1; r < depth; r++) edge(`c${c}r${r - 1}`, `c${c}r${r}`);
  }
  for (const [side, x, junction] of [['left', 50, 'c0r0'], ['right', 150 + lanes * PITCH, `c${lanes - 1}r0`]]) {
    node(`${side}0`, x, 150); node(`${side}1`, x, 50);
    parkingNodes.push(`${side}0`, `${side}1`);
    edge(junction, `${side}0`); edge(`${side}0`, `${side}1`);
  }
  const graph = { lanes, depth, nodes, edges, nodeById, edgeById, goalNodes, parkingNodes,
    width: 200 + lanes * PITCH, height: 200 + (depth - 1) * PITCH, paths: new Map() };
  // A tree has a unique route between any two nodes.
  for (const source of nodes) {
    const queue = [[source.id, []]], visited = new Set([source.id]);
    for (let i = 0; i < queue.length; i++) {
      const [id, route] = queue[i]; graph.paths.set(`${source.id}|${id}`, route);
      for (const n of nodeById.get(id).neighbors) if (!visited.has(n.node)) {
        visited.add(n.node); queue.push([n.node, [...route, { edgeId: n.edge, from: id, to: n.node }]]);
      }
    }
  }
  return graph;
}

export function atNode(id) { return { node: id }; }
export function atEdge(graph, edgeId, t) {
  const e = graph.edgeById.get(edgeId);
  if (t < EPS) return atNode(e.a);
  if (t > 1 - EPS) return atNode(e.b);
  return { edgeId, t };
}
export function pointXY(graph, p) {
  if (p.node) { const n = graph.nodeById.get(p.node); return { x: n.x, y: n.y }; }
  const e = graph.edgeById.get(p.edgeId), a = graph.nodeById.get(e.a), b = graph.nodeById.get(e.b);
  return { x: a.x + (b.x - a.x) * p.t, y: a.y + (b.y - a.y) * p.t };
}
function endpointT(e, id) { return e.a === id ? 0 : 1; }
function leg(graph, edgeId, fromT, toT) {
  return { edgeId, fromT, toT, length: Math.abs(toT - fromT) * graph.edgeById.get(edgeId).length };
}
export function routeBetween(graph, from, to) {
  if (from.node && to.node && from.node === to.node) return [];
  let best = null, length = Infinity;
  const ends = p => p.node ? [{ node: p.node, part: null }] : (() => {
    const e = graph.edgeById.get(p.edgeId);
    return [{ node: e.a, part: leg(graph, e.id, p.t, 0) }, { node: e.b, part: leg(graph, e.id, p.t, 1) }];
  })();
  if (from.edgeId && from.edgeId === to.edgeId) {
    best = [leg(graph, from.edgeId, from.t, to.t)]; length = best[0].length;
  }
  for (const a of ends(from)) for (const b of ends(to)) {
    const route = [];
    if (a.part) route.push(a.part);
    for (const step of graph.paths.get(`${a.node}|${b.node}`)) {
      const e = graph.edgeById.get(step.edgeId);
      route.push(leg(graph, e.id, endpointT(e, step.from), endpointT(e, step.to)));
    }
    if (b.part) route.push(leg(graph, b.part.edgeId, b.part.toT, b.part.fromT));
    const distance = route.reduce((sum, p) => sum + p.length, 0);
    if (distance < length - EPS) { length = distance; best = route; }
  }
  return (best || []).filter(p => p.length > EPS);
}
export function trackDistance(graph, from, to) {
  return routeBetween(graph, from, to).reduce((sum, p) => sum + p.length, 0);
}
function nodeAtEnd(graph, piece) {
  const e = graph.edgeById.get(piece.edgeId);
  return piece.toT > piece.fromT ? e.b : e.a;
}
function edgeDirection(graph, edgeId, fromNode) {
  const e = graph.edgeById.get(edgeId), start = graph.nodeById.get(fromNode), end = graph.nodeById.get(e.a === fromNode ? e.b : e.a);
  return { x: (end.x - start.x) / e.length, y: (end.y - start.y) / e.length };
}
function turnAt(graph, node, incoming, outgoing) {
  if (!incoming || !outgoing || incoming === outgoing) return null;
  const a = edgeDirection(graph, incoming, node), b = edgeDirection(graph, outgoing, node);
  if (Math.abs(a.x * b.x + a.y * b.y) > 0.1) return null;
  return { node, incoming, outgoing };
}
// A short quadratic fillet carries the visible disc around a junction.
// Positions remain continuous; goal tests use the visible disc, not rounded cells.
export function discXY(graph, disc) {
  const p = disc.position, curve = disc.curve;
  if (!curve) return pointXY(graph, p);
  const n = graph.nodeById.get(curve.node);
  let progress;
  if (p.node === curve.node) progress = 0.5;
  else if (p.edgeId === curve.incoming || p.edgeId === curve.outgoing) {
    const e = graph.edgeById.get(p.edgeId);
    const distance = Math.abs(p.t - endpointT(e, curve.node)) * e.length;
    if (distance > TURN_RADIUS) return pointXY(graph, p);
    progress = p.edgeId === curve.incoming ? (TURN_RADIUS - distance) / (2 * TURN_RADIUS) : (TURN_RADIUS + distance) / (2 * TURN_RADIUS);
  } else return pointXY(graph, p);
  const a = edgeDirection(graph, curve.incoming, curve.node), b = edgeDirection(graph, curve.outgoing, curve.node);
  const u = 1 - progress;
  return { x: n.x + TURN_RADIUS * (u * u * a.x + progress * progress * b.x),
    y: n.y + TURN_RADIUS * (u * u * a.y + progress * progress * b.y) };
}

function chooseExit(graph, node, incoming, context) {
  const options = graph.nodeById.get(node).neighbors.filter(n => n.edge !== incoming);
  if (options.length < 2) return options[0]?.edge || null;
  if (context.routes?.has(node)) {
    const choice = context.routes.get(node);
    if (options.some(n => n.edge === choice)) return choice;
  }
  const reverse = edgeDirection(graph, incoming, node);
  const intent = context.intent || { x: 0, y: 0 };
  const scored = options.map(n => {
    const d = edgeDirection(graph, n.edge, node);
    const straight = -(d.x * reverse.x + d.y * reverse.y);
    return { edge: n.edge, score: d.x * intent.x + d.y * intent.y + straight * 0.2, straight };
  }).sort((a, b) => b.score - a.score);
  if (scored[0].score < 0.12 && scored[0].straight < 0.9) { context.reason = 'turn'; return null; }
  const chosen = scored[0].edge;
  context.routes?.set(node, chosen); return chosen;
}

function forwardHeading(graph, mover, pushed) {
  const route = routeBetween(graph, mover.position, pushed.position);
  const last = route.at(-1);
  if (!last) return null;
  const e = graph.edgeById.get(last.edgeId);
  return { edgeId: e.id, direction: Math.sign(last.toT - last.fromT) };
}

function travel(graph, disc, heading, distance, context) {
  let p = disc.position, incoming = disc.arrivalEdge || null;
  let currentEdge = heading.edgeId, direction = heading.direction;
  for (let i = 0; i < 12 && distance > EPS; i++) {
    let e = graph.edgeById.get(currentEdge);
    if (p.node) {
      const arriving = (direction > 0 ? e.b : e.a) === p.node;
      if (arriving) {
        incoming = currentEdge;
        const exit = chooseExit(graph, p.node, incoming, context);
        if (!exit) { context.reason ||= 'end'; return false; }
        const curve = turnAt(graph, p.node, incoming, exit);
        if (curve) disc.curve = curve;
        currentEdge = exit; e = graph.edgeById.get(exit); direction = e.a === p.node ? 1 : -1;
      } else if (incoming) {
        const curve = turnAt(graph, p.node, incoming, currentEdge);
        if (curve) disc.curve = curve;
      }
    }
    const t = p.node ? endpointT(e, p.node) : p.t;
    const remaining = (direction > 0 ? 1 - t : t) * e.length;
    const amount = Math.min(distance, remaining);
    p = atEdge(graph, e.id, t + direction * amount / e.length);
    distance -= amount;
    disc.position = p;
    if (p.node) { incoming = e.id; disc.arrivalEdge = e.id; }
    else {
      const ahead = direction > 0 ? e.b : e.a;
      const proximity = (direction > 0 ? 1 - p.t : p.t) * e.length;
      if (proximity < TURN_RADIUS) {
        const exit = chooseExit(graph, ahead, e.id, { ...context, routes: context.routes });
        const curve = turnAt(graph, ahead, e.id, exit);
        if (curve) disc.curve = curve;
      }
    }
    if (amount < EPS && !p.node) return false;
  }
  return distance < EPS;
}

function clonePositions(discs) {
  return discs.map(d => ({ position: { ...d.position }, curve: d.curve ? { ...d.curve } : null, arrivalEdge: d.arrivalEdge }));
}
function restorePositions(discs, snapshot) { discs.forEach((d, i) => Object.assign(d, snapshot[i])); }

// Resolve a push in tiny increments. A failed chain is rolled back atomically.
function push(graph, discs, disc, heading, distance, context, active = new Set()) {
  if (active.has(disc.id)) return false;
  const nextActive = new Set(active); nextActive.add(disc.id);
  if (!travel(graph, disc, heading, distance, context)) return false;
  for (let round = 0; round < 10; round++) {
    let hit = false;
    for (const other of discs) {
      if (other.id === disc.id) continue;
      const a = discXY(graph, disc), b = discXY(graph, other);
      const gap = Math.hypot(a.x - b.x, a.y - b.y);
      if (gap >= DIAMETER - 0.04) continue;
      // The caller finishes resolving contact with its own pushed child.
      if (nextActive.has(other.id)) continue;
      const forward = forwardHeading(graph, disc, other);
      if (!forward) return false;
      const amount = Math.min(8, Math.max(0.3, DIAMETER - gap + 0.08));
      if (!push(graph, discs, other, forward, amount, context, nextActive)) return false;
      hit = true;
    }
    if (!hit) return true;
  }
  return false;
}

export function moveTowards(graph, discs, discId, target, context = {}) {
  const disc = discs.find(d => d.id === discId);
  if (!disc) return { moved: 0, reason: 'missing' };
  context.routes ||= new Map(); context.reason = null;
  let total = 0;
  const maximum = context.maxDistance ?? 800;
  for (let i = 0; i < 400 && total < maximum; i++) {
    const route = routeBetween(graph, disc.position, target);
    if (!route.length) break;
    // The intended route takes priority when the held disc reaches a turn.
    for (let j = 0; j < route.length - 1; j++) context.routes.set(nodeAtEnd(graph, route[j]), route[j + 1].edgeId);
    const first = route[0], distance = Math.min(2, first.length, maximum - total);
    const before = clonePositions(discs);
    if (route.length > 1 && first.length < TURN_RADIUS) {
      const curve = turnAt(graph, nodeAtEnd(graph, first), first.edgeId, route[1].edgeId);
      if (curve) disc.curve = curve;
    }
    const heading = { edgeId: first.edgeId, direction: Math.sign(first.toT - first.fromT) };
    if (!push(graph, discs, disc, heading, distance, context)) {
      restorePositions(discs, before); break;
    }
    total += distance;
  }
  return { moved: total, reason: context.reason };
}

export function projectPointer(graph, position, xy) {
  const current = pointXY(graph, position), direct = Math.hypot(xy.x - current.x, xy.y - current.y);
  let best = null, score = Infinity;
  for (const e of graph.edges) {
    const a = graph.nodeById.get(e.a), b = graph.nodeById.get(e.b);
    const t = Math.max(0, Math.min(1, ((xy.x - a.x) * (b.x - a.x) + (xy.y - a.y) * (b.y - a.y)) / e.length ** 2));
    const point = atEdge(graph, e.id, t), projected = pointXY(graph, point);
    const distance = Math.hypot(projected.x - xy.x, projected.y - xy.y);
    const route = trackDistance(graph, position, point);
    // Do not jump to a parallel lane when the cursor crosses its wall.
    if (route > direct * 1.45 + 30) continue;
    const cost = distance + route * 0.025;
    if (cost < score) { score = cost; best = point; }
  }
  return best || position;
}

export function createDiscs(level) {
  return level.start.map(d => ({ id: d.id, color: d.color, ...(d.shape === undefined ? {} : { shape: d.shape }),
    position: atNode(d.node), curve: null, arrivalEdge: null }));
}

// Goals are lane regions, not individual invisible circles. A pushed stack can
// be packed at the bottom (68 units apart) or spread out (100 units apart).
// Both are correct when the lane contains the same top-to-bottom colour order.
function laneContainsDisc(graph, disc, centerX, top, bottom) {
  const xy = discXY(graph, disc);
  if (xy.y < top - TURN_RADIUS || xy.y > bottom + EPS) return false;
  // Area of a circular disc inside the lane's vertical strip. Requiring 60%
  // gives forgiving boundaries but never assigns a disc to adjacent lanes.
  const primitive = x => {
    const u = Math.max(-1, Math.min(1, x / RADIUS));
    return (u * Math.sqrt(Math.max(0, 1 - u * u)) + Math.asin(u)) / Math.PI;
  };
  const overlap = primitive(centerX + PITCH / 2 - xy.x) - primitive(centerX - PITCH / 2 - xy.x);
  return overlap >= 0.6;
}

export function matchedGoals(graph, discs, target) {
  if (new Set(discs.map(d => d.id)).size !== discs.length || new Set(target.map(t => t.node)).size !== target.length) return 0;
  let count = 0;
  const assigned = new Set();
  for (let c = 0; c < graph.lanes; c++) {
    const top = graph.nodeById.get(`c${c}r0`), bottom = graph.nodeById.get(`c${c}r${graph.depth - 1}`);
    const goals = target.filter(t => graph.nodeById.get(t.node)?.x === top.x)
      .sort((a, b) => graph.nodeById.get(a.node).y - graph.nodeById.get(b.node).y);
    const inLane = discs.filter(d => !assigned.has(d.id) && laneContainsDisc(graph, d, top.x, top.y, bottom.y))
      .sort((a, b) => discXY(graph, a).y - discXY(graph, b).y);
    inLane.forEach(d => assigned.add(d.id));
    if (inLane.length !== goals.length) continue;
    for (let row = 0; row < goals.length; row++) {
      if (inLane[row].color === goals[row].color &&
        (goals[row].shape === undefined || inLane[row].shape === goals[row].shape)) count++;
    }
  }
  return count;
}
export function isSolved(graph, discs, target) { return discs.length === target.length && matchedGoals(graph, discs, target) === target.length; }

export function validSnapshot(graph, level, discs) {
  if (!Array.isArray(discs) || discs.length !== level.start.length) return false;
  const identities = new Map(level.start.map(d => [d.id, d])), seen = new Set();
  for (const d of discs) {
    if (!d || seen.has(d.id) || !identities.has(d.id) || identities.get(d.id).color !== d.color ||
      identities.get(d.id).shape !== d.shape || !d.position) return false;
    seen.add(d.id);
    const p = d.position;
    if (p.node ? !graph.nodeById.has(p.node) : !graph.edgeById.has(p.edgeId) || !Number.isFinite(p.t) || p.t <= 0 || p.t >= 1) return false;
    if (d.arrivalEdge && !graph.edgeById.has(d.arrivalEdge)) return false;
    if (d.curve) {
      const { node, incoming, outgoing } = d.curve;
      if (!graph.nodeById.has(node) || !graph.edgeById.has(incoming) || !graph.edgeById.has(outgoing)) return false;
      if (![incoming, outgoing].every(id => { const e = graph.edgeById.get(id); return e.a === node || e.b === node; })) return false;
      if (!turnAt(graph, node, incoming, outgoing)) return false;
    }
  }
  for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) {
    const a = discXY(graph, discs[i]), b = discXY(graph, discs[j]);
    if (Math.hypot(a.x - b.x, a.y - b.y) < DIAMETER - 0.2) return false;
  }
  return true;
}

export function trackPaths(graph) {
  const { lanes, depth } = graph, top = 150, lastX = 150 + (lanes - 1) * PITCH;
  const r = TURN_RADIUS;
  const paths = [`M50 50 V${top - r} Q50 ${top} ${50 + r} ${top} H${lastX + 100 - r} Q${lastX + 100} ${top} ${lastX + 100} ${top - r} V50`];
  for (let c = 0; c < lanes; c++) {
    const x = 150 + c * PITCH, bottom = top + (depth - 1) * PITCH;
    paths.push(`M${x - r} ${top} Q${x} ${top} ${x} ${top + r} V${bottom}`);
    paths.push(`M${x + r} ${top} Q${x} ${top} ${x} ${top + r}`);
  }
  return paths;
}
