import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

import { checkMap, getMapWhenAwake, getPlan, Problem, type FleetResult, type Load, type MineMap, type OpenedMap, type Plan, type RouteResult, type TripSettings, type Warnings } from "./api";
import { beginEditing, emptyMap, moveJunction, plainMap, setCorners, type Draft, type Editing } from "./edit";
import { EMPTY, ROCKS, shovels, SPOT, type FleetText } from "./fleet";
import { FleetForm, FleetResults } from "./FleetPanel";
import { compareRoutes, distance, duration, firstTrip, HEIGHT_COLOURS, heightRange, placeName, readableNames, readLimit, roadFacts } from "./format";
import { readLoading, type LoadingText } from "./loading";
import { LoadingPanel } from "./LoadingPanel";
import { Assumed, Info, Section } from "./Info";
import { keepLooks, readLooks } from "./looks";
import { HeightChart } from "./HeightChart";
import { MapEditor } from "./MapEditor";
import { MineMapView } from "./MineMapView";
import { OpenMap } from "./OpenMap";
import type { Mark } from "./profile";
import { buildPlayback, Clock, colourOf, lookOf, type FleetShow, type Look, type Looks } from "./playback";
import { planSites, type Leaves } from "./sites";
import { BreakNotes, ControlRoom, RockNotes } from "./ControlRoom";
import { Player, TruckCard, TruckList, type Dropping } from "./Player";
import type { GroundLook } from "./groundview";
import { widthOf } from "./width";

// The 3D library is large, so it is only fetched when someone asks for 3D.
const MineView3D = lazy(() =>
  import("./MineView3D").catch(() => ({
    default: () => <p className="view-message">The 3D view could not be loaded. Check your connection, then reload the page.</p>,
  })));

const NO_WARNINGS: Warnings = { warnings: [], more_warnings: 0 };
const PLAN_DELAY_MS = 300; // waits for quick changes to finish before asking

type Selection = { kind: "road" | "place"; id: string } | null;

