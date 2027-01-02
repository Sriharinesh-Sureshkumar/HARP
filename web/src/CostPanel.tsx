import { useEffect, useState, type ReactNode } from "react";

import { getCheapest, ONLINE, Problem, type Cheapest, type CostResult, type FuelRate, type Money } from "./api";
import { PRICES, usualPrice, type CostText } from "./fleet";
import { placeName } from "./format";
import { Assumed, Info, Section } from "./Info";

export const dollars = (value: number) => `$${value.toFixed(2)}`;
const range = ({ low, high }: Money) => `${dollars(low)} to ${dollars(high)}`;
const tonnes = (value: number) => `${Math.round(value).toLocaleString("en")} t`;

const PARTS: Record<string, string> = {
  fuel: "Fuel", drivers: "Drivers", tyres: "Tyres", repairs: "Repairs", owning: "Owning the trucks", shovels: "Shovels",
};

export function PriceBoxes({ costs, onCosts, fuel, onFuel, box }: {
  fuel: string; onFuel: (litres: string) => void;
  costs: CostText; onCosts: (change: CostText) => void;
  box: (label: string, value: string, normal: string, onChange: (value: string) => void) => ReactNode;
}) {
  const own = (name: string) => Boolean(costs[name]?.trim());
  return (
    <Section title="Fuel and prices (US dollars)"
      assumed={[!fuel.trim() && "fuel use", !own("repairs_per_h") && "repairs", !own("shovel_per_h") && "the shovel's cost", !own("tyre_life_h") && "how long tyres last"]}
      info={<>
        <p>Most prices are from a 2026 memo of the North Dakota Public Service Commission, which prices a Cat 777. They are not Bingham Canyon's own.</p>
        <p>Repairs is not a quoted price. It is what is left of the memo's $289.35 an hour for a 777 after every other part.</p>
        <p>Fuel for each truck: type it if you have measured it, for each hour a truck works, waiting included. HARP then uses it for the whole shift, on any road. Routes keep HARP's estimate.</p>
        <p>The shovel is a stand-in: the memo's Cat 993 wheel loader. No price was found for the Cat 6020 used here.</p>
        <p>Owning is the value a truck loses in 20,000 hours, with 9.5% a year for interest and insurance.</p>
      </>}>
      <div className="pair shift">
        {box("Fuel for each truck (L an hour)", fuel, "estimated", onFuel)}
        {PRICES.map(({ name, label }) => box(label, costs[name] ?? "", usualPrice(name), (value) => onCosts({ [name]: value })))}
      </div>
    </Section>
  );
}

/** A warning when HARP's own estimate is above what Caterpillar saw. */
export function fuelWords({ l_per_h: rate, seen_l_per_h: [low, high], measured }: FuelRate): string | null {
  if (measured || rate <= high) return null;
  return `Fuel may be too high: ${Math.round(rate)} L an hour for each truck. Caterpillar saw ${low} to ${high} for a Cat 777G in use. The gap is not fully explained.`;
}

/** What a tonne costs, part by part, and which fleet makes it cheapest. */
export function CostFacts({ cost, question, onTrucks }: { cost: CostResult; question: string; onTrucks: (trucks: Record<string, number>) => void }) {
  const { per_tonne: each, per_ore_tonne: ore, running_per_tonne: running } = cost;
  return (
    <div className="load-facts">
      <h2>Haulage cost <Info about="the haulage cost">
        <p>Trucks and shovels only. The crusher, blasting, roads and staff are left out, so this is not the cost of mining.</p>
        <p>Drivers, owning and shovels cost money for the whole shift, also while waiting. Tyres and repairs count only while trucks work.</p>
        <p>The range comes from fuel use, tyre life and repairs.</p>
      </Info></h2>
      {each ? <>
        <p className="time">{dollars(each.middle)} <small>for each tonne moved</small></p>
        <p>{range(each)}</p>
        <dl>
          {Object.entries(cost.parts).map(([name, part]) => (
            <div key={name}><dt>{PARTS[name] ?? name}</dt><dd>{dollars(part.middle / cost.tonnes)}</dd></div>
          ))}
          {running && <div><dt>Only running the trucks</dt><dd>{dollars(running.middle)}</dd></div>}
          {ore && ore.middle > each.middle && <div><dt>For each tonne of ore</dt><dd>{dollars(ore.middle)}</dd></div>}
          <div><dt>Whole shift</dt><dd>${Math.round(cost.total.middle).toLocaleString("en")}</dd></div>
        </dl>
      </> : <p>Nothing was moved, so a tonne has no cost.</p>}
      <CheapestFleet key={question} question={question} onTrucks={onTrucks} />
    </div>
  );
}

