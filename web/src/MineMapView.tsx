import L from "leaflet";
import { useEffect, useRef } from "react";

import type { Corner, MineMap, Place, Plan, Point } from "./api";
import { bearing, heightsOf, shapeOf } from "./curve";
import { afterClick, aim, designOf, dragCorner, NORMAL_RADIUS_M, slopeInto, withPoint, type Editing } from "./edit";
import type { FleetShow } from "./playback";
import { addTruckDots } from "./trucks2d";
import { markColour, type Mark } from "./profile";
import { distance, heightColour, heightRange, placeName } from "./format";

interface Props {
  mine: MineMap;
  own: boolean; // the user's map, not Bingham Canyon
  editing: Editing | null;
  onEditing: (editing: Editing) => void;
  onCorners: (road: string, corners: Corner[]) => void;
  onMoveJunction: (junction: string, x: number, y: number) => void;
  plan: Plan | null;
  marks: Mark[]; // spots to mark on the routes
  fleet: FleetShow | null;
  closed: string[];
  start: string;
  end: string;
  selectedRoad: string | null;
  onRoad: (id: string) => void;
  onPlace: (id: string) => void;
  onSpot: ((x: number, y: number) => void) | null; // the next click only says where something is
}

// Leaflet drops points to draw faster. A small number keeps curves smooth.
L.Polyline.mergeOptions({ smoothFactor: 0.2 });

// Leaflet wants (up, right). The mine map stores (x east, y north).
const SNAP_PX = 14; // a click this close to a road or junction joins it

const spots = (points: Point[]): L.LatLngTuple[] => points.map((p) => [p[1]!, p[0]!]);

