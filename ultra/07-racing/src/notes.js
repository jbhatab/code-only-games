// The co-driver's pace notes, worked out from the road itself. Corners get a
// direction and a number from 6 (flat out) to 1 (very slow), hairpins get
// their own symbol, and crests, the bridge and the stone walls get a call.
import { track } from './track.js';

export function buildNotes() {
  const notes = [];
  for (const c of track.corners) {
    let sev;
    const r = c.radius;
    if (r < 32 && c.deg > 120) sev = 0; // hairpin
    else if (r < 60) sev = 1;
    else if (r < 95) sev = 2;
    else if (r < 135) sev = 3;
    else if (r < 200) sev = 4;
    else if (r < 300) sev = 5;
    else sev = 6;
    notes.push({ s: c.s0, s1: c.s1, kind: 'corner', dir: c.dir, sev, long: c.deg >= 70 && sev > 0, deg: c.deg, wall: false });
  }
  for (const j of track.jumps) notes.push({ s: j.s - j.half, s1: j.s + j.half, kind: 'jump', dir: 0, sev: 0 });
  if (track.bridge) notes.push({ s: track.bridge.s0 - 10, s1: track.bridge.s1, kind: 'bridge', dir: 0, sev: 0 });
  for (const w of track.walls) {
    // mark the corner that leads onto each wall as having a drop on the outside
    for (const n of notes) if (n.kind === 'corner' && Math.abs(n.s1 - (w.s0 + 30)) < 40) n.wall = true;
  }
  notes.sort((a, b) => a.s - b.s);
  // link notes that come close together: "into"
  for (let i = 0; i < notes.length - 1; i++) notes[i].into = notes[i + 1].s - notes[i].s1 < 35;
  return notes;
}

// Index of the first note whose start is still ahead of s (with a margin so
// a note stays up while you are in the corner).
export function nextNote(notes, s, from) {
  let i = Math.max(0, from || 0);
  while (i < notes.length && notes[i].s1 < s) i++;
  while (i > 0 && notes[i - 1].s1 >= s) i--;
  return i;
}