export function App() {
  const [mine, setMine] = useState<MineMap | null>(null);
  const [shown, setShown] = useState<{ opened: OpenedMap | null; number: number }>({ opened: null, number: 0 });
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

  // null means Bingham Canyon.
  const show = (opened: OpenedMap | null) => setShown((last) => ({ opened, number: last.number + 1 }));

  if (mine)
    return (
      <Planner
        key={shown.number} // another map starts with a clean page
        original={shown.opened?.map ?? mine}
        opened={shown.opened}
        onOpen={show}
        onBingham={() => show(null)}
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

function Planner({ original, opened, onOpen, onBingham }: {
  original: MineMap; opened: OpenedMap | null; onOpen: (opened: OpenedMap) => void; onBingham: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({ map: original, closed: [] });
  const { map: mine, closed } = draft;
  const [past, setPast] = useState<Draft[]>([]); // for undo, while editing
  const [editing, setEditing] = useState<Editing | null>(original.roads.length ? null : beginEditing("road"));
  const [saved, setSaved] = useState(original); // the map as last opened or saved
  const [warnings, setWarnings] = useState<Warnings>(opened ?? NO_WARNINGS);
  const own = opened !== null || mine !== original;
  const [start, setStart] = useState(() => firstTrip(mine.places).start);
  const [end, setEnd] = useState(() => firstTrip(mine.places).end);
  const [driving, setDriving] = useState<TripSettings["driving"]>("safe");
  const [speedText, setSpeedText] = useState("");
  const [gradeText, setGradeText] = useState("");
  const [loadingText, setLoadingText] = useState<LoadingText>({});
  const [wholeTime, setWholeTime] = useState(false); // the loading time is typed, not worked out from passes
  const [several, setSeveral] = useState(false); // several trucks for a shift, not one trip
  const [fleetText, setFleetText] = useState<FleetText>(EMPTY);
  const [clock] = useState(() => new Clock());
  const [shift, setShift] = useState<{ result: FleetResult; spots: Record<string, number> } | null>(null);
  const [looks, setLooks] = useState<Looks>(() => readLooks(original.name));
  const [followed, setFollowed] = useState<string | null>(null); // a truck's id
  const [showNames, setShowNames] = useState(false);
  const [machines, setMachines] = useState(true);
  const [dragline, setDragline] = useState(false);
  const [dropping, setDropping] = useState<Dropping>(null);
  const [room, setRoom] = useState(false); // the control room is open
  const [picking, setPicking] = useState(false); // the next click on the map says where the blast is
  const [leaves, setLeaves] = useState<Leaves>("belt");
  const bingham = mine.ground === "bingham"; // also an edited copy of it
  const [selection, setSelection] = useState<Selection>(null);
  const [in3D, setIn3D] = useState(false);
  const [realRoads, setRealRoads] = useState(false);
  const [ground, setGround] = useState<GroundLook | null>(null); // null: not chosen yet
  const [plan, setPlan] = useState<Plan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]); // the spot pointed at on the height chart
  const [attempt, setAttempt] = useState(0);

  const speed = readLimit(speedText, 100);
  const grade = readLimit(gradeText, 30);
  const loading = useMemo(() => readLoading(loadingText, wholeTime), [loadingText, wholeTime]);

  // Things to fix on this page before asking the server.
  const wrongBox =
    speed === undefined || grade === undefined ? "Correct the speed or slope limit above first."
    : loading === undefined ? "Correct the rock and loading values above first."
    : null;
  const fixFirst =
    mine.places.length < 2 ? "This map needs at least two places, such as a shovel and a crusher, to plan a trip."
    : start === end ? "Choose a different start and finish."
    : wrongBox;
  const drive = {
    driving, speed_limit_kmh: speed ?? null, max_grade_percent: grade ?? null, closed, map: own ? mine : undefined,
    ...(loading && Object.keys(loading).length && { loading }),
  };

  useEffect(() => {
    if (editing || several) return; // plan once, when the editing is finished
    if (start === end || speed === undefined || grade === undefined || loading === undefined) {
      setPlan(null);
      setProblem(null);
      setBusy(false);
      return;
    }
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      getPlan({ start, end, ...drive }, stop.signal)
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
  }, [mine, own, editing === null, several, start, end, driving, speed, grade, loading, closed, attempt]);

  // The browser asks before closing the page while there are changes to lose.
  const unsaved = mine !== saved;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  const mayLeave = () => !unsaved || window.confirm("Your changes are not saved as a file and will be lost. Continue?");

  const startEditing = () => {
    setPlan(null);
    setProblem(null);
    setBusy(false);
    setSelection(null);
    setPast([]);
    setEditing(beginEditing("select"));
  };

  const change = (next: Draft) => {
    setPast([...past, draft]);
    // The first change to Bingham Canyon makes it the user's copy, and it must say so.
    setDraft(own ? next : { ...next, map: { ...next.map, name: `My copy of ${original.name}` } });
  };

  const undo = () => {
    setDraft(past.at(-1)!);
    setPast(past.slice(0, -1));
    setEditing(beginEditing(editing!.tool));
  };

  const checking = useRef<AbortController | null>(null);
  const finishEditing = () => {
    setEditing(null);
    const there = (id: string) => mine.places.some((place) => place.id === id);
    if (!there(start) || !there(end)) {
      const trip = firstTrip(mine.places);
      setStart(trip.start);
      setEnd(trip.end);
    }
    checking.current?.abort();
    if (mine === original || !mine.roads.length) return setWarnings(opened ?? NO_WARNINGS);
    const stop = (checking.current = new AbortController());
    checkMap(mine, stop.signal)
      .then((found) => stop.signal.aborted || setWarnings(found))
      .catch(() => stop.signal.aborted || setWarnings(NO_WARNINGS)); // planning reports the same problem
  };

  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(plainMap(mine))], { type: "application/json" }));
    link.download = `${mine.name.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "") || "my_mine"}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setSaved(mine);
  };

  const toggleRoad = (id: string) =>
    setDraft((now) => ({
      ...now,
      closed: now.closed.includes(id) ? now.closed.filter((other) => other !== id) : [...now.closed, id],
    }));

  const swap = () => {
    setStart(end);
    setEnd(start);
  };

  const selectedRoad = editing
    ? (editing.picked && "road" in editing.picked ? editing.picked.road : null)
    : selection?.kind === "road" ? selection.id : null;
  // The moving trucks. A new result keeps the time, so a change can be seen at the same moment.
  const playback = useMemo(() => (shift ? buildPlayback(shift.result, mine, shift.spots) : null), [shift]);
  useEffect(() => {
    if (!playback) {
      setDropping(null);
      return clock.pause();
    }
    clock.setEnd(playback.seconds);
    if (dropping === "wait") {
      setDropping(null);
      clock.play(); // go on from the moment the rock falls
      return;
    }
    if (clock.time === 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) clock.play();
  }, [playback]);
  const routes = useMemo(() => shift?.result.routes.map(({ loaded, empty }, i) => ({
    lines: [loaded.points, empty.points], colour: colourOf(shift.result.hauls[i]!.shovel, shovels(mine)),
  })) ?? [], [shift]);
  // The same sites are kept while their places stay the same, because the ground has to be levelled again for new ones.
  const planned = useMemo(() => (playback ? planSites(mine, playback, { leaves, dragline }) : null), [playback, leaves, dragline]);
  const sites = useMemo(() => planned, [JSON.stringify(planned)]);
  const fleet = useMemo((): FleetShow | null => {
    if (!playback) return null;
    const worn = playback.trucks.map((truck) => lookOf(truck, looks, playback.hauls, shovels(mine)));
    return {
      playback, clock, routes, showNames, sites: machines ? sites : null, names: worn.map((look) => look.name), colours: worn.map((look) => look.colour),
      choosingRoad: dropping === "choose",
      picked: playback.trucks.findIndex((truck) => truck.id === followed),
      onPick: (truck) => {
        setSelection(null);
        setFollowed(playback.trucks[truck]?.id ?? null);
      },
    };
  }, [playback, routes, looks, followed, showNames, sites, machines, dropping]);
  const wear = (next: Looks) => {
    setLooks(next);
    keepLooks(original.name, next);
  };
  const changeLook = (id: string, look: Look) => wear({ ...looks, [id]: { ...looks[id], ...look } });

  const mayDrop = several && !fleetText.blast.on && fleetText.rocks.picked.length < ROCKS.most;
  /** Rock falls on a road at the moment shown. The same random shift stays on screen, so that only the rock makes a difference. */
  const dropRock = (road: string) => {
    if (mine.roads.find((one) => one.id === road)?.blocked || closed.includes(road)) return;
    const minute = String(Math.floor(clock.time / 6) / 10);
    const kept = shift?.result.random?.number;
    setFleetText({
      ...fleetText, luck: { ...fleetText.luck, show: kept ?? fleetText.luck.show },
      rocks: { ...fleetText.rocks, picked: [...fleetText.rocks.picked, { road, minute }] },
    });
    clock.pause();
    setSelection(null);
    setDropping("wait");
  };
  const clickRoad = (id: string) => (dropping === "choose" ? dropRock(id) : setSelection({ kind: "road", id }));

  const shownPlan = editing || several ? null : plan;
  const [shownStart, shownEnd] = several ? ["", ""] : [start, end];
  const showTrip = (set: (id: string) => void) => (id: string) => {
    setSeveral(false);
    set(id);
  };

  return (
    <div className="page">
      <section className="panel" aria-label="Trip">
        <header>
          <h1>HARP</h1>
          <p>{own ? `Haul truck routes on ${placeName(mine.name)}` : "Haul truck routes on Bingham Canyon’s mapped roads"}</p>
          <p className="prototype">
            Prototype, not for real <span className="together">decisions. <Info about="this prototype">
              <p>The times and fuel are estimates from a model. No mine has checked them.</p>
              {own
                ? mine.assumptions?.length ? <p>Notes from the original map, before any edits: {mine.assumptions.join(" ")}</p> : null
                : <p>Shovel positions are guesses. Crusher and dump positions are approximate. Slopes are smoothed to 12% at most.</p>}
              <p>Fuel uses Caterpillar's figures for a generator with the same family of engine, not a test of this truck. HARP's litres an hour are above Caterpillar's average, and the gap is not fully explained.</p>
            </Info></span>
          </p>
          <Assumed things={[!own && "shovel positions", !own && "road surface", "fuel use"]} />
          {own && mine.licence && <p className="licence">Map data: {mine.licence}</p>}
        </header>

        {editing ? (
          <MapEditor draft={draft} editing={editing} steepest={grade ?? 12} canUndo={past.length > 0}
            onEditing={setEditing} onChange={change} onUndo={undo} onDone={finishEditing}
            onRename={(name) => setDraft({ ...draft, map: { ...mine, name } })} />
        ) : (
        <>
        <OpenMap own={own} warnings={warnings} mayLeave={mayLeave} onOpen={onOpen} onBingham={onBingham}
          onNew={() => onOpen({ map: emptyMap(), ...NO_WARNINGS })} onEdit={startEditing} onDownload={download} />

        <fieldset className="choices">
          <legend>Simulate</legend>
          {[false, true].map((fleet) => (
            <label key={String(fleet)}>
              <input type="radio" name="simulate" checked={several === fleet} onChange={() => { setSeveral(fleet); setPicking(false); }} />
              <span>{fleet ? "A shift" : "One trip"}</span>
            </label>
          ))}
        </fieldset>

        {several ? <FleetForm mine={mine} text={fleetText} onText={setFleetText} leaves={leaves}
          picking={picking} onPicking={(on) => { setPicking(on); if (on) setIn3D(false); }} onLeaves={bingham ? null : setLeaves} /> : (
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
        )}

        <fieldset className="choices">
          <legend>Driving</legend>
          {(["safe", "ultra-safe"] as const).map((way) => (
            <label key={way}>
              <input type="radio" name="driving" checked={driving === way} onChange={() => setDriving(way)} />
              <span>{way === "safe" ? "Safe" : "Ultra safe"}</span>
            </label>
          ))}
        </fieldset>

        <Section title="Speed and slope limits"
          assumed={[!speedText.trim() && !mine.speed_limit_kmh && "a 50 km/h limit", !gradeText.trim() && "a 12% steepest slope"]}
          info="The speed limit is for roads without their own. Trucks drive slower where slopes, bends or stopping distance ask for it.">
          <LimitBox label="Site speed limit" unit="km/h" normal={String(mine.speed_limit_kmh ?? 50)} text={speedText} onText={setSpeedText}
            error={speed === undefined ? "Enter a speed from 1 to 100." : null} />
          <LimitBox label="Steepest slope" unit="%" normal="12" text={gradeText} onText={setGradeText}
            error={grade === undefined ? "Enter a slope from 1 to 30." : null} />
        </Section>

        <LoadingPanel text={loadingText} wholeTime={wholeTime} onText={setLoadingText} onWholeTime={setWholeTime} />

        {several ? <FleetResults mine={mine} text={fleetText} onText={setFleetText} drive={drive} problem={wrongBox} onResult={setShift} /> : (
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
        )}

        {fleet && <TruckList show={fleet} looks={looks} onLook={changeLook} onReset={() => wear({})} />}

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
        </>
        )}

      </section>

      <div className="map-side">
      <div className={`map-area${in3D ? " in-3d" : ""}`}>
        <fieldset className="choices view-switch">
          <legend className="hidden">View</legend>
          {[false, true].map((three) => (
            <label key={String(three)}>
              <input type="radio" name="view" checked={in3D === three} onChange={() => { setIn3D(three); setPicking(false); }} />
              <span>{three ? "3D" : "Map"}</span>
            </label>
          ))}
        </fieldset>
        <MineMapView mine={mine} own={opened !== null} plan={shownPlan} marks={marks} fleet={in3D ? null : fleet} closed={closed} start={shownStart} end={shownEnd}
          editing={editing} onEditing={setEditing}
          onCorners={(road, corners) => change(setCorners(draft, road, corners))}
          onMoveJunction={(junction, x, y) => change(moveJunction(draft, junction, x, y))}
          selectedRoad={selectedRoad}
          onSpot={picking ? (x, y) => {
            setFleetText({ ...fleetText, blast: { ...fleetText.blast, on: true, place: SPOT, spot: [x, y] } });
            setPicking(false);
          } : null}
          onRoad={clickRoad}
          onPlace={(id) => setSelection({ kind: "place", id })} />
        {in3D && (
          <Suspense fallback={<p className="view-message" role="status">Opening the 3D view…</p>}>
            <MineView3D mine={mine} own={opened !== null} editing={editing !== null} plan={shownPlan} marks={marks} fleet={fleet} closed={closed}
              real={realRoads} onReal={setRealRoads}
              look={ground ?? (realRoads ? "photo" : "none")} onLook={setGround}
              start={shownStart} end={shownEnd} selectedRoad={selectedRoad}
              onRoad={clickRoad}
              onPlace={(id) => setSelection({ kind: "place", id })} />
          </Suspense>
        )}
        {fleet && <Player show={fleet} onShowNames={setShowNames} machines={machines} onMachines={setMachines}
          dragline={dragline} onDragline={bingham ? null : setDragline}
          room={room} onRoom={setRoom} dropping={dropping} onDropping={mayDrop || dropping ? (on) => {
            setDropping(on ? "choose" : null);
            setSelection(null);
            if (on) clock.pause();
          } : null} />}
        {fleet && <div hidden={dropping !== null}><RockNotes show={fleet} /><BreakNotes show={fleet} /></div>}
        {fleet && fleet.picked >= 0 && !selection && <TruckCard show={fleet} onLook={changeLook} />}
        {in3D && editing && <p className="view-hint">To draw or change roads, switch back to the map.</p>}
        <Legend machines={!in3D && Boolean(fleet?.sites)} mine={mine} plan={shownPlan} fleet={shift && routes.map(({ colour }, i) => [shift.result.hauls[i]!.shovel, colour])} heights={!(in3D && realRoads)} />
        {selection && !editing && (
          <Details selection={selection} mine={mine} closed={closed} onToggleRoad={toggleRoad}
            onRock={mayDrop && shift ? dropRock : null}
            onStart={showTrip(setStart)} onEnd={showTrip(setEnd)} onDismiss={() => setSelection(null)} />
        )}
      </div>
      {shownPlan && <HeightChart plan={shownPlan} onMarks={setMarks} />}
      {fleet && room && <ControlRoom show={fleet} mine={mine} target={shift?.result.dispatch?.ratio ?? null} onClose={() => setRoom(false)} />}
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
      <p className="load">Truck is {plan.load}{plan.load === "loaded" && plan.loading && ` with ${plan.loading.payload_t.toFixed(1)} t`}</p>
      <RouteRow name={plan.same_route ? "Shortest and fastest" : "Fastest"} kind="fastest" route={plan.fastest} />
      {!plan.same_route && <RouteRow name="Shortest" kind="shortest" route={plan.shortest} />}
      <p className="verdict">{compareRoutes(plan.shortest, plan.fastest, plan.same_route)}</p>
      {plan.loading && <LoadFacts load={plan.loading} />}
    </>
  );
}

function LoadFacts({ load }: { load: Load }) {
  const rows = [
    ["Payload", `${load.payload_t.toFixed(1)} t, ${Math.round(load.payload_percent)}% of rated`],
    ["Passes", `${load.passes} of ${load.bucket_t.toFixed(1)} t`],
    ["Solid rock", `${load.solid_m3.toFixed(1)} m³`],
    ["Get in place and load", duration(load.to_load_seconds + load.load_seconds)],
    ["Get in place and dump", duration(load.to_dump_seconds + load.dump_seconds)],
  ];
  return (
    <div className="load-facts">
      <h2>Each load</h2>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {load.warnings.map((warning) => <p key={warning} className="warnings">{warning}</p>)}
    </div>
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
        <span>Close a road <Info about="closing a road">You can also click any road on the map. Trucks then plan as if it is not there.</Info></span>
        <input value={text} placeholder={mine.roads.find((r) => !r.blocked)?.id} onChange={(event) => setText(event.target.value)} />
      </label>
      <button className="main-button" disabled={!known}>Close road</button>
    </form>
  );
}

function Details({ selection, mine, closed, onToggleRoad, onRock, onStart, onEnd, onDismiss }: {
  selection: NonNullable<Selection>; mine: MineMap; closed: string[]; onToggleRoad: (id: string) => void;
  onRock: ((id: string) => void) | null; // rock falls on it during the shift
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
          {!road.blocked && <p>{widthOf(road).toFixed(1)} m wide{road.width == null && <Assumed things={["the least width for a Cat 777"]} />}</p>}
          {road.blocked ? (
            <p>Trucks cannot use this road: {road.blocked}.</p>
          ) : (
            <>
              <button className="main-button" onClick={() => onToggleRoad(road.id)}>{isClosed ? "Open road" : "Close road"}</button>
              {onRock && !isClosed && <button className="main-button" onClick={() => onRock(road.id)}>Drop rock here now</button>}
            </>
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

function Legend({ mine, plan, fleet, machines, heights }: { mine: MineMap; machines: boolean; plan: Plan | null; fleet: string[][] | null; heights: boolean }) {
  const [low, high] = useMemo(() => heightRange(mine.roads), [mine]);
  return (
    <div className="legend">
      {plan && <p><i className="key key-fastest" />{plan.same_route ? "Shortest and fastest" : "Fastest"}</p>}
      {plan && !plan.same_route && <p><i className="key key-shortest" />Shortest</p>}
      {fleet?.map(([shovel, colour]) => <p key={shovel}><i className="key" style={{ borderColor: colour }} />{placeName(shovel!)}</p>)}
      {machines && <p><i className="key-machine" />Working machine</p>}
      <p><i className="key key-closed" />Closed by you</p>
      <p><i className="key key-blocked" />Not for trucks</p>
      {mine.roads.some((r) => r.one_way) && <p><i className="key-one-way" />One way</p>}
      {heights && mine.roads.length > 0 && <div className="heights">
        <span>{Math.round(low)} m</span>
        {HEIGHT_COLOURS.map((colour) => <i key={colour} style={{ background: colour }} />)}
        <span>{Math.round(high)} m</span>
      </div>}
    </div>
  );
}