export function MineMapView({ mine, own, editing, onEditing, onCorners, onMoveJunction, plan, marks, fleet, closed, start, end, selectedRoad, onRoad, onPlace, onSpot }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  // Leaflet keeps the first click handlers it is given, so they read the newest ones from here.
  const clicks = useRef({ onRoad, onPlace, onCorners, onMoveJunction });
  clicks.current = { onRoad, onPlace, onCorners, onMoveJunction };

  useEffect(() => {
    // CRS.Simple is Leaflet's flat mode: one unit is one metre of the mine, not a degree.
    const made = L.map(box.current!, { crs: L.CRS.Simple, minZoom: -9, maxZoom: 3, zoomSnap: 0.25, zoomControl: false });
    L.control.zoom({ position: "topright" }).addTo(made);
    L.control.scale({ imperial: false, position: "bottomright" }).addTo(made);
    made.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    // Routes sit above roads, and clicks pass through them to the road below.
    made.createPane("routes").style.zIndex = "450";
    made.getPane("routes")!.style.pointerEvents = "none";
    map.current = made;
    const resize = new ResizeObserver(() => made.invalidateSize());
    resize.observe(box.current!);
    return () => {
      resize.disconnect();
      made.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (own) return; // that map's own credit is shown in the panel
    const credit =
      'Roads &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Heights: USGS 3DEP';
    const control = map.current!.attributionControl.addAttribution(credit);
    return () => void control.removeAttribution(credit);
  }, [own]);

  // Show the whole mine once. Later edits must not move the view.
  useEffect(() => {
    const open = mine.roads.filter((road) => !road.blocked);
    const all = (open.length ? open : mine.roads).flatMap((road) => spots(road.points));
    const view = all.length ? L.latLngBounds(all) : L.latLngBounds([[-500, -500], [500, 500]]); // a new map: 1 km
    map.current!.fitBounds(view, { padding: [30, 30] });
  }, []);

  const active = editing !== null;

  useEffect(() => {
    const group = L.layerGroup().addTo(map.current!);
    const heights = heightRange(mine.roads);
    const shut = new Set(closed);
    for (const road of mine.roads) {
      const line = spots(road.points);
      const picked = road.id === selectedRoad;
      if (picked) L.polyline(line, { color: "#ffffff", weight: 20, opacity: 1, interactive: false }).addTo(group);
      if (road.blocked) L.polyline(line, { color: "#9aa8ac", weight: 1.5, dashArray: "2 5", interactive: false }).addTo(group);
      else if (shut.has(road.id)) L.polyline(line, { color: "#a8322a", weight: 5, dashArray: "3 9", interactive: false }).addTo(group);
      else L.polyline(line, { color: heightColour(road.points, heights), weight: 3.5, interactive: false }).addTo(group);
      if (road.one_way && !road.blocked) oneWayArrow(road.points).addTo(group);
      if (active) continue; // while editing, the map itself handles every click
      // A wide invisible line makes a thin road easy to click or tap.
      L.polyline(line, { color: "#000", opacity: 0, weight: 18 })
        .on("click", () => clicks.current.onRoad(road.id))
        .addTo(group);
    }
    return () => void group.remove();
  }, [mine, closed, selectedRoad, active]);

  useEffect(() => {
    if (!plan) return;
    const group = L.layerGroup().addTo(map.current!);
    const draw = (points: Point[], color: string, weight: number) =>
      L.polyline(spots(points), { color, weight, pane: "routes", interactive: false, lineJoin: "round" }).addTo(group);
    // Widest first, so where both routes share a road the green shows on each side of the yellow.
    if (!plan.same_route) draw(plan.shortest.points, "#0f766e", 12);
    draw(plan.fastest.points, "#1f2b33", 7.5);
    draw(plan.fastest.points, "#f7bd16", 5);
    return () => void group.remove();
  }, [plan]);

  useEffect(() => {
    if (!marks.length) return;
    const group = L.layerGroup().addTo(map.current!);
    for (const { kind, x, y } of marks)
      L.circleMarker([y, x], { radius: 8, color: "#1f2b33", weight: 3, fillColor: markColour[kind], fillOpacity: 1, pane: "routes", interactive: false }).addTo(group);
    return () => void group.remove();
  }, [marks]);

  const show = useRef(fleet);
  show.current = fleet;
  const dots = useRef<ReturnType<typeof addTruckDots> | null>(null);

  // The fleet's routes. The first shovel's is the widest, so that a shared road shows every colour.
  useEffect(() => {
    if (!fleet) return;
    const group = L.layerGroup().addTo(map.current!);
    fleet.routes.forEach(({ lines, colour }, i) => {
      for (const line of lines)
        L.polyline(spots(line), { color: colour, weight: Math.max(3, 9 - 3 * i), opacity: 0.85, pane: "routes", interactive: false }).addTo(group);
    });
    return () => void group.remove();
  }, [fleet?.routes]);

  useEffect(() => {
    if (!fleet) return;
    const made = (dots.current = addTruckDots(map.current!, () => show.current!));
    return () => {
      made.remove();
      dots.current = null;
    };
  }, [fleet?.playback]);
  useEffect(() => dots.current?.draw(), [fleet]);

  useEffect(() => {
    const group = L.layerGroup().addTo(map.current!);
    for (const place of mine.places) {
      const at = mine.junctions[place.junction];
      if (!at) continue;
      const role = place.id === start ? "Start" : place.id === end ? "Finish" : null;
      L.marker([at.y, at.x], { icon: placeIcon(place, role), title: placeName(place.id), riseOnHover: true, interactive: !active })
        .on("click", () => clicks.current.onPlace(place.id))
        .addTo(group);
    }
    return () => void group.remove();
  }, [mine, start, end, active]);

  useEffect(() => {
    if (!editing) return;
    const made = map.current!;
    const group = L.layerGroup().addTo(made);
    const dot = (x: number, y: number, radius: number, color: string, fillColor: string) =>
      L.circleMarker([y, x], { radius, color, weight: 2, fillColor, fillOpacity: 1, interactive: false }).addTo(group);

    for (const [id, j] of Object.entries(mine.junctions)) {
      const picked = editing.picked !== null && "junction" in editing.picked && editing.picked.junction === id;
      dot(j.x, j.y, picked ? 9 : 4, "#1f2b33", picked ? "#f7bd16" : "#ffffff");
    }
    const { sketch } = editing;
    const lineOf = (corners: Corner[]) => shapeOf(corners).line.map((p): L.LatLngTuple => [p.y, p.x]);
    const line = L.polyline(lineOf(sketch), { color: "#1f2b33", weight: 5, interactive: false }).addTo(group);
    for (const s of sketch) dot(s.x, s.y, 5, "#1f2b33", s.on ? "#0f766e" : "#f7bd16");
    if (editing.placeSpot) dot(editing.placeSpot.x, editing.placeSpot.y, 9, "#1f2b33", "#f7bd16");

    // The numbers that follow the mouse.
    const label = L.tooltip({ permanent: true, direction: "right", offset: [16, 0], className: "measure" });
    const say = (at: L.LatLngExpression, words: string[]) => {
      const text = document.createElement("div");
      text.textContent = words.join("\n");
      label.setLatLng(at).setContent(text).addTo(made);
    };

    // Shows where the next click would land, and the road it would make.
    const ring = L.circleMarker([0, 0], { radius: 10, color: "#0f766e", weight: 3, fill: false, interactive: false });
    const aimAt = (at: L.LatLng) => aim(editing, mine, at.lng, at.lat, SNAP_PX / 2 ** made.getZoom()); // at zoom 0, a pixel is a metre
    const onMove = (event: L.LeafletMouseEvent) => {
      if (editing.sketchDone) return;
      const { spot } = aimAt(event.latlng);
      if (spot.on) ring.setLatLng([spot.y, spot.x]).addTo(group);
      else ring.remove();
      const last = sketch.at(-1);
      if (!last) return;
      const corners = withPoint(editing, spot);
      line.setLatLngs(lineOf(corners));
      say([spot.y, spot.x], measure(last, corners));
    };
    const onLeave = () => {
      label.remove();
      line.setLatLngs(lineOf(sketch));
    };
    const onClick = (event: L.LeafletMouseEvent) => {
      const { spot, reach } = aimAt(event.latlng);
      onEditing(afterClick(editing, spot, reach));
    };

    // Handles for reshaping the picked road.
    const { picked } = editing;
    const road = picked && "road" in picked ? mine.roads.find((r) => r.id === picked.road) : undefined;
    const handles = L.layerGroup().addTo(group);
    const handle = (x: number, y: number, kind: string, onDrag: (at: L.LatLng) => void, onEnd: (at: L.LatLng) => void) => {
      const icon = L.divIcon({ className: `handle ${kind}`, iconSize: [22, 22] });
      const marker = L.marker([y, x], { icon, draggable: true, keyboard: false, zIndexOffset: 1000 }).addTo(handles);
      marker.on("drag", () => onDrag(marker.getLatLng())).on("dragend", () => onEnd(marker.getLatLng()));
      return marker;
    };
    const drawHandles = () => {
      handles.clearLayers();
      if (picked && "junction" in picked) {
        const { junction } = picked;
        const j = mine.junctions[junction];
        if (j)
          handle(j.x, j.y, "handle-corner handle-picked", (at) => say(at, [`x ${at.lng.toFixed(1)}`, `y ${at.lat.toFixed(1)}`]),
            (at) => clicks.current.onMoveJunction(junction, at.lng, at.lat));
      }
      if (!road) return;
      const corners = designOf(road);
      L.polyline(corners.map((c): L.LatLngTuple => [c.y, c.x]), { color: "#1f2b33", weight: 1, dashArray: "3 4", interactive: false }).addTo(handles);
      const preview = L.polyline([], { color: "#f7bd16", weight: 5, interactive: false }).addTo(handles);
      const scale = 2 ** made.getZoom();
      const gap = (a: Corner, b: Corner) => Math.hypot(a.x - b.x, a.y - b.y) * scale; // in pixels

      // Surveyed roads have a point every few metres. Only those with room between them are shown.
      const end = corners.length - 1;
      const shown = [0];
      for (let i = 1; i < end; i++)
        if (editing.corner === i || (gap(corners[shown.at(-1)!]!, corners[i]!) >= 24 && gap(corners[i]!, corners[end]!) >= 24)) shown.push(i);
      shown.push(end);

      const drag = (index: number, reshape: (at: L.LatLng) => Corner[], before: number, after: number) => [
        (at: L.LatLng) => {
          const next = reshape(at);
          preview.setLatLngs(lineOf(next));
          const [a, c, b] = [next[before]!, next[index]!, next[after]!];
          say(at, [`${distance(Math.hypot(c.x - a.x, c.y - a.y))} before`, `${distance(Math.hypot(b.x - c.x, b.y - c.y))} after`,
            `${distance(shapeOf(next).metres)} in total`]);
        },
        (at: L.LatLng) => {
          onEditing({ ...editing, corner: index });
          clicks.current.onCorners(road.id, reshape(at));
        },
      ] as const;

      for (let i = 1; i <= end; i++) {
        const [a, b] = [corners[i - 1]!, corners[i]!];
        if (gap(a, b) <= 60) continue;
        const add = (at: L.LatLng) => [...corners.slice(0, i), { x: at.lng, y: at.lat, radius: NORMAL_RADIUS_M, height: null }, ...corners.slice(i)];
        handle((a.x + b.x) / 2, (a.y + b.y) / 2, "handle-add", ...drag(i, add, i - 1, i + 1));
      }
      shown.slice(1, -1).forEach((i, k) => {
        const [before, after] = [shown[k]!, shown[k + 2]!];
        const move = (at: L.LatLng) => dragCorner(corners, i, at.lng, at.lat, before, after);
        handle(corners[i]!.x, corners[i]!.y, editing.corner === i ? "handle-corner handle-picked" : "handle-corner", ...drag(i, move, before, after))
          .on("click", () => onEditing({ ...editing, corner: i }));
      });
    };
    drawHandles();

    made.on("mousemove", onMove).on("mouseout", onLeave).on("click", onClick).on("zoomend", drawHandles);
    made.doubleClickZoom.disable();
    made.getContainer().classList.add("map-editing");
    return () => {
      made.off("mousemove", onMove).off("mouseout", onLeave).off("click", onClick).off("zoomend", drawHandles);
      made.doubleClickZoom.enable();
      made.getContainer().classList.remove("map-editing");
      label.remove();
      group.remove();
    };
  }, [mine, editing, onEditing]);

  // Taken before roads, places and trucks see the click.
  const spotted = useRef(onSpot);
  spotted.current = onSpot;
  const picking = onSpot !== null;
  useEffect(() => {
    if (!picking) return;
    const [frame, made] = [box.current!, map.current!];
    let from = [0, 0];
    const down = (event: PointerEvent) => { from = [event.clientX, event.clientY]; };
    const click = (event: MouseEvent) => {
      if (!frame.contains(event.target as Node) || (event.target as Element).closest(".leaflet-control") || Math.hypot(event.clientX - from[0]!, event.clientY - from[1]!) > 5) return;
      event.stopPropagation();
      const at = made.mouseEventToLatLng(event);
      spotted.current?.(Math.round(at.lng), Math.round(at.lat));
    };
    const parent = frame.parentElement!; // above the trucks' own click handler
    parent.addEventListener("pointerdown", down, true);
    parent.addEventListener("click", click, true);
    frame.classList.add("map-editing");
    return () => {
      parent.removeEventListener("pointerdown", down, true);
      parent.removeEventListener("click", click, true);
      frame.classList.remove("map-editing");
    };
  }, [picking]);

  return <div ref={box} className="map" aria-label={`Map of ${mine.name}`} />;
}

/** The words beside the mouse while a road is drawn. */
function measure(last: Corner, corners: Corner[]): string[] {
  const next = corners.at(-1)!;
  const [dx, dy] = [next.x - last.x, next.y - last.y];
  const shape = shapeOf(corners);
  const words = [`${distance(Math.hypot(dx, dy))} at ${Math.round(bearing(dx, dy)) % 360}°`];
  if (corners.length > 2) words.push(`${distance(shape.metres)} in total`);
  const heights = heightsOf(corners, shape);
  const slope = slopeInto(corners, corners.length - 1);
  if (heights && slope !== null) words.push(`${heights.at(-1)!.toFixed(1)} m high, slope ${slope.toFixed(1)}%`);
  return words;
}

/** A small arrow halfway along a one-way road. */
function oneWayArrow(points: Point[]): L.Marker {
  const at = Math.floor((points.length - 1) / 2);
  const [a, b] = [points[at]!, points[at + 1]!];
  const arrow = document.createElement("div");
  arrow.className = "one-way";
  // On screen y grows downwards, so the angle is turned round.
  arrow.style.transform = `rotate(${(-Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) * 180) / Math.PI}deg)`;
  return L.marker([(a[1]! + b[1]!) / 2, (a[0]! + b[0]!) / 2], {
    icon: L.divIcon({ html: arrow, className: "one-way-anchor", iconSize: [12, 12] }), interactive: false, keyboard: false,
  });
}

/** An empty tag beside a place name, which the player fills with the number of trucks waiting. */
export function waitingCount(place: string): HTMLElement {
  const tag = document.createElement("em");
  tag.dataset.waiting = place;
  return tag;
}

function placeIcon(place: Place, role: string | null): L.DivIcon {
  const box = document.createElement("div");
  box.className = `place${role ? " place-used" : ""}`;
  const label = document.createElement("span");
  // textContent, never HTML: names may one day come from a user's own map.
  label.textContent = role ? `${role}: ${placeName(place.id)}` : placeName(place.id);
  box.append(label, waitingCount(place.id));
  return L.divIcon({ html: box, className: "place-anchor", iconSize: [0, 0] });
}
