// Staged, playable moments for the test rig: hero, action, peak, end.
import { G, tick, craft } from './game.js';
import { W } from './world.js';
import { eco } from './eco.js';
import { LANTERN, axisX, axisZ, wallR, Z_SCALE, dropTo } from './field.js';

function face(p, x, y, z) {
  const dx = x - p.x, dy = y - p.y, dz = z - p.z;
  const l = Math.hypot(dx, dy, dz) || 1;
  p.yaw = Math.atan2(-dx / l, -dz / l);
  p.pitch = Math.asin(dy / l);
  p.bodyYaw = p.yaw;
}
function give(ids) {
  for (const id of ids) {
    // pay for it so the run stays honest, then fit it
    G.inv.scrap += 9; G.inv.kelp += 9; G.inv.shell += 9; G.inv.glow += 9; G.inv.nodule += 9;
    if (G.scannedCount < 8) { for (let i = 0; i < 8; i++) if (!G.scanned[i]) { G.scanned[i] = true; G.scannedCount++; } }
    craft(id);
  }
  G.inv.scrap = 2; G.inv.kelp = 1; G.inv.shell = 1; G.inv.glow = 3; G.inv.nodule = 1;
}
function settle(sec) { for (let i = 0; i < sec * 60; i++) tick(); }

export function stageScene(name, api) {
  api.beginFromTitle();
  api.setBot(false);
  const p = G.p;
  G.events.length = 0;
  switch (name) {
    case 'hero': {
      // at the edge of the kelp forest, looking out over the lip into the blue
      let best = null, bd = 1e9;
      for (const k of W.kelp) {
        const r = Math.hypot(k.x - axisX(k.y), (k.z - axisZ(k.y)) / Z_SCALE);
        if (r < bd) { bd = r; best = k; }
      }
      const k = best;
      const ax = axisX(-60), az = axisZ(-60);
      const dx = ax - k.x, dz = az - k.z, dl = Math.hypot(dx, dz) || 1;
      // along the forest's edge: kelp on one side, the drop on the other
      const fx = -dz / dl * 0.8 + dx / dl * 0.6, fz = dx / dl * 0.8 + dz / dl * 0.6;
      p.x = k.x - dx / dl * 3; p.y = k.y + 6; p.z = k.z - dz / dl * 3;
      const s = eco.glint[0];
      s.lead.x = p.x + fx * 12; s.lead.y = p.y + 2; s.lead.z = p.z + fz * 12;
      for (let i = 0; i < s.n; i++) { s.p[i * 3] = s.lead.x + (Math.random() - 0.5) * 8; s.p[i * 3 + 1] = s.lead.y + (Math.random() - 0.5) * 3; s.p[i * 3 + 2] = s.lead.z + (Math.random() - 0.5) * 8; }
      face(p, p.x + fx * 30, p.y - 4, p.z + fz * 30);
      settle(1.2);
      face(p, p.x + fx * 30, p.y - 3, p.z + fz * 30);
      break;
    }
    case 'action': {
      // twilight: a drifting field of lantern jellies, a hatchet school and the scanner working
      give(['fins', 'tank1', 'shell1']);
      const y = -132;
      const th = 0.3;
      p.x = axisX(y) + Math.cos(th) * wallR(y) * 0.45; p.y = y; p.z = axisZ(y) + Math.sin(th) * wallR(y) * 0.45 * Z_SCALE;
      eco.jellies.slice(0, 14).forEach((j, i) => { j.x = p.x - 4 + (i % 5) * 3 - 6; j.y = p.y + 2 + Math.floor(i / 5) * 3 - 3; j.z = p.z - 12 - (i % 3) * 3; });
      const s = eco.hatch[0];
      s.lead.x = p.x + 6; s.lead.y = p.y + 3; s.lead.z = p.z - 14;
      for (let i = 0; i < s.n; i++) { s.p[i * 3] = s.lead.x + (Math.random() - 0.5) * 6; s.p[i * 3 + 1] = s.lead.y + (Math.random() - 0.5) * 3; s.p[i * 3 + 2] = s.lead.z + (Math.random() - 0.5) * 6; }
      const r = eco.rays[0]; r.x = p.x - 8; r.y = p.y + 4; r.z = p.z - 9;
      face(p, p.x - 1, p.y + 1, p.z - 12);
      settle(1.2);
      G.scan.lockSp = 6; G.scan.lockId = 0; G.scan.lockT = 5;
      settle(0.5);
      break;
    }
    case 'peak': {
      // midnight: the leviathan comes out of the dark toward you, eyes first
      give(['fins', 'tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'shell3']);
      const L = eco.levi;
      L.s = 0.36;
      for (let i = 0; i < 300; i++) tick();
      const n = L.nodes;
      let fx = n[0] - n[18], fy = n[1] - n[19], fz = n[2] - n[20];
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      const hl = Math.hypot(fx, fz) || 1;
      const lx = -fz / hl, lz = fx / hl;
      p.x = n[0] + fx * 30 + lx * 15; p.y = n[1] + fy * 30 + 5; p.z = n[2] + fz * 30 + lz * 15;
      p.vx = p.vy = p.vz = 0;
      face(p, n[0], n[1], n[2]);
      settle(1.4);
      face(p, n[6], n[7] + 1, n[8]);
      break;
    }
    case 'end': case 'end2': case 'end3': case 'end4': {
      // the light answers: the wave climbs the trench and the camera rises with it
      give(['fins', 'tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'shell3']);
      p.x = LANTERN.x + 6; p.y = LANTERN.y + 5; p.z = LANTERN.z + 6;
      p.vx = p.vy = p.vz = 0;
      face(p, LANTERN.x, LANTERN.y + 2, LANTERN.z);
      settle(0.1);
      const tEnd = { end: 7, end2: 3, end3: 11, end4: 14 }[name];
      for (let i = 0; i < tEnd * 60 && G.phase === 'play'; i++) tick();
      break;
    }
    case 'twilight': case 'midnight': case 'floor': {
      // a plain look at each depth, along the trench wall
      const y = name === 'twilight' ? -140 : name === 'midnight' ? -240 : -352;
      give(name === 'twilight' ? ['fins', 'tank1', 'shell1'] : ['fins', 'tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'shell3']);
      const th = 2.2;
      const r = wallR(y) * (name === 'floor' ? 0.75 : 0.62);
      p.x = axisX(y) + Math.cos(th) * r; p.y = y; p.z = axisZ(y) + Math.sin(th) * r * Z_SCALE;
      face(p, axisX(y) + Math.cos(th + 0.9) * wallR(y), y - 4, axisZ(y) + Math.sin(th + 0.9) * wallR(y) * Z_SCALE);
      settle(1);
      break;
    }
    case 'lancer': {
      give(['fins', 'tank1', 'shell1', 'lamp', 'shell2']);
      const l = eco.lancers[0];
      p.x = l.x + 9; p.y = l.y + 1; p.z = l.z + 4;
      face(p, l.x, l.y, l.z);
      settle(2.5);
      face(p, l.x, l.y, l.z);
      break;
    }
    case 'angler': {
      give(['fins', 'tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'shell3']);
      const a = eco.anglers[0];
      p.x = a.x + 6; p.y = a.y + 3; p.z = a.z + 5;
      face(p, a.x, a.y, a.z);
      settle(1);
      break;
    }
    case 'wreck': {
      const w = W.wreck;
      p.x = w.x + 9; p.y = w.y + 3; p.z = w.z + 7;
      face(p, w.x, w.y + 1, w.z);
      settle(0.5);
      break;
    }
    default: break;
  }
  // staging is not news: drop the toasts it caused
  const keep = G.events.filter((e) => e.type !== 'crafted' && e.type !== 'zone' && e.type !== 'pickup');
  G.events.length = 0;
  for (const e of keep) G.events.push(e);
}
