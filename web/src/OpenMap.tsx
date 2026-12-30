import { useRef, useState } from "react";

import examplePlaces from "../../examples/small_mine_places.csv?url&no-inline";
import exampleRoads from "../../examples/small_mine_roads.csv?url&no-inline";
import { openMap, Problem, type OpenedMap } from "./api";
import { readFiles } from "./readFiles";

interface Props {
  opened: OpenedMap | null; // the user's map, or null while Bingham Canyon is shown
  onOpen: (opened: OpenedMap) => void;
  onBingham: () => void;
}

export function OpenMap({ opened, onOpen, onBingham }: Props) {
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
        <button className="main-button" disabled={busy} onClick={() => input.current!.click()}>
          {busy ? "Opening the map…" : "Open your own map"}
        </button>
        {opened && <button className="quiet-button" onClick={onBingham}>Back to Bingham Canyon</button>}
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

      {opened && opened.warnings.length > 0 && (
        <details className="warnings" open>
          <summary>Check these in your map ({opened.warnings.length + opened.more_warnings})</summary>
          <ul>
            {opened.warnings.map((text, i) => <li key={i}>{text}</li>)}
            {opened.more_warnings > 0 && <li>And {opened.more_warnings} more.</li>}
          </ul>
        </details>
      )}

      <details>
        <summary>What files can I open?</summary>
        <p>
          Choose a roads file and a places file together (.csv, which Excel can save), or one HARP map (.json).
          Positions and heights are in metres.
        </p>
        <p>
          Start from an example: <a href={exampleRoads} download="small_mine_roads.csv">roads file</a>{" "}
          and <a href={examplePlaces} download="small_mine_places.csv">places file</a>.
        </p>
        <p>Your map is sent to the HARP server to plan routes and is not stored. Reloading the page closes it.</p>
      </details>
    </section>
  );
}
