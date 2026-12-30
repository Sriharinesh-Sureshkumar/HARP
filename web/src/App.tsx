import { useEffect, useMemo, useState } from "react";

import { getMapWhenAwake, getPlan, Problem, type MineMap, type OpenedMap, type Plan, type RouteResult, type TripSettings } from "./api";
import { compareRoutes, distance, duration, firstTrip, HEIGHT_COLOURS, heightRange, placeName, readableNames, readLimit, roadFacts } from "./format";
import { MineMapView } from "./MineMapView";
import { OpenMap } from "./OpenMap";

const PLAN_DELAY_MS = 300; // waits for quick changes to finish before asking

type Selection = { kind: "road" | "place"; id: string } | null;

export function App() {
  const [mine, setMine] = useState<MineMap | null>(null);
  const [own, setOwn] = useState<{ opened: OpenedMap; number: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    setFailed(false);
    getMapWhenAwake(stop.signal)
      .then(setMine)
      .catch(() => stop.signal.aborted || setFailed(true));
    return () => stop.abort();
  }, [attempt]);

  if (mine)
    return (
      <Planner
        key={own?.number ?? 0} // a new map starts with a clean page
        mine={own?.opened.map ?? mine}
        opened={own?.opened ?? null}
        onOpen={(opened) => setOwn((last) => ({ opened, number: (last?.number ?? 0) + 1 }))}
        onBingham={() => setOwn(null)}
      />
    );
  return (
    <main className="waiting">
      <h1>HARP</h1>
      {failed ? (
        <>
          <p>The planning server did not answer. Check your connection, then try again.</p>
          <button className="main-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </>
      ) : (
        <p role="status">Opening the mine map. If the server was asleep, this can take about a minute.</p>
      )}
    </main>
  );
}

