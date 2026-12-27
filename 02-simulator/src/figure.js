// Body measurements shared by the rules (where a mouth is, for chopsticks) and the drawing.

export function figure(def) {
  const s = def.look.size;
  if (def.cat) {
    return { s, cat: true, headR: 0.15, torsoH: 0.16, hipSeat: 1.32, hipStand: 0.1, neck: 0.16, headY: 0.26, mouthDY: -0.05, mouthDZ: 0.13 };
  }
  const headR = 0.285 * (0.74 + 0.26 * s);
  const torsoH = 0.5 * s;
  const hipSeat = 0.9 + (1 - s) * 0.42;
  return {
    s, cat: false, headR, torsoH, hipSeat, hipStand: 0.46 * s + 0.06,
    neck: torsoH + 0.01,
    headY: torsoH + headR * 0.92,       // head centre above the hips
    mouthDY: -headR * 0.42, mouthDZ: headR * 0.9,
    shoulderX: 0.2 * s + 0.02, shoulderY: torsoH - 0.07 * s,
    upper: 0.19 * s + 0.03, fore: 0.18 * s + 0.03,
    thigh: 0.22 * s + 0.02, shin: 0.21 * s + 0.02,
  };
}
