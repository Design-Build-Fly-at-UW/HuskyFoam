import { add, dist, dot, normalize, scale, sub, type Vec2 } from '../geom/vec';
import type { Station } from './kerf';

/** The material's minimum part thickness when it doesn't set one: 1 mm. */
export const defaultMinThickness = (units: 'in' | 'mm') => (units === 'mm' ? 1 : 1 / 25.4);

/** What thickening did to one face. */
export interface ThickenFace {
  /** Most thickness added anywhere (full thickness, both surfaces together). */
  added: number;
  /** How far forward of the TE the thickening reaches, along the chord. */
  reach: number;
  /** The sharp TE was opened into a flat end. */
  flatEnd: boolean;
}

export interface ThickenResult {
  stations: Station[];
  root: ThickenFace | null;
  tip: ThickenFace | null;
  /** Local segment numbers that changed. */
  segs: number[];
}

/**
 * Thickness after thickening: unchanged above min + b, min below min - b, and a smooth
 * (C1) blend between, so the thickened part joins the drawn surfaces without a corner.
 */
export function smoothMin(T: number, min: number): number {
  const b = min / 2;
  if (T >= min + b) return T;
  if (T <= min - b) return min;
  return min + (T - min + b) ** 2 / (4 * b);
}

interface FacePlan {
  /** Displacement of every station point. */
  disp: Vec2[];
  /** TE station index and its two points (arriving side first) when it opens into a flat end. */
  split: { i: number; a: Vec2; b: Vec2 } | null;
  info: ThickenFace | null;
}

const none = (n: number): FacePlan => ({ disp: Array.from({ length: n }, () => ({ x: 0, y: 0 })), split: null, info: null });

/** Indices from i forward to j (inclusive) around a closed loop of n. */
function run(i: number, j: number, n: number): number[] {
  const out = [i];
  for (let k = i; k !== j; ) {
    k = (k + 1) % n;
    out.push(k);
  }
  return out;
}

/**
 * Where the face needs thickening. Thickness is measured square to the chord, between the
 * upper and lower surface, over the aft half of the chord only (a round LE is "thin" by that
 * measure but is not fragile). Each surface moves out by half the shortfall, so the camber
 * line stays put.
 */
function planFace(P: Vec2[], le: Vec2, te: Vec2, min: number): FacePlan {
  const n = P.length;
  const c = dist(le, te);
  if (n < 4 || !(c > 1e-9)) return none(n);
  const u = normalize(sub(te, le));
  const v = { x: -u.y, y: u.x };
  const X = P.map((p) => dot(sub(p, le), u));
  const Y = P.map((p) => dot(sub(p, le), v));
  const nearest = (q: Vec2) => P.reduce((best, p, i) => (dist(p, q) < dist(P[best], q) ? i : best), 0);
  const iLE = nearest(le);
  const iTE = nearest(te);
  if (iLE === iTE) return none(n);
  // A runs TE -> LE, B runs LE -> TE (so B arrives at the TE)
  const A = run(iTE, iLE, n);
  const B = run(iLE, iTE, n);
  const mean = (ch: number[]) => ch.reduce((s, i) => s + Y[i], 0) / ch.length;
  const aUpper = mean(A) > mean(B);
  // the surface height of a chain at chord position x: its highest (upper) or lowest (lower) crossing
  const surf = (ch: number[], x: number, top: boolean): number | null => {
    let best: number | null = null;
    for (let k = 0; k + 1 < ch.length; k++) {
      const x0 = X[ch[k]];
      const x1 = X[ch[k + 1]];
      if ((x - x0) * (x - x1) > 0) continue;
      const y = x1 === x0 ? (top ? Math.max(Y[ch[k]], Y[ch[k + 1]]) : Math.min(Y[ch[k]], Y[ch[k + 1]])) : Y[ch[k]] + ((Y[ch[k + 1]] - Y[ch[k]]) * (x - x0)) / (x1 - x0);
      if (best === null || (top ? y > best : y < best)) best = y;
    }
    return best;
  };

  const plan = none(n);
  let added = 0;
  let reach = 0;
  const note = (d: number, x: number) => {
    added = Math.max(added, 2 * d);
    reach = Math.max(reach, c - x);
  };
  for (const [ch, other, top] of [
    [A, B, aUpper],
    [B, A, !aUpper],
  ] as const) {
    for (const i of ch) {
      if (i === iLE || i === iTE) continue;
      if (X[i] < 0.5 * c || X[i] > c + 1e-9) continue;
      const o = surf(other, X[i], !top);
      if (o === null) continue;
      const T = top ? Y[i] - o : o - Y[i];
      if (!(T >= 0)) continue;
      const d = (smoothMin(T, min) - T) / 2;
      if (d <= 1e-12) continue;
      plan.disp[i] = scale(v, top ? d : -d);
      note(d, X[i]);
    }
  }
  // a TE thinner than the minimum opens into a flat end: the arriving surface's half, then the leaving one's
  // (the TE point may sit mid-way down a drawn flat end, so take every point at the TE)
  const atTE = P.map((_, i) => i).filter((i) => X[i] >= X[iTE] - 1e-3 * c);
  const T = Math.max(...atTE.map((i) => Y[i])) - Math.min(...atTE.map((i) => Y[i]));
  // ...unless the outline carries on past the TE (a tab): then there is no end to open
  const pastTE = X.some((x) => x > X[iTE] + 1e-3 * c);
  if (T < min - 1e-12 && !pastTE) {
    const d = (smoothMin(T, min) - T) / 2;
    const out = (upper: boolean) => add(P[iTE], scale(v, upper ? d : -d));
    plan.split = { i: iTE, a: out(!aUpper), b: out(aUpper) };
    note(d, X[iTE]);
  }
  plan.info = added > 0 ? { added, reach, flatEnd: !!plan.split } : null;
  return plan;
}

/**
 * Thicken a closed outline's stations so no part of the aft chord is thinner than `min`
 * (root and tip each against their own chord). A sharp TE becomes a flat end `min` thick: its
 * station turns into two, on both faces; a face that keeps its TE just repeats its point there.
 * The two TE stations are sharp corners (split corners if the TE was a split).
 */
export function thickenStations(
  stations: Station[],
  chord: { root: { le: Vec2; te: Vec2 }; tip: { le: Vec2; te: Vec2 } },
  min: number,
): ThickenResult {
  const same = { stations, root: null, tip: null, segs: [] };
  if (!(min > 0) || stations.length < 4) return same;
  const pr = planFace(stations.map((s) => s.r), chord.root.le, chord.root.te, min);
  const pt = planFace(stations.map((s) => s.t), chord.tip.le, chord.tip.te, min);
  if (!pr.info && !pt.info) return same;
  const segs = new Set<number>();
  const out: Station[] = [];
  stations.forEach((s, i) => {
    const r = add(s.r, pr.disp[i]);
    const t = add(s.t, pt.disp[i]);
    const sr = pr.split?.i === i ? pr.split : null;
    const stt = pt.split?.i === i ? pt.split : null;
    if (pr.disp[i].x || pr.disp[i].y || pt.disp[i].x || pt.disp[i].y || sr || stt) segs.add(s.seg);
    if (!sr && !stt) {
      out.push({ ...s, r, t });
      return;
    }
    const edge = !s.boundary;
    out.push({ ...s, r: sr ? sr.a : r, t: stt ? stt.a : t, edge });
    out.push({ ...s, r: sr ? sr.b : r, t: stt ? stt.b : t, edge });
  });
  return { stations: out, root: pr.info, tip: pt.info, segs: [...segs].sort((a, b) => a - b) };
}
