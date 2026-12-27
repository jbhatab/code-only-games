// Every surface texture is painted once at load by a fragment shader into a render target:
// albedo + roughness (sRGB colour, linear alpha), a packed height pass, then normals + cavity from the height.
import * as THREE from 'three';

const LIB = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uSeed;
float h21(vec2 p){ p = fract(p*vec2(233.34, 851.73) + uSeed*0.137); p += dot(p, p + 23.45); return fract(p.x*p.y); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 17.1)); }
float vnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0 - 2.0*f);
  float a = h21(mod(i, per)), b = h21(mod(i + vec2(1.0, 0.0), per));
  float c = h21(mod(i + vec2(0.0, 1.0), per)), d = h21(mod(i + vec2(1.0, 1.0), per));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, vec2 per){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++){ s += a*vnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; } return s / 0.984; }
float fbm3(vec2 p, vec2 per){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++){ s += a*vnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; } return s / 0.875; }
float worley(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); float d = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(float(x), float(y)); vec2 o = h22(mod(i + g, per));
    d = min(d, length(g + o - f));
  }
  return d;
}
// distance to the nearest cell edge (for cracks and flakes)
float worleyEdge(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(float(x), float(y)); vec2 o = h22(mod(i + g, per));
    float d = length(g + o - f);
    if (d < d1){ d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return d2 - d1;
}
float ridge(float n){ return 1.0 - abs(n*2.0 - 1.0); }
float lin(float c){ return pow(c, 2.2); }
vec3 lin3(vec3 c){ return pow(c, vec3(2.2)); }
`;

// Each surface: GLSL body that sets alb (linear-ish display colour), rough, h (0..1).
const SURF = {
  marble: `
    vec2 t = uv*2.0; vec2 ti = floor(t); vec2 tf = fract(t);
    float chk = mod(ti.x + ti.y, 2.0);
    vec2 q = uv*vec2(3.0);
    float warp = fbm(q*1.7 + ti*3.1, vec2(5.1)) ;
    float n = fbm(q + warp*1.8 + ti*1.37, vec2(3.0));
    float vein = pow(ridge(fract(n*2.6 + tf.x*0.3)), 10.0);
    float vein2 = pow(ridge(fract(fbm(q*2.3 + 7.0, vec2(6.9))*3.0)), 18.0);
    vec3 white = vec3(0.80, 0.77, 0.71) * (0.9 + 0.1*fbm(q*4.0, vec2(12.0)));
    vec3 black = vec3(0.045, 0.045, 0.05) * (0.85 + 0.3*fbm(q*5.0, vec2(15.0)));
    vec3 c = chk < 0.5 ? mix(white, vec3(0.45, 0.44, 0.42), vein*0.75 + vein2*0.4) : mix(black, vec3(0.42, 0.40, 0.38), vein*0.55 + vein2*0.3);
    float edge = min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y));
    float grout = smoothstep(0.012, 0.004, edge);
    // a few slabs cracked right across, the crack wandering and forking once
    float ch = h21(ti + 4.0);
    float ang = h21(ti + 9.0) * 3.14159;
    vec2 cn = vec2(cos(ang), sin(ang));
    vec2 cp = vec2(0.3 + 0.4 * h21(ti + 13.0), 0.3 + 0.4 * h21(ti + 17.0));
    float wob = (fbm(tf * 7.0 + ti * 3.7, vec2(1000.0)) - 0.5) * 0.09 + (fbm(tf * 23.0 + ti, vec2(1000.0)) - 0.5) * 0.02;
    float cl = abs(dot(tf - cp, cn) + wob);
    vec2 cn2 = vec2(cos(ang + 1.1), sin(ang + 1.1));
    float side = dot(tf - cp, vec2(-cn.y, cn.x));
    float cl2 = abs(dot(tf - cp, cn2) + wob * 1.3) + step(side, 0.0) * 9.0;
    float crack = smoothstep(0.006, 0.0, min(cl, cl2 + 0.002)) * step(0.86, ch);
    float scratch = fbm(vec2(uv.x*40.0, uv.y*6.0), vec2(40.0, 6.0));
    c = mix(c, vec3(0.12, 0.11, 0.1), grout*0.85);
    c *= 1.0 - crack*0.6;
    alb = c;
    rough = mix(0.16 + 0.22*smoothstep(0.4, 0.8, scratch) + 0.18*fbm(q*2.0, vec2(6.0)), 0.92, grout);
    rough = max(rough, crack*0.9);
    h = 0.9 - grout*0.55 - crack*0.4 - smoothstep(0.003, 0.0, edge)*0.1;
  `,
  wood: `
    float bw = 1.0/12.0; float col = floor(uv.x/bw); float lx = fract(uv.x/bw);
    float off = h21(vec2(col, 3.0)); float v = fract(uv.y + off);
    float v2 = fract(uv.y*2.0 + off*1.7 + 0.31);
    float seg = floor(uv.y*2.0 + off*1.7 + 0.31);
    float joint = smoothstep(0.006, 0.0, min(v2, 1.0 - v2));
    float gap = smoothstep(0.05, 0.0, min(lx, 1.0 - lx));
    float tone = h21(vec2(col, seg + 11.0));
    float grain = fbm(vec2(lx*3.0 + col*7.0, uv.y*24.0 + seg*3.0), vec2(3.0*1000.0, 24.0));
    float rings = sin((lx*2.0 + grain*1.6 + tone*5.0)*14.0)*0.5 + 0.5;
    vec3 base = mix(vec3(0.30, 0.17, 0.09), vec3(0.42, 0.26, 0.14), tone);
    base *= 0.78 + 0.22*rings + 0.12*(grain - 0.5);
    float wear = smoothstep(0.55, 0.8, fbm(uv*vec2(4.0, 3.0), vec2(4.0, 3.0)));
    base = mix(base, base*1.35 + vec3(0.04, 0.03, 0.02), wear*0.5);
    alb = base * (1.0 - gap*0.75) * (1.0 - joint*0.6);
    rough = mix(0.5 + 0.2*grain, 0.85, wear) ; rough = mix(rough, 0.95, max(gap, joint));
    h = 0.85 - (lx - 0.5)*(lx - 0.5)*0.35 - gap*0.7 - joint*0.5 + grain*0.06;
  `,
  parquet: `
    vec2 p = uv*vec2(8.0, 8.0);
    float col = floor(p.x); float fx = fract(p.x);
    float dir = mod(col, 2.0) < 1.0 ? 1.0 : -1.0;
    float y = p.y + (fx - 0.5)*dir;
    float row = floor(y*2.0); float fy = fract(y*2.0);
    float id = h21(vec2(col, mod(row, 16.0)));
    float seam = smoothstep(0.035, 0.0, min(fx, 1.0 - fx)) + smoothstep(0.05, 0.0, min(fy, 1.0 - fy));
    float grain = fbm(vec2((fx + fy*0.3)*6.0 + id*40.0, fy*2.0 + col), vec2(1000.0));
    float g2 = sin((fx*0.8 + grain*1.2 + id*3.0)*20.0)*0.5 + 0.5;
    vec3 c = mix(vec3(0.33, 0.19, 0.09), vec3(0.47, 0.29, 0.14), id);
    c *= 0.8 + 0.2*g2;
    float wear = smoothstep(0.5, 0.85, fbm(uv*3.0, vec2(3.0)));
    c = mix(c, c*1.3 + 0.03, wear*0.45);
    alb = c*(1.0 - clamp(seam, 0.0, 1.0)*0.7);
    rough = mix(0.38 + 0.15*grain, 0.75, wear); rough = mix(rough, 0.9, clamp(seam, 0.0, 1.0));
    h = 0.85 - clamp(seam, 0.0, 1.0)*0.5 + grain*0.05;
  `,
  carpet: `
    vec2 c2 = fract(uv*2.0) - 0.5;
    vec2 cell = floor(uv*2.0);
    float r = length(c2); float a = atan(c2.y, c2.x);
    float med = smoothstep(0.012, 0.0, abs(r - 0.2 - 0.03*sin(a*8.0)));
    float med2 = smoothstep(0.17, 0.15, r)*smoothstep(0.08, 0.1, r)*(0.5 + 0.5*sin(a*16.0));
    float core = smoothstep(0.06, 0.04, r - 0.015*sin(a*6.0));
    vec2 d = abs(c2);
    float lattice = smoothstep(0.012, 0.0, abs(d.x + d.y - 0.5));
    float lattice2 = smoothstep(0.008, 0.0, abs(d.x + d.y - 0.46));
    float corner = smoothstep(0.08, 0.06, length(d - 0.5));
    float fleck = step(0.6, vnoise(uv*90.0, vec2(90.0)))*0.3;
    vec3 ground = vec3(0.30, 0.055, 0.045);
    vec3 gold = vec3(0.58, 0.40, 0.17);
    vec3 navy = vec3(0.05, 0.06, 0.11);
    vec3 c = ground;
    c = mix(c, navy, med2*0.9);
    c = mix(c, gold, max(med, max(core, max(lattice, corner))));
    c = mix(c, navy, lattice2);
    float fiber = vnoise(uv*260.0, vec2(260.0))*0.5 + vnoise(uv*520.0, vec2(520.0))*0.5;
    c *= 0.8 + 0.35*fiber + fleck*0.2;
    // wear is laid on in the world (paths between the doors, fading by the windows), not baked into the repeat
    alb = c;
    rough = 0.95;
    h = 0.6 + fiber*0.35 + max(med, lattice)*0.08;
  `,
  tile: `
    vec2 t = uv*6.0; vec2 tf = fract(t); vec2 ti = floor(t);
    float edge = min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y));
    float grout = smoothstep(0.045, 0.02, edge);
    float dia = smoothstep(0.02, 0.0, (abs(tf.x - 0.5) + abs(tf.y - 0.5)) - 0.2 + 0.0);
    vec2 cc = abs(tf - 0.5);
    float cornerD = smoothstep(0.015, 0.0, 0.5 - (cc.x + cc.y) - 0.62 + 0.62) ;
    float k = max(cc.x, cc.y);
    float cornerDia = smoothstep(0.02, 0.0, (1.0 - cc.x - cc.y) - 0.18);
    vec3 white = vec3(0.80, 0.79, 0.74)*(0.92 + 0.08*h21(ti));
    vec3 c = white;
    c = mix(c, vec3(0.05, 0.05, 0.055), cornerDia);
    float craze = smoothstep(0.03, 0.0, worleyEdge(uv*18.0, vec2(18.0)))*0.35*step(0.5, h21(ti + 2.0));
    c *= 1.0 - craze;
    float dirt = fbm(uv*4.0, vec2(4.0));
    c = mix(c, vec3(0.35, 0.33, 0.28), grout*0.9);
    c *= 0.85 + 0.15*dirt;
    alb = c;
    rough = mix(0.12 + 0.2*dirt, 0.9, grout);
    h = 0.9 - grout*0.6 - craze*0.1;
  `,
  concrete: `
    float n = fbm(uv*4.0, vec2(4.0));
    float n2 = fbm(uv*16.0 + 3.0, vec2(16.0));
    float pits = smoothstep(0.08, 0.02, worley(uv*30.0, vec2(30.0)))*step(0.5, h21(floor(uv*30.0)));
    float crack = smoothstep(0.015, 0.0, worleyEdge(uv*3.0, vec2(3.0)))*smoothstep(0.45, 0.6, n);
    vec3 c = vec3(0.36, 0.35, 0.33)*(0.75 + 0.4*n + 0.15*n2);
    c = mix(c, vec3(0.16, 0.15, 0.13), smoothstep(0.55, 0.8, fbm(uv*2.0 + 9.0, vec2(2.0)))*0.6);
    c *= 1.0 - pits*0.4 - crack*0.6;
    alb = c; rough = 0.85 + 0.1*n2;
    h = 0.6 + n2*0.2 - pits*0.3 - crack*0.4;
  `,
  runner: `
    float v = uv.y;
    float border = step(v, 0.12) + step(0.88, v);
    float band = smoothstep(0.004, 0.0, abs(v - 0.1)) + smoothstep(0.004, 0.0, abs(v - 0.9)) + smoothstep(0.003, 0.0, abs(v - 0.135)) + smoothstep(0.003, 0.0, abs(v - 0.865));
    vec2 c2 = vec2(fract(uv.x*2.0) - 0.5, (v - 0.5)*2.6);
    float r = length(c2); float a = atan(c2.y, c2.x);
    float med = smoothstep(0.02, 0.0, abs(r - 0.3 - 0.05*sin(a*6.0)));
    float core = smoothstep(0.12, 0.1, r);
    float diam = smoothstep(0.015, 0.0, abs(abs(c2.x)*1.2 + abs(c2.y)*0.6 - 0.48));
    vec2 bc = vec2(fract(uv.x*8.0) - 0.5, (min(v, 1.0 - v) - 0.06)*12.0);
    float bmot = smoothstep(0.25, 0.2, length(bc))*border;
    vec3 ground = vec3(0.26, 0.05, 0.05), gold = vec3(0.55, 0.38, 0.16), navy = vec3(0.05, 0.06, 0.1);
    vec3 c = mix(ground, navy, border*0.85);
    c = mix(c, gold, clamp(band + med + core*0.8 + diam + bmot, 0.0, 1.0));
    float fiber = vnoise(uv*vec2(300.0, 200.0), vec2(300.0, 200.0));
    c *= 0.8 + 0.35*fiber;
    float worn = smoothstep(0.35, 0.0, abs(v - 0.5))*smoothstep(0.45, 0.75, fbm(uv*vec2(6.0, 2.0), vec2(6.0, 2.0)));
    c = mix(c, vec3(0.4, 0.34, 0.27)*(0.8 + 0.3*fiber), worn*0.6);
    alb = c; rough = 0.95; h = 0.6 + fiber*0.3 - worn*0.2;
  `,
  ceiling: `
    float n = fbm(uv*3.0, vec2(3.0));
    // hairline cracks that wander (warped twice) and fade along their length, a trowelled skim with faint swirls
    vec2 wq = uv + vec2(fbm(uv*7.0 + 1.0, vec2(7.0)), fbm(uv*7.0 + 4.0, vec2(7.0)))*0.08;
    float crack = smoothstep(0.005, 0.0, worleyEdge(wq*4.0 + n*0.6, vec2(4.0)))*smoothstep(0.6, 0.74, fbm(uv*2.0 + 5.0, vec2(2.0)));
    float crack2 = smoothstep(0.003, 0.0, worleyEdge(wq*11.0 + n, vec2(11.0)))*smoothstep(0.66, 0.78, fbm(uv*3.0 + 2.0, vec2(3.0)));
    float swirl = fbm(vec2(uv.x*14.0 + n*3.0, uv.y*14.0), vec2(14.0));
    vec3 c = vec3(0.64, 0.62, 0.57)*(0.9 + 0.12*n + 0.05*swirl);
    c *= 1.0 - crack*0.4 - crack2*0.22;
    alb = c; rough = 0.92; h = 0.7 + n*0.1 + swirl*0.04 - crack*0.25 - crack2*0.15;
  `,
  damask: `
    vec2 p = uv*vec2(4.0, 3.0);
    vec2 cell = floor(p); vec2 c = fract(p);
    if (mod(cell.y, 2.0) > 0.5) c.x = fract(c.x + 0.5);
    c -= 0.5; vec2 m = vec2(abs(c.x), c.y);
    float r = length(m*vec2(1.25, 0.95)); float a = atan(m.y, m.x);
    float petals = 0.3 + 0.05*sin(a*5.0) + 0.025*sin(a*11.0);
    float med = smoothstep(0.012, -0.012, r - petals) - smoothstep(0.012, -0.012, r - petals + 0.035);
    float bloom = smoothstep(0.01, -0.01, length((m - vec2(0.0, 0.03))*vec2(1.5, 1.0)) - 0.12 - 0.035*sin(a*7.0));
    float stem = smoothstep(0.012, 0.0, abs(m.x - 0.03*sin(m.y*18.0)))*smoothstep(0.32, 0.18, abs(m.y));
    float leaf = smoothstep(0.02, -0.02, length((m - vec2(0.14, -0.12))*vec2(1.0, 2.2)) - 0.07);
    leaf += smoothstep(0.02, -0.02, length((m - vec2(0.15, 0.15))*vec2(1.0, 2.0)) - 0.06);
    float vine = smoothstep(0.012, 0.0, abs(abs(c.x) - 0.5 + 0.08*cos(c.y*6.2832)) - 0.0);
    float motif = clamp(med*0.8 + bloom + stem*0.7 + leaf + vine*0.8, 0.0, 1.0);
    float seamU = fract(uv.x*2.0);
    float seam = smoothstep(0.004, 0.0, min(seamU, 1.0 - seamU));
    float paper = fbm(uv*vec2(14.0, 14.0), vec2(14.0));
    float fade = 0.85 + 0.25*fbm(vec2(uv.x*3.0, uv.y*0.5), vec2(3.0, 1.0));
    vec3 ground = vec3(0.22, 0.28, 0.24);
    vec3 fig = vec3(0.29, 0.32, 0.26);
    vec3 col = mix(ground, fig, motif*0.8)*fade*(0.92 + 0.12*paper);
    col *= 1.0 - seam*0.35;
    alb = col;
    // the figure is printed in a satin ink on a matt ground and stands a little proud: a light raking along the wall
    // makes the pattern glint while the ground stays dull
    rough = mix(0.86, 0.42, motif);
    h = 0.5 + motif*0.14 + paper*0.08 - seam*0.2;
  `,
  stripe: `
    float u = fract(uv.x*6.0);
    float wide = smoothstep(0.0, 0.004, u)*smoothstep(0.5, 0.496, u);
    float pin = smoothstep(0.006, 0.0, abs(u - 0.53)) + smoothstep(0.006, 0.0, abs(u - 0.97)) + smoothstep(0.004, 0.0, abs(u - 0.75));
    vec2 sc = vec2(fract(uv.x*6.0) - 0.25, fract(uv.y*8.0) - 0.5);
    float sprig = smoothstep(0.04, 0.02, length(sc*vec2(4.0, 1.0)))*wide;
    vec3 cream = vec3(0.52, 0.47, 0.38);
    vec3 band = vec3(0.40, 0.29, 0.25);
    vec3 col = mix(band, cream, wide);
    col = mix(col, vec3(0.3, 0.33, 0.24), sprig*0.8);
    col = mix(col, vec3(0.5, 0.42, 0.25), clamp(pin, 0.0, 1.0));
    float paper = fbm(uv*12.0, vec2(12.0));
    float seamU = fract(uv.x*2.0);
    float seam = smoothstep(0.004, 0.0, min(seamU, 1.0 - seamU));
    col *= (0.88 + 0.16*paper)*(1.0 - seam*0.3)*(0.85 + 0.2*fbm(vec2(uv.x*2.0, uv.y*0.5), vec2(2.0, 1.0)));
    alb = col; rough = 0.8; h = 0.5 + paper*0.1 - seam*0.2;
  `,
  panel: `
    vec2 p = uv; vec2 f = fract(p);
    float frame = 0.12;
    vec2 d = min(f, 1.0 - f);
    float inPanel = smoothstep(frame, frame + 0.01, min(d.x, d.y));
    float bevel = clamp((min(d.x, d.y) - frame)/0.06, 0.0, 1.0);
    float groove = smoothstep(0.006, 0.0, abs(min(d.x, d.y) - frame + 0.01));
    float vertical = step(d.y, d.x);
    vec2 gp = (min(d.x, d.y) < frame + 0.06) ? (d.y < d.x ? vec2(uv.y, uv.x) : uv) : uv;
    float grain = fbm(vec2(gp.x*4.0, gp.y*40.0), vec2(4.0, 40.0));
    float fig = sin((gp.x*3.0 + grain*2.0)*25.0)*0.5 + 0.5;
    vec3 c = vec3(0.20, 0.10, 0.055)*(0.8 + 0.25*fig + 0.2*(grain - 0.5));
    c *= 1.0 - groove*0.6;
    alb = c; rough = 0.42 + 0.2*grain;
    h = mix(0.85, 0.55 + bevel*0.4, inPanel) - groove*0.3;
  `,
  wains: `
    vec2 p = vec2(uv.x, uv.y);
    float fx = fract(p.x); float y = p.y;
    float stile = smoothstep(0.1, 0.11, min(fx, 1.0 - fx));
    float rail = smoothstep(0.2, 0.21, y)*smoothstep(0.84, 0.83, y);
    float inPanel = stile*rail;
    float dx = min(fx, 1.0 - fx) - 0.1; float dy = min(y - 0.2, 0.84 - y);
    float bevel = clamp(min(dx*1.0, dy*0.8)/0.05, 0.0, 1.0);
    float groove = smoothstep(0.008, 0.0, abs(min(dx, dy*0.9)));
    float grain = fbm(vec2(p.x*3.0, y*30.0), vec2(3.0, 30.0));
    vec3 c = vec3(0.17, 0.085, 0.05)*(0.8 + 0.3*(grain));
    c *= 1.0 - groove*0.6*inPanel;
    alb = c; rough = 0.45 + 0.2*grain;
    h = mix(0.85, 0.5 + 0.45*bevel, inPanel) - groove*0.3*inPanel;
  `,
  tilelow: `
    vec2 t = uv*vec2(4.0, 8.0);
    float row = floor(t.y); t.x += mod(row, 2.0)*0.5;
    vec2 tf = fract(t); vec2 ti = floor(t);
    float edge = min(min(tf.x, 1.0 - tf.x)*1.0, min(tf.y, 1.0 - tf.y)*0.5);
    float grout = smoothstep(0.03, 0.012, edge);
    float bevel = smoothstep(0.0, 0.08, edge);
    float craze = smoothstep(0.025, 0.0, worleyEdge(uv*20.0, vec2(20.0)))*0.4*step(0.55, h21(ti));
    float chip = step(0.93, h21(ti + 7.0))*smoothstep(0.1, 0.05, length(tf - vec2(0.9, 0.85)));
    vec3 c = vec3(0.64, 0.63, 0.57)*(0.86 + 0.14*h21(ti + 1.0));
    c *= 0.9 + 0.1*fbm(uv*9.0, vec2(9.0));
    c = mix(c, vec3(0.3, 0.3, 0.27), chip);
    c *= 1.0 - craze;
    // grout gone dark with damp, the dirt creeping a little onto the tile edges
    float gd = fbm(uv*vec2(6.0, 3.0), vec2(6.0, 3.0));
    c *= 1.0 - smoothstep(0.08, 0.0, edge)*0.25*gd;
    c = mix(c, mix(vec3(0.2, 0.19, 0.16), vec3(0.08, 0.08, 0.06), gd), grout);
    alb = c; rough = mix(mix(0.1, 0.6, chip), 0.9, grout);
    h = 0.6 + bevel*0.35 - grout*0.4 - chip*0.3;
  `,
  paint: `
    float n = fbm(uv*3.0, vec2(3.0));
    // paint lets go in small curled flakes, clustered where the damp is
    float zone = fbm(uv*2.0 + 7.0, vec2(2.0));
    float ff = fbm(uv*16.0 + 3.0, vec2(16.0)) + 0.12*worley(uv*40.0, vec2(40.0)) + (zone - 0.5)*0.4 - 0.02;
    // (the flaking itself is drawn in the world by the wall shader, so it never repeats)
    float flake = 0.0;
    float lift = 0.0;
    float edge = 0.0;
    float brush = fbm(vec2(uv.x*40.0, uv.y*4.0), vec2(40.0, 4.0));
    vec3 c = vec3(0.36, 0.43, 0.35)*(0.85 + 0.2*n + 0.08*brush);
    c = mix(c, vec3(0.5, 0.52, 0.46), lift*0.15);
    c = mix(c, vec3(0.46, 0.45, 0.41)*(0.75 + 0.35*n), flake);
    c *= 1.0 - edge*0.1;
    alb = c; rough = mix(0.7, 0.95, flake); h = 0.6 + (1.0 - flake)*0.18 + lift*0.12 + brush*0.05 - edge*0.1;
  `,
  plaster: `
    float n = fbm(uv*3.0, vec2(3.0)); float n2 = fbm(uv*12.0 + 4.0, vec2(12.0));
    float crack = smoothstep(0.015, 0.0, worleyEdge(uv*5.0 + n, vec2(5.0)))*smoothstep(0.5, 0.65, n2);
    vec3 c = vec3(0.52, 0.43, 0.31)*(0.8 + 0.3*n + 0.1*n2);
    c *= 1.0 - crack*0.5;
    alb = c; rough = 0.9; h = 0.6 + n2*0.15 - crack*0.4;
  `,
  brick: `
    vec2 t = uv*vec2(5.0, 15.0);
    float row = floor(t.y); t.x += mod(row, 2.0)*0.5;
    vec2 tf = fract(t); vec2 ti = floor(t);
    float edge = min(min(tf.x, 1.0 - tf.x)*1.0, min(tf.y, 1.0 - tf.y)*0.33);
    float mortar = smoothstep(0.035, 0.02, edge);
    float n = fbm(uv*vec2(10.0, 30.0), vec2(10.0, 30.0));
    vec3 c = mix(vec3(0.30, 0.12, 0.08), vec3(0.42, 0.2, 0.12), h21(ti))*(0.75 + 0.4*n);
    c = mix(c, vec3(0.32, 0.3, 0.27)*(0.8 + 0.3*n), mortar);
    float soot = smoothstep(0.4, 0.9, uv.y + fbm(uv*2.0, vec2(2.0))*0.5 - 0.3);
    c *= 1.0 - soot*0.3;
    alb = c; rough = 0.9; h = 0.7 + n*0.2 - mortar*0.5;
  `,
  woodfine: `
    float grain = fbm(vec2(uv.x*6.0, uv.y*60.0), vec2(6.0, 60.0));
    float fig = sin((uv.x*5.0 + grain*2.0)*30.0)*0.5 + 0.5;
    vec3 c = vec3(0.17, 0.11, 0.075)*(0.8 + 0.25*fig + 0.2*(grain - 0.5));
    alb = c; rough = 0.5 + 0.2*grain; h = 0.6 + grain*0.15;
  `,
  frontdoor: `
    float grain = fbm(vec2(uv.x*6.0, uv.y*60.0), vec2(6.0, 60.0));
    float flake = smoothstep(0.6, 0.64, fbm(uv*8.0, vec2(8.0)));
    vec3 c = mix(vec3(0.07, 0.11, 0.09), vec3(0.3, 0.2, 0.12)*(0.8 + 0.4*grain), flake);
    alb = c; rough = mix(0.5, 0.8, flake); h = 0.6 + (1.0 - flake)*0.15 + grain*0.05;
  `,
};

// Grime (world space masks) and prop detail: these write raw data, not colours.
const DATA = {
  grime: `
    float a = fbm(uv*4.0, vec2(4.0));
    float b = fbm(uv*9.0 + 3.0, vec2(9.0));
    float c = fbm(uv*6.0 + 7.0, vec2(6.0))*0.75 + (1.0 - worley(uv*14.0, vec2(14.0)))*0.25;
    float d = fbm(vec2(uv.x*40.0, uv.y*3.0) + 11.0, vec2(40.0, 3.0));
    gl_FragColor = vec4(a, b, c, d);
  `,
  detail: `
    // R cloth weave, G wood grain, B scratches and pits, A crackle and stains
    vec2 w = uv*64.0;
    float wx = sin(w.x*6.2832)*0.5 + 0.5, wy = sin(w.y*6.2832)*0.5 + 0.5;
    float over = step(0.5, fract(floor(w.x) *0.5 + floor(w.y)*0.5));
    float weave = mix(wx, wy, over)*0.6 + vnoise(uv*256.0, vec2(256.0))*0.4;
    float grain = fbm(vec2(uv.x*8.0, uv.y*80.0), vec2(8.0, 80.0));
    grain = mix(grain, sin((uv.x*6.0 + grain*2.0)*40.0)*0.5 + 0.5, 0.35);
    float scr = fbm(vec2(uv.x*120.0, uv.y*8.0), vec2(120.0, 8.0))*0.5 + fbm(uv*20.0, vec2(20.0))*0.5;
    float crk = smoothstep(0.03, 0.0, worleyEdge(uv*16.0, vec2(16.0)))*0.6 + fbm(uv*5.0, vec2(5.0))*0.4;
    gl_FragColor = vec4(weave, grain, scr, crk);
  `,
  cookie: `
    // a torch through its reflector and a dirty lens: a hot centre a little off true, a soft corona round it, a wide
    // dim spill, the faint rings of the reflector's facets, and smudges and specks of grit on the glass
    vec2 c = uv - 0.5; float r = length(c)*2.0;
    vec2 ch = c - vec2(0.012, -0.008); float rh = length(ch)*2.0;
    float core = exp(-rh*rh*30.0);
    float corona = exp(-r*r*5.0)*0.3;
    float spill = smoothstep(1.0, 0.35, r)*0.09;
    float facets = 1.0 + 0.07*sin(r*70.0 + fbm(c*3.0, vec2(1000.0))*2.0)*smoothstep(0.15, 0.4, r);
    float ringD = 1.0 - 0.18*smoothstep(0.05, 0.0, abs(r - 0.36)) + 0.12*smoothstep(0.04, 0.0, abs(r - 0.42));
    float smudge = 0.78 + 0.22*fbm(c*5.0 + 2.0, vec2(1000.0));
    float specks = 1.0 - 0.35*smoothstep(0.78, 0.86, fbm(c*28.0 + 9.0, vec2(1000.0)));
    float v = (core*1.0 + corona + spill)*facets*ringD*smudge*specks;
    v *= smoothstep(1.0, 0.9, r);
    gl_FragColor = vec4(vec3(v), 1.0);
  `,
};

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function surfShader(body, mode) {
  // mode 0: albedo+rough, 1: packed height
  return LIB + `
  uniform float uMode;
  void surf(vec2 uv, out vec3 alb, out float rough, out float h){
    ${body}
  }
  void main(){
    vec3 alb; float rough; float h;
    surf(vUv, alb, rough, h);
    if (uMode < 0.5) gl_FragColor = vec4(lin3(clamp(alb, 0.0, 1.0)), clamp(rough, 0.02, 1.0));
    else { float hh = clamp(h, 0.0, 1.0)*255.0; gl_FragColor = vec4(floor(hh)/255.0, fract(hh), 0.0, 1.0); }
  }`;
}

const NORMAL_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uH; uniform vec2 uTexel; uniform float uStrength;
float H(vec2 p){ vec4 t = texture2D(uH, fract(p)); return t.r + t.g/255.0; }
void main(){
  float l = H(vUv - vec2(uTexel.x, 0.0)), r = H(vUv + vec2(uTexel.x, 0.0));
  float d = H(vUv - vec2(0.0, uTexel.y)), u = H(vUv + vec2(0.0, uTexel.y));
  float c = H(vUv);
  vec3 n = normalize(vec3((l - r)*uStrength, (d - u)*uStrength, 1.0));
  // cavity: how much lower than its neighbourhood
  float avg = 0.0;
  for (int i = 0; i < 8; i++){ float a = float(i)*0.785; avg += H(vUv + vec2(cos(a), sin(a))*uTexel*3.0); }
  avg /= 8.0;
  float cav = clamp(1.0 - (avg - c)*5.0, 0.35, 1.0);
  gl_FragColor = vec4(n*0.5 + 0.5, cav);
}`;

