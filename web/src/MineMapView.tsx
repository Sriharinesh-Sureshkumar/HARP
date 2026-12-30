import L from "leaflet";
import { useEffect, useRef } from "react";

import type { MineMap, Place, Plan, Point } from "./api";
import { afterClick, snap, type Editing } from "./edit";
import { heightColour, heightRange, placeName } from "./format";

interface Props {
  mine: MineMap;
  own: boolean; // the user's map, not Bingham Canyon
  editing: Editing | null;
  onEditing: (editing: Editing) => void;
  plan: Plan | null;
  closed: string[];
  start: string;
  end: string;
  selectedRoad: string | null;
  onRoad: (id: string) => void;
  onPlace: (id: string) => void;
}

// Leaflet wants (up, right). The mine map stores (x east, y north).
const SNAP_PX = 14; // a click this close to a road or junction joins it

const spots = (points: Point[]): L.LatLngTuple[] => points.map((p) => [p[1]!, p[0]!]);

export function MineMapView({ mine, own, editing, onEditing, plan, closed, start, end, selectedRoad, onRoad, onPlace }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  // Leaflet keeps the first click handlers it is given, so they read the newest ones from here.
  const clicks = useRef({ onRoad, onPlace });
  clicks.current = { onRoad, onPlace };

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
    L.polyline(sketch.map((s): L.LatLngTuple => [s.y, s.x]), { color: "#1f2b33", weight: 5, interactive: false }).addTo(group);
    for (const s of sketch) dot(s.x, s.y, 5, "#1f2b33", s.on ? "#0f766e" : "#f7bd16");
    if (editing.placeSpot) dot(editing.placeSpot.x, editing.placeSpot.y, 9, "#1f2b33", "#f7bd16");

    // Shows where the next click would land.
    const next = L.polyline([], { color: "#1f2b33", weight: 2, dashArray: "4 6", interactive: false }).addTo(group);
    const ring = L.circleMarker([0, 0], { radius: 10, color: "#0f766e", weight: 3, fill: false, interactive: false });
    const reach = () => SNAP_PX / 2 ** made.getZoom(); // at zoom 0, one pixel is one metre
    const spotAt = (at: L.LatLng) => snap(mine, at.lng, at.lat, reach());
    const onMove = (event: L.LeafletMouseEvent) => {
      const spot = spotAt(event.latlng);
      if (spot.on && !editing.sketchDone) ring.setLatLng([spot.y, spot.x]).addTo(group);
      else ring.remove();
      const last = sketch.at(-1);
      if (last && !editing.sketchDone) next.setLatLngs([[last.y, last.x], [spot.y, spot.x]]);
    };
    const onClick = (event: L.LeafletMouseEvent) => onEditing(afterClick(editing, spotAt(event.latlng), reach()));
    made.on("mousemove", onMove).on("click", onClick);
    made.doubleClickZoom.disable();
    made.getContainer().classList.add("map-editing");
    return () => {
      made.off("mousemove", onMove).off("click", onClick);
      made.doubleClickZoom.enable();
      made.getContainer().classList.remove("map-editing");
      group.remove();
    };
  }, [mine, editing, onEditing]);

  return <div ref={box} className="map" aria-label={`Map of ${mine.name}`} />;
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

function placeIcon(place: Place, role: string | null): L.DivIcon {
  const box = document.createElement("div");
  box.className = `place${role ? " place-used" : ""}`;
  const label = document.createElement("span");
  // textContent, never HTML: names may one day come from a user's own map.
  label.textContent = role ? `${role}: ${placeName(place.id)}` : placeName(place.id);
  box.append(label);
  return L.divIcon({ html: box, className: "place-anchor", iconSize: [0, 0] });
}
