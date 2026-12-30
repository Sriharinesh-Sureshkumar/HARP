import L from "leaflet";
import { useEffect, useRef } from "react";

import type { MineMap, Place, Plan, Point } from "./api";
import { heightColour, heightRange, placeName } from "./format";

interface Props {
  mine: MineMap;
  own: boolean; // the user's map, not Bingham Canyon
  plan: Plan | null;
  closed: string[];
  start: string;
  end: string;
  selectedRoad: string | null;
  onRoad: (id: string) => void;
  onPlace: (id: string) => void;
}

// Leaflet wants (up, right). The mine map stores (x east, y north).
const spots = (points: Point[]): L.LatLngTuple[] => points.map((p) => [p[1]!, p[0]!]);

export function MineMapView({ mine, own, plan, closed, start, end, selectedRoad, onRoad, onPlace }: Props) {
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

  // Show the whole mine once, when it arrives.
  useEffect(() => {
    const open = mine.roads.filter((road) => !road.blocked);
    const all = (open.length ? open : mine.roads).flatMap((road) => spots(road.points));
    map.current!.fitBounds(L.latLngBounds(all), { padding: [30, 30] });
  }, [mine]);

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
      // A wide invisible line makes a thin road easy to click or tap.
      L.polyline(line, { color: "#000", opacity: 0, weight: 18 })
        .on("click", () => clicks.current.onRoad(road.id))
        .addTo(group);
    }
    return () => void group.remove();
  }, [mine, closed, selectedRoad]);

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
      L.marker([at.y, at.x], { icon: placeIcon(place, role), title: placeName(place.id), riseOnHover: true })
        .on("click", () => clicks.current.onPlace(place.id))
        .addTo(group);
    }
    return () => void group.remove();
  }, [mine, start, end]);

  return <div ref={box} className="map" aria-label={`Map of ${mine.name}`} />;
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
