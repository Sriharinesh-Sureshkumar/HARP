import { useMemo, useState } from "react";

import type { MineMap } from "./api";
import { placeName } from "./format";
import { Info } from "./Info";
import { clockText, headingTo, movedBy, queues, shovelBroken, stateAt, type Breakdown, type Deed, type FallenRock, type FleetShow } from "./playback";
import { useClock } from "./Player";

const REDRAW_MS = 400;
const MOST_LINES = 40;
const NOTE_STAYS_S = 600; // a rockfall's note stays this long after its road has opened

const BREAK_NOTE_S = 1200; // a breakdown can last for days, so its note does not wait for the repair

const minutes = (seconds: number) => clockText(seconds).slice(0, 5);

/** What a truck did about a rockfall, after its name. */
export function deedWords({ what, until, extra_seconds: extra }: Deed): string {
  const open = until ? ` until ${minutes(until)}` : "";
  switch (what) {
    case "another way": return extra >= 30 ? `takes another way, ${Math.round(extra / 60) || 1} min longer` : "takes another way, about as quick";
    case "waits at stop": return `waits beside its shovel or dump${open}`;
    case "waits at junction": return `waits at a junction${open}`;
    case "stops on road": return `stops on the road at a safe distance${open}`;
    case "already past": return "is already past the rock and drives on";
  }
}

const noteKey = (fall: FallenRock) => `${fall.road}/${fall.closes}`;