/** Only when asked, because it plays very many shifts. */
function CheapestFleet({ question, onTrucks }: { question: string; onTrucks: (trucks: Record<string, number>) => void }) {
  const [target, setTarget] = useState("");
  const [asked, setAsked] = useState<number | null | undefined>(undefined); // null: without a target
  const [found, setFound] = useState<Cheapest | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (asked === undefined) return;
    const stop = new AbortController();
    getCheapest(question, asked, stop.signal).then(setFound).catch((error: unknown) => {
      if (!stop.signal.aborted) setRefused(error instanceof Problem ? error.message : "The planning server did not answer. Try again in a moment.");
    }).finally(() => stop.signal.aborted || setAsked(undefined));
    return () => stop.abort();
  }, [asked]);
  const busy = asked !== undefined;
  const ask = () => {
    const wanted = target.trim().replace(/,/g, "");
    if (wanted && !(Number(wanted) > 0)) return setRefused("The target must be a number above 0.");
    setRefused(null);
    setFound(null);
    setAsked(wanted ? Number(wanted) : null);
  };
  return (
    <>
      <h3>Cheapest number of trucks</h3>
      <label className="target">
        Tonnes to move in the shift
        <input inputMode="decimal" value={target} placeholder="any amount" disabled={busy} onChange={(event) => setTarget(event.target.value)} />
      </label>
      <button className="main-button" disabled={busy} onClick={ask}>{busy ? "Searching…" : "Find the cheapest fleet"}</button>
      {busy && <p role="status">{ONLINE ? "Playing hundreds of shifts. This can take 4 minutes or more, longer if others are asking." : "Playing hundreds of shifts. This can take a minute or more."}</p>}
      {refused && <p className="problem">{refused}</p>}
      {found && <>
        <p role="status">{cheapestWords(found)}</p>
        {found.shovels.length > 1 && found.best?.trucks.map((trucks, i) => trucks === 1 && (
          <p key={i}>{placeName(found.shovels[i]!)} gets only 1 truck, so closing it may be cheaper. To check, give it 0 trucks and search again.</p>
        ))}
        <table>
          <thead><tr><th scope="col">Trucks</th><th scope="col">At each shovel</th><th scope="col">Moved</th><th scope="col">A tonne</th></tr></thead>
          <tbody>
            {found.rows.map((row) => {
              const total = sum(row.trucks);
              return (
                <tr key={total} className={found.best && total === sum(found.best.trucks) ? "now" : undefined}>
                  <th scope="row">{total}</th><td>{row.trucks.join("/")}</td><td>{tonnes(row.tonnes)}</td><td>{row.cost_per_tonne ? dollars(row.cost_per_tonne.middle) : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Assumed things={["the shovel's cost, which changes this answer a lot", "every shovel stays in use", "trucks keep their shovel", "no breakdowns, rockfalls or blast"]} />
        <p>Shovels in this order: {found.shovels.map((shovel) => placeName(shovel)).join(", ")}. Every fleet digs nearly the same mix of ore and waste as yours.</p>
        {found.best && found.best.trucks.join() !== found.now.trucks.join() && (
          <button className="quiet-button" onClick={() => onTrucks(Object.fromEntries(found.shovels.map((shovel, i) => [shovel, found.best!.trucks[i]!])))}>Use these trucks</button>
        )}
      </>}
    </>
  );
}

const sum = (trucks: number[]) => trucks.reduce((a, b) => a + b, 0);

/** The answer in words, and how sure it is. */
export function cheapestWords({ best, now, target_t: target, most_t: most, close, close_percent: percent }: Cheapest): string {
  if (!best) return `No fleet moved ${tonnes(target!)}. The most was ${tonnes(most)}.`;
  const [cost, yours] = [best.cost_per_tonne!.middle, now.cost_per_tonne?.middle];
  const compared = yours === undefined ? "" : ` Yours: ${sum(now.trucks)} trucks, ${dollars(yours)}.`;
  if (target !== null) return `The cheapest shift that moves ${tonnes(target)} needs ${sum(best.trucks)} trucks, at ${dollars(cost)} a tonne.${compared}`;
  const about = close[0] < close[1] ? ` But ${close[0]} to ${close[1]} trucks cost about the same (within ${percent}%), so choose by how much you must move.` : "";
  return `A tonne is cheapest with ${sum(best.trucks)} trucks: ${dollars(cost)}.${compared}${about}`;
}
