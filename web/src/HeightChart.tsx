import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import type { Plan, Point } from "./api";
import { distance, duration } from "./format";
import { Info } from "./Info";
import { rangeOf, slopeAt, spotAt, ticks, type Mark, type Spot } from "./profile";

const LEFT = 46; // room for the numbers beside the lines
const RIGHT = 12;
const HEIGHT_BOX = { top: 18, tall: 88 };
const SPEED_BOX = { top: 130, tall: 52 };
const TALL = 204;
const KEY_STEP_M = 50;

const NAMES = { fastest: "Fastest", shortest: "Shortest" };

/** Road height and truck speed along the route. Two charts over one distance, because metres and km/h cannot share a scale. */
export function HeightChart({ plan, onMarks }: { plan: Plan; onMarks: (marks: Mark[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(0);
  const [open, setOpen] = useState(true);
  const [metres, setMetres] = useState<number | null>(null);

  // The fastest is drawn last, over the shortest, as on the map.
  const routes = useMemo(() => (plan.same_route ? ["fastest" as const] : ["shortest" as const, "fastest" as const])
    .map((kind) => ({ kind, points: plan[kind].points })), [plan]);
  const longest = Math.max(...routes.map(({ points }) => points.at(-1)?.[3] ?? 0));

  useEffect(() => {
    if (!open) return;
    const watch = new ResizeObserver(([entry]) => setWide(Math.floor(entry!.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [open]);

  useEffect(() => setMetres(null), [plan, open]);
  const spots = useMemo(() => routes.map(({ kind, points }) => ({ kind, points, spot: metres === null ? null : spotAt(points, metres) })), [routes, metres]);
  useEffect(() => onMarks(spots.flatMap(({ kind, spot }) => (spot ? [{ kind, ...spot }] : []))), [spots]);
  useEffect(() => () => onMarks([]), []);

  const inside = Math.max(1, wide - LEFT - RIGHT);
  const toX = (along: number) => LEFT + (along / longest) * inside;
  const drawn = useMemo(() => {
    const every = routes.flatMap(({ points }) => points);
    const [low, high] = rangeOf(every, 2);
    const spare = Math.max((high - low) * 0.05, 1); // a level road still needs a scale
    const heights = scale(low - spare, high + spare, HEIGHT_BOX);
    const speeds = scale(0, Math.max(rangeOf(every, 5)[1] * 1.08, 1), SPEED_BOX);
    const line = (points: Point[], column: number, toY: (value: number) => number) =>
      points.map((p, i) => `${i ? "L" : "M"}${toX(p[3]!).toFixed(1)} ${toY(p[column]!).toFixed(1)}`).join("");
    return {
      heights, speeds,
      lines: routes.map(({ kind, points }) => ({ kind, height: line(points, 2, heights.toY), speed: line(points, 5, speeds.toY) })),
      taller: (HEIGHT_BOX.tall / (high - low + 2 * spare)) / (inside / longest),
    };
  }, [routes, longest, inside]);

  if (!longest) return null; // start and finish are the same spot

  const point = (event: PointerEvent) => {
    const from = event.currentTarget.getBoundingClientRect().left + LEFT;
    setMetres(Math.min(longest, Math.max(0, ((event.clientX - from) / inside) * longest)));
  };
  const key = (event: KeyboardEvent) => {
    const now = metres ?? 0;
    const next = {
      ArrowRight: now + KEY_STEP_M, ArrowUp: now + KEY_STEP_M, ArrowLeft: now - KEY_STEP_M, ArrowDown: now - KEY_STEP_M,
      PageUp: now + 10 * KEY_STEP_M, PageDown: now - 10 * KEY_STEP_M, Home: 0, End: longest,
    }[event.key];
    if (event.key === "Escape") return setMetres(null);
    if (next === undefined) return;
    event.preventDefault();
    setMetres(Math.min(longest, Math.max(0, next)));
  };
  const nameOf = (kind: Mark["kind"]) => (plan.same_route ? "Shortest and fastest" : NAMES[kind]);
  const across = ticks(0, longest / 1000, wide < 500 ? 4 : 8);

  return (
    <section className="height-chart" aria-label="Height and speed along the route">
      <header>
        <h2>Height and speed along the route <Info about="this chart">
          <p>The upper lines show how high the road is. The lower lines show how fast the truck goes there. Point at the chart to mark that spot on the map.</p>
          <p>Heights are drawn about {drawn.taller.toFixed(1)} times taller than distances, so slopes look steeper than they are. The slope in the table is the real one, measured over 20 m.</p>
          <p>Both lines start at the same place, but the two routes can be on different roads after the same distance.</p>
        </Info></h2>
        <button className="quiet-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide chart" : "Show chart"}</button>
      </header>
      {open && (
        <div className="height-columns">
          <div ref={box} className="height-plot" role="slider" tabIndex={0} aria-label="Distance along the route"
            aria-valuemin={0} aria-valuemax={Math.round(longest)} aria-valuenow={Math.round(metres ?? 0)}
            aria-valuetext={metres === null ? "No spot chosen" : `${distance(metres)}. ${spots.map(({ kind, points, spot }) =>
              `${nameOf(kind)}: ${spot ? `${Math.round(spot.height)} m high, ${slopeWords(points, spot)}, ${Math.round(spot.kmh)} km/h` : "arrived"}`).join(". ")}`}
            onPointerMove={point} onPointerDown={point} onPointerLeave={(event) => event.pointerType === "mouse" && setMetres(null)}
            onKeyDown={key} onBlur={() => setMetres(null)}>
            {wide > 0 && (
              <svg width={wide} height={TALL} aria-hidden="true">
                <text className="chart-title" x={0} y={11}>Height (m)</text>
                <text className="chart-title" x={0} y={SPEED_BOX.top - 7}>Speed (km/h)</text>
                {[...ticks(drawn.heights.low, drawn.heights.high, 4).map((value) => ({ value, y: drawn.heights.toY(value) })),
                  ...ticks(0, drawn.speeds.high, 2).map((value) => ({ value, y: drawn.speeds.toY(value) }))].map(({ value, y }) => (
                  <g key={y}>
                    <line className="grid" x1={LEFT} x2={wide - RIGHT} y1={y} y2={y} />
                    <text x={LEFT - 6} y={y + 4} textAnchor="end">{value}</text>
                  </g>
                ))}
                {across.map((km, i) => <text key={km} x={toX(km * 1000)} y={TALL - 5} textAnchor="middle">{km}{i === across.length - 1 && " km"}</text>)}
                {drawn.lines.map(({ kind, height, speed }) => [height, speed].map((path, i) => (
                  <g key={`${kind}${i}`} className={`line-${kind}`}><path d={path} /><path d={path} /></g>
                )))}
                {metres !== null && <line className="cursor" x1={toX(metres)} x2={toX(metres)} y1={HEIGHT_BOX.top} y2={SPEED_BOX.top + SPEED_BOX.tall} />}
                {spots.map(({ kind, spot }) => spot && (
                  <g key={kind} className={`dot-${kind}`}>
                    <circle cx={toX(spot.metres)} cy={drawn.heights.toY(spot.height)} r={5} />
                    <circle cx={toX(spot.metres)} cy={drawn.speeds.toY(spot.kmh)} r={5} />
                  </g>
                ))}
              </svg>
            )}
          </div>
          <div className="height-facts">
            <p>{metres === null ? "Whole route" : `After ${distance(metres)}`}</p>
            <table>
              <thead><tr><th />{[...routes].reverse().map(({ kind }) => <th key={kind} scope="col"><i className={`key key-${kind}`} />{plan.same_route ? "Route" : NAMES[kind]}</th>)}</tr></thead>
              <tbody>{rows([...spots].reverse(), metres !== null).map(([name, ...values]) => (
                <tr key={name}><th scope="row">{name}</th>{values.map((value, i) => <td key={i}>{value}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function scale(low: number, high: number, { top, tall }: { top: number; tall: number }) {
  return { low, high, toY: (value: number) => top + tall - ((value - low) / (high - low)) * tall };
}

function slopeWords(points: Point[], spot: Spot): string {
  const slope = slopeAt(points, spot.metres).toFixed(1);
  return Number(slope) === 0 ? "level" : slope.startsWith("-") ? `${slope.slice(1)}% down` : `${slope}% up`;
}

/** Four facts for each route: at one spot, or for all of it. */
function rows(routes: { points: Point[]; spot: Spot | null }[], pointing: boolean): string[][] {
  const each = (name: string, say: (points: Point[], spot: Spot) => string) =>
    [name, ...routes.map(({ points, spot }) => (pointing && !spot ? "Arrived" : say(points, spot ?? ({} as Spot))))];
  if (pointing)
    return [
      each("Height", (_, spot) => `${Math.round(spot.height)} m`),
      each("Slope", slopeWords),
      each("Speed", (_, spot) => `${Math.round(spot.kmh)} km/h`),
      each("Time so far", (_, spot) => duration(spot.seconds)),
    ];
  return [
    each("Lowest", (points) => `${Math.round(rangeOf(points, 2)[0])} m`),
    each("Highest", (points) => `${Math.round(rangeOf(points, 2)[1])} m`),
    each("Average speed", (points) => `${((points.at(-1)![3]! / points.at(-1)![4]!) * 3.6).toFixed(1)} km/h`),
    each("Top speed", (points) => `${Math.round(rangeOf(points, 5)[1])} km/h`),
  ];
}
