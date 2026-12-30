import { useState, type FormEvent, type ReactNode } from "react";

import surfaceData from "../../harp/data/surfaces.json";
import truckData from "../../harp/data/cat_777.json";
import type { Corner, MineMap, Place } from "./api";
import { heightsOf, pointsOf, shapeOf, tightBends } from "./curve";
import {
  addPlace, addRoad, afterClick, aim, beginEditing, crossings, designOf, JOIN_M, MOST_SLOPE, newRoadName, readDirection,
  readLength, readRadius, readSlope, removePlace, removeRoad, reverseRoad, setCorners, setHeight, setOneWay, setSurface, setWidth,
  slopeInto, type Draft, type Editing, type Spot, type Tool,
} from "./edit";
import { distance, placeName, readHeight, roadFacts } from "./format";
import { isNarrow, LEAST_WIDTH_M, MOST_WIDTH_M, readWidth, ruleWidth, TRUCK_WIDTH_M } from "./width";

interface Props {
  draft: Draft;
  editing: Editing;
  steepest: number; // the slope limit in use, in percent
  canUndo: boolean;
  onEditing: (editing: Editing) => void;
  onChange: (draft: Draft) => void;
  onRename: (name: string) => void;
  onUndo: () => void;
  onDone: () => void;
}

const TIGHTEST_M = truckData.turning.radius_m;
const TOOLS: Record<Tool, string> = { road: "Draw a road", place: "Add a place", select: "Change" };
const KINDS: Record<Place["kind"], string> = {
  shovel: "Shovel", crusher: "Crusher", dump: "Dump", parking: "Parking", other: "Other",
};

export function MapEditor(props: Props) {
  const { draft, editing, canUndo, onEditing, onRename, onUndo, onDone } = props;
  const drawing = editing.sketch.length > 0; // finish or discard the road first, so it is not lost
  return (
    <section className="editor" aria-label="Edit the map">
      <label>
        Map name
        <input value={draft.map.name} maxLength={200} onChange={(event) => onRename(event.target.value)} />
      </label>

      <fieldset className="choices">
        <legend>What do you want to do?</legend>
        {(Object.keys(TOOLS) as Tool[]).map((tool) => (
          <label key={tool}>
            <input type="radio" name="tool" checked={editing.tool === tool} onChange={() => onEditing(beginEditing(tool, editing.radiusText))} />
            <span>{TOOLS[tool]}</span>
          </label>
        ))}
      </fieldset>

      <div className="step">
        {editing.tool === "road" && <DrawRoad {...props} />}
        {editing.tool === "place" && <AddPlace {...props} />}
        {editing.tool === "select" && <Change {...props} />}
      </div>

      <div className="buttons">
        <button className="main-button" disabled={drawing} onClick={onDone}>Finish editing</button>
        <button className="quiet-button" disabled={!canUndo || drawing} onClick={onUndo}>Undo last change</button>
      </div>
    </section>
  );
}

