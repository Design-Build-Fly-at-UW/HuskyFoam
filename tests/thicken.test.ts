import { describe, expect, it } from 'vitest';
import { generateCut } from '../src/core/cut/pipeline';
import { smoothMin } from '../src/core/cut/thicken';
import type { Profile } from '../src/core/geom/profile';
import type { Vec2 } from '../src/core/geom/vec';
import { normalizeJob } from '../src/core/io/project';
import { defaultJob } from '../src/core/presets';
import { testMaterial } from './testMaterial';
import type { JobSettings } from '../src/core/types';
import { testMachine as machine } from './testMachine';

const material = testMaterial;
/** The material's stored minimum (1 mm, as 0.03937 in). */
const MM = material.minThickness!;

/** NACA 0012 with a sharp (closed) TE, CCW from the TE over the top, LE at (0,0). */
function naca(chord: number, n = 80): Profile {
  const yt = (x: number) => 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const xs = Array.from({ length: n + 1 }, (_, i) => (1 - Math.cos((Math.PI * i) / n)) / 2); // 0..1
  const upper = xs.slice().reverse().map((x) => ({ x: x * chord, y: yt(x) * chord })); // TE -> LE
  const lower = xs.slice(1, -1).map((x) => ({ x: x * chord, y: -yt(x) * chord })); // LE -> TE (no repeats)
  upper[0].y = 0;
  return { pts: [...upper, ...lower], breaks: [0] };
}

function job(minThickness?: number): JobSettings {
  const j = defaultJob(machine, material);
  j.kerf = { mode: 'fixed', root: 0, tip: 0 };
  j.offset = { x: 4, y: 3 };
  if (minThickness !== undefined) j.minThickness = minThickness;
  return j;
}

const root = naca(6);
const tip = naca(4);
/** Thickness of a face's outline at chord position x (highest minus lowest crossing). */
function thickness(pts: Vec2[], x: number): number {
  const ys: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if ((x - a.x) * (x - b.x) > 0) continue;
    ys.push(a.x === b.x ? Math.max(a.y, b.y) : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
    if (a.x === b.x) ys.push(Math.min(a.y, b.y));
  }
  return Math.max(...ys) - Math.min(...ys);
}

