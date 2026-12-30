import { FILL, isNumber, LOAD_TIME, LOADER, PASS_TIME, PASSES, ROCK, TIMES, type LoadingText } from "./loading";

const BLASTING = [["Well", FILL.well], ["Average", FILL.average], ["Poor", FILL.poor]] as const;

/** Rock, bucket passes and times. Blank boxes use the example values shown in them. */
export function LoadingPanel({ text, wholeTime, onText, onWholeTime }: {
  text: LoadingText; wholeTime: boolean; onText: (text: LoadingText) => void; onWholeTime: (whole: boolean) => void;
}) {
  const box = ({ name, label, unit, normal }: (typeof ROCK)[number]) => (
    <label key={name}>
      {label} ({unit})
      <input inputMode="decimal" value={text[name] ?? ""} placeholder={normal} aria-invalid={!isNumber(text[name])}
        onChange={(event) => onText({ ...text, [name]: event.target.value })} />
      {!isNumber(text[name]) && <span className="field-error">Enter a number.</span>}
    </label>
  );
  const fill = text.fill_percent?.trim() ? Number(text.fill_percent) : FILL.average;
  return (
    <details>
      <summary>Rock and loading</summary>
      <div className="fields rock">
        <fieldset className="choices">
          <legend>Blasting</legend>
          {BLASTING.map(([name, percent]) => (
            <label key={name}>
              <input type="radio" name="blasting" checked={fill === percent}
                onChange={() => onText({ ...text, fill_percent: String(percent) })} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        <div className="pair">
          {ROCK.map(box)}
          {PASSES.map(box)}
        </div>
        <fieldset className="choices">
          <legend>Loading time</legend>
          {[false, true].map((whole) => (
            <label key={String(whole)}>
              <input type="radio" name="loading-time" checked={wholeTime === whole} onChange={() => onWholeTime(whole)} />
              <span>{whole ? "Typed" : "From passes"}</span>
            </label>
          ))}
        </fieldset>
        <div className="pair">
          {box(wholeTime ? LOAD_TIME : PASS_TIME)}
          {TIMES.map(box)}
        </div>
        <p className="note">
          Example values: crushed stone, a {LOADER} loader with an assumed bucket, and times measured on a Cat 785, a bigger
          truck. The time for each pass is assumed.
        </p>
      </div>
    </details>
  );
}