function DrawRoad(props: Props) {
  const { editing, onEditing } = props;
  const { sketch, sketchDone } = editing;
  if (sketchDone) return <RoadForm {...props} />;
  const set = (change: Partial<Editing>) => onEditing({ ...editing, ...change });
  const last = sketch.at(-1);
  const typed = Boolean(readLength(editing.lengthText)) && typeof readDirection(editing.directionText) === "number";

  const addTyped = (event: FormEvent) => {
    event.preventDefault();
    if (!last || !typed) return;
    const { spot, reach } = aim(editing, props.draft.map, last.x, last.y, JOIN_M);
    onEditing(afterClick(editing, spot, reach));
  };

  return (
    <form className="fields" onSubmit={addTyped}>
      {last ? (
        <p>Click each corner. To end the road, click another road or junction, or click your last point again.</p>
      ) : (
        <p>Click the map where the road starts. Click on a road or a junction to join it.</p>
      )}
      {last && <StartHeight {...props} />}
      <div className="pair">
        <NumberBox label="Curve radius (m)" text={editing.radiusText} onText={(radiusText) => set({ radiusText })}
          error={readRadius(editing.radiusText) === undefined && "Use 0 to 5000."} />
        <NumberBox label="Slope (%)" text={editing.slopeText} hint="Set later" onText={(slopeText) => set({ slopeText })}
          error={readSlope(editing.slopeText) === undefined && `Use -${MOST_SLOPE} to ${MOST_SLOPE}.`} />
      </div>
      {last && (
        <>
          <fieldset className="pair">
            <legend>Next piece, if you want it exact</legend>
            <NumberBox label="Length (m)" text={editing.lengthText} hint="Mouse" onText={(lengthText) => set({ lengthText })}
              error={readLength(editing.lengthText) === undefined && "Use 1 to 20000."} />
            <NumberBox label="Direction (°)" text={editing.directionText} hint="Mouse" onText={(directionText) => set({ directionText })}
              error={readDirection(editing.directionText) === undefined && "Use 0 to 360."} />
            <p>0° is north and 90° is east. Type one and the mouse sets the other.</p>
          </fieldset>
          {sketch.length > 1 && <p>{distance(shapeOf(sketch).metres)} so far</p>}
          <div className="buttons">
            <button className="main-button" disabled={!typed}>Add this piece</button>
            {sketch.length > 1 && <button type="button" className="quiet-button" onClick={() => set({ sketchDone: true })}>End road here</button>}
            <button type="button" className="quiet-button" onClick={() => set({ sketch: sketch.slice(0, -1) })}>Remove last point</button>
          </div>
        </>
      )}
    </form>
  );
}

/** The height of the first point: known when it joins something, otherwise typed. */
function StartHeight({ editing, onEditing }: Props) {
  const first = editing.sketch[0]!;
  const [text, setText] = useState(first.on || first.height === null ? "" : String(first.height));
  if (first.on) return <p>Height at the start: {first.height!.toFixed(1)} m, from the {joined(first)} it joins</p>;
  return (
    <NumberBox label="Height at the start (m)" text={text} error={badHeight(text)} onText={(next) => {
      setText(next);
      onEditing({ ...editing, sketch: [{ ...first, height: readHeight(next) }, ...editing.sketch.slice(1)] });
    }} />
  );
}

const joined = (spot: Spot) => (spot.on && "junction" in spot.on ? "junction" : "road");
const badHeight = (text: string) => text.trim() !== "" && readHeight(text) === null && "Enter a height in metres, from -1000 to 9000.";

/** A height or a slope. Typing one works out the other, which is then shown in grey. */
function Climb({ corners, index, onSet }: { corners: Corner[]; index: number; onSet: (height: number | null, slope: number | null) => void }) {
  const corner = corners[index]!;
  const [typed, setTyped] = useState(() =>
    corner.slope != null ? { what: "slope", text: String(corner.slope) }
      : { what: "height", text: corner.height === null ? "" : String(Math.round(corner.height * 100) / 100) });
  const height = heightsOf(corners, shapeOf(corners))?.[index];
  const slope = slopeInto(corners, index);
  const heightText = typed.what === "height" ? typed.text : "";
  const slopeText = typed.what === "slope" ? typed.text : "";
  return (
    <div className="pair">
      <NumberBox label="Height (m)" text={heightText} hint={height?.toFixed(1)} error={badHeight(heightText)}
        onText={(text) => { setTyped({ what: "height", text }); onSet(readHeight(text), null); }} />
      <NumberBox label="Or slope (%)" text={slopeText} hint={slope?.toFixed(1)}
        error={readSlope(slopeText) === undefined && `Use -${MOST_SLOPE} to ${MOST_SLOPE}.`}
        onText={(text) => { setTyped({ what: "slope", text }); onSet(null, readSlope(text) ?? null); }} />
    </div>
  );
}

