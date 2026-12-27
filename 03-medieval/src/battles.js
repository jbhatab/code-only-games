// The three spreads of the book: their ground, the Count's army and how he fights.
import { T_INF, T_ARCH, T_CAV, T_CREW, FIELD } from './config.js';
import { WALL_X0, WALL_X1, WALL_TOP } from './world.js';
import { formLine } from './orders.js';

export const BATTLES = [
  {
    key: 'meadow', folio: 'Folio I', name: 'The Meadow',
    note: 'The Count marches on the meadow. Stand and break him.',
    world(W) {
      W.addHill(-6.2, -6.4, 4.2, 1.9, 1.05, 0.35);
      W.addHill(-5.6, -4.9, 2.6, 1.3, 0.6, 0.35);
      W.addHill(6.8, 5.6, 4.6, 2.1, 1.15, -0.25);
      W.addHill(1.8, -7.4, 3.0, 1.4, 0.7, 1.2);
      W.addHill(10.5, -4.5, 2.4, 1.4, 0.8, 0.9);
      W.forests.push({ x: -3.0, z: 6.6, r: 2.3 }, { x: 9.6, z: -7.6, r: 1.8 }, { x: -12.2, z: 7.8, r: 1.6 });
    },
    enemy: [
      { type: T_INF, n: 56, x: 8.0, z: -4.9, role: 'line' },
      { type: T_INF, n: 56, x: 8.0, z: 0.4, role: 'line' },
      { type: T_INF, n: 56, x: 8.0, z: 5.6, role: 'line' },
      { type: T_ARCH, n: 40, x: 10.8, z: -2.3 },
      { type: T_ARCH, n: 40, x: 10.8, z: 3.2 },
      { type: T_INF, n: 40, x: 12.6, z: 0.4, role: 'reserve' },
      { type: T_CAV, n: 24, x: 10.5, z: -8.2 },
    ],
    plan: { wait: 9, trigger: 12, flankDelay: 24, aggression: 0.85, style: 'field', nearFlankOnly: true },
    morale: 85,
    playerLine: [-9.5, -6.5, -9.5, 6.5],
  },
  {
    key: 'ford', folio: 'Folio II', name: 'The Ford',
    note: 'He holds the far bank. Cross, and guard your flank.',
    world(W) {
      W.river = { halfW: 1.15, bridges: [{ z0: -5.3, z1: -3.1 }], fords: [{ z0: 3.4, z1: 6.2 }] };
      W.addHill(-8.4, 6.4, 4.0, 1.8, 1.0, -0.2);
      W.addHill(-10.6, -5.6, 3.0, 1.6, 0.8, 0.5);
      W.addHill(6.4, -7.0, 3.2, 1.9, 1.3, 0.1);
      W.addHill(10.8, 4.2, 4.2, 2.0, 1.1, 0.6);
      W.forests.push({ x: -4.6, z: -8.2, r: 1.7 }, { x: 4.6, z: 8.0, r: 1.9 }, { x: 12.8, z: -2.0, r: 1.5 });
      W.towers.push({ x: 6.4, z: -7.0, r: 0.75, h: 3.1, perch: 2.95 });
    },
    enemy: [
      { type: T_INF, n: 50, x: 6.0, z: -4.2, role: 'line' },
      { type: T_INF, n: 50, x: 6.0, z: 1.0, role: 'line' },
      { type: T_INF, n: 50, x: 6.2, z: 6.0, role: 'line' },
      { type: T_ARCH, n: 32, x: 8.8, z: -1.6 },
      { type: T_ARCH, n: 32, x: 8.8, z: 3.6 },
      { type: T_INF, n: 40, x: 11.0, z: 0.0, role: 'reserve' },
      { type: T_CAV, n: 20, x: 9.6, z: 8.2 },
      { type: T_CAV, n: 20, x: 9.6, z: -8.6 },
      { type: T_CREW, n: 8, x: 12.6, z: 1.6, engine: true, reloadMul: 1.6 },
      { type: T_ARCH, n: 12, x: 6.4, z: -7.0, garrison: true, perch: 2.95, files: 4 },
    ],
    plan: { wait: 4, trigger: 13, flankDelay: 16, aggression: 1.0, style: 'field', holdX: 2.6, holdTime: 50, nearFlankOnly: true },
    morale: 78,
    playerLine: [-6.5, -6.5, -6.5, 6.5],
  },
  {
    key: 'castle', folio: 'Folio III', name: 'The Castle',
    note: 'Break the gate with your engines. Take the keep.',
    world(W) {
      W.addHill(-9.6, -6.0, 3.6, 1.8, 0.9, 0.2);
      W.addHill(-9.8, 6.2, 3.0, 1.7, 0.8, -0.3);
      W.addHill(-1.8, 7.8, 3.4, 1.4, 0.7, 0.1);
      W.forests.push({ x: -2.4, z: -7.8, r: 1.8 }, { x: 3.2, z: 7.4, r: 1.5 });
      const X0 = WALL_X0, X1 = WALL_X1;
      W.sections = [
        { kind: 'wall', z0: -9.95, z1: -6.3, x0: X0, x1: X1, hp: 5, postern: [-9.4, -8.3] },
        { kind: 'tower', z0: -6.3, z1: -4.5, x0: X0 - 0.25, x1: X1 + 0.25, hp: 5 },
        { kind: 'wall', z0: -4.5, z1: -1.25, x0: X0, x1: X1, hp: 4 },
        { kind: 'gate', z0: -1.25, z1: 1.25, x0: X0 - 0.1, x1: X1 + 0.1, hp: 8 },
        { kind: 'wall', z0: 1.25, z1: 4.5, x0: X0, x1: X1, hp: 4 },
        { kind: 'tower', z0: 4.5, z1: 6.3, x0: X0 - 0.25, x1: X1 + 0.25, hp: 5 },
        { kind: 'wall', z0: 6.3, z1: 9.95, x0: X0, x1: X1, hp: 5, postern: [8.3, 9.4] },
      ];
      for (const s of W.sections) { s.alive = true; s.maxHp = s.hp; s.downT = -99; s.top = s.kind === 'tower' ? 2.2 : s.kind === 'gate' ? 1.9 : WALL_TOP; }
      W.keep = { x0: 12.4, x1: 14.4, z0: -1.9, z1: 1.9 };
      W.capture = { x: 10.6, z: 0, r: 2.5 };
    },
    enemy: [
      { type: T_ARCH, n: 16, x: 7.0, z: -2.9, garrison: true, perch: WALL_TOP, files: 8, fx: -1 },
      { type: T_ARCH, n: 16, x: 7.0, z: 2.9, garrison: true, perch: WALL_TOP, files: 8, fx: -1 },
      { type: T_ARCH, n: 10, x: 7.0, z: -5.4, garrison: true, perch: 2.2, files: 5, fx: -1 },
      { type: T_ARCH, n: 10, x: 7.0, z: 5.4, garrison: true, perch: 2.2, files: 5, fx: -1 },
      { type: T_INF, n: 60, x: 9.2, z: -3.2, role: 'gate', morale: 125 },
      { type: T_INF, n: 60, x: 9.2, z: 3.2, role: 'gate', morale: 125 },
      { type: T_INF, n: 56, x: 11.0, z: 0, role: 'keep', morale: 130 },
      { type: T_INF, n: 48, x: 12.6, z: 4.6, role: 'keep', morale: 130 },
      { type: T_ARCH, n: 36, x: 11.4, z: -5.5, role: 'keep' },
      { type: T_CAV, n: 24, x: 10.4, z: -7.6 },
      { type: T_CAV, n: 24, x: 10.4, z: 7.6 },
    ],
    plan: { wait: 0, trigger: 99, flankDelay: 16, aggression: 1.0, style: 'castle' },
    playerLine: [-6.0, -6.5, -6.0, 6.5],
  },
];

