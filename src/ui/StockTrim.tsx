import { kerfAt } from '../core/cut/kerfTable';
import { defaultStockTrim, type stockTrim, type StockTrimSpec } from '../core/cut/stockTrim';
import type { JobSettings, MachinePreset } from '../core/types';
import { NumberField } from './Fields';
import { download } from './PresetEditor';

/** Kerf the job would use at this wire speed (a straight wire: both faces move at it). */
function kerfFor(job: JobSettings, speed: number) {
  return job.kerf.mode === 'auto' ? kerfAt(job.kerfTable, speed).kerf : (job.kerf.root + job.kerf.tip) / 2;
}

export type StockTrimResult = ReturnType<typeof stockTrim>;

/**
 * The stock trim as it stands: defaults that follow the job (the profile distance, block
 * height, cut speed and kerf), with whatever was typed on the Trim Stock page on top.
 */
export function stockSpecFor(job: JobSettings, machine: MachinePreset, edits: Partial<StockTrimSpec>): StockTrimSpec {
  const d = defaultStockTrim(machine.units);
  const speed = edits.speed ?? job.cutSpeed;
  return {
    length: job.profile.distance ?? job.span,
    thickness: job.layout?.block.h || job.block.h,
    setback: d.setback,
    trimFront: d.trimFront,
    backOffset: d.backOffset,
    kerf: kerfFor(job, speed),
    clearance: job.jogClearance,
    ...edits,
    speed,
  };
}

/** A new speed also moves the kerf when it comes from the kerf table. */
export function stockEdit(job: JobSettings, edits: Partial<StockTrimSpec>, p: Partial<StockTrimSpec>): Partial<StockTrimSpec> {
  const next = { ...edits, ...p };
  if (p.speed !== undefined && p.kerf === undefined && job.kerf.mode === 'auto') delete next.kerf;
  return next;
}

/**
 * Trim Stock page: trims a raw board to the distance between the profiles. The board lies
 * turned 90°, so its eventual left / right faces are cut as its front and back.
 */
export function StockTrimPanel(props: {
  spec: StockTrimSpec;
  res: StockTrimResult;
  units: 'in' | 'mm';
  edited: boolean;
  onChange: (p: Partial<StockTrimSpec>) => void;
  onReset: () => void;
}) {
  const { spec, res, units: u } = props;
  const set = props.onChange;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return (
    <>
      <section>
        <small className="hint">
          Optional: trims a raw board to length with a straight wire before the part is cut. Lay it on the floor turned 90° from how it will be cut,
          so its future left and right faces are at the front and back here. The wire cuts down through the front, pulls out, jogs over the board, cuts
          down through the back, steps back and cuts up through the waste. Skip this step if the block is already to length.
        </small>
      </section>
      <section>
        <h2>Confirm the stock</h2>
        <NumberField label={`Finished length (${u})`} value={r3(spec.length)} min={0} onChange={(v) => set({ length: v })} hint="Kept face to kept face: the distance between the profiles" />
        <NumberField label={`Block thickness (${u})`} value={r3(spec.thickness)} min={0} onChange={(v) => set({ thickness: v })} hint="Its height lying on the floor. Starts from the material; same setting as on Place in Machine" />
      </section>
      <section>
        <h2>Place it</h2>
        <NumberField label={`X = 0 to the board's front (${u})`} value={spec.setback} min={0} onChange={(v) => set({ setback: v })} hint="How far back from the wire at home the raw board's front face sits" />
        <NumberField label={`Trim off the front (${u})`} value={spec.trimFront} min={0} onChange={(v) => set({ trimFront: v })} hint="Waste cut off the front to get a clean face" />
        <NumberField
          label={`Back step before cutting up (${u})`}
          value={spec.backOffset}
          min={0}
          onChange={(v) => set({ backOffset: v })}
          hint="After the back cut, the wire steps this far back into the waste and cuts back up, so the kept face is cut only once"
        />
      </section>
      <section>
        <h2>Wire</h2>
        <NumberField label={`Cut speed (${u}/min)`} value={spec.speed} min={0} onChange={(v) => set({ speed: v })} />
        <NumberField label={`Kerf, full width (${u})`} value={r3(spec.kerf)} min={0} onChange={(v) => set({ kerf: v })} hint="Each cut runs half of it into the waste" />
        <NumberField label={`Clearance above the board (${u})`} value={spec.clearance} min={0} onChange={(v) => set({ clearance: v })} />
        {!res.errors.length && (
          <small className="hint">
            Wire centre: front cut at X = {r3(res.front)}, back cut at X = {r3(res.back)}, back up at X = {r3(res.up)}; travel at Y = {r3(res.safe)}.
          </small>
        )}
        {res.errors.map((e) => (
          <div key={e} className="msg err">
            {e}
          </div>
        ))}
      </section>
      <section>
        <h2>Export</h2>
        <button className="primary wide" disabled={!res.gcode} onClick={() => download(`stock-trim-${r3(spec.length)}${u}.nc`, res.gcode)}>
          Download trim G-code
        </button>
        <button disabled={!props.edited} onClick={props.onReset} title="Back to the values that follow the job (profile distance, block height, cut speed)">
          Reset to the job's values
        </button>
      </section>
    </>
  );
}
