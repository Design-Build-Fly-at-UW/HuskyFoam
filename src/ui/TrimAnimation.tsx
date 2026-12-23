import { useEffect, useState } from 'react';
import type { StockTrimSpec } from '../core/cut/stockTrim';

/**
 * The stock trim, seen isometrically from front-left-above: the board is laid down turned 90°,
 * trimmed front and back, then turned into its cutting position. The drawing is a fixed shape, not
 * to scale (the waste and back step are oversized so they read); the dimensions on it are the job's.
 * x = front to back, y = up, z = along the wire.
 */
type V = [number, number, number];

const END = 15; // loop length, seconds
const S2 = Math.SQRT1_2;
const S6 = 1 / Math.sqrt(6);
const P = ([x, y, z]: V): [number, number] => [(x + z) * S2, -(x + 2 * y - z) * S6];
const VIEW: V = [-1, 1, 1];

const TH = 1; // board thickness
const HW = 1.5; // board half width
const F0 = -3.6; // raw front
const F = -2.7; // front cut
const B = 2.3; // back cut
const B1 = 3.6; // raw back
const UP = B + 0.45; // cut back up
const OUT = F0 - 0.5;
const SAFE = TH + 0.8;
const HOME: [number, number] = [-4.8, 0];
const WZ = 3.3; // wire half length

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => clamp(v) * clamp(v) * (3 - 2 * clamp(v));
const span = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Wire keyframes: time, x, y, and the kind of the move that ends there. */
const WIRE: [number, number, number, 'cut' | 'jog'][] = [
  [0, ...HOME, 'jog'],
  [2.4, ...HOME, 'jog'],
  [2.9, HOME[0], SAFE, 'jog'],
  [3.4, F, SAFE, 'jog'],
  [4.8, F, 0, 'cut'],
  [5.3, OUT, 0, 'cut'],
  [5.8, OUT, SAFE, 'jog'],
  [6.9, B, SAFE, 'jog'],
  [8.3, B, 0, 'cut'],
  [8.7, UP, 0, 'cut'],
  [9.9, UP, SAFE, 'cut'],
  [10.6, HOME[0], SAFE, 'jog'],
  [11.1, ...HOME, 'jog'],
  [END, ...HOME, 'jog'],
];

function wireAt(t: number) {
  let i = 1;
  while (i < WIRE.length - 1 && WIRE[i][0] < t) i++;
  const a = WIRE[i - 1];
  const b = WIRE[i];
  const k = ease((t - a[0]) / (b[0] - a[0]));
  const cutting = b[3] === 'cut' && (a[1] !== b[1] || a[2] !== b[2]);
  return { x: mix(a[1], b[1], k), y: mix(a[2], b[2], k), cutting };
}

// foam in the app's block orange; trimmed faces in the accent blue of the "kept" shading
const FOAM = { top: '#4a2c08', front: '#6b3f0a', side: '#371f05' };
const KEPT = { top: '#1c4ca8', front: '#2f7bff', side: '#163a80' };

function Line({ a, b, color, width, opacity, dash }: { a: V; b: V; color: string; width: number; opacity?: number; dash?: string }) {
  const [x1, y1] = P(a);
  const [x2, y2] = P(b);
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={width} opacity={opacity} strokeDasharray={dash} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
}

function Label({ at, color, size, anchor = 'middle', children }: { at: V; color: string; size: number; anchor?: 'start' | 'middle'; children: string }) {
  const [x, y] = P(at);
  return (
    <text x={x} y={y} fill={color} fontSize={size} fontWeight={600} textAnchor={anchor} paintOrder="stroke" stroke="var(--canvas)" strokeWidth={0.09}>
      {children}
    </text>
  );
}

/**
 * Dimension from a to b, drawn offset by `off` (a floor vector), with extension lines, end ticks
 * and a label beyond the line. `beside` starts the label to the right of the line instead of
 * centring it there, for a line too short to hold it.
 */
function Dimension({ a, b, off, color, opacity, beside, children }: { a: V; b: V; off: V; color: string; opacity: number; beside?: boolean; children: string }) {
  if (opacity <= 0) return null;
  const add = (p: V, k: number): V => [p[0] + off[0] * k, p[1] + off[1] * k, p[2] + off[2] * k];
  const from = add(a, 1);
  const to = add(b, 1);
  const reach = Math.hypot(...off);
  const past = 1 + 0.16 / reach;
  const [ax, ay] = P(from);
  const [bx, by] = P(to);
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = (-(by - ay) / len) * 0.13;
  const ny = ((bx - ax) / len) * 0.13;
  const mid: V = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  return (
    <g opacity={opacity}>
      <Line a={a} b={add(a, past)} color={color} width={1} opacity={0.55} />
      <Line a={b} b={add(b, past)} color={color} width={1} opacity={0.55} />
      <Line a={from} b={to} color={color} width={1.5} />
      {[[ax, ay], [bx, by]].map(([x, y], i) => (
        <line key={i} x1={x - nx} y1={y - ny} x2={x + nx} y2={y + ny} stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      ))}
      <Label at={add(mid, (beside ? 0.7 : 0.8) / reach)} color={color} size={0.36} anchor={beside ? 'start' : 'middle'}>
        {children}
      </Label>
    </g>
  );
}

