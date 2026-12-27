// Staged, playable moments for the test rig: hero, action, peak, end, and six
// store screenshot framings of real moments (beauty1..beauty6): the game keeps
// running, only the camera is placed by hand and the HUD steps aside.
import { G, tick, craft } from './game.js';
import { W } from './world.js';
import { eco } from './eco.js';
import { LANTERN, axisX, axisZ, wallR, Z_SCALE, dropTo, floorH } from './field.js';
import { drifterAt } from './midwater.js';
import { shoals } from './shoals.js';
import { props } from './props.js';
import { HOLES, hullPoint } from './wreck.js';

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
  eco.levi.hold = false;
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
      // a shoal of jacks wheeling at the forest's edge, ahead and a little up
      shoals.place(1, p.x + fx * 11 - fz * 3, p.y + 2.5, p.z + fz * 11 + fx * 3, G.time + 0.5);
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
    case 'beauty1': {
      // the kelp forest at noon: wide and low among the holdfasts, looking up past the
      // diver to the window of light, the fronds black against it
      stageScene('hero', api);
      api.cam.shot = { rel: true, yaw: Math.PI * 0.8, pitch: -0.5, dist: 4.6, up: -0.4, look: [0, 1.9, 0], fov: 72, snap: true };
      // and the shoal passing overhead, dark against the window
      shoals.place(1, G.p.x - 2.0, G.p.y + 4.8, G.p.z + 2.6, G.time + 0.5);
      break;
    }
    case 'beauty2': {
      // the wreck for scale: the diver beside the conning tower, the camera low by the
      // debris on the sand, a torn plate soft in the foreground
      const w = W.wreck;
      p.x = w.x - 0.6; p.y = w.y + 3.9; p.z = w.z + 2.4;
      p.vx = p.vy = p.vz = 0;
      face(p, w.x - 0.3, w.y + 2.6, w.z - 1.0);
      settle(0.5);
      p.x = w.x - 0.6; p.y = w.y + 3.9; p.z = w.z + 2.4; p.vx = p.vy = p.vz = 0;
      face(p, w.x - 0.3, w.y + 2.6, w.z - 1.0);
      api.cam.shot = { at: [w.x - 0.4, w.y + 2.5, w.z + 0.8], pos: [w.x + 5.2, w.y + 1.0, w.z + 4.6], fov: 64, snap: true };
      // the wreck's own shoal crossing above and behind the conning tower
      shoals.place(0, w.x - 3.5, w.y + 7.5, w.z - 3.5, G.time + 0.5);
      break;
    }
    case 'wreckhole': {
      // close on a hole rusted through the wreck's upper flank: sweepers stream in and
      // out, the diver beyond it with the lamp reaching into the dark inside
      stageScene('beauty2', api);
      const wk = props.wreck;
      wk.updateMatrixWorld(true);
      const [ha, hz] = HOLES[1];
      const hp = hullPoint(ha, hz);
      const P = hp.p.applyMatrix4(wk.matrixWorld), N = hp.n.transformDirection(wk.matrixWorld);
      const e = wk.matrixWorld.elements;
      const al = Math.hypot(e[8], e[9], e[10]);
      const A = { x: e[8] / al, y: e[9] / al, z: e[10] / al };
      // round the hull from the hole: N x A
      const T = { x: N.y * A.z - N.z * A.y, y: N.z * A.x - N.x * A.z, z: N.x * A.y - N.y * A.x };
      const put = () => {
        p.x = P.x + N.x * 1.7 - T.x * 1.9; p.y = P.y + N.y * 1.7 - T.y * 1.9; p.z = P.z + N.z * 1.7 - T.z * 1.9;
        p.vx = p.vy = p.vz = 0;
        face(p, P.x, P.y, P.z);
      };
      put(); settle(0.3); put();
      p.lampOn = true;
      api.cam.shot = { at: [P.x - N.x * 0.1, P.y - N.y * 0.1, P.z - N.z * 0.1], pos: [P.x + N.x * 1.3 + T.x * 2.4 + A.x * 0.6, P.y + N.y * 1.3 + T.y * 2.4 + 0.25, P.z + N.z * 1.3 + T.z * 2.4 + A.z * 0.6], fov: 58, focus: 2.8, snap: true };
      break;
    }
    case 'beauty3': {
      // twilight, close: one lantern jelly a metre and a half from the lens, the diver's
      // lamp behind it, the rest of the bloom soft beyond
      stageScene('twilight', api);
      const q = G.p;
      q.vx = q.vy = q.vz = 0;
      // the jelly four metres ahead of the diver, who faces the sun's side so the camera
      // beyond the jelly looks back into the dark
      const fx = 0.857, fz = 0.514;
      const ax = q.x + fx * 4, ay = q.y + 0.6, az = q.z + fz * 4;
      let j = eco.jellies[0], bd = 1e9;
      for (const o of eco.jellies) { const d = Math.hypot(o.x - ax, o.y - ay, o.z - az); if (d < bd) { bd = d; j = o; } }
      j.x = ax; j.y = ay; j.z = az; j.vx = j.vy = j.vz = 0; j.s = 1.2;
      settle(0.2);
      j.x = ax; j.y = ay; j.z = az;
      // the camera on the far side of the jelly, looking back past it toward the diver,
      // who turns the lamp across the frame rather than into the lens
      const sx = fz, sz = -fx;
      face(q, j.x + sx * 2.6, j.y, j.z + sz * 2.6);
      const cx = j.x + fx * 2.1 - sx * 0.7, cz = j.z + fz * 2.1 - sz * 0.7;
      api.cam.shot = { at: [j.x - fx * 0.3, j.y - 0.7, j.z - fz * 0.3], pos: [cx + fx * 0.6, j.y + 1.5, cz + fz * 0.6], fov: 50, focus: 3.0, ap: 1.8, snap: true };
      break;
    }
    case 'beauty4': {
      // over the shoulder on the shelf, looking up: the diver's helmet and tank against
      // the window of the surface, rays fanning down, the exhale rising
      stageScene('hero', api);
      const q = G.p;
      const tx = q.x - 5, ty = q.y + 7, tz = q.z - 5;
      q.vx = q.vy = q.vz = 0;
      face(q, tx, ty, tz);
      settle(1.0);
      q.vx = q.vy = q.vz = 0;
      face(q, tx, ty, tz);
      const cp = Math.cos(q.pitch);
      const fx = -Math.sin(q.yaw) * cp, fy = Math.sin(q.pitch), fz = -Math.cos(q.yaw) * cp;
      const rx = Math.cos(q.yaw), rz = -Math.sin(q.yaw);
      const cx = q.x - fx * 1.0 + rx * 0.85, cy = q.y - fy * 1.0 + 0.62, cz = q.z - fz * 1.0 + rz * 0.85;
      api.cam.shot = { at: [q.x + fx * 3, q.y + fy * 3 + 1.2, q.z + fz * 3], pos: [cx, cy, cz], fov: 66, focus: 1.3, ap: 1.2, snap: true };
      break;
    }
    case 'beauty5': case 'levipass': {
      // one huge eye: the diver hangs small beside the leviathan's face, the lamp on the
      // eye and its lidded socket, the body running off into the black. 'levipass' is the
      // same moment a few seconds earlier, so the head and then the flank slide past.
      stageScene('peak', api);
      const L = eco.levi, n = L.nodes, q = G.p;
      const pass = name === 'levipass';
      // the spine frame the body is drawn in: F toward the head, R to its right, Uu up
      let fx = n[0] - n[6], fy = n[1] - n[7], fz = n[2] - n[8];
      const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      let rx = fz, rz = -fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
      const ux = fy * rz, uy = fz * rx - fx * rz, uz = -fy * rx;
      // the eye: 4.6 m back from the snout, out on the right flank, a little up
      const k = 0.05 * 43, i0 = Math.floor(k), t = k - i0;
      const lead = pass ? 5.2 * 2.6 : 0;
      const px = n[i0 * 3] + (n[i0 * 3 + 3] - n[i0 * 3]) * t + fx * lead;
      const py = n[i0 * 3 + 1] + (n[i0 * 3 + 4] - n[i0 * 3 + 1]) * t + fy * lead;
      const pz = n[i0 * 3 + 2] + (n[i0 * 3 + 5] - n[i0 * 3 + 2]) * t + fz * lead;
      const at = (r, f, u) => [px + rx * r + fx * f + ux * u, py + fy * f + uy * u, pz + rz * r + fz * f + uz * u];
      const eye = at(4.75, 0, 0.8);
      const dv = pass ? at(10.5, 0.5, -1.6) : at(7.3, 2.0, -0.2);
      q.x = dv[0]; q.y = dv[1]; q.z = dv[2];
      q.vx = q.vy = q.vz = 0;
      face(q, eye[0], eye[1], eye[2]);
      if (!pass) {
        L.hold = true;
        const cp = at(18.5, 8.0, 2.4), look = at(5.4, -0.2, 0.2);
        api.cam.shot = { at: look, pos: cp, fov: 33, focus: 13.0, ap: 0.7, snap: true };
      } else {
        const cp = at(18.0, -3.0, -1.6), look = at(6.5, 2.0, 1.0);
        api.cam.shot = { at: look, pos: cp, fov: 56, focus: 9.5, ap: 0.8, snap: true };
      }
      break;
    }
    case 'beauty6': {
      // the Lantern from below its lip: the diver hangs just outside its reach, lamp
      // dimmed, lit warm from underneath by the heart, motes spiralling in
      stageScene('floor', api);
      const hy = floorH(LANTERN.x, LANTERN.z);
      const q = G.p;
      const ux = 0.78, uz = 0.62, sx = -uz, sz = ux;
      // just outside the Lantern's reach (12 m from its root), level with the heart
      let rr = 8.5;
      const ly = hy + 9.5;
      while (Math.hypot(rr, ly - LANTERN.y) < 12.8) rr += 0.3;
      const place = () => {
        q.x = LANTERN.x + ux * rr; q.y = ly; q.z = LANTERN.z + uz * rr;
        q.vx = q.vy = q.vz = 0;
        face(q, LANTERN.x, hy + 6.0, LANTERN.z);
      };
      place(); settle(0.4); place();
      q.lampOn = false;
      // in profile from beside the Lantern: its petals glowing at the left, the diver
      // turned toward it, lit from below and in front
      api.cam.shot = { at: [LANTERN.x + ux * (rr * 0.5), hy + 8.2, LANTERN.z + uz * (rr * 0.5)], pos: [LANTERN.x + ux * (rr * 0.62) + sx * 12.0, hy + 5.6, LANTERN.z + uz * (rr * 0.62) + sz * 12.0], fov: 52, focus: 12.0, snap: true };
      break;
    }
    default: break;
  }
  // the photo framings (and the film's close passes) set the HUD aside
  if (name.startsWith('beauty') || name === 'levipass' || name === 'wreckhole') document.body.classList.add('photo');
  // staging is not news: drop the toasts it caused
  const keep = G.events.filter((e) => e.type !== 'crafted' && e.type !== 'zone' && e.type !== 'pickup');
  G.events.length = 0;
  for (const e of keep) G.events.push(e);
}
