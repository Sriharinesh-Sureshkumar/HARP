import { useState, type FormEvent, type ReactNode } from "react";

import surfaceData from "../../harp/data/surfaces.json";
import type { MineMap, Place } from "./api";
import {
  addPlace, addRoad, beginEditing, crossings, newRoadName, removePlace, removeRoad, reverseRoad, setHeight, setOneWay,
  setSurface, sketchFacts, type Draft, type Editing, type Spot, type Tool,
} from "./edit";
import { distance, placeName, readHeight, roadFacts } from "./format";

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
            <input type="radio" name="tool" checked={editing.tool === tool} onChange={() => onEditing(beginEditing(tool))} />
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
  if (!sketch.length)
    return <p>Click the map where the road starts. Click on a road or a junction to join it.</p>;
  return (
    <>
      <p>
        Click each bend. The road ends when you click another road or junction, or click your last point again.
      </p>
      {sketch.length > 1 && <p>{distance(sketchFacts(sketch, null, null).metres)} so far</p>}
      <div className="buttons">
        {sketch.length > 1 && (
          <button className="main-button" onClick={() => onEditing({ ...editing, sketchDone: true })}>End road here</button>
        )}
        <button className="quiet-button" onClick={() => onEditing({ ...editing, sketch: sketch.slice(0, -1) })}>Remove last point</button>
      </div>
    </>
  );
}

function RoadForm({ draft, editing, steepest, onEditing, onChange }: Props) {
  const { sketch } = editing;
  const first = sketch[0]!;
  const last = sketch.at(-1)!;
  const [name, setName] = useState(() => newRoadName(draft.map));
  const [startText, setStartText] = useState("");
  const [endText, setEndText] = useState("");
  const [surface, setSurfaceId] = useState("B");
  const [oneWay, setOneWayOn] = useState(false);

  const startHeight = first.height ?? readHeight(startText);
  const endHeight = last.height ?? readHeight(endText);
  const { metres, slope } = sketchFacts(sketch, startHeight, endHeight);
  const id = name.trim();
  const taken = draft.map.roads.some((road) => road.id === id);
  const crossed = crossings(draft.map, sketch);

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (startHeight === null || endHeight === null || !id || taken) return;
    onChange(addRoad(draft, { id, sketch, startHeight, endHeight, surface, oneWay }));
    onEditing(beginEditing("road"));
  };

  return (
    <form className="fields" onSubmit={add}>
      <HeightField label="Height at the start" spot={first} text={startText} onText={setStartText} />
      <HeightField label="Height at the end" spot={last} text={endText} onText={setEndText} />
      <p>
        {distance(metres)} long{slope !== null && `, ${describeSlope(slope)}`}. The slope is taken as even from start to end.
      </p>
      {slope !== null && Math.abs(slope) > steepest && (
        <p className="problem">This is steeper than the {steepest}% limit, so trucks will not use it.</p>
      )}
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
      <div className="buttons">
        <button className="main-button" disabled={startHeight === null || endHeight === null || !id || taken}>Add road</button>
        <button type="button" className="quiet-button" onClick={() => onEditing(beginEditing("road"))}>Discard</button>
      </div>
    </form>
  );
}

const describeSlope = (slope: number) =>
  Math.abs(slope) < 0.05 ? "level" : `${slope > 0 ? "climbing" : "dropping"} at ${Math.abs(slope).toFixed(1)}%`;

function HeightField({ label, spot, text, onText }: { label: string; spot: Spot; text: string; onText: (text: string) => void }) {
  if (spot.height !== null)
    return <p>{label}: {spot.height.toFixed(1)} m, from the {spot.on && "junction" in spot.on ? "junction" : "road"} it joins</p>;
  const wrong = text.trim() !== "" && readHeight(text) === null;
  return (
    <label>
      {label} (m)
      <input inputMode="decimal" value={text} aria-invalid={wrong} onChange={(event) => onText(event.target.value)} />
      {wrong && <span className="field-error">Enter a height in metres, from -1000 to 9000.</span>}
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
  return <p>Click a road to change or delete it. Click a junction, shown as a dot, to change its height or remove a place.</p>;
}

function ChangeRoad({ draft, editing, onEditing, onChange, id }: Props & { id: string }) {
  const road = draft.map.roads.find((r) => r.id === id)!;
  const { metres, steepest } = roadFacts(road);
  return (
    <div className="fields">
      <h2>Road {road.id}</h2>
      <p>{distance(metres)} long, steepest slope {steepest.toFixed(1)}%</p>
      <SurfaceField value={road.surface} onChange={(surface) => onChange(setSurface(draft, id, surface))} />
      <Tick checked={road.one_way} onChange={(on) => onChange(setOneWay(draft, id, on))}>One way</Tick>
      <div className="buttons">
        <button className="main-button" onClick={() => { onChange(removeRoad(draft, id)); onEditing({ ...editing, picked: null }); }}>
          Delete road
        </button>
        {road.one_way && <button className="quiet-button" onClick={() => onChange(reverseRoad(draft, id))}>Reverse direction</button>}
      </div>
    </div>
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