/** A note for each rockfall as it happens: where, until when, and what every truck does about it. */
export function RockNotes({ show }: { show: FleetShow }) {
  const { playback, clock, names, colours } = show;
  useClock(clock);
  const [closed, setClosed] = useState<string[]>([]);
  const now = clock.time;
  const falls = playback.rockfalls.filter((fall) => now >= fall.closes && now < fall.opens + NOTE_STAYS_S && !closed.includes(noteKey(fall))).slice(-2).reverse(); // the newest on top
  if (!falls.length) return null;
  return (
    <div className="rock-notes">
      {falls.map((fall) => {
        const deeds = fall.deeds.filter((deed) => deed.seconds <= now);
        const count = (...kinds: Deed["what"][]) => new Set(deeds.filter((deed) => kinds.includes(deed.what)).map((deed) => deed.truck)).size;
        const [waiting, round] = [count("waits at stop", "waits at junction", "stops on road"), count("another way")];
        return (
          <section key={noteKey(fall)} className="rock-note" aria-label={`Rockfall on road ${fall.road}`}>
            <h2 role="status">Rock fell on road {fall.road} at {minutes(fall.closes)}</h2>
            <p>{now < fall.opens ? `A dozer is clearing it. The road opens at ${minutes(fall.opens)}.` : `Cleared. The road opened at ${minutes(fall.opens)}.`}</p>
            <p>{deeds.length ? `${waiting} ${waiting === 1 ? "truck" : "trucks"} waited, ${round} took another way.` : "No truck has been affected yet."}</p>
            <ul>
              {deeds.slice(-MOST_LINES).reverse().map((deed, i) => (
                <li key={deeds.length - i}>
                  <time>{minutes(deed.seconds)}</time>
                  <button className="quiet-button" onClick={() => show.onPick(deed.truck)}><i className="swatch" style={{ background: colours[deed.truck] }} />{names[deed.truck]}</button>
                  <span>{deedWords(deed)}</span>
                </li>
              ))}
            </ul>
            <div className="buttons">
              <button className="quiet-button" onClick={() => clock.goTo(fall.closes)}>Watch from the start</button>
              <button className="quiet-button" onClick={() => setClosed([...closed, noteKey(fall)])}>Close</button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

const repairWords = ({ until }: Breakdown, now: number, end: number) =>
  now >= until ? `Repaired at ${minutes(until)}.` : until < end ? `It will be repaired at ${minutes(until)}.` : "It will not be repaired in this shift.";

/** A note for each breakdown as it happens. */
export function BreakNotes({ show }: { show: FleetShow }) {
  const { playback, clock, names, colours } = show;
  useClock(clock);
  const [closed, setClosed] = useState<Breakdown[]>([]);
  const now = clock.time;
  const notes = playback.broken.filter((one) => now >= one.from && now < Math.min(one.until, one.from + BREAK_NOTE_S) + NOTE_STAYS_S && !closed.includes(one)).slice(-2).reverse();
  if (!notes.length) return null;
  return (
    <div className="rock-notes">
      {notes.map((one) => {
        const { truck, shovel, from } = one;
        const name = truck === null ? placeName(shovel!) : `Truck ${names[truck]}`;
        const left = truck === null ? playback.trucks.flatMap((t) => t.visits).filter((v) => v.moved && v.place === shovel && v.go >= from && v.go < one.until && v.go <= now).length : 0;
        return (
          <section key={`${name}/${from}`} className="rock-note" aria-label={`${name} broke down`}>
            <h2 role="status">{truck !== null && <i className="swatch" style={{ background: colours[truck] }} />}{name} broke down at {minutes(from)}</h2>
            <p>{repairWords(one, now, playback.seconds)}</p>
            <p>{truck !== null ? "It has pulled aside, so others can pass slowly."
              : left ? `${left} ${left === 1 ? "truck was" : "trucks were"} sent from its queue to another shovel.` : "Its trucks wait."}</p>
            <div className="buttons">
              {truck !== null && <button className="quiet-button" onClick={() => show.onPick(truck)}>Follow this truck</button>}
              <button className="quiet-button" onClick={() => setClosed([...closed, one])}>Close</button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

interface Line {
  time: number;
  truck: number | null;
  words: string;
}

/** Everything that happens in the shift, in order of time. */
function logOf({ playback }: FleetShow, waste: (place: string) => boolean): Line[] {
  const lines: Line[] = playback.rockfalls.flatMap((fall) => [
    { time: fall.closes, truck: null, words: `Rock fell on road ${fall.road}` },
    { time: fall.opens, truck: null, words: `Road ${fall.road} is open again` },
    ...fall.deeds.map((deed) => ({ time: deed.seconds, truck: deed.truck, words: deedWords(deed) })),
  ]);
  for (const { truck, shovel, from, until } of playback.broken) {
    const who = shovel ? placeName(shovel) : "";
    lines.push({ time: from, truck, words: `${who} broke down`.trim() }, { time: until, truck, words: `${who} works again`.trim() });
  }
  playback.trucks.forEach((truck, t) => truck.visits.forEach((visit) => {
    if (visit.moved) lines.push({ time: visit.leave, truck: t, words: `left the broken ${placeName(visit.place).toLowerCase()} for ${placeName(visit.nextPlace).toLowerCase()}` });
  }));
  if (playback.blast) lines.push(
    { time: playback.blast.closes, truck: null, words: "Blast area closed" }, { time: playback.blast.at, truck: null, words: "Blast" },
    { time: playback.blast.opens, truck: null, words: "Blast area open again" });
  if (playback.dispatched)
    playback.trucks.forEach((truck, t) => truck.visits.forEach((visit) => {
      if (visit.atShovel) return;
      const digs = playback.hauls.find((haul) => haul.shovel === visit.nextPlace);
      lines.push({ time: visit.leave, truck: t, words: `sent to ${placeName(visit.nextPlace).toLowerCase()}${visit.steered ? `, because ${digs && waste(digs.dump) ? "waste" : "ore"} is behind` : ""}` });
    }));
  return lines.sort((a, b) => a.time - b.time);
}

/** The shift at a glance: every truck, the queues, ore against waste, and what just happened. */
export function ControlRoom({ show, mine, target, onClose }: { show: FleetShow; mine: MineMap; target: number | null; onClose: () => void }) {
  const { playback, clock, names, colours } = show;
  useClock(clock, REDRAW_MS);
  const now = clock.time;
  const waste = (place: string) => mine.places.find((p) => p.id === place)?.kind !== "crusher";
  const log = useMemo(() => logOf(show, waste), [playback]);
  const past = log.filter((line) => line.time <= now).slice(-MOST_LINES).reverse();
  const states = playback.trucks.map((truck) => stateAt(truck, now, playback.timing));
  const counts = new Map<string, number>();
  for (const { doing } of states) counts.set(doing, (counts.get(doing) ?? 0) + 1);
  const waiting = queues(playback, now);
  const moved = movedBy(playback, now);
  const sum = (kind: boolean) => [...moved].reduce((total, [place, tonnes]) => total + (waste(place) === kind ? tonnes : 0), 0);
  const [ore, rock] = [sum(false), sum(true)];
  const wanted = target === null ? null : target / (1 + target);
  const share = ore + rock ? rock / (ore + rock) : 0;
  return (
    <section className="control-room" aria-label="Control room">
      <header>
        <h2>Control room <Info about="the control room">
          <p>Everything here is at the time shown on the player. Press a truck to follow it.</p>
          <p>Ore is what trucks tipped at a crusher. Everything else counts as waste.</p>
          <p>A dispatcher sees where every truck is and knows average times. How long the next load or drive will really take is unknown, as in a real mine.</p>
        </Info></h2>
        <button className="quiet-button" onClick={onClose}>Close</button>
      </header>
      <div className="control-columns">
        <div>
          <h3>Trucks</h3>
          <p>{[...counts].sort((a, b) => b[1] - a[1]).map(([doing, n]) => `${n} ${doing}`).join(", ")}</p>
          <table>
            <thead><tr><th scope="col">Truck</th><th scope="col">Now</th><th scope="col">At or going to</th><th scope="col">Trips</th></tr></thead>
            <tbody>
              {playback.trucks.map((truck, i) => (
                <tr key={truck.id} className={i === show.picked ? "now" : undefined}>
                  <th scope="row"><button className="quiet-button" onClick={() => show.onPick(i)}><i className="swatch" style={{ background: colours[i] }} />{names[i]}</button></th>
                  <td className={/blocked road|held up|broken/.test(states[i]!.doing) ? "late" : undefined}>{states[i]!.doing}</td>
                  <td>{placeName(headingTo(truck, now))}</td>
                  <td>{states[i]!.trips}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>Ore and waste so far</h3>
          <div className="mix" role="img" aria-label={`${Math.round(100 * share)}% waste${wanted === null ? "" : `, target ${Math.round(100 * wanted)}%`}`}>
            <i style={{ width: `${100 * (1 - share)}%` }} />
            {wanted !== null && <b style={{ left: `${100 * (1 - wanted)}%` }} />}
          </div>
          <dl>
            <div><dt><i className="swatch ore" />Ore</dt><dd>{Math.round(ore).toLocaleString("en")} t</dd></div>
            <div><dt><i className="swatch waste" />Waste</dt><dd>{Math.round(rock).toLocaleString("en")} t</dd></div>
            <div><dt>Waste for each tonne of ore</dt><dd>{ore ? (rock / ore).toFixed(2) : "none yet"}</dd></div>
            {target !== null && <div><dt>Target</dt><dd>{target.toFixed(2)}</dd></div>}
          </dl>
          <h3>Queues</h3>
          <dl>{[...waiting].map(([place, n]) => <div key={place}><dt>{placeName(place)}</dt><dd className={shovelBroken(playback, place, now) ? "late" : undefined}>{shovelBroken(playback, place, now) && "broken down, "}{n ? `${n} waiting` : "no queue"}</dd></div>)}</dl>
        </div>
        <div>
          <h3>What happened</h3>
          {past.length ? (
            <ul>
              {past.map(({ time, truck, words }, i) => (
                <li key={past.length - i} className={truck === null ? "event" : undefined}>
                  <time>{minutes(time)}</time><span>{truck !== null && <b>{names[truck]} </b>}{words}</span>
                </li>
              ))}
            </ul>
          ) : <p>Nothing yet. Breakdowns, rockfalls, blasts and dispatch orders appear here as they happen.</p>}
        </div>
      </div>
    </section>
  );
}
