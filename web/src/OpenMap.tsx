import { useRef, useState } from "react";

import examplePlaces from "../../examples/small_mine_places.csv?url&no-inline";
import exampleRoads from "../../examples/small_mine_roads.csv?url&no-inline";
import { openMap, Problem, type OpenedMap, type Warnings } from "./api";
import { Info } from "./Info";
import { readFiles } from "./readFiles";

interface Props {
  own: boolean; // the user's map, not Bingham Canyon
  warnings: Warnings;
  mayLeave: () => boolean; // asks first when there are changes to lose
  onOpen: (opened: OpenedMap) => void;
  onBingham: () => void;
  onNew: () => void;
  onEdit: () => void;
  onDownload: () => void;
}

export function OpenMap({ own, warnings, mayLeave, onOpen, onBingham, onNew, onEdit, onDownload }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const open = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setProblems([]);
    try {
      onOpen(await openMap(await readFiles(files)));
    } catch (error) {
      setProblems(error instanceof Problem ? error.problems : ["The planning server did not answer. Try again in a moment."]);
    }
    setBusy(false);
  };

  return (
    <section className="open-map" aria-label="Map">
      <div className="buttons">
        <button className="main-button" disabled={busy} onClick={onEdit}>Edit this map</button>
        <span className="together">
        <button className="quiet-button" disabled={busy} onClick={() => mayLeave() && input.current!.click()}>
          {busy ? "Opening the map…" : "Open your own map"}
        </button>{" "}
        <Info about="map files">
          <p>
            Choose a roads file and a places file together (.csv, which Excel can save), or one HARP map (.json).
            Positions and heights are in metres.
          </p>
          <p>
            Start from an example: <a href={exampleRoads} download="small_mine_roads.csv">roads file</a>{" "}
            and <a href={examplePlaces} download="small_mine_places.csv">places file</a>.
          </p>
          <p>Your map is sent to the HARP server to plan routes and is not stored. Save it as a
            file to keep it, because reloading the page closes it.</p>
        </Info>
        </span>
        <button className="quiet-button" disabled={busy} onClick={() => mayLeave() && onNew()}>Draw a new map</button>
        {own && <button className="quiet-button" onClick={onDownload}>Save map as a file</button>}
        {own && <button className="quiet-button" disabled={busy} onClick={() => mayLeave() && onBingham()}>Back to Bingham Canyon</button>}
      </div>
      <input ref={input} className="file-input" type="file" multiple accept=".csv,.json" aria-label="Map files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = ""; // so the same file can be opened again after fixing it
          void open(files);
        }} />

      <div role="status">
        {problems.length > 0 && (
          <div className="problem">
          <p>This map could not be opened. The map on screen has not changed.</p>
            <ul>{problems.map((text, i) => <li key={i}>{text}</li>)}</ul>
          </div>
        )}
      </div>

      {warnings.warnings.length > 0 && (
        <details className="warnings" open={warnings.warnings.length <= 3}>
          <summary>Check these in your map ({warnings.warnings.length + warnings.more_warnings})</summary>
          <ul>
            {warnings.warnings.map((text, i) => <li key={i}>{text}</li>)}
            {warnings.more_warnings > 0 && <li>And {warnings.more_warnings} more.</li>}
          </ul>
        </details>
      )}
    </section>
  );
}