function RoadForm(props: Props) {
  const { draft, editing, steepest, onEditing, onChange } = props;
  const { sketch, radiusText } = editing;
  const last = sketch.at(-1)!;
  const [name, setName] = useState(() => newRoadName(draft.map));
  const [surface, setSurfaceId] = useState("B");
  const [oneWay, setOneWayOn] = useState(false);
  const [widthText, setWidthText] = useState("");
  const width = readWidth(widthText);
  const id = name.trim();
  const taken = draft.map.roads.some((road) => road.id === id);
  const crossed = crossings(draft.map, sketch);
  const ready = heightsOf(sketch, shapeOf(sketch)) !== null && id !== "" && !taken && width !== undefined;
  const again = () => onEditing(beginEditing("road", radiusText));

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    onChange(addRoad(draft, { id, sketch, surface, oneWay, width }));
    again();
  };

  return (
    <form className="fields" onSubmit={add}>
      <StartHeight {...props} />
      {last.on ? (
        <p>Height at the end: {last.height!.toFixed(1)} m, from the {joined(last)} it joins</p>
      ) : (
        <fieldset className="plain">
          <legend>At the end</legend>
          <Climb corners={sketch} index={sketch.length - 1}
            onSet={(height, slope) => onEditing({ ...editing, sketch: [...sketch.slice(0, -1), { ...last, height, slope }] })} />
        </fieldset>
      )}
      <RoadChecks corners={sketch} steepest={steepest} />
      {crossed.length > 0 && (
        <p className="problem">
          This crosses {crossed.map((road) => `road ${road}`).join(", ")} without joining, like a bridge. To join, end this
          road there and draw the rest as another road.
        </p>
      )}
      <label>
        Road name
        <input value={name} maxLength={100} aria-invalid={taken || !id} onChange={(event) => setName(event.target.value)} />
        {taken && <span className="field-error">Another road has this name.</span>}
      </label>
      <SurfaceField value={surface} onChange={setSurfaceId} />
      <Tick checked={oneWay} onChange={setOneWayOn}>One way, from start to end</Tick>
      <WidthField text={widthText} oneWay={oneWay} onText={setWidthText} />
      <div className="buttons">
        <button className="main-button" disabled={!ready}>Add road</button>
        <button type="button" className="quiet-button" onClick={again}>Discard</button>
      </div>
    </form>
  );
}

/** Length, steepest slope and tight curves of a design. */
function RoadChecks({ corners, steepest }: { corners: Corner[]; steepest: number }) {
  const shape = shapeOf(corners);
  const heights = heightsOf(corners, shape);
  const facts = heights && roadFacts({ design: corners, points: pointsOf(corners, heights) });
  const tight = tightBends(shape, corners, TIGHTEST_M);
  return (
    <>
      <p>{distance(facts?.metres ?? shape.metres)} long{facts && `, steepest slope ${facts.steepest.toFixed(1)}%`}</p>
      {facts && facts.steepest > steepest + 0.05 && (
        <p className="problem">This is steeper than the {steepest}% limit, so trucks will not use it.</p>
      )}
      {tight > 0 && (
        <p className="problem">
          {tight === 1 ? "One corner is" : `${tight} corners are`} tighter than {TIGHTEST_M} m, the smallest circle a Cat 777 can
          turn. Use a bigger radius, or put the corners further apart. To turn back, use two corners.
        </p>
      )}
    </>
  );
}

