import { Section } from "./Info";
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
  const blank = (name: keyof LoadingText) => !text[name]?.trim();
  const fill = text.fill_percent?.trim() ? Number(text.fill_percent) : FILL.average;
  return (
    <Section title="Rock and loading"
      assumed={[
        (blank("solid_density") || blank("swell_percent")) && "the rock type", blank("fill_percent") && "how full each bucket is",
        !wholeTime && blank("pass_seconds") && "the time for each pass",
      ]}
      info={<>
        <p>The rock is crushed stone from a Caterpillar table. The shovel is a {LOADER}. Caterpillar says it fills this truck in 4 to 5 passes. It is not Bingham Canyon’s real shovel.</p>
        <p>The times to get in place and dump were measured on a Cat 785, a bigger truck.</p>
        <p>Swell is how much bigger rock gets when it is blasted. Bucket fill is how full each bucket is: 81 to 93% for mining shovels, in a TU Delft thesis.</p>
      </>}>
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
      </div>
    </Section>
  );
}