// The player's army, carried from page to page.
export function startingRoster() {
  return [
    { type: T_INF, size0: 56, n: 56, label: 'Spears I' },
    { type: T_INF, size0: 56, n: 56, label: 'Spears II' },
    { type: T_INF, size0: 56, n: 56, label: 'Spears III' },
    { type: T_ARCH, size0: 40, n: 40, label: 'Bows I' },
    { type: T_ARCH, size0: 40, n: 40, label: 'Bows II' },
    { type: T_CAV, size0: 24, n: 24, label: 'Knights I' },
    { type: T_CAV, size0: 24, n: 24, label: 'Knights II' },
  ];
}

export const REINFORCE = [
  [],
  [{ type: T_CREW, size0: 8, n: 8, label: 'Engine I' }, { type: T_INF, size0: 48, n: 48, label: 'Spears IV' }],
  [{ type: T_CREW, size0: 8, n: 8, label: 'Engine II' }, { type: T_ARCH, size0: 32, n: 32, label: 'Bows III' }],
];

// Survivors stay; half the dead are replaced by fresh men from the margins.
export function refill(roster) {
  for (const r of roster) {
    r.n = Math.max(Math.round(r.size0 * 0.5), r.n + Math.round((r.size0 - r.n) * 0.75));
  }
}

