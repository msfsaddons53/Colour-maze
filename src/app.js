import { createGraph, createDiscs, atNode, pointXY, discXY, routeBetween, projectPointer,
  moveTowards, isSolved, validSnapshot, trackPaths, RADIUS, TURN_RADIUS } from './engine.js';
import { getModeLevel, modeLabel, MODES } from './modes.js';
import { SHAPE_PATHS } from './symbols.js';

const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#d85d54', '#f3bd3f', '#628c60', '#4199b8'];
const NAMES = ['red', 'yellow', 'green', 'blue'];
const LETTERS = ['R', 'Y', 'G', 'B'];
const STORAGE_KEYS = { classic: 'colour-maze.save.v1', shapes: 'colour-maze.shapes.save.v1' };
const PREFERENCES_KEY = 'colour-maze.preferences.v1';
const VERSION = 1;
let storageAvailable = true;
function readSave(mode) {
  let data;
  try { data = JSON.parse(localStorage.getItem(STORAGE_KEYS[mode])); } catch { /* Invalid/disabled storage starts a fresh in-memory save. */ }
  if (!data || data.version !== VERSION || typeof data.boards !== 'object' || !data.boards || Array.isArray(data.boards)) {
    data = { version: VERSION, current: 1, boards: {}, completed: [], symbols: false, tutorialDone: false };
  }
  data.completed = Array.isArray(data.completed) ? [...new Set(data.completed.filter(n => Number.isInteger(n) && n >= 1 && n <= 100))] : [];
  data.symbols = data.symbols === true;
  data.tutorialDone = data.tutorialDone === true;
  return data;
}
let activeMode = 'classic';
try {
  const preferred = JSON.parse(localStorage.getItem(PREFERENCES_KEY));
  if (preferred?.version === VERSION && MODES.includes(preferred.mode)) activeMode = preferred.mode;
} catch { /* Existing Classic players need no migration. */ }
let save = readSave(activeMode);
let level, graph, discs = [], drag = null, solved = false, lastSave = 0, demoToken = 0, demoPlaying = false, loadToken = 0;
let tutorialStep = 0, tutorialActive = false, tutorialGuided = true;
const discElements = new Map();
const discFaces = new Map();
let arrowLayer;

function svg(tag, attributes = {}, parent) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (parent) parent.append(element);
  return element;
}
function status(message) { if ($('status-text').textContent !== message) $('status-text').textContent = message; }
function signature(l) { return JSON.stringify([l.lanes, l.depth, l.start, l.target]); }
function persist() {
  if (!level) return;
  save.current = level.number;
  save.boards[level.number] = { definition: signature(level), tutorialStep, discs: discs.map(d => ({ ...d, position: { ...d.position }, curve: d.curve ? { ...d.curve } : null })) };
  try { localStorage.setItem(STORAGE_KEYS[activeMode], JSON.stringify(save)); storageAvailable = true; }
  catch { storageAvailable = false; status('Progress cannot be saved in this browser. You can still play.'); }
  lastSave = Date.now();
}
function closeDialogs() { document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); }
function openDialog(id) { endDrag(); if (!$(id).open) $(id).showModal(); }