function Planner({ mine, opened, onOpen, onBingham }: {
  mine: MineMap; opened: OpenedMap | null; onOpen: (opened: OpenedMap) => void; onBingham: () => void;
}) {
  const own = opened !== null;
  const [start, setStart] = useState(() => firstTrip(mine.places).start);
  const [end, setEnd] = useState(() => firstTrip(mine.places).end);
  const [driving, setDriving] = useState<TripSettings["driving"]>("safe");
  const [speedText, setSpeedText] = useState("");
  const [gradeText, setGradeText] = useState("");
  const [closed, setClosed] = useState<string[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const speed = readLimit(speedText, 100);
  const grade = readLimit(gradeText, 30);

  // Things to fix on this page before asking the server.
  const fixFirst =
    mine.places.length < 2 ? "This map needs at least two places, such as a shovel and a crusher, to plan a trip."
    : start === end ? "Choose a different start and finish."
    : speed === undefined || grade === undefined ? "Correct the limit above to plan the route."
    : null;

  useEffect(() => {
    if (start === end || speed === undefined || grade === undefined) {
      setPlan(null);
      setProblem(null);
      setBusy(false);
      return;
    }
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      const map = own ? mine : undefined;
      getPlan({ start, end, driving, speed_limit_kmh: speed, max_grade_percent: grade, closed, map }, stop.signal)
        .then((result) => {
          setPlan(result);
          setProblem(null);
        })
        .catch((error: unknown) => {
          if (stop.signal.aborted) return;
          setPlan(null); // never leave an old route on the map beside a new question
          setProblem(error instanceof Problem ? readableNames(error.message, mine.places.map((p) => p.id)) : "The planning server did not answer. Try again in a moment.");
        })
        .finally(() => stop.signal.aborted || setBusy(false));
    }, PLAN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [mine, own, start, end, driving, speed, grade, closed, attempt]);

  const toggleRoad = (id: string) =>
    setClosed((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));

  const swap = () => {
    setStart(end);
    setEnd(start);
  };

  return (
    <div className="page">
      <section className="panel" aria-label="Trip">
        <header>
          <h1>HARP</h1>
          <p>{own ? `Haul truck routes on ${placeName(mine.name)}` : "Haul truck routes on Bingham Canyon’s mapped roads"}</p>
        </header>

        <OpenMap opened={opened} onOpen={onOpen} onBingham={onBingham} />

        <div className="trip">
          <label>
            Start
            <PlaceSelect mine={mine} value={start} onChange={setStart} />
          </label>
          <label>
            Finish
            <PlaceSelect mine={mine} value={end} onChange={setEnd} />
          </label>
          <button className="quiet-button" onClick={swap}>Swap start and finish</button>
        </div>

        <fieldset className="driving">
          <legend>Driving</legend>
          {(["safe", "ultra-safe"] as const).map((way) => (
            <label key={way}>
              <input type="radio" name="driving" checked={driving === way} onChange={() => setDriving(way)} />
              <span>{way === "safe" ? "Safe" : "Ultra safe"}</span>
            </label>
          ))}
        </fieldset>

        <details>
          <summary>Speed and slope limits</summary>
          <LimitBox label="Site speed limit" unit="km/h" normal={String(mine.speed_limit_kmh ?? 50)} text={speedText} onText={setSpeedText}
            error={speed === undefined ? "Enter a speed from 1 to 100." : null} />
          <LimitBox label="Steepest slope" unit="%" normal="12" text={gradeText} onText={setGradeText}
            error={grade === undefined ? "Enter a slope from 1 to 30." : null} />
        </details>

        <div className="results" aria-live="polite" aria-busy={busy}>
          {fixFirst && <p className="problem">{fixFirst}</p>}
          {problem ? (
            <div className="problem">
              <p>{problem}</p>
              <button className="quiet-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
            </div>
          ) : (
            plan && <Results plan={plan} />
          )}
          {busy && <p className="busy">Planning the route…</p>}
        </div>

        {closed.length > 0 && (
          <div className="closed">
            <h2>Closed for this plan</h2>
            <ul>
              {closed.map((id) => (
                <li key={id}>
                  Road {id}
                  <button className="quiet-button" onClick={() => toggleRoad(id)}>Open road {id}</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <CloseRoad mine={mine} closed={closed} onClose={toggleRoad} />

        <p className="note">
          Prototype. Do not use for real operating or safety decisions. {own
            ? "Fuel is a rough estimate."
            : "Shovel positions are assumed, slopes are smoothed to 12% at most, and fuel is a rough estimate."}
          {own && mine.licence && ` Map data: ${mine.licence}`}
        </p>
      </section>

      <div className="map-area">
        <MineMapView mine={mine} own={own} plan={plan} closed={closed} start={start} end={end}
          selectedRoad={selection?.kind === "road" ? selection.id : null}
          onRoad={(id) => setSelection({ kind: "road", id })}
          onPlace={(id) => setSelection({ kind: "place", id })} />
        <Legend mine={mine} plan={plan} />
        {selection && (
          <Details selection={selection} mine={mine} closed={closed} onToggleRoad={toggleRoad}
            onStart={setStart} onEnd={setEnd} onDismiss={() => setSelection(null)} />
        )}
      </div>
    </div>
  );
}

function PlaceSelect({ mine, value, onChange }: { mine: MineMap; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {mine.places.map((place) => (
        <option key={place.id} value={place.id}>{placeName(place.id)}</option>
      ))}
    </select>
  );
}

function LimitBox({ label, unit, normal, text, onText, error }: {
  label: string; unit: string; normal: string; text: string; onText: (text: string) => void; error: string | null;
}) {
  return (
    <label className="limit">
      {label} ({unit})
      <input inputMode="decimal" value={text} placeholder={normal} aria-invalid={error !== null}
        onChange={(event) => onText(event.target.value)} />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

function Results({ plan }: { plan: Plan }) {
  return (
    <>
      <p className="load">Truck is {plan.load}</p>
      <RouteRow name={plan.same_route ? "Shortest and fastest" : "Fastest"} kind="fastest" route={plan.fastest} />
      {!plan.same_route && <RouteRow name="Shortest" kind="shortest" route={plan.shortest} />}
      <p className="verdict">{compareRoutes(plan.shortest, plan.fastest, plan.same_route)}</p>
    </>
  );
}

function RouteRow({ name, kind, route }: { name: string; kind: "fastest" | "shortest"; route: RouteResult }) {
  const { low, middle, high } = route.fuel_litres;
  return (
    <div className={`route route-${kind}`}>
      <h2>{name}</h2>
      <p className="time">{duration(route.seconds)}</p>
      <p>{distance(route.metres)}</p>
      <p>
        About {Math.round(middle)} L of fuel ({Math.round(low)} to {Math.round(high)} L)
      </p>
    </div>
  );
}

/** Closing a road without the mouse. */
function CloseRoad({ mine, closed, onClose }: { mine: MineMap; closed: string[]; onClose: (id: string) => void }) {
  const [text, setText] = useState("");
  const usable = useMemo(() => new Set(mine.roads.filter((r) => !r.blocked).map((r) => r.id)), [mine]);
  const id = text.trim();
  const known = usable.has(id) && !closed.includes(id);
  return (
    <form className="close-road" onSubmit={(event) => {
      event.preventDefault();
      if (!known) return;
      onClose(id);
      setText("");
    }}>
      <label>
        Close a road
        <input value={text} placeholder={mine.roads.find((r) => !r.blocked)?.id} onChange={(event) => setText(event.target.value)} />
      </label>
      <button className="main-button" disabled={!known}>Close road</button>
      <p>Or click any road on the map.</p>
    </form>
  );
}

function Details({ selection, mine, closed, onToggleRoad, onStart, onEnd, onDismiss }: {
  selection: NonNullable<Selection>; mine: MineMap; closed: string[]; onToggleRoad: (id: string) => void;
  onStart: (id: string) => void; onEnd: (id: string) => void; onDismiss: () => void;
}) {
  const road = selection.kind === "road" ? mine.roads.find((r) => r.id === selection.id) : undefined;
  const place = selection.kind === "place" ? mine.places.find((p) => p.id === selection.id) : undefined;
  const facts = road && roadFacts(road);
  const isClosed = road !== undefined && closed.includes(road.id);
  return (
    <aside className="details" aria-live="polite">
      {road && facts && (
        <>
          <h2>{road.name && road.name !== road.id ? `${road.name} (${road.id})` : `Road ${road.id}`}</h2>
          <p>{distance(facts.metres)} long, steepest slope {facts.steepest.toFixed(1)}%{road.one_way && ", one way"}</p>
          {road.blocked ? (
            <p>Trucks cannot use this road: {road.blocked}.</p>
          ) : (
            <button className="main-button" onClick={() => onToggleRoad(road.id)}>{isClosed ? "Open road" : "Close road"}</button>
          )}
        </>
      )}
      {place && (
        <>
          <h2>{placeName(place.id)}</h2>
          <p>{place.certainty && `Position ${place.certainty}. `}{place.note}</p>
          <button className="main-button" onClick={() => { onStart(place.id); onDismiss(); }}>Start here</button>
          <button className="main-button" onClick={() => { onEnd(place.id); onDismiss(); }}>Finish here</button>
        </>
      )}
      <button className="quiet-button" onClick={onDismiss}>Dismiss</button>
    </aside>
  );
}

function Legend({ mine, plan }: { mine: MineMap; plan: Plan | null }) {
  const [low, high] = useMemo(() => heightRange(mine.roads), [mine]);
  return (
    <div className="legend">
      {plan && <p><i className="key key-fastest" />{plan.same_route ? "Shortest and fastest" : "Fastest"}</p>}
      {plan && !plan.same_route && <p><i className="key key-shortest" />Shortest</p>}
      <p><i className="key key-closed" />Closed by you</p>
      <p><i className="key key-blocked" />Not for trucks</p>
      <div className="heights">
        <span>{Math.round(low)} m</span>
        {HEIGHT_COLOURS.map((colour) => <i key={colour} style={{ background: colour }} />)}
        <span>{Math.round(high)} m</span>
      </div>
    </div>
  );
}
