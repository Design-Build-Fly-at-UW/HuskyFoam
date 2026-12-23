import { useEffect, useState } from 'react';

/**
 * Fixed illustration of the stock trim, seen isometrically from front-left-above: the board is
 * laid down turned 90°, trimmed front and back, then turned into its cutting position. It does
 * not follow the job's numbers; the waste and back step are oversized so they read.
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

function Line({ a, b, color, width, opacity }: { a: V; b: V; color: string; width: number; opacity?: number }) {
  const [x1, y1] = P(a);
  const [x2, y2] = P(b);
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={width} opacity={opacity} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
}

function Label({ at, color, size, children }: { at: V; color: string; size: number; children: string }) {
  const [x, y] = P(at);
  return (
    <text x={x} y={y} fill={color} fontSize={size} fontWeight={600} textAnchor="middle" paintOrder="stroke" stroke="var(--canvas)" strokeWidth={0.09}>
      {children}
    </text>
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

function Scene({ t }: { t: number }) {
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
  return (
    <>
      {Array.from({ length: 11 }, (_, i) => (
        <Line key={`x${i}`} a={[i - 5, 0, -3]} b={[i - 5, 0, 3]} color="var(--grid)" width={1} />
      ))}
      {Array.from({ length: 7 }, (_, i) => (
        <Line key={`z${i}`} a={[-5, 0, i - 3]} b={[5, 0, i - 3]} color="var(--grid)" width={1} />
      ))}
      <Label at={[-5.3, 0, -1.2]} color="var(--muted)" size={0.26}>
        FRONT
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

export function TrimAnimation() {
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
      <svg viewBox="-6.2 -4.2 12.4 8.2" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Animation: a board is laid down, both sides are trimmed off with the hot wire, then it is turned 90 degrees">
        <Scene t={t} />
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