function pieceName(piece) { return `${NAMES[piece.color]}${piece.shape ? ` ${piece.shape}` : ''}`; }
function isShapes() { return activeMode === 'shapes'; }
function updateModeUI() {
  for (const mode of MODES) $(`mode-${mode}`).setAttribute('aria-pressed', String(activeMode === mode));
  $('game-board').setAttribute('data-mode', activeMode);
  $('target-pattern').setAttribute('data-mode', activeMode);
  $('target-label').textContent = isShapes() ? 'Match colour and shape' : 'Match this pattern';
  $('help-goal-copy').textContent = isShapes()
    ? 'Match both the colour and the black shape in every position. The same colour can have different shapes.'
    : 'Each colour has a place. Recreate the arrangement shown above your board.';
  $('colour-labels-copy').textContent = isShapes()
    ? 'Add R, Y, G and B beside the black shapes.' : 'Show R, Y, G and B on the discs and pattern.';
  $('win-eyebrow').textContent = isShapes() ? 'Every colour and shape in its place' : 'Every colour in its place';
  $('levels-title').textContent = `${modeLabel(activeMode)} levels`;
  document.title = `${modeLabel(activeMode)} · Colour Maze`;
}
function switchMode(mode) {
  if (!MODES.includes(mode) || mode === activeMode) return;
  // Finish and save the old board before changing which storage slot is active.
  endDrag(); persist(); cancelDemo(); closeDialogs();
  level = null;
  activeMode = mode; save = readSave(mode);
  try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ version: VERSION, mode })); } catch { /* Gameplay remains available. */ }
  loadLevel(Number.isInteger(save.current) && save.current >= 1 && save.current <= 100 ? save.current : 1);
}

function renderDiscFace(disc) {
  const { shape, label } = discFaces.get(disc.id);
  label.textContent = save.symbols ? LETTERS[disc.color] : '';
  if (shape) {
    shape.setAttribute('transform', `translate(0 ${save.symbols ? -5 : 0}) scale(${save.symbols ? 16 : 19})`);
    label.setAttribute('class', 'disc-label shape-colour-label');
    label.setAttribute('y', 22);
  }
}

