import { useEffect, useState } from "react";

import { getFleet, Problem, type FleetResult, type HaulResult, type MineMap, type TripSettings } from "./api";
import { dumps, haulOf, normalCrusher, readFleet, shovels, TRUCKS, type FleetText } from "./fleet";
import { distance, duration, placeName, readableNames } from "./format";
import { Assumed, Info, Section } from "./Info";
import type { Leaves } from "./sites";

const DELAY_MS = 300; // waits for quick changes to finish before asking
const tonnes = (value: number) => `${Math.round(value).toLocaleString("en")} t`;

/** Which trucks work where, and for how long. */
export function FleetForm({ mine, text, onText, leaves, onLeaves }: {
  mine: MineMap; text: FleetText; onText: (text: FleetText) => void;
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
      <Assumed things={[shovels(mine).some((shovel) => !text.hauls[shovel]) && `${TRUCKS} trucks at each shovel`]} />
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
          !text.hours.trim() && "an 8 hour shift", !text.availability.trim() && "no breakdowns", !text.utilisation.trim() && "no breaks",
          [...used].some((dump) => !text.spots[dump]?.trim()) && "one truck dumping at a time",
        ]}
        info={<>
          <p>Availability is the share of trucks not broken down. Broken trucks stay parked all shift.</p>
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
    </div>
  );
}

/** Asks the server for the shift whenever something changes. problem: something to correct on this page first. */
export function FleetResults({ mine, text, drive, problem, onResult }: {
  mine: MineMap; text: FleetText; drive: Omit<TripSettings, "start" | "end">; problem: string | null;
  onResult: (shift: { result: FleetResult; spots: Record<string, number> } | null) => void;
}) {
  const [result, setResult] = useState<FleetResult | null>(null);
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
              <p>Fuel uses typical diesel figures, not a test of this engine, so it is shown as a range.</p>
              <p>Real queues would be longer, because real loading times vary and trucks hold each other up on the road.</p>
            </Info></h2>
            <Assumed things={["trucks never slow each other down", "every load takes the same time"]} />
            <p className="time">{tonnes(result.tonnes)}</p>
            <p>{Math.round(result.solid_m3).toLocaleString("en")} m³ of solid rock in {result.trips} trips</p>
            <p>
              About {Math.round(result.fuel_litres.middle).toLocaleString("en")} L of fuel
              ({Math.round(result.fuel_litres.low).toLocaleString("en")} to {Math.round(result.fuel_litres.high).toLocaleString("en")} L)
            </p>
          </div>
          {[...result.notes, ...result.loading.warnings].map((note) => <p key={note} className="warnings">{readable(note)}</p>)}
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
          {result.hauls.map((haul) => <HaulFacts key={haul.shovel} haul={haul} busy={result.dump_busy_percent[haul.dump] ?? 0} />)}
        </>
      )}
      {busy && <p className="busy">Simulating the shift…</p>}
    </div>
  );
}

function HaulFacts({ haul, busy }: { haul: HaulResult; busy: number }) {
  const rows = [
    ["Trucks working", haul.working === haul.trucks ? `${haul.trucks}` : `${haul.working} of ${haul.trucks}`],
    ["Moved", `${tonnes(haul.tonnes)} in ${haul.trips} trips`],
    ["Match factor", haul.match_factor.toFixed(2)],
    ["Trucks for a match factor of 1", haul.balanced_trucks.toFixed(1)],
    ["Shovel busy", `${Math.round(haul.shovel_busy_percent)}%`],
    [`Trucks tipping at the ${placeName(haul.dump).toLowerCase()}`, `${Math.round(busy)}%`],
    ["Average wait at the shovel", duration(haul.shovel_wait_seconds)],
    ["Average wait at the dump", duration(haul.dump_wait_seconds)],
    ["Round trip without waiting", duration(haul.round_trip_seconds)],
    ["Round trip distance", distance(haul.metres)],
  ];
  return (
    <div className="load-facts">
      <h2>{placeName(haul.shovel)} to {placeName(haul.dump).toLowerCase()} <Info about="the match factor">
        Match factor compares trucks with what the shovel can load. Above 1, trucks queue. Below 1, the shovel waits.
      </Info></h2>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <details>
        <summary>Try other numbers of trucks</summary>
        <table>
          <thead><tr><th scope="col">Trucks</th><th scope="col">Whole fleet</th><th scope="col">Shovel busy</th><th scope="col">Time waiting</th></tr></thead>
          <tbody>
            {haul.other_numbers.map((row) => (
              <tr key={row.working} className={row.working === haul.working ? "now" : undefined}>
                <th scope="row">{row.working}{row.working === haul.working && " (now)"}</th>
                <td>{tonnes(row.tonnes)}</td>
                <td>{Math.round(row.shovel_busy_percent)}%</td>
                <td>{Math.round(row.waiting_percent)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