/** A board from x0 to x1, turned by `a` about the vertical line through x = cx. */
function Box(props: { x0: number; x1: number; y?: number; dx?: number; a?: number; cx?: number; alpha?: number; trimmed?: boolean }) {
  const { x0, x1, y = 0, dx = 0, a = 0, cx = 0, alpha = 1, trimmed = false } = props;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const place = ([x, h, z]: V): V => [cx + (x - cx) * c - z * s + dx, h + y, (x - cx) * s + z * c];
  const faces: { n: V; q: V[]; shade: keyof typeof FOAM; kept?: boolean }[] = [
    { n: [0, 1, 0], shade: 'top', q: [[x0, TH, -HW], [x1, TH, -HW], [x1, TH, HW], [x0, TH, HW]] },
    { n: [-1, 0, 0], shade: 'front', kept: trimmed, q: [[x0, 0, -HW], [x0, TH, -HW], [x0, TH, HW], [x0, 0, HW]] },
    { n: [1, 0, 0], shade: 'front', kept: trimmed, q: [[x1, 0, -HW], [x1, TH, -HW], [x1, TH, HW], [x1, 0, HW]] },
    { n: [0, 0, 1], shade: 'side', q: [[x0, 0, HW], [x1, 0, HW], [x1, TH, HW], [x0, TH, HW]] },
    { n: [0, 0, -1], shade: 'side', q: [[x0, 0, -HW], [x1, 0, -HW], [x1, TH, -HW], [x0, TH, -HW]] },
  ];
  return (
    <g opacity={alpha}>
      {faces.map(({ n, q, shade, kept }, i) => {
        const facing = (n[0] * c - n[2] * s) * VIEW[0] + n[1] * VIEW[1] + (n[0] * s + n[2] * c) * VIEW[2];
        if (facing <= 1e-6) return null;
        return (
          <polygon
            key={i}
            points={q.map((p) => P(place(p)).join(',')).join(' ')}
            fill={(kept ? KEPT : FOAM)[shade]}
            stroke={kept ? '#8db6ff' : 'var(--block-edge)'}
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </g>
  );
}

function Scene({ t, setback, width }: { t: number; setback: string; width: string }) {
  const drop = (1 - span(t, 0.2, 1.3)) * 2.6;
  const gone1 = span(t, 5.8, 6.7);
  const gone2 = span(t, 10.1, 11);
  const turn = span(t, 11.5, 13.2);
  const centre = (F + B) / 2;
  const cut1 = t >= 4.8;
  const cut2 = t >= 8.3;
  const w = wireAt(t);
  const color = w.cutting ? 'var(--cut)' : 'var(--jog)';
  const wireShown = clamp(1 - span(t, 11.2, 11.7) + span(t, 14.6, 15));
  const half = (B - F) / 2 + 0.9;
  /** The slot the wire has left in the visible side of the board. */
  const kerf = (x: number, from: number, to: number) => <Line a={[x, from, HW]} b={[x, to, HW]} color="var(--cut)" width={2.5} />;
  const across = (x: number) => <Line a={[x, TH, -HW]} b={[x, TH, HW]} color="var(--cut)" width={2} />;
  const placed = span(t, 1.3, 1.8);
  /** Where a kept face will be cut, until it is. */
  const mark = (x: number) => <Line a={[x, TH + drop, -HW]} b={[x, TH + drop, HW]} color="#8db6ff" width={1.5} opacity={placed} dash="5 4" />;
  // the width dimension turns with the board
  const angle = (turn * Math.PI) / 2;
  const turned = (x: number, z: number): V => [
    centre + (x - centre) * Math.cos(angle) - z * Math.sin(angle) - centre * turn,
    0,
    (x - centre) * Math.sin(angle) + z * Math.cos(angle),
  ];
  return (
    <>
      {Array.from({ length: 13 }, (_, i) => (
        <Line key={`x${i}`} a={[i - 6, 0, -4]} b={[i - 6, 0, 4]} color="var(--border)" width={1} />
      ))}
      {Array.from({ length: 9 }, (_, i) => (
        <Line key={`z${i}`} a={[-6, 0, i - 4]} b={[6, 0, i - 4]} color="var(--border)" width={1} />
      ))}
      <Line a={[HOME[0], 0, -4]} b={[HOME[0], 0, 4]} color="var(--muted)" width={1.5} dash="7 5" />
      <Label at={[HOME[0], 0, -4.55]} color="var(--muted)" size={0.3}>
        X = 0 (front)
      </Label>

      {/* drawn back to front: back waste, board, front waste */}
      {!cut1 && <Box x0={F0} x1={B1} y={drop} alpha={span(t, 0, 0.5)} />}
      {cut2 && gone2 < 1 && <Box x0={B} x1={B1} dx={gone2 * 1.4} alpha={1 - gone2} />}
      {cut1 && !cut2 && <Box x0={F} x1={B1} />}
      {cut2 && <Box x0={F} x1={B} a={(turn * Math.PI) / 2} cx={centre} dx={-centre * turn} trimmed />}
      {cut1 && gone1 < 1 && <Box x0={F0} x1={F} dx={-gone1 * 1.4} alpha={1 - gone1} />}

      {t > 3.4 && t < 5.8 && (
        <>
          {w.y < TH && kerf(F, TH, cut1 ? 0 : w.y)}
          {cut1 && across(F)}
        </>
      )}
      {t > 6.9 && t < 10.1 && (
        <>
          {(w.y < TH || cut2) && kerf(B, TH, cut2 ? 0 : w.y)}
          {cut2 && across(B)}
          {t > 8.7 && w.y > 0 && kerf(UP, 0, Math.min(w.y, TH))}
        </>
      )}

      {!cut1 && mark(F)}
      {!cut2 && mark(B)}
      <Dimension a={[HOME[0], 0, HW]} b={[F0, 0, HW]} off={[0, 0, 2.5]} color="var(--text)" opacity={placed * (1 - gone1)} beside>
        {setback}
      </Dimension>
      <Dimension
        a={turned(F, HW)}
        b={turned(B, HW)}
        off={[-1.3 * Math.sin(angle), 0, 1.3 * Math.cos(angle)]}
        color="#8db6ff"
        opacity={placed * (1 - span(t, 14.6, 15))}
      >
        {width}
      </Dimension>

      <g opacity={wireShown}>
        <Line a={[w.x, w.y, -WZ]} b={[w.x, w.y, WZ]} color={color} width={9} opacity={0.25} />
        <Line a={[w.x, w.y, -WZ]} b={[w.x, w.y, WZ]} color={color} width={3} />
        {[-WZ, WZ].map((z) => {
          const [cx, cy] = P([w.x, w.y, z]);
          return <circle key={z} cx={cx} cy={cy} r={0.09} fill={color} />;
        })}
      </g>

      {cut2 && turn >= 1 && (
        <g opacity={span(t, 13.2, 13.7)}>
          <Label at={[0, TH / 2, -half]} color="#8db6ff" size={0.32}>
            LEFT
          </Label>
          <Label at={[0, TH / 2, half]} color="#8db6ff" size={0.32}>
            RIGHT
          </Label>
        </g>
      )}
    </>
  );
}

const caption = (t: number): [number, string] =>
  t < 2.4
    ? [1, 'Lay the board turned 90°: its two sides face front and back']
    : t < 6.7
      ? [2, 'The wire trims the first side off the front']
      : t < 11.3
        ? [3, 'Then it trims the other side off the back']
        : [4, 'Turn it 90°: the trimmed faces are now the left and right sides'];

export function TrimAnimation({ spec, units }: { spec: StockTrimSpec; units: string }) {
  const show = (v: number) => `${Math.round(v * 1000) / 1000} ${units}`;
  const setback = show(spec.setback);
  const width = show(spec.length);
  const [still] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // with reduced motion, wait on the board laid down until Play is pressed
  const [t, setT] = useState(still ? 2 : 0);
  const [playing, setPlaying] = useState(!still);

  useEffect(() => {
    if (!playing) return;
    let last: number | null = null;
    let frame = requestAnimationFrame(function tick(now) {
      const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      setT((v) => (v + dt) % END);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const [step, text] = caption(t);
  return (
    <div className="trim-anim">
      <div className="trim-caption">
        <b>{step}</b>
        {text}
      </div>
      <div className="trim-facts">
        Set the board <b>{setback}</b> back from X = 0 · finished width <b>{width}</b>
      </div>
      <svg viewBox="-7.4 -4.8 14.8 9.4" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Animation: a board is laid down, both sides are trimmed off with the hot wire, then it is turned 90 degrees">
        <Scene t={t} setback={setback} width={width} />
      </svg>
      <div className="trim-controls">
        <button onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
        <input
          type="range"
          aria-label="Animation time"
          min={0}
          max={END}
          step={0.01}
          value={t}
          onChange={(e) => {
            setPlaying(false);
            setT(Number(e.target.value));
          }}
        />
      </div>
    </div>
  );
}