function renderTarget() {
  const target = $('target-pattern'); target.replaceChildren();
  const cell = isShapes() ? 32 : 28;
  target.setAttribute('viewBox', `0 0 ${level.lanes * cell} ${level.depth * cell}`);
  target.setAttribute('aria-label', `Target, rows from top: ${Array.from({ length: level.depth }, (_, r) =>
    Array.from({ length: level.lanes }, (_, c) => pieceName(level.target.find(t => t.node === `c${c}r${r}`))).join(', ')).join('; ')}.`);
  for (const item of level.target) {
    const [, column, row] = item.node.match(/c(\d+)r(\d+)/);
    const x = Number(column) * cell + cell / 2, y = Number(row) * cell + cell / 2;
    svg('circle', { cx: x, cy: y, r: isShapes() ? 12 : 10, fill: PALETTE[item.color] }, target);
    if (item.shape) svg('path', { d: SHAPE_PATHS[item.shape], transform: `translate(${x} ${y - (save.symbols ? 3 : 0)}) scale(${save.symbols ? 6.6 : 7.8})`, fill: '#000', class: 'shape-symbol', 'data-shape': item.shape, 'aria-hidden': true }, target);
    if (save.symbols) {
      const label = svg('text', { x, y: item.shape ? y + 8 : y, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: item.shape ? '#000' : '#203e32', 'font-size': item.shape ? 6 : 11, 'font-weight': 650 }, target);
      label.textContent = LETTERS[item.color];
    }
  }
}
function buildBoard() {
  const board = $('game-board'); board.replaceChildren(); discElements.clear(); discFaces.clear();
  board.setAttribute('viewBox', `0 0 ${graph.width} ${graph.height}`);
  board.setAttribute('aria-label', `${modeLabel(activeMode)} level ${level.number}. ${level.lanes} lanes, ${discs.length} discs. ${isShapes() ? 'Match both colours and shapes. ' : ''}Drag to move and push. Keyboard: focus a disc, then use arrow keys; hold Shift for a longer slide.`);
  const title = svg('title', {}, board); title.textContent = 'Slide the discs to match the pattern above';
  const defs = svg('defs', {}, board);
  const marker = svg('marker', { id: 'guide-arrow', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
  svg('path', { d: 'M1 1 L8 5 L1 9', fill: 'none', stroke: '#354a40', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, marker);
  for (const path of trackPaths(graph)) svg('path', { d: path, class: 'track', 'stroke-width': 8 }, board);
  for (const id of graph.goalNodes) {
    const n = graph.nodeById.get(id); svg('circle', { cx: n.x, cy: n.y, r: RADIUS, class: 'goal-zone', 'aria-hidden': true }, board);
  }
  // Open ends remain visible as parking space, even before the first move.
  for (const id of graph.parkingNodes) {
    const n = graph.nodeById.get(id); svg('circle', { cx: n.x, cy: n.y, r: 4, fill: '#354a40', 'aria-hidden': true }, board);
  }
  for (const disc of discs) {
    const group = svg('g', { class: 'disc', 'data-disc': disc.id, tabindex: 0, role: 'button', 'aria-label': `${pieceName(disc)} disc. Drag, or use arrow keys to slide.` }, board);
    svg('circle', { r: RADIUS, fill: PALETTE[disc.color] }, group);
    svg('circle', { r: RADIUS + 5, fill: 'transparent', class: 'disc-hit' }, group);
    const shape = disc.shape ? svg('path', { d: SHAPE_PATHS[disc.shape], class: 'shape-symbol', fill: '#000', 'data-shape': disc.shape, 'aria-hidden': true }, group) : null;
    const label = svg('text', { class: 'disc-label', 'aria-hidden': true }, group);
    discFaces.set(disc.id, { shape, label }); renderDiscFace(disc);
    group.addEventListener('pointerdown', event => beginDrag(event, disc.id));
    group.addEventListener('keydown', event => keyboardMove(event, disc.id));
    discElements.set(disc.id, group);
  }
  arrowLayer = svg('g', { class: 'tutorial-arrow', 'aria-hidden': true }, board);
  renderPositions();
}
function renderPositions(source = discs) {
  for (const disc of source) {
    const point = discXY(graph, disc), element = discElements.get(disc.id);
    if (element) element.setAttribute('transform', `translate(${point.x.toFixed(3)} ${point.y.toFixed(3)})`);
  }
  if (!demoPlaying) drawGuide();
}
function pointerPoint(event) {
  const point = $('game-board').createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
  const matrix = $('game-board').getScreenCTM();
  return matrix ? point.matrixTransform(matrix.inverse()) : point;
}
function beginDrag(event, discId) {
  if (solved || demoPlaying || event.button !== 0 || drag) return;
  event.preventDefault();
  const disc = discs.find(d => d.id === discId), pointer = pointerPoint(event), xy = discXY(graph, disc);
  drag = { discId, pointerId: event.pointerId, last: pointer, offset: { x: pointer.x - xy.x, y: pointer.y - xy.y }, routes: new Map(), intent: { x: 0, y: 0 } };
  $('game-board').setPointerCapture(event.pointerId);
  $('game-board').classList.add('is-dragging'); discElements.get(discId).classList.add('is-dragging');
}
function pointerMove(event) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  event.preventDefault();
  const pointer = pointerPoint(event), dx = pointer.x - drag.last.x, dy = pointer.y - drag.last.y, magnitude = Math.hypot(dx, dy);
  if (magnitude > 0.5) {
    const intent = { x: dx / magnitude, y: dy / magnitude };
    if (intent.x * drag.intent.x + intent.y * drag.intent.y < 0.5) drag.routes.clear();
    drag.intent = intent;
  }
  const disc = discs.find(d => d.id === drag.discId);
  const target = projectPointer(graph, disc.position, { x: pointer.x - drag.offset.x, y: pointer.y - drag.offset.y });
  const result = moveTowards(graph, discs, disc.id, target, { routes: drag.routes, intent: drag.intent, maxDistance: Math.max(16, magnitude * 1.8) });
  drag.last = pointer;
  renderPositions();
  if (result.reason === 'turn') status('Guide your cursor left or right to choose the turn.');
  else if (!result.moved && magnitude > 2) status('Make room ahead, or move a disc into an end space.');
  else if (storageAvailable) status('Drag along the tracks. Push to make room.');
  if (Date.now() - lastSave > 600) persist();
}
function endDrag(event) {
  if (!drag || event?.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
  const id = drag.pointerId;
  discElements.get(drag.discId)?.classList.remove('is-dragging');
  drag = null; $('game-board').classList.remove('is-dragging');
  if ($('game-board').hasPointerCapture(id)) $('game-board').releasePointerCapture(id);
  afterMove();
}
function keyboardMove(event, discId) {
  const vectors = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!vectors[event.key] || solved || demoPlaying) return;
  event.preventDefault();
  const disc = discs.find(d => d.id === discId), xy = pointXY(graph, disc.position), [x, y] = vectors[event.key];
  const distance = event.shiftKey ? 100 : 10;
  const target = projectPointer(graph, disc.position, { x: xy.x + x * distance, y: xy.y + y * distance });
  moveTowards(graph, discs, disc.id, target, { intent: { x, y }, maxDistance: distance });
  renderPositions(); afterMove();
}
function afterMove() {
  updateTutorial(); persist();
  if (!solved && isSolved(graph, discs, level.target)) completeLevel();
}
function completeLevel() {
  solved = true; cancelDemo(); tutorialActive = false; $('tutorial-panel').hidden = true; arrowLayer.replaceChildren();
  if (!save.completed.includes(level.number)) save.completed.push(level.number);
  $('level-caption').textContent = `${save.completed.length} of 100 patterns completed`;
  if (level.number === 1) save.tutorialDone = true;
  persist(); status(isShapes() ? 'Every colour and shape is in place.' : 'Every colour is in place.');
  const final = level.number === 100;
  $('win-title').textContent = final ? 'All the way to 100.' : 'Pattern complete.';
  $('win-copy').textContent = final ? `You’ve reached the end of ${modeLabel(activeMode)}. ${save.completed.length} of 100 puzzles completed in this mode. You can revisit any level.`
    : `${isShapes() ? 'Every colour and shape' : 'Every colour'} in its place. Ready for the next pattern?`;
  $('next-level-button').textContent = final ? 'Choose a level' : 'Next level';
  const completedNumber = level.number, generation = loadToken;
  setTimeout(() => { if (solved && level.number === completedNumber && loadToken === generation) openDialog('win-dialog'); }, 180);
}
function loadLevel(number, restart = false, forceTutorial = false) {
  if (level) { endDrag(); persist(); }
  cancelDemo(); closeDialogs();
  const generation = ++loadToken;
  level = getModeLevel(Math.max(1, Math.min(100, Math.floor(number))), activeMode);
  graph = createGraph(level.lanes, level.depth); discs = createDiscs(level);
  const saved = save.boards[level.number];
  if (!restart && saved?.definition === signature(level) && validSnapshot(graph, level, saved.discs)) discs = structuredClone(saved.discs);
  solved = isSolved(graph, discs, level.target);
  $('level-number').textContent = level.number;
  $('difficulty-badge').textContent = level.difficulty;
  $('level-caption').textContent = `${save.completed.length} of 100 patterns completed`;
  $('symbols-toggle').checked = save.symbols;
  updateModeUI(); renderTarget(); buildBoard();
  tutorialStep = !restart && Number.isInteger(saved?.tutorialStep) ? Math.max(0, Math.min(3, saved.tutorialStep)) : 0; tutorialGuided = true;
  tutorialActive = level.number === 1 && (!save.tutorialDone || forceTutorial) && !solved;
  $('tutorial-panel').hidden = !tutorialActive;
  $('tutorial-copy').textContent = 'Watch the example, then move the discs yourself.';
  $('tutorial-demo-button').textContent = 'Show me';
  status(solved ? 'Pattern complete. Choose another level or restart to replay.' : isShapes() ? 'Match the colour and shape of every disc.' : 'Drag along the tracks. Push to make room.');
  persist(); drawGuide();
  if (solved) completeLevel();
  if (tutorialActive && (restart || !saved)) setTimeout(() => { if (loadToken === generation && tutorialActive && !drag) runDemo(); }, 400);
}

function renderLevels() {
  const grid = $('levels-grid'); grid.replaceChildren();
  const groups = { 1: 'Find your way · 1–3', 4: 'Make room · 4–15', 16: 'Another lane · 16–30', 31: 'The full puzzle · 31–100' };
  for (let n = 1; n <= 100; n++) {
    if (groups[n]) { const label = document.createElement('p'); label.className = 'level-group-label'; label.textContent = groups[n]; grid.append(label); }
    const button = document.createElement('button'); button.type = 'button'; button.textContent = n;
    const completed = save.completed.includes(n); button.classList.toggle('completed', completed);
    if (n === level.number) button.setAttribute('aria-current', 'true');
    button.setAttribute('aria-label', `Level ${n}${completed ? ', completed' : ''}`);
    button.addEventListener('click', () => loadLevel(n)); grid.append(button);
  }
}

function cancelDemo() { demoToken++; demoPlaying = false; $('game-board').removeAttribute('aria-busy'); }
async function runDemo() {
  if (drag) endDrag(); cancelDemo();
  const token = ++demoToken, example = createDiscs(level);
  demoPlaying = true; $('game-board').setAttribute('aria-busy', 'true'); arrowLayer.replaceChildren();
  $('tutorial-copy').textContent = 'Watch: one disc can push another along the track.';
  $('tutorial-demo-button').textContent = 'Replay';
  renderPositions(example);
  const pusher = level.start.find(d => d.node === 'c1r0');
  const steps = [
    { discId: pusher.id, to: 'c0r0', message: 'Watch: one disc can push another along the track.' },
    ...level.solution.slice(0, 3).map((step, i) => ({ ...step, resetBefore: i === 0,
      message: i === 0 ? 'Now slide into the spare space.' : i === 1 ? 'Follow the curve into the end space.' : 'That leaves room for another disc.' })),
  ];
  for (const step of steps) {
    if (token !== demoToken) return;
    if (step.resetBefore) example.splice(0, example.length, ...createDiscs(level));
    $('tutorial-copy').textContent = step.message;
    const disc = example.find(d => d.id === step.discId);
    if (!disc) break;
    const from = pointXY(graph, disc.position), to = pointXY(graph, atNode(step.to));
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const context = { intent: { x: (to.x - from.x) / distance, y: (to.y - from.y) / distance }, routes: new Map(), maxDistance: 0 };
    await new Promise(resolve => {
      let start, previous;
      function frame(now) {
        if (token !== demoToken) { resolve(); return; }
        start ??= now; previous ??= now;
        context.maxDistance = Math.min(10, (now - previous) / 9); previous = now;
        moveTowards(graph, example, disc.id, atNode(step.to), context);
        renderPositions(example);
        const at = discXY(graph, disc);
        arrowLayer.replaceChildren();
        svg('circle', { cx: at.x, cy: at.y, r: RADIUS + 11, fill: 'none', stroke: '#354a40', 'stroke-width': 2, 'stroke-dasharray': '5 6' }, arrowLayer);
        if (now - start > 1150) resolve(); else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  }
  if (token !== demoToken) return;
  demoPlaying = false; $('game-board').removeAttribute('aria-busy');
  $('tutorial-copy').textContent = 'Your turn. Hold the outlined disc and follow the arrow.';
  renderPositions(); drawGuide();
}
function guideStep() { return level.solution[tutorialStep]; }
function drawGuide() {
  if (!arrowLayer || demoPlaying) return;
  arrowLayer.replaceChildren();
  if (!tutorialActive || !tutorialGuided || tutorialStep >= 3) return;
  const step = guideStep(); if (!step) return;
  const disc = discs.find(d => d.id === step.discId), from = discXY(graph, disc), target = graph.nodeById.get(step.to);
  if (discs.some(other => other.id !== disc.id && Math.hypot(discXY(graph, other).x - target.x, discXY(graph, other).y - target.y) < RADIUS * 2)) return;
  svg('circle', { cx: from.x, cy: from.y, r: RADIUS + 7, fill: 'none', stroke: '#354a40', 'stroke-width': 2, 'stroke-dasharray': '5 7' }, arrowLayer);
  const route = routeBetween(graph, disc.position, atNode(step.to));
  if (!route.length) return;
  const first = route[0], e = graph.edgeById.get(first.edgeId), destination = graph.nodeById.get(first.toT > first.fromT ? e.b : e.a);
  const dx = destination.x - from.x, dy = destination.y - from.y, length = Math.hypot(dx, dy);
  if (length < RADIUS + 12) return;
  const start = RADIUS + 13;
  svg('path', { d: `M${from.x + dx / length * start} ${from.y + dy / length * start} L${destination.x} ${destination.y}`, fill: 'none', stroke: '#354a40', 'stroke-width': 3, 'stroke-linecap': 'round', 'marker-end': 'url(#guide-arrow)' }, arrowLayer);
}
function updateTutorial() {
  if (!tutorialActive || demoPlaying) return;
  const step = guideStep(); if (!step || tutorialStep >= 3) return;
  const disc = discs.find(d => d.id === step.discId), xy = discXY(graph, disc), target = graph.nodeById.get(step.to);
  if (Math.hypot(xy.x - target.x, xy.y - target.y) < 20) {
    tutorialStep++;
    $('tutorial-copy').textContent = tutorialStep === 1 ? 'Good. Follow the next arrow to use the end space.' : tutorialStep === 2 ? 'Now move the next disc into the space you made.'
      : isShapes() ? 'You’ve got it. Match both the colour and the shape to finish.' : 'You’ve got it. Discs can also push each other. Match the target to finish.';
    if (tutorialStep >= 3) save.tutorialDone = true;
  }
  drawGuide();
}

$('game-board').addEventListener('pointermove', pointerMove);
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) $('game-board').addEventListener(event, endDrag);
$('restart-button').addEventListener('click', () => openDialog('restart-dialog'));
$('cancel-restart').addEventListener('click', () => $('restart-dialog').close());
$('confirm-restart').addEventListener('click', () => loadLevel(level.number, true));
$('levels-button').addEventListener('click', () => { renderLevels(); openDialog('levels-dialog'); });
$('help-button').addEventListener('click', () => openDialog('help-dialog'));
$('settings-button').addEventListener('click', () => openDialog('settings-dialog'));
for (const mode of MODES) $(`mode-${mode}`).addEventListener('click', () => switchMode(mode));
document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => $(button.dataset.closeDialog).close()));
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
}));
$('symbols-toggle').addEventListener('change', event => {
  save.symbols = event.target.checked; renderTarget();
  for (const d of discs) renderDiscFace(d);
  persist();
});
$('next-level-button').addEventListener('click', () => {
  if (level.number === 100) { $('win-dialog').close(); renderLevels(); openDialog('levels-dialog'); }
  else loadLevel(level.number + 1);
});
$('replay-level-button').addEventListener('click', () => loadLevel(level.number, true));
$('replay-tutorial').addEventListener('click', () => loadLevel(1, true, true));
$('tutorial-demo-button').addEventListener('click', runDemo);
$('tutorial-skip-button').addEventListener('click', () => {
  cancelDemo(); save.tutorialDone = true; tutorialActive = false; $('tutorial-panel').hidden = true; renderPositions(); persist();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endDrag();
    if (demoPlaying) { cancelDemo(); $('tutorial-copy').textContent = 'Your turn. Follow the arrow, or replay the example.'; renderPositions(); }
    persist();
  }
});
window.addEventListener('pagehide', () => { endDrag(); persist(); });
loadLevel(Number.isInteger(save.current) && save.current >= 1 && save.current <= 100 ? save.current : 1);