export function bakeTextures(renderer, phone) {
  const big = phone ? 512 : 1024, mid = phone ? 512 : 512, small = 256;
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  const prevRT = renderer.getRenderTarget();
  const aniso = Math.min(phone ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const out = {};
  const mkRT = (size, srgb, mips) => {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
      colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
      generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    });
    rt.texture.anisotropy = mips ? aniso : 1;
    return rt;
  };
  const sizes = { marble: big, damask: big, carpet: big, runner: mid, wood: mid, parquet: mid, tile: mid, concrete: mid,
    ceiling: mid, stripe: mid, panel: mid, wains: mid, tilelow: mid, paint: mid, plaster: mid, brick: mid, woodfine: mid, frontdoor: small };
  const strength = { marble: 3, damask: 2.5, carpet: 4, runner: 4, wood: 5, parquet: 5, tile: 5, concrete: 4, ceiling: 3, stripe: 2,
    panel: 7, wains: 7, tilelow: 6, paint: 3, plaster: 3, brick: 6, woodfine: 3, frontdoor: 3 };
  let seed = 1;
  for (const key in SURF) {
    const size = sizes[key] || mid;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: surfShader(SURF[key]), uniforms: { uMode: { value: 0 }, uSeed: { value: seed++ } }, depthTest: false, depthWrite: false });
    quad.material = mat;
    const albedo = mkRT(size, true, true);
    renderer.setRenderTarget(albedo); renderer.render(scene, cam);
    const hrt = mkRT(size, false, false);
    mat.uniforms.uMode.value = 1;
    renderer.setRenderTarget(hrt); renderer.render(scene, cam);
    const nmat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: NORMAL_FRAG,
      uniforms: { uH: { value: hrt.texture }, uTexel: { value: new THREE.Vector2(1 / size, 1 / size) }, uStrength: { value: strength[key] * size / 512 } }, depthTest: false, depthWrite: false });
    quad.material = nmat;
    const normal = mkRT(size, false, true);
    renderer.setRenderTarget(normal); renderer.render(scene, cam);
    hrt.dispose(); mat.dispose(); nmat.dispose();
    out[key] = { map: albedo.texture, normal: normal.texture };
  }
  for (const key in DATA) {
    const size = key === 'cookie' ? 256 : 512;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: LIB + `void main(){ vec2 uv = vUv; ${DATA[key]} }`, uniforms: { uSeed: { value: seed++ } }, depthTest: false, depthWrite: false });
    quad.material = mat;
    const rt = mkRT(size, key === 'cookie', true);
    if (key === 'cookie') { rt.texture.wrapS = rt.texture.wrapT = THREE.ClampToEdgeWrapping; }
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    mat.dispose();
    out[key] = rt.texture;
  }
  renderer.setRenderTarget(prevRT);
  quad.geometry.dispose();
  return out;
}
