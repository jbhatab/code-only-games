// Pose helpers shared by every machine: two bone inverse kinematics and segment orientation.
// Allocation free: callers pass output arrays.

const _b = new Float32Array(9);

// Solve the knee of a two bone chain. hip, foot, pole are [x,y,z] like arrays (offset o). Writes knee into out[0..2]
// and the effective foot (clamped to reach) into out[3..5].
export function ik2(hx, hy, hz, fx, fy, fz, l1, l2, px, py, pz, out) {
  let dx = fx - hx, dy = fy - hy, dz = fz - hz;
  let d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-5;
  dx /= d; dy /= d; dz /= d;
  const maxR = l1 + l2 - 1e-3, minR = Math.abs(l1 - l2) + 1e-3;
  if (d > maxR) d = maxR;
  if (d < minR) d = minR;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // pole perpendicular to the chain
  const pd = px * dx + py * dy + pz * dz;
  let qx = px - dx * pd, qy = py - dy * pd, qz = pz - dz * pd;
  const ql = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1;
  qx /= ql; qy /= ql; qz /= ql;
  out[0] = hx + dx * a + qx * h; out[1] = hy + dy * a + qy * h; out[2] = hz + dz * a + qz * h;
  out[3] = hx + dx * d; out[4] = hy + dy * d; out[5] = hz + dz * d;
}

// Quaternion whose +Z points from A to B and whose +Y leans toward the hint. Writes q into out at offset o.
export function segQuat(ax, ay, az, bx, by, bz, hx, hy, hz, out, o) {
  let zx = bx - ax, zy = by - ay, zz = bz - az;
  const zl = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1e-6;
  zx /= zl; zy /= zl; zz /= zl;
  // x = hint cross z
  let xx = hy * zz - hz * zy, xy = hz * zx - hx * zz, xz = hx * zy - hy * zx;
  let xl = Math.sqrt(xx * xx + xy * xy + xz * xz);
  if (xl < 1e-4) { xx = 1; xy = 0; xz = 0; xl = 1; }
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  basisToQuat(xx, xy, xz, yx, yy, yz, zx, zy, zz, out, o);
}

export function basisToQuat(m00, m10, m20, m01, m11, m21, m02, m12, m22, out, o) {
  // columns are the basis vectors x=(m00,m10,m20) y=(m01,m11,m21) z=(m02,m12,m22)
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = w;
}

// q = yaw about Y, then pitch about local X, then roll about local Z
export function eulerQuat(yaw, pitch, roll, out, o) {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5), sr = Math.sin(roll * 0.5);
  // q = qy * qp * qr
  const x1 = cy * sp, y1 = sy * cp, z1 = -sy * sp, w1 = cy * cp; // qy*qp
  out[o] = x1 * cr + y1 * sr;
  out[o + 1] = y1 * cr - x1 * sr;
  out[o + 2] = w1 * sr + z1 * cr;
  out[o + 3] = w1 * cr - z1 * sr;
}

// rotate vector (vx,vy,vz) by quaternion q (at offset o); writes to out[0..2]
export function qRot(q, o, vx, vy, vz, out) {
  const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
  out[0] = ix * w + iw * -x + iy * -z - iz * -y;
  out[1] = iy * w + iw * -y + iz * -x - ix * -z;
  out[2] = iz * w + iw * -z + ix * -y - iy * -x;
}

// out = a * b (quaternions), offsets
export function qMul(a, ao, b, bo, out, oo) {
  const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
  const bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
  out[oo] = ax * bw + aw * bx + ay * bz - az * by;
  out[oo + 1] = ay * bw + aw * by + az * bx - ax * bz;
  out[oo + 2] = az * bw + aw * bz + ax * by - ay * bx;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

// distance along a ray to a sphere, or -1
export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tc = lx * dx + ly * dy + lz * dz;
  if (tc < -r) return -1;
  const d2 = lx * lx + ly * ly + lz * lz - tc * tc;
  if (d2 > r * r) return -1;
  const th = Math.sqrt(r * r - d2);
  const t = tc - th;
  return t >= 0 ? t : (tc + th >= 0 ? 0 : -1);
}

// distance along a ray to a capsule A-B radius r (approximate: closest approach), or -1
export function rayCapsule(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const wx = ox - ax, wy = oy - ay, wz = oz - az;
  const a = 1, b = dx * ux + dy * uy + dz * uz, c = ux * ux + uy * uy + uz * uz;
  const d = dx * wx + dy * wy + dz * wz, e = ux * wx + uy * wy + uz * wz;
  const den = a * c - b * b;
  let s, t;
  if (den < 1e-7) { s = 0; t = c > 0 ? e / c : 0; } else { s = (b * e - c * d) / den; t = (a * e - b * d) / den; }
  if (t < 0) t = 0; else if (t > 1) t = 1;
  // recompute s for clamped t
  const px = ax + ux * t, py = ay + uy * t, pz = az + uz * t;
  s = (px - ox) * dx + (py - oy) * dy + (pz - oz) * dz;
  if (s < 0) return -1;
  const qx = ox + dx * s - px, qy = oy + dy * s - py, qz = oz + dz * s - pz;
  const dist2 = qx * qx + qy * qy + qz * qz;
  if (dist2 > r * r) return -1;
  return Math.max(0, s - Math.sqrt(r * r - dist2));
}