function NumberBox({ label, text, onText, error, hint }: {
  label: string; text: string; onText: (text: string) => void; error?: string | false; hint?: string;
}) {
  return (
    <label>
      {label}
      <input inputMode="decimal" value={text} placeholder={hint} aria-invalid={Boolean(error)} onChange={(event) => onText(event.target.value)} />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

function SurfaceField({ value, onChange }: { value: string; onChange: (surface: string) => void }) {
  const surfaces = surfaceData.rolling_resistance.surfaces;
  return (
    <label>
      Surface
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {surfaces.map((s) => <option key={s.id} value={s.id}>{s.id}: {s.description}</option>)}
      </select>
    </label>
  );
}

function WidthField({ text, oneWay, onText }: { text: string; oneWay: boolean; onText: (text: string) => void }) {
  const width = readWidth(text);
  return (
    <>
      <NumberBox label="Width (m)" text={text} hint={`${ruleWidth(oneWay).toFixed(1)} for a Cat 777`} onText={onText}
        error={width === undefined && `Enter a width from ${LEAST_WIDTH_M} to ${MOST_WIDTH_M}.`} />
      {isNarrow(width ?? null, oneWay) && (
        <p className="problem">
          Too narrow for {oneWay ? "one-way" : "two-way"} traffic. A truck {TRUCK_WIDTH_M.toFixed(1)} m wide needs at
          least {ruleWidth(oneWay).toFixed(1)} m. Routes and times do not check this.
        </p>
      )}
    </>
  );
}

/** The width of a finished road, saved with a button so that half-typed numbers are not kept. */
function RoadWidth({ now, oneWay, onSave }: { now: number | null; oneWay: boolean; onSave: (width: number | null) => void }) {
  const [text, setText] = useState(now === null ? "" : String(now));
  const width = readWidth(text);
  return (
    <form className="fields" onSubmit={(event) => {
      event.preventDefault();
      if (width !== undefined && width !== now) onSave(width);
    }}>
      <WidthField text={text} oneWay={oneWay} onText={setText} />
      {width !== now && <button className="main-button" disabled={width === undefined}>Save width</button>}
    </form>
  );
}

function Tick({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="tick">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

function AddPlace({ draft, editing, onEditing, onChange }: Props) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Place["kind"]>("shovel");
  const spot = editing.placeSpot;
  if (!spot)
    return (
      <p role="status">
        {editing.missed ? "There is no road there. " : ""}
        {draft.map.roads.length ? "Click the road where the place is." : "Draw a road first. Places sit on roads."}
      </p>
    );
  const id = name.trim();
  const taken = draft.map.places.some((place) => place.id === id);
  return (
    <form className="fields" onSubmit={(event) => {
      event.preventDefault();
      if (!id || taken) return;
      onChange(addPlace(draft, spot, id, kind));
      setName("");
      onEditing(beginEditing("place"));
    }}>
      <label>
        Kind
        <select value={kind} onChange={(event) => setKind(event.target.value as Place["kind"])}>
          {Object.entries(KINDS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      <label>
        Place name
        <input value={name} maxLength={100} autoFocus aria-invalid={taken} onChange={(event) => setName(event.target.value)} />
        {taken && <span className="field-error">Another place has this name.</span>}
      </label>
      <div className="buttons">
        <button className="main-button" disabled={!id || taken}>Add place</button>
        <button type="button" className="quiet-button" onClick={() => onEditing(beginEditing("place"))}>Discard</button>
      </div>
    </form>
  );
}

function Change(props: Props) {
  const { draft: { map }, editing: { picked } } = props;
  if (picked && "junction" in picked && map.junctions[picked.junction])
    return <ChangeJunction key={`${picked.junction} ${map.junctions[picked.junction]!.height}`} {...props} id={picked.junction} />;
  if (picked && "road" in picked && map.roads.some((road) => road.id === picked.road)) return <ChangeRoad {...props} id={picked.road} />;
  return <p>Click a road to reshape or delete it. Click a junction, shown as a dot, to move it, change its height or remove a place.</p>;
}

function ChangeRoad({ draft, editing, steepest: limit, onEditing, onChange, id }: Props & { id: string }) {
  const road = draft.map.roads.find((r) => r.id === id)!;
  const { metres, steepest } = roadFacts(road);
  const corners = designOf(road);
  const { corner } = editing;
  return (
    <div className="fields">
      <h2>Road {road.id}</h2>
      <p>{distance(metres)} long, steepest slope {steepest.toFixed(1)}%</p>
      {corner !== null && corner > 0 && corner < corners.length - 1 ? (
        <CornerForm key={`${id} ${corner} ${JSON.stringify(corners[corner])}`} corners={corners} index={corner} steepest={limit}
          onSave={(next) => onChange(setCorners(draft, id, next))}
          onDelete={() => { onEditing({ ...editing, corner: null }); onChange(setCorners(draft, id, corners.filter((_, i) => i !== corner))); }} />
      ) : (
        <p>Drag a round handle to move a corner, or a small one to add a corner. Click a corner to set its curve and height.
          Zoom in to see more corners.</p>
      )}
      <SurfaceField value={road.surface} onChange={(surface) => onChange(setSurface(draft, id, surface))} />
      <Tick checked={road.one_way} onChange={(on) => onChange(setOneWay(draft, id, on))}>One way</Tick>
      <RoadWidth key={`${id} ${road.width}`} now={road.width ?? null} oneWay={road.one_way} onSave={(width) => onChange(setWidth(draft, id, width))} />
      <div className="buttons">
        <button className="main-button" onClick={() => { onChange(removeRoad(draft, id)); onEditing({ ...editing, picked: null }); }}>
          Delete road
        </button>
        {road.one_way && <button className="quiet-button" onClick={() => onChange(reverseRoad(draft, id))}>Reverse direction</button>}
      </div>
    </div>
  );
}

function CornerForm({ corners, index, steepest, onSave, onDelete }: {
  corners: Corner[]; index: number; steepest: number; onSave: (corners: Corner[]) => void; onDelete: () => void;
}) {
  const [corner, setCorner] = useState(corners[index]!);
  const [radiusText, setRadiusText] = useState(String(Math.round(corner.radius * 10) / 10));
  const radius = readRadius(radiusText);
  const next = corners.map((c, i) => (i === index ? corner : c));
  const fits = shapeOf(next).bends[index]?.radius ?? 0;
  return (
    <form className="fields corner" onSubmit={(event) => {
      event.preventDefault();
      if (typeof radius === "number") onSave(next);
    }}>
      <h2>Corner {index} of {corners.length - 2}</h2>
      <NumberBox label="Curve radius (m)" text={radiusText} error={typeof radius !== "number" && "Enter a radius from 0 to 5000."}
        onText={(text) => {
          setRadiusText(text);
          const value = readRadius(text);
          if (typeof value === "number") setCorner({ ...corner, radius: value });
        }} />
      {corner.radius - fits > 0.5 && fits > 0 && <p>Only {fits.toFixed(0)} m fits between the corners beside it.</p>}
      <Climb corners={next} index={index} onSet={(height, slope) => setCorner({ ...corner, height, slope })} />
      <p>Leave both blank for an even slope through this corner.</p>
      <RoadChecks corners={next} steepest={steepest} />
      <div className="buttons">
        <button className="main-button" disabled={typeof radius !== "number"}>Save corner</button>
        <button type="button" className="quiet-button" onClick={onDelete}>Delete corner</button>
      </div>
    </form>
  );
}

function ChangeJunction({ draft, onChange, id }: Props & { id: string }) {
  const { map } = draft;
  const now = map.junctions[id]!.height;
  const [text, setText] = useState(String(now));
  const height = readHeight(text);
  const roads = map.roads.filter((road) => road.from === id || road.to === id);
  const places = map.places.filter((place) => place.junction === id);
  const steepest = height === null ? null : steepestHere(setHeight(draft, id, height).map, id);
  return (
    <form className="fields" onSubmit={(event) => {
      event.preventDefault();
      if (height !== null && height !== now) onChange(setHeight(draft, id, height));
    }}>
      <h2>Junction of {roads.length} {roads.length === 1 ? "road" : "roads"}</h2>
      <label>
        Height (m)
        <input inputMode="decimal" value={text} aria-invalid={height === null} onChange={(event) => setText(event.target.value)} />
        {height === null && <span className="field-error">Enter a height in metres, from -1000 to 9000.</span>}
      </label>
      {steepest !== null && <p>At this height, the steepest slope on these roads is {steepest.toFixed(1)}%.</p>}
      <button className="main-button" disabled={height === null || height === now}>Save height</button>
      {places.map((place) => (
        <button type="button" key={place.id} className="quiet-button" onClick={() => onChange(removePlace(draft, place.id))}>
          Remove {placeName(place.id)}
        </button>
      ))}
    </form>
  );
}

function steepestHere(map: MineMap, id: string): number {
  return Math.max(0, ...map.roads.filter((road) => road.from === id || road.to === id).map((road) => roadFacts(road).steepest));
}