export function deploy(sim, world, ai, index, roster, seed = 0) {
  const B = BATTLES[index];
  world.clear();
  B.world(world);
  sim.reset(11 + index * 101 + seed);
  sim._deployStamp = (sim._deployStamp || 0) + 1;
  sim.startCount[0] = sim.startCount[1] = 0;
  // the player's army, laid out on its line
  const [x0, z0, x1, z1] = B.playerLine;
  const mine = [];
  roster.forEach((r, k) => {
    if (r.n <= 0) return;
    const zz = -6 + (k / Math.max(1, roster.length - 1)) * 12;
    let R;
    if (r.type === T_CREW) R = sim.addEngine(0, r.n, x0 - 4, zz).reg;
    else R = sim.addRegiment(0, r.type, r.n, x0 - (r.type === T_ARCH ? 2 : 0), zz);
    R.label = r.label; R.size0 = r.size0; R.roster = r;
    mine.push(R);
  });
  formLine(sim, mine, 0, x0, z0, x1, z1);
  for (const R of mine) snap(sim, R);
  // the Count's army
  const counts = { [T_INF]: 0, [T_ARCH]: 0, [T_CAV]: 0, [T_CREW]: 0 };
  for (const e of B.enemy) {
    counts[e.type]++;
    const label = ['Spears', 'Bows', 'Knights', 'Engine'][e.type] + ' ' + roman(counts[e.type]);
    const opts = { fx: e.fx ?? -1, fz: 0, garrison: !!e.garrison, perch: e.perch || 0, files: e.files || 0, label, morale: e.morale || B.morale || 100 };
    let R;
    if (e.engine) { const E = sim.addEngine(1, e.n, e.x, e.z, opts); E.reloadMul = e.reloadMul || 1; R = E.reg; }
    else R = sim.addRegiment(1, e.type, e.n, e.x, e.z, opts);
    R.ai = { role: e.role || '', state: 'idle', strikes: 0, t: 0, z: e.z };
  }
  ai.setup(B.plan);
  for (const R of sim.regs) if (R.team === 1) R.ai.role = R.ai.role || '';
  // restore roles cleared by setup
  B.enemy.forEach((e, k) => { const R = sim.regs.filter((Q) => Q.team === 1)[k]; if (R) { R.ai.role = e.role || ''; R.ai.z = e.z; } });
  return B;
}

function snap(sim, R) {
  if (R.path.length) { R.ax = R.mx; R.az = R.mz; }
  R.fx = R.mfx; R.fz = R.mfz;
  R.moving = false; R.order = 0; R.path = [];
  sim.computeSlots(R);
  for (const i of R.members) { sim.x[i] = sim.sx[i]; sim.z[i] = sim.sz[i]; sim.face[i * 2] = R.fx; sim.face[i * 2 + 1] = R.fz; }
  R.cx = R.ax; R.cz = R.az;
  if (R.engine) { R.engine.x = R.ax; R.engine.z = R.az; R.engine.fx = R.fx; R.engine.fz = R.fz; }
}

export function roman(n) {
  return ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n] || String(n);
}

export { FIELD };
