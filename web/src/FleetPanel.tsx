import { useEffect, useState, type ReactNode } from "react";

import { getComparison, getFleet, getOtherNumbers, ONLINE, Problem, type Comparison, type DispatchResult, type DispatchRule, type FleetResult, type HaulResult, type OtherNumbers, type RandomShifts, type MineMap, type ShownShift, type TripSettings } from "./api";
import { CostFacts, dollars, fuelWords, PriceBoxes } from "./CostPanel";
import { BLAST, BREAKS, MARGIN, blastPlace, dumps, haulOf, normalCrusher, readFleet, ROCKS, shovels, SHIFTS, ONLINE_SHIFTS, SPOT, TRUCKS, type BlastText, type BreakText, type FleetText, type RocksText } from "./fleet";
import { distance, duration, placeName, readableNames } from "./format";
import { Assumed, Info, Section } from "./Info";
import type { Leaves } from "./sites";

const DELAY_MS = 300; // waits for quick changes to finish before asking
const tonnes = (value: number) => `${Math.round(value).toLocaleString("en")} t`;

/** Which trucks work where, and for how long. */
export function FleetForm({ mine, text, onText, leaves, onLeaves, picking, onPicking }: {
  mine: MineMap; text: FleetText; onText: (text: FleetText) => void;
  picking: boolean; onPicking: (on: boolean) => void; // the next click on the map says where the blast is
  leaves: Leaves; onLeaves: ((leaves: Leaves) => void) | null; // null on Bingham Canyon, which has a belt
}) {
  const used = new Set(shovels(mine).map((shovel) => haulOf(text, mine, shovel).dump));
  const box = (label: string, value: string, normal: string, onChange: (value: string) => void) => (
    <label key={label}>
      {label}
      <input inputMode="decimal" value={value} placeholder={normal} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
  return (
    <div className="fields">
      <Assumed things={[shovels(mine).some((shovel) => !text.hauls[shovel]) && `${TRUCKS} trucks at each shovel`,
        ...shovels(mine).filter((shovel) => !text.hauls[shovel] && mine.places.some((p) => p.kind === "dump" && p.id === haulOf(text, mine, shovel).dump))
          .map((shovel) => `${placeName(shovel).toLowerCase()} digs waste`)]} />
      {shovels(mine).map((shovel) => {
        const haul = haulOf(text, mine, shovel);
        const set = (change: Partial<typeof haul>) => onText({ ...text, hauls: { ...text.hauls, [shovel]: { ...haul, ...change } } });
        return (
          <fieldset key={shovel} className="pair haul">
            <legend>{placeName(shovel)}</legend>
            <label>
              Dumps at
              <select value={haul.dump} onChange={(event) => set({ dump: event.target.value })}>
                {dumps(mine).map((dump) => <option key={dump} value={dump}>{placeName(dump)}</option>)}
              </select>
            </label>
            {box("Trucks", haul.trucks, "0", (trucks) => set({ trucks }))}
          </fieldset>
        );
      })}
      <Section title="Shift and dump spots"
        assumed={[
          !text.hours.trim() && "an 8 hour shift", !text.availability.trim() && (text.breaks.on ? "every truck works at the start" : "no breakdowns"), !text.utilisation.trim() && "no breaks",
          [...used].some((dump) => !text.spots[dump]?.trim()) && "one truck dumping at a time",
        ]}
        info={<>
          <p>Availability is the share of trucks not broken down when the shift starts. The others stay parked all shift.</p>
          <p>Trucks that break down later are under “Breakdowns”. Use both for a realistic shift.</p>
          <p>Utilisation is the share of the shift that is worked. It makes the shift shorter.</p>
          <p>100% for both is the best case.</p>
        </>}>
        <div className="pair shift">
          {box("Shift length (h)", text.hours, "8", (hours) => onText({ ...text, hours }))}
          {box("Availability (%)", text.availability, "100", (availability) => onText({ ...text, availability }))}
          {box("Utilisation (%)", text.utilisation, "100", (utilisation) => onText({ ...text, utilisation }))}
          {dumps(mine).filter((dump) => used.has(dump)).map((dump) =>
            box(`Spots at ${placeName(dump).toLowerCase()}`, text.spots[dump] ?? "", "1",
              (spots) => onText({ ...text, spots: { ...text.spots, [dump]: spots } })))}
        </div>
      </Section>
      {mine.places.filter((place) => place.kind === "crusher" && used.has(place.id)).map(({ id, crusher_t_per_h: own }) => {
        const typed = text.crushers[id] ?? { rate: "", hopper: "" };
        const normal = normalCrusher(mine, id);
        const set = (change: Partial<typeof typed>) => onText({ ...text, crushers: { ...text.crushers, [id]: { ...typed, ...change } } });
        return (
          <Section key={id} title={`${placeName(id)} limit`}
            assumed={[!typed.rate.trim() && !own && "how fast it crushes", !typed.hopper.trim() && "the hopper size"]}
            info={<>
              <p>Trucks tip into the hopper and the crusher empties it at a steady rate. A truck waits until its whole load fits.</p>
              {own
                ? <p>This map gives {own.toLocaleString("en")} t/h. For Bingham Canyon it is 120,000 short tons a day, from a 1992 description.</p>
                : <p>{normal.rate.toLocaleString("en")} t/h is the low end of the maker's range for a Metso 42-65 crusher.</p>}
              <p>{normal.hopper} t is 1.5 loads of a full Cat 777.</p>
            </>}>
            <div className="pair shift">
              {box("Crushes (t/h)", typed.rate, String(normal.rate), (rate) => set({ rate }))}
              {box("Hopper holds (t)", typed.hopper, String(normal.hopper), (hopper) => set({ hopper }))}
            </div>
            {onLeaves && (
              <label className="below-pair">
                Crushed rock leaves the mine by
                <select value={leaves} onChange={(event) => onLeaves(event.target.value as Leaves)}>
                  <option value="belt">Conveyor</option>
                  <option value="road">Road trucks</option>
                </select>
              </label>
            )}
          </Section>
        );
      })}
      <DispatchBoxes dispatch={text.dispatch} onDispatch={(change) => onText({ ...text, dispatch: { ...text.dispatch, ...change } })} box={box} />
      <PriceBoxes fuel={text.fuel} onFuel={(fuel) => onText({ ...text, fuel })} costs={text.costs} onCosts={(change) => onText({ ...text, costs: { ...text.costs, ...change } })} box={box} />
      <Section title="Traffic"
        info={<>
          <p>Trucks do not overtake. Each one keeps the distance it needs to stop, with the driver's reaction time, plus one place in a queue. So it can stop even if the truck ahead stops dead.</p>
          <p>At a junction the first truck to arrive goes first, and the other gives way.</p>
          <p>Not counted yet: queues at a shovel or dump that block the road, trucks meeting on a narrow road, and the extra fuel for speeding up again.</p>
        </>}>
        <fieldset className="choices">
          <legend>Trucks on the same road</legend>
          {[true, false].map((on) => (
            <label key={String(on)}>
              <input type="radio" name="traffic" checked={text.traffic === on} onChange={() => onText({ ...text, traffic: on })} />
              <span>{on ? "Keep a safe gap" : "Pass freely"}</span>
            </label>
          ))}
        </fieldset>
      </Section>
      <Section title="Differences between trips"
        assumed={[text.luck.on && "a Cat 777 varies as much as the bigger trucks that were measured"]}
        info={<>
          <p>No two trips take the same time. HARP plays many shifts with random differences and shows their average and range.</p>
          <p>The smallest, average and largest times were measured on Cat 785 trucks at a coal mine (Enkhchuluun and others, 2023).</p>
          <p>HARP's planned drive is the fastest safe one, so a random drive is only ever slower. How much buckets differ is assumed.</p>
          <p>Real shifts differ more than this range, because weather and slow drivers last for hours. HARP does not count those. Breakdowns are off until you switch them on.</p>
        </>}>
        <fieldset className="choices">
          <legend>Trips</legend>
          {[true, false].map((on) => (
            <label key={String(on)}>
              <input type="radio" name="luck" checked={text.luck.on === on} onChange={() => onText({ ...text, luck: { ...text.luck, on } })} />
              <span>{on ? "Vary" : "All as planned"}</span>
            </label>
          ))}
        </fieldset>
        {text.luck.on && <>
          <div className="pair shift">
            {box("Random shifts", text.luck.shifts, ONLINE ? String(ONLINE_SHIFTS) : SHIFTS, (shifts) => onText({ ...text, luck: { ...text.luck, shifts } }))}
            <label>
              Show the shift
              <select value={text.luck.show} onChange={(event) => onText({ ...text, luck: { ...text.luck, show: /^\d+$/.test(event.target.value) ? Number(event.target.value) : event.target.value as ShownShift } })}>
                {typeof text.luck.show === "number" && <option value={text.luck.show}>Number {text.luck.show + 1}</option>}
                <option value="typical">Typical</option>
                <option value="lowest">Lowest</option>
                <option value="highest">Highest</option>
              </select>
            </label>
          </div>
          <button className="quiet-button" onClick={() => onText({ ...text, luck: { ...text.luck, seed: text.luck.seed + 1, show: typeof text.luck.show === "number" ? "typical" : text.luck.show } })}>Play other random shifts</button>
          {ONLINE && <p>Online, the usual setup shows a saved answer from {SHIFTS} random shifts. Other setups play {ONLINE_SHIFTS}, to save time. Type a number to choose.</p>}
        </>}
      </Section>
      <BlastBoxes mine={mine} blast={text.blast} place={blastPlace(text, mine)} picking={picking} onPicking={onPicking}
        onBlast={(change) => onText({ ...text, blast: { ...text.blast, ...change } })} box={box} />
      <BreakBoxes breaks={text.breaks} onBreaks={(change) => onText({ ...text, breaks: { ...text.breaks, ...change } })} box={box} />
      <RockBoxes rocks={text.rocks} onRocks={(change) => onText({ ...text, rocks: { ...text.rocks, ...change } })} box={box} />
    </div>
  );
}

const RULES: Record<DispatchRule, string> = {
  soonest: "Loads soonest", queue: "Shortest queue", idle: "Shovel idle first",
};

function DispatchBoxes({ dispatch, onDispatch, box }: {
  dispatch: FleetText["dispatch"]; onDispatch: (change: Partial<FleetText["dispatch"]>) => void;
  box: (label: string, value: string, normal: string, onChange: (value: string) => void) => ReactNode;
}) {
  return (
    <Section title="Dispatch" assumed={[dispatch.on && !dispatch.margin.trim() && `${MARGIN} truckloads out of balance are allowed`]}
      info={<>
        <p>With fixed trucks, a truck keeps one shovel all shift. With dispatch, each truck is told its next shovel when it has tipped.</p>
        <p>First, the balance: if ore or waste is behind its target, only shovels that dig it count. Then the rule picks one of them.</p>
        <p>“Loads soonest” counts the drive and the queue. “Shortest queue” counts only the wait there. “Shovel idle first” picks the shovel that will run out of trucks first.</p>
        <p>Ore is what goes to a crusher. Waste for each tonne of ore is called the stripping ratio.</p>
        <p>The numbers of trucks above say where they start the shift. Dispatch cannot be used with a blast yet.</p>
      </>}>
      <fieldset className="choices">
        <legend>Each truck</legend>
        {[false, true].map((on) => (
          <label key={String(on)}>
            <input type="radio" name="dispatch" checked={dispatch.on === on} onChange={() => onDispatch({ on })} />
            <span>{on ? "Is dispatched" : "Keeps its shovel"}</span>
          </label>
        ))}
      </fieldset>
      {dispatch.on && <>
        <label className="below-pair">
          Send it where
          <select value={dispatch.rule} onChange={(event) => onDispatch({ rule: event.target.value as DispatchRule })}>
            {Object.entries(RULES).map(([rule, words]) => <option key={rule} value={rule}>{words}</option>)}
          </select>
        </label>
        <div className="pair shift">
          {box("Waste per tonne of ore", dispatch.ratio, "as fixed trucks", (ratio) => onDispatch({ ratio }))}
          {box("Allowed imbalance (truckloads)", dispatch.margin, MARGIN, (margin) => onDispatch({ margin }))}
        </div>
      </>}
    </Section>
  );
}

function BlastBoxes({ mine, blast, place, picking, onPicking, onBlast, box }: {
  mine: MineMap; blast: BlastText; place: string; picking: boolean; onPicking: (on: boolean) => void;
  onBlast: (change: Partial<BlastText>) => void;
  box: (label: string, value: string, normal: string, onChange: (value: string) => void) => ReactNode;
}) {
  return (
    <Section title="Planned blast"
      assumed={[blast.on && !blast.before.trim() && "how early the area closes", blast.on && !blast.after.trim() && "how long until it opens"]}
      info={<>
        <p>The area closes before the blast and opens again after it has been checked. No truck is inside while it is closed.</p>
        <p>A truck starts a drive only if it can stay clear. Until then it waits at the shovel or dump, beside the road.</p>
        <p>{BLAST.clear} m is what India's mine safety regulator (DGMS) asks for, in its circular 2 of 2003. It was 300 m until flying rock killed someone about 412 m away.</p>
        <p>A real shovel is moved back before a blast near it. HARP leaves it where it is and does not count that time.</p>
        <p>Real blasts need their own design and their own clearance distance. Do not use this for one.</p>
      </>}>
      <label className="tick">
        <input type="checkbox" checked={blast.on} onChange={(event) => { onBlast({ on: event.target.checked }); onPicking(false); }} />
        Blast during this shift
      </label>
      {blast.on && <>
        <label className="below-pair">
          Where
          <select value={place} onChange={(event) => onBlast({ place: event.target.value })}>
            {mine.places.map(({ id }) => <option key={id} value={id}>{placeName(id)}</option>)}
            {blast.spot && <option value={SPOT}>The spot you picked</option>}
          </select>
        </label>
        <button className="quiet-button" onClick={() => onPicking(!picking)}>{picking ? "Cancel picking" : "Pick a spot on the map"}</button>
        {picking && <p role="status">Click the map where the blast is.</p>}
        <div className="pair shift">
          {box("Blast after (min)", blast.minute, String(BLAST.minute), (minute) => onBlast({ minute }))}
          {box("Keep clear (m)", blast.clear, String(BLAST.clear), (clear) => onBlast({ clear }))}
          {box("Close before (min)", blast.before, String(BLAST.before), (before) => onBlast({ before }))}
          {box("Open after (min)", blast.after, String(BLAST.after), (after) => onBlast({ after }))}
        </div>
      </>}
    </Section>
  );
}

function BreakBoxes({ breaks, onBreaks, box }: {
  breaks: BreakText; onBreaks: (change: Partial<BreakText>) => void;
  box: (label: string, value: string, normal: string, onChange: (value: string) => void) => ReactNode;
}) {
  const usual = (name: keyof typeof BREAKS) => !breaks[name].trim();
  return (
    <Section title="Breakdowns"
      assumed={breaks.on ? [
        (usual("truck_between_h") || usual("truck_repair_h")) && "trucks break down as often as the 100 t trucks of one Indian mine",
        (usual("shovel_between_h") || usual("shovel_repair_h")) && "shovels break down as often as the shovel there",
        "how much repair times differ", "there is room to pull aside", usual("patience_min") && `trucks leave a broken shovel after ${BREAKS.patience_min} min`,
      ] : []}
      info={<>
        <p>The usual hours come from one year of records at an open-pit coal mine in India (Harish Kumar and others, 2018). Newer or better kept machines break down less.</p>
        <p>A broken truck rolls to the next junction or stop, pulls aside, and drives on once it is repaired. Others slow down to pass it.</p>
        <p>A broken shovel finishes the truck it is loading. After some minutes a supervisor sends its trucks to a shovel that works. Fixed trucks go back when theirs is repaired.</p>
        <p>Every machine works when the shift starts. For trucks that are already broken, lower the availability under “Shift and dump spots”.</p>
        <p>The crusher never breaks down here. Breakdowns cannot be used with a blast or rockfalls yet.</p>
      </>}>
      <label className="tick">
        <input type="checkbox" checked={breaks.on} onChange={(event) => onBreaks({ on: event.target.checked })} />
        Trucks and shovels break down
      </label>
      {breaks.on && (
        <div className="pair shift">
          {([["truck_between_h", "Truck runs for (h)"], ["truck_repair_h", "Truck repair (h)"], ["shovel_between_h", "Shovel runs for (h)"],
            ["shovel_repair_h", "Shovel repair (h)"], ["patience_min", "Leave a broken shovel after (min)"]] as const).map(([name, label]) =>
            box(label, breaks[name], String(BREAKS[name]), (typed) => onBreaks({ [name]: typed })))}
        </div>
      )}
    </Section>
  );
}

function RockBoxes({ rocks, onRocks, box }: {
  rocks: RocksText; onRocks: (change: Partial<RocksText>) => void;
  box: (label: string, value: string, normal: string, onChange: (value: string) => void) => ReactNode;
}) {
  const on = rocks.random || rocks.picked.length > 0;
  return (
    <Section title="Rockfalls"
      assumed={[rocks.random && "how often and where rock falls", on && !rocks.clear.trim() && "how long clearing takes"]}
      info={<>
        <p>A "what if" tool. It does not predict where or when rock really falls.</p>
        <p>Rock closes the whole road until a dozer has cleared it. At each junction a truck takes another way or waits, whichever is quicker. If no other way exists, it waits.</p>
        <p>A truck already on the road stops at a safe distance and waits, because turning a loaded truck round on a haul road is risky. HARP never lets rock hit a truck.</p>
        <p>Random rock falls only on roads the trucks use. On Bingham Canyon it is 10 times likelier below steep ground, from USGS heights. On other maps, longer roads are likelier.</p>
      </>}>
      <label className="tick">
        <input type="checkbox" checked={rocks.random} onChange={(event) => onRocks({ random: event.target.checked })} />
        Random rockfalls in each shift
      </label>
      <p>To choose the road yourself, press “Drop rock now” above the map, then click a road.</p>
      {rocks.picked.map(({ road, minute }, i) => (
        <div key={i} className="pair fallen">
          {box(`Rock on ${road} after (min)`, minute, String(ROCKS.minute),
            (typed) => onRocks({ picked: rocks.picked.map((fall, n) => (n === i ? { road, minute: typed } : fall)) }))}
          <button className="quiet-button" onClick={() => onRocks({ picked: rocks.picked.filter((_, n) => n !== i) })}>Remove rock on {road}</button>
        </div>
      ))}
      {on && (
        <div className="pair shift">
          {rocks.random && box("Rockfalls a shift", rocks.number, String(ROCKS.number), (number) => onRocks({ number }))}
          {box("Cleared after (min)", rocks.clear, String(ROCKS.clear), (clear) => onRocks({ clear }))}
        </div>
      )}
    </Section>
  );
}

/** Asks the server for the shift whenever something changes. problem: something to correct on this page first. */
export function FleetResults({ mine, text, onText, drive, problem, onResult }: {
  mine: MineMap; text: FleetText; onText: (text: FleetText) => void; drive: Omit<TripSettings, "start" | "end">; problem: string | null;
  onResult: (shift: { result: FleetResult; spots: Record<string, number> } | null) => void;
}) {
  const [result, setResult] = useState<FleetResult | null>(null);
  const [answered, setAnswered] = useState(""); // the question that the result answers
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fleet = readFleet(text, mine);
  const fixFirst = problem ?? (typeof fleet === "string" ? fleet : null);
  const question = fixFirst ? null : JSON.stringify({ ...drive, ...(fleet as object) });
  const readable = (words: string) => readableNames(words, mine.places.map((place) => place.id));

  useEffect(() => () => onResult(null), []); // no moving trucks once this is off the page
  useEffect(() => {
    setRefused(null);
    if (!question) {
      setResult(null);
      onResult(null);
      setBusy(false);
      return;
    }
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      getFleet(question, stop.signal)
        .then((found) => {
          setResult(found);
          setAnswered(question);
          onResult({ result: found, spots: JSON.parse(question).dump_spots });
        })
        .catch((error: unknown) => {
          if (stop.signal.aborted) return;
          setResult(null);
          onResult(null);
          setRefused(error instanceof Problem ? readable(error.message) : "The planning server did not answer. Try again in a moment.");
        })
        .finally(() => stop.signal.aborted || setBusy(false));
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [question, attempt]);

  return (
    <div className="results" aria-live="polite" aria-busy={busy}>
      {fixFirst && <p className="problem">{fixFirst}</p>}
      {refused && (
        <div className="problem">
          <p>{refused}</p>
          <button className="quiet-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </div>
      )}
      {result && (
        <>
          <div className="route route-fastest">
            <h2>Moved in the shift <Info about="these results">
              <p>{result.worked_hours} h worked, with {result.loading.payload_t.toFixed(1)} t in each truck. Only loads dumped before the end count.</p>
              <p>Fuel uses Caterpillar's figures for a generator with the same family of engine, not a test of this truck.</p>
              {!result.random && <p>Real queues would be longer, because real trips differ.</p>}
            </Info></h2>
            <Assumed things={[result.tonnes_without_traffic == null && !result.rockfalls && "trucks pass each other freely", !result.random && "every load takes the same time"]} />
            <p className="time">{tonnes(result.random?.mean ?? result.tonnes)}</p>
            {result.random && <Spread random={result.random} />}
            {Object.keys(result.moved_to ?? {}).length > 1 && (
              <p>{Object.entries(result.moved_to!).map(([place, moved]) =>
                `${tonnes(moved)} ${mine.places.find((p) => p.id === place)?.kind === "crusher" ? "of ore" : "of waste"} to ${placeName(place).toLowerCase()}`).join(", ")}</p>
            )}
            {result.tonnes_without_traffic != null && <p>{trafficWords(result.tonnes_without_traffic - (result.random?.mean ?? result.tonnes))}</p>}
            {result.random && <p>The shift shown: {tonnes(result.tonnes)}</p>}
            <p>{Math.round(result.solid_m3).toLocaleString("en")} m³ of solid rock in {result.trips} trips</p>
            <p>
              About {Math.round(result.fuel_litres.middle).toLocaleString("en")} L of fuel
              {result.fuel_litres.low < result.fuel_litres.high
                && ` (${Math.round(result.fuel_litres.low).toLocaleString("en")} to ${Math.round(result.fuel_litres.high).toLocaleString("en")} L)`}
            </p>
            {result.fuel_rate && fuelWords(result.fuel_rate) && <p className="assumed">{fuelWords(result.fuel_rate)}</p>}
          </div>
          {[...result.notes, ...result.loading.warnings].map((note) => <p key={note} className="warnings">{readable(note)}</p>)}
          {result.cost && <CostFacts cost={result.cost} question={answered} onTrucks={(trucks) => onText({
            ...text, hauls: { ...text.hauls, ...Object.fromEntries(Object.entries(trucks).map(([shovel, number]) =>
              [shovel, { ...haulOf(text, mine, shovel), trucks: String(number) }])) },
          })} />}
          {result.dispatch && <DispatchFacts key={answered} dispatch={result.dispatch} mean={result.random?.mean ?? result.tonnes} question={answered} random={Boolean(result.random)} />}
          {result.blast && (
            <div className="load-facts">
              <h2>Planned blast</h2>
              <dl>
                <div><dt>Moved without it</dt><dd>{tonnes(result.blast.tonnes_without)}</dd></div>
                <div><dt>Lost to it</dt><dd>{tonnes(result.blast.tonnes_without - (result.random?.mean ?? result.tonnes))}</dd></div>
                <div><dt>Trucks that waited</dt><dd>{result.blast.held_trucks}</dd></div>
                <div><dt>Their waiting, added up</dt><dd>{(result.blast.held_seconds / 3600).toFixed(1)} h</dd></div>
              </dl>
            </div>
          )}
          {result.breakdowns && (
            <div className="load-facts">
              <h2>Breakdowns</h2>
              <dl>
                <div><dt>Moved without them</dt><dd>{tonnes(result.breakdowns.tonnes_without)}</dd></div>
                <div><dt>Lost to them</dt><dd>{tonnes(result.breakdowns.tonnes_without - (result.random?.mean ?? result.tonnes))}</dd></div>
                {result.random && <>
                  <div><dt>Trucks that break, each shift</dt><dd>{result.breakdowns.average_trucks.toFixed(1)}</dd></div>
                  <div><dt>Shovels that break, each shift</dt><dd>{result.breakdowns.average_shovels.toFixed(1)}</dd></div>
                </>}
              </dl>
              <h3>In the shift shown</h3>
              <dl>
                <div><dt>Trucks that broke down</dt><dd>{result.breakdowns.events.filter((e) => e.truck !== null).length}</dd></div>
                {result.breakdowns.events.filter((e) => e.shovel).map((e, i) => <div key={i}><dt>{placeName(e.shovel!)} broke</dt><dd>after {Math.round(e.seconds / 60)} min</dd></div>)}
                <div><dt>Truck time lost, added up</dt><dd>{result.breakdowns.down_h.toFixed(1)} h</dd></div>
                <div><dt>Trucks sent to another shovel</dt><dd>{result.breakdowns.moved_trucks}</dd></div>
              </dl>
            </div>
          )}
          {result.rockfalls && (
            <div className="load-facts">
              <h2>Rockfalls</h2>
              <dl>
                <div><dt>Moved without them</dt><dd>{tonnes(result.rockfalls.tonnes_without)}</dd></div>
                <div><dt>Lost to them</dt><dd>{tonnes(result.rockfalls.tonnes_without - (result.random?.mean ?? result.tonnes))}</dd></div>
              </dl>
              <h3>In the shift shown</h3>
              <dl>
                {result.rockfalls.falls.map((fall, i) => <div key={i}><dt>Rock on road {fall.road}</dt><dd>after {Math.round(fall.minute)} min</dd></div>)}
                <div><dt>Drives by another way</dt><dd>{result.rockfalls.rerouted}</dd></div>
                <div><dt>Trucks that waited</dt><dd>{result.rockfalls.waited_trucks}</dd></div>
                <div><dt>Their waiting, added up</dt><dd>{(result.rockfalls.waited_seconds / 3600).toFixed(1)} h</dd></div>
              </dl>
            </div>
          )}
          {Object.entries(result.crushers).map(([id, crusher]) => (
            <div key={id} className="load-facts">
              <h2>{placeName(id)}</h2>
              <dl>
                <div><dt>Crushed</dt><dd>{tonnes(crusher.crushed_t)}</dd></div>
                <div><dt>Left in the hopper</dt><dd>{tonnes(crusher.left_t)}</dd></div>
                <div><dt>Crushing</dt><dd>{Math.round(crusher.busy_percent)}% of the time</dd></div>
                <div><dt>Limit</dt><dd>{crusher.rate_t_per_h.toLocaleString("en")} t/h</dd></div>
              </dl>
            </div>
          ))}
          {result.hauls.map((haul) => <HaulFacts key={haul.shovel} haul={haul} busy={result.dump_busy_percent[haul.dump] ?? 0} question={answered} dispatched={Boolean(result.dispatch)} broken={Boolean(result.breakdowns)} />)}
        </>
      )}
      {busy && <p className="busy">Simulating the shift…{ONLINE && " This can take a minute, longer if others are asking."}</p>}
    </div>
  );
}

const signed = (value: number) => `${value < 0 ? "−" : "+"}${tonnes(Math.abs(value))}`;

function DispatchFacts({ dispatch, mean, question, random }: { dispatch: DispatchResult; mean: number; question: string; random: boolean }) {
  return (
    <div className="load-facts">
      <h2>Dispatch</h2>
      <dl>
        {dispatch.tonnes_fixed !== null && <>
          <div><dt>The same trucks, fixed</dt><dd>{tonnes(dispatch.tonnes_fixed)}</dd></div>
          <div><dt>Dispatch moved</dt><dd>{signed(mean - dispatch.tonnes_fixed)}</dd></div>
        </>}
        {dispatch.ratio !== null && <>
          <div><dt>Waste per tonne of ore, target</dt><dd>{dispatch.ratio.toFixed(2)}</dd></div>
          <div><dt>Moved</dt><dd>{dispatch.moved_ratio?.toFixed(2) ?? "none"}</dd></div>
        </>}
        <div><dt>Drives to another shovel</dt><dd>{dispatch.changed}</dd></div>
      </dl>
      {random && <Compare question={question} rule={dispatch.rule} />}
    </div>
  );
}

/** Dispatch against the best fixed split. Only when asked, because it plays very many shifts. */
function Compare({ question, rule }: { question: string; rule: DispatchRule }) {
  const [asked, setAsked] = useState(false);
  const [found, setFound] = useState<Comparison | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (!asked) return;
    const stop = new AbortController();
    getComparison(question, stop.signal).then(setFound).catch((error: unknown) => {
      if (stop.signal.aborted) return;
      setRefused(error instanceof Problem ? error.message : "The planning server did not answer. Try again in a moment.");
      setAsked(false);
    });
    return () => stop.abort();
  }, [asked]);
  const names: Record<string, string> = { now: "Fixed, as above", best: "Fixed, best split", ...Object.fromEntries(Object.entries(RULES).map(([id, words]) => [id, `Dispatch: ${words.toLowerCase()}`])) };
  const row = (name: string) => found!.rows.find((r) => r.name === name)!;
  return (
    <>
      {!found && <button className="main-button" disabled={asked} onClick={() => { setRefused(null); setAsked(true); }}>{asked ? "Comparing…" : "Compare with the best fixed split"}</button>}
      {asked && !found && <p role="status">{ONLINE ? "Playing hundreds of shifts. This can take 4 minutes or more, longer if others are asking." : "Playing hundreds of shifts. This can take a minute or more."}</p>}
      {refused && <p className="problem">{refused}</p>}
      {found && <>
        <p role="status">{compareWords(row(rule).tonnes, row("best").tonnes, row(rule).better, found.shifts)}</p>
        <table>
          <thead><tr><th scope="col">Trucks</th><th scope="col">Start</th><th scope="col">Moved</th><th scope="col">Waste per ore</th><th scope="col">A tonne</th></tr></thead>
          <tbody>
            {found.rows.map((r) => (
              <tr key={r.name} className={r.name === rule ? "now" : undefined}>
                <th scope="row" className="wraps">{names[r.name]}</th><td>{r.trucks.join("/")}</td><td>{tonnes(r.tonnes)}</td><td>{r.ratio?.toFixed(2) ?? "–"}</td><td>{r.cost_per_tonne ? dollars(r.cost_per_tonne.middle) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>The best of {found.splits.toLocaleString("en")} splits was chosen on {found.practice} practice shifts. All rows are then scored on the same {found.shifts} other shifts.</p>
      </>}
    </>
  );
}

/** Says plainly who won, also when that is not dispatch. */
export function compareWords(dispatch: number, best: number, better: number, shifts: number): string {
  const percent = (100 * (dispatch - best)) / best;
  const size = `${tonnes(Math.abs(dispatch - best))} (${Math.abs(percent).toFixed(1)}%)`;
  const often = `It moved more in ${better} of ${shifts} shifts.`;
  if (Math.abs(percent) < 0.25) return `Dispatch and the best fixed split moved about the same. ${often}`;
  return `Dispatch moved ${size} ${percent > 0 ? "more" : "less"} than the best fixed split. ${often}`;
}

/** One mark for each random shift, from the one that moved the least to the one that moved the most. */
function Spread({ random: { tonnes: all, mean, low, high } }: { random: RandomShifts }) {
  if (all.length < 2) return <p>In one random shift.</p>;
  const [least, most] = [Math.min(...all), Math.max(...all)];
  const at = (value: number) => 4 + (192 * (value - least)) / (most - least || 1);
  return (
    <>
      <p>On average, in {all.length} random shifts. 8 in 10 moved {tonnes(low)} to {tonnes(high)}.</p>
      <svg className="spread" viewBox="0 0 200 24" role="img" aria-label={`Each random shift, from ${tonnes(least)} to ${tonnes(most)}`}>
        <rect x={at(low)} y="4" width={at(high) - at(low)} height="16" />
        {all.map((value, i) => <line key={i} x1={at(value)} x2={at(value)} y1="7" y2="17" />)}
        <line className="mean" x1={at(mean)} x2={at(mean)} y1="1" y2="23" />
      </svg>
      <p className="spread-ends"><span>{tonnes(least)}</span><span>{tonnes(most)}</span></p>
    </>
  );
}

const trafficWords = (lost: number) =>
  Math.round(lost) > 0 ? `Trucks holding each other up on the road cost ${tonnes(lost)}` : "Trucks holding each other up on the road cost nothing";

/** Worked out only when it is opened, because every row is several shifts. */
function OtherTrucks({ haul, question }: { haul: HaulResult; question: string }) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<OtherNumbers | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (!open || found) return;
    setRefused(null);
    const stop = new AbortController();
    getOtherNumbers(question, haul.shovel, stop.signal).then(setFound).catch((error: unknown) => {
      if (!stop.signal.aborted) setRefused(error instanceof Problem ? error.message : "The planning server did not answer. Close this and open it again.");
    });
    return () => stop.abort();
  }, [open]);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Try other numbers of trucks</summary>
      {refused && <p className="problem">{refused}</p>}
      {!found && !refused && <p>Simulating other numbers of trucks…</p>}
      {found && found.shifts > 1 && <p>Averages of {found.shifts} random shifts, so they differ a little from the total above.</p>}
      {found && (
        <table>
          <thead><tr><th scope="col">Trucks</th><th scope="col">Whole fleet</th><th scope="col">Shovel busy</th><th scope="col">Time waiting</th></tr></thead>
          <tbody>
            {found.rows.map((row) => (
              <tr key={row.working} className={row.working === haul.working ? "now" : undefined}>
                <th scope="row">{row.working}{row.working === haul.working && " (now)"}</th>
                <td>{tonnes(row.tonnes)}</td>
                <td>{Math.round(row.shovel_busy_percent)}%</td>
                <td>{Math.round(row.waiting_percent)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

function HaulFacts({ haul, busy, question, dispatched, broken }: { haul: HaulResult; busy: number; question: string; dispatched: boolean; broken: boolean }) {
  const rows = [
    dispatched || broken ? ["Trucks here, on average", (haul.average_trucks ?? haul.working).toFixed(1)] : ["Trucks working", haul.working === haul.trucks ? `${haul.trucks}` : `${haul.working} of ${haul.trucks}`],
    ["Moved", `${tonnes(haul.tonnes)} in ${haul.trips} trips`],
    ["Match factor", haul.match_factor.toFixed(2)],
    ["Trucks for a match factor of 1", haul.balanced_trucks.toFixed(1)],
    ["Shovel busy", `${Math.round(haul.shovel_busy_percent)}%`],
    [`Trucks tipping at the ${placeName(haul.dump).toLowerCase()}`, `${Math.round(busy)}%`],
    ["Average wait at the shovel", duration(haul.shovel_wait_seconds)],
    ["Average wait at the dump", duration(haul.dump_wait_seconds)],
    ["Held up, each round trip", duration(haul.behind_seconds ?? 0)],
    ["Round trip without waiting", duration(haul.round_trip_seconds)],
    ["Round trip distance", distance(haul.metres)],
  ];
  return (
    <div className="load-facts">
      <h2>{placeName(haul.shovel)} to {placeName(haul.dump).toLowerCase()} <Info about="the match factor">
        Match factor compares trucks with what the shovel can load. Above 1, trucks queue. Below 1, the shovel waits.
      </Info></h2>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {!dispatched && <OtherTrucks key={question} haul={haul} question={question} />}
    </div>
  );
}
