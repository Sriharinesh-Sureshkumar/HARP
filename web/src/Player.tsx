import { useEffect, useRef, useState } from "react";

import { type BlastPlan, type FallenRock, clockText, headingTo, hopperAt, isClosed, queues, SPEEDS, stateAt, type Clock, type FleetShow, type Look, type Looks, shovelBroken } from "./playback";
import { placeName } from "./format";
import { Assumed, Info } from "./Info";

const REDRAW_MS = 120; // words change this often while playing. Trucks move in every picture

/** Rock dropped by hand: the next click on a road says where, then the server works out what the trucks do. */
export type Dropping = "choose" | "wait" | null;

/** Draws a component again as the clock runs, but not for every picture. */
export function useClock(clock: Clock, wait = REDRAW_MS): void {
  const [, again] = useState(0);
  useEffect(() => {
    let last = 0;
    return clock.listen(() => {
      const now = performance.now();
      if (clock.playing && now - last < wait) return;
      last = now;
      again((n) => n + 1);
    });
  }, [clock]);
}

export function Player({ show, onShowNames, machines, onMachines, dragline, onDragline, dropping, onDropping, room, onRoom }: {
  dropping: Dropping; onDropping: ((on: boolean) => void) | null; // null when no more rock can be dropped
  room: boolean; onRoom: (open: boolean) => void; // the control room
  show: FleetShow; onShowNames: (on: boolean) => void; machines: boolean; onMachines: (on: boolean) => void;
  dragline: boolean; onDragline: ((on: boolean) => void) | null; // null on Bingham Canyon
}) {
  const { clock, playback } = show;
  useClock(clock);
  const bar = useRef<HTMLDivElement>(null);

  // The place names on both maps have an empty tag each. They are made outside React, so fill them by hand.
  useEffect(() => {
    const fill = () => {
      const waiting = queues(playback, clock.time);
      for (const tag of document.querySelectorAll<HTMLElement>("[data-waiting]")) {
        const count = waiting.get(tag.dataset.waiting!) ?? 0;
        const hopper = playback.hoppers.get(tag.dataset.waiting!);
        const words = [shovelBroken(playback, tag.dataset.waiting!, clock.time) && "broken down", count && `${count} waiting`, hopper && `hopper ${Math.round((100 * hopperAt(hopper, clock.time)) / hopper.size)}% full`]
          .filter(Boolean).join(", ");
        if (tag.textContent !== words) tag.textContent = words;
      }
    };
    const timer = setInterval(fill, 200);
    fill();
    return () => {
      clearInterval(timer);
      document.querySelectorAll<HTMLElement>("[data-waiting]").forEach((tag) => { tag.textContent = ""; });
    };
  }, [playback, clock]);

  const { blast } = playback;
  const shut = playback.rockfalls.filter((fall) => isClosed(fall, clock.time));
  return (
    <div ref={bar} className="player" role="group" aria-label="Shift playback">
      <button className="main-button" onClick={() => (clock.playing ? clock.pause() : clock.play())}>{clock.playing ? "Pause" : "Play"}</button>
      <span className="player-time">{clockText(clock.time)}</span>
      <input type="range" min={0} max={clock.end} step={1} value={clock.time} aria-label="Time in the shift" aria-valuetext={clockText(clock.time)}
        onChange={(event) => clock.goTo(Number(event.target.value))} />
      <fieldset className="choices">
        <legend className="hidden">Speed</legend>
        {SPEEDS.map((speed) => (
          <label key={speed}>
            <input type="radio" name="speed" checked={clock.speed === speed} onChange={() => clock.setSpeed(speed)} />
            <span>{speed}×</span>
          </label>
        ))}
      </fieldset>
      <label className="tick">
        <input type="checkbox" checked={show.showNames} onChange={(event) => onShowNames(event.target.checked)} />
        Names
      </label>
      <label className="tick">
        <input type="checkbox" checked={machines} onChange={(event) => onMachines(event.target.checked)} />
        Machines
      </label>
      {onDragline && (
        <label className="tick">
          <input type="checkbox" checked={dragline} disabled={!machines} onChange={(event) => onDragline(event.target.checked)} />
          Dragline
        </label>
      )}
      {onDropping && (
        <button className="quiet-button drop" aria-pressed={dropping === "choose"} disabled={dropping === "wait"} onClick={() => onDropping(dropping !== "choose")}>
          {dropping === "choose" ? "Cancel rock" : "Drop rock now"}
        </button>
      )}
      <button className="quiet-button" aria-expanded={room} onClick={() => onRoom(!room)}>{room ? "Close control room" : "Control room"}</button>
      <Info about="the moving trucks">
        <p>A dot with a white centre is an empty truck. Zoom in on the 3D view to see trucks at true size. Click a truck to follow it.</p>
        <p>Times come from the simulation. The gaps between queued trucks are only for drawing, and some mines drive on the left.</p>
        <p>Trucks do not overtake and keep a safe gap, unless you let them pass freely under Traffic.</p>
        <p>“Drop rock now” lets a rock fall on any road at this moment, so you can see what every truck does. It is a pretend event.</p>
        <p>Shovels load in time with the simulation, one bucket for each pass. Drills, dozers, the grader and the water truck are only for show: they change no result.</p>
        <p>The crusher runs while its hopper holds rock, as in the simulation. What follows is a drawing of the steps in a copper plant, not a real layout.</p>
        <p>Mills grind the ore with water. In flotation tanks, bubbles lift the copper minerals off. A thickener and filters take the water out. The dark powder left is concentrate.</p>
        <p>Trucks sent to a waste dump tip well short of its edge, and a dozer pushes the rock over. A spotter and lights help, as US mine safety advice asks for good lighting.</p>
        {onDragline
          ? <p>A dragline strips soft cover off flat coal seams. It is only for show too.</p>
          : <p>Bingham Canyon's real plant is at Copperton. Ore reaches it on a conveyor, through a tunnel about 3 miles long. The plant is drawn beside the crusher here so that you can see the steps.</p>}
      </Info>
      {dropping && <span className="blast-note closed" role="status">{dropping === "choose" ? "Click the road where the rock falls" : "Working out what every truck does…"}</span>}
      {blast && <span className={clock.time > blast.closes && clock.time < blast.opens ? "blast-note closed" : "blast-note"} role="status">{blastWords(blast, clock.time)}</span>}
      {shut.length > 0 && <span className="blast-note closed" role="status">{rockWords(shut, clock.time)}</span>}
      <Assumed things={["trucks keep right", "the space between queued trucks"]} />
      {machines && <span className="assumed">Only for show: drills, dozers, grader, water truck, waste dump crew{dragline && ", dragline"} and the processing plant.</span>}
    </div>
  );
}

/** Whole minutes only, so that a screen reader is not told every second. */
export function blastWords({ closes, at, opens }: BlastPlan, time: number): string {
  const minutes = (until: number) => `${Math.max(1, Math.ceil((until - time) / 60))} min`;
  if (time <= closes) return `Blast area closes in ${minutes(closes)}`;
  if (time < at) return `Blast area closed. Blast in ${minutes(at)}`;
  if (time < opens) return `Blasted. Area opens in ${minutes(opens)}`;
  return "Blast area open again";
}

/** Which roads are blocked now. */
export const rockWords = (shut: FallenRock[], time: number): string =>
  shut.map(({ road, opens }) => `Rock on road ${road}. Opens in ${Math.max(1, Math.ceil((opens - time) / 60))} min`).join(". ");

/** The truck being followed: what it is doing now, and its name and colour. */
export function TruckCard({ show, onLook }: { show: FleetShow; onLook: (truck: string, look: Look) => void }) {
  const { playback, clock, picked } = show;
  useClock(clock);
  const truck = playback.trucks[picked];
  if (!truck) return null;
  const { doing, kmh, fill, trips, tonnes } = stateAt(truck, clock.time, playback.timing);
  return (
    <aside className="details truck-card" aria-label="Followed truck">
      <h2><i className="swatch" style={{ background: show.colours[picked] }} />{show.names[picked]}</h2>
      <p>At or going to: {placeName(headingTo(truck, clock.time)).toLowerCase()}</p>
      <dl>
        <div><dt>Now</dt><dd>{doing}</dd></div>
        <div><dt>Speed</dt><dd>{Math.round(kmh)} km/h</dd></div>
        <div><dt>Load</dt><dd>{(fill * tonnes).toFixed(1)} t</dd></div>
        <div><dt>Trips done</dt><dd>{trips}</dd></div>
      </dl>
      <LookBoxes name={show.names[picked]!} usual={truck.name} colour={show.colours[picked]!} onLook={(look) => onLook(truck.id, look)} />
      <button className="quiet-button" onClick={() => show.onPick(-1)}>Stop following</button>
    </aside>
  );
}

function LookBoxes({ name, usual, colour, onLook }: { name: string; usual: string; colour: string; onLook: (look: Look) => void }) {
  return (
    <span className="look">
      <input type="color" value={colour} aria-label={`Colour of ${name}`} onChange={(event) => onLook({ colour: event.target.value })} />
      <input value={name === usual ? "" : name} placeholder={usual} maxLength={24} aria-label={`Name of ${usual}`} onChange={(event) => onLook({ name: event.target.value })} />
    </span>
  );
}

/** Every truck's name and colour. */
export function TruckList({ show, looks, onLook, onReset }: {
  show: FleetShow; looks: Looks; onLook: (truck: string, look: Look) => void; onReset: () => void;
}) {
  return (
    <div className="section">
      <details>
        <summary><span className="section-title">Truck names and colours</span></summary>
        <ul className="truck-list">
          {show.playback.trucks.map((truck, i) => (
            <li key={truck.id}>
              <LookBoxes name={looks[truck.id]?.name ?? truck.name} usual={truck.name} colour={show.colours[i]!} onLook={(look) => onLook(truck.id, look)} />
              <button className="quiet-button" onClick={() => show.onPick(i === show.picked ? -1 : i)}>
                {i === show.picked ? "Stop" : "Follow"}<span className="hidden"> {show.names[i]}</span>
              </button>
            </li>
          ))}
        </ul>
        {Object.keys(looks).length > 0 && <button className="quiet-button" onClick={onReset}>Use the normal names and colours</button>}
      </details>
      <Info about="truck names and colours">
        The letter is the shovel where the truck starts the shift: A for the first one on the map. Trucks of one shovel share a colour until you change
        it. Your names and colours are kept in this browser only.
      </Info>
    </div>
  );
}