describe('minimum part thickness', () => {
  it('blends smoothly from the drawn thickness to the minimum', () => {
    expect(smoothMin(2, 1)).toBe(2);
    expect(smoothMin(1.5, 1)).toBeCloseTo(1.5, 12);
    expect(smoothMin(0, 1)).toBe(1);
    expect(smoothMin(0.5, 1)).toBeCloseTo(1, 12);
    // never thinner than drawn, never below the minimum
    for (let T = 0; T < 2; T += 0.01) {
      expect(smoothMin(T, 1)).toBeGreaterThanOrEqual(Math.max(T, 1) - 1e-12);
    }
  });

  it('defaults to 1 mm, also for projects saved before the setting existed', () => {
    expect(job().minThickness).toBeCloseTo(MM, 12);
    const old = { ...job() } as Partial<JobSettings> & Record<string, unknown>;
    delete old.minThickness;
    expect(normalizeJob(old, machine, material).minThickness).toBeCloseTo(MM, 12);
  });

  const off = generateCut(root, tip, job(0), machine);
  const on = generateCut(root, tip, job(), machine);

  it('cuts as drawn when set to 0', () => {
    expect(off.errors).toEqual([]);
    expect(off.warnings).toEqual([]);
    expect(off.stations.length).toBeGreaterThan(100);
  });

  it('keeps the aft chord at least the minimum thick, opening the sharp TE into a flat end', () => {
    expect(on.errors).toEqual([]);
    for (const [f, c] of [['r', 6], ['t', 4]] as const) {
      const pts = on.stations.map((s) => s[f]);
      for (let x = 0.5 * c; x < c; x += c / 400) expect(thickness(pts, 4 + x)).toBeGreaterThanOrEqual(MM - 1e-9);
      // the flat end: two points at the TE, half the minimum either side of the chord
      const te = pts.filter((p) => Math.abs(p.x - (4 + c)) < 1e-9).map((p) => p.y - 3);
      expect(Math.max(...te)).toBeCloseTo(MM / 2, 9);
      expect(Math.min(...te)).toBeCloseTo(-MM / 2, 9);
      // well forward of the TE, the drawn shape is untouched
      const was = off.stations.map((s) => s[f]);
      expect(thickness(pts, 4 + 0.6 * c)).toBeCloseTo(thickness(was, 4 + 0.6 * c), 12);
    }
  });

  it('leaves the front of the airfoil alone (a round LE is not "thin")', () => {
    const front = (r: typeof on) => r.stations.filter((s) => s.r.x < 4 + 2).map((s) => [s.r.x, s.r.y, s.t.x, s.t.y]);
    expect(front(on)).toEqual(front(off));
  });

  it('cuts around the flat end and says what it changed', () => {
    const teTop = on.path.some((p) => Math.abs(p.r.x - 10) < 1e-9 && Math.abs(p.r.y - 3 - MM / 2) < 1e-9);
    const teBot = on.path.some((p) => Math.abs(p.r.x - 10) < 1e-9 && Math.abs(p.r.y - 3 + MM / 2) < 1e-9);
    expect(teTop && teBot).toBe(true);
    const w = on.warnings.find((x) => x.message.startsWith('The trailing edge is thinner'));
    expect(w?.message).toMatch(/root: up to 0\.039 in added .*sharp TE opened to a flat end; tip:/);
    expect(w?.segs?.length).toBeGreaterThan(0);
    expect(on.gcode).not.toBe('');
  });

  it('keeps kerf arcs single where only one face opens its TE', () => {
    // tip drawn with a TE already thicker than the minimum: only the root splits
    // (a 1.5 mm square end; only the drawn break makes a split, so root and tip still pair up)
    const blunt: Profile = { pts: tip.pts.map((q, i) => (i ? { x: q.x, y: q.y + Math.sign(q.y) * 0.03 * (q.x / 4) } : q)), breaks: [0] };
    const j = job();
    j.cornerSplitDeg = 179;
    j.kerf = { mode: 'fixed', root: 0.05, tip: 0.05 };
    const res = generateCut(root, blunt, j, machine);
    expect(res.errors).toEqual([]);
    expect(res.warnings.find((x) => x.message.startsWith('The trailing edge'))?.message).not.toMatch(/tip:/);
    // no kerf point on the tip face steps backwards around a repeated corner arc
    const k = res.kerfStations;
    let back = 0;
    for (let i = 2; i < k.length; i++) {
      const a = { x: k[i - 1].t.x - k[i - 2].t.x, y: k[i - 1].t.y - k[i - 2].t.y };
      const b = { x: k[i].t.x - k[i - 1].t.x, y: k[i].t.y - k[i - 1].t.y };
      if (Math.hypot(a.x, a.y) > 1e-9 && Math.hypot(b.x, b.y) > 1e-9 && a.x * b.x + a.y * b.y < -0.9 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) back++;
    }
    expect(back).toBe(0);
  });
});

describe('minimum part thickness with a tab past the TE', () => {
  it('does not open a flat end where a tab carries on past the TE', () => {
    // NACA root with a thin straight tab (0.02 thick, 1 long) continuing aft of the TE
    const p = naca(6);
    const tab: Profile = { pts: [{ x: 7, y: 0.01 }, { x: 6, y: 0.01 }, ...p.pts.slice(1), { x: 6, y: -0.01 }, { x: 7, y: -0.01 }], breaks: [0, 1, p.pts.length + 1, p.pts.length + 2] };
    // autoChord ignores the straight tab lines, so the chord still ends at the airfoil's TE
    const j = job();
    j.cornerSplitDeg = 179;
    const res = generateCut(tab, tab, j, machine);
    expect(res.errors).toEqual([]);
    expect(res.warnings.find((w) => w.message.startsWith('The trailing edge'))?.message ?? '').not.toMatch(/flat end/);
  });
});
