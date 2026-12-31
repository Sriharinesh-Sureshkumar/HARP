// Draws the moving trucks as dots on the flat map, on one canvas above it.

import type L from "leaflet";

import { closedOff, diggingAt, DUST_S, isClosed, shovelBroken, stateAt, type FleetShow } from "./playback";
import { dumpDozerAt, draglineAt, GRADER_KMH, patrolAt, WATER_KMH } from "./sites";

const DOT_PX = 6.5; // radius
const TRUCK_M = 5.4; // half a truck's length: zoomed in, a dot is as big as its truck
const CLICK_PX = 14;

export function addTruckDots(map: L.Map, show: () => FleetShow): { draw: () => void; remove: () => void } {
  const box = map.getContainer();
  const canvas = document.createElement("canvas");
  canvas.className = "truck-dots";
  box.append(canvas);
  const pen = canvas.getContext("2d")!;
  let spots: [number, number][] = [];
  let hidden = false;
  let moving = false;

  const draw = () => {
    const { playback, clock, names, colours, picked, showNames, sites } = show();
    const [wide, high, sharp] = [box.clientWidth, box.clientHeight, window.devicePixelRatio || 1];
    if (canvas.width !== Math.round(wide * sharp) || canvas.height !== Math.round(high * sharp)) {
      canvas.width = Math.round(wide * sharp);
      canvas.height = Math.round(high * sharp);
    }
    const states = playback.trucks.map((truck) => stateAt(truck, clock.time, playback.timing));
    const followed = states[picked];
    if (followed && !hidden && !moving) {
      const at = map.latLngToContainerPoint([followed.y, followed.x]);
      const step: [number, number] = [Math.round(at.x - wide / 2), Math.round(at.y - high / 2)];
      moving = true; // moving the map asks for another drawing, which must not move it again
      if (step[0] || step[1]) map.panBy(step, { animate: false });
      moving = false;
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, wide, high);
    if (hidden) return;
    const radius = Math.max(DOT_PX, TRUCK_M * 2 ** map.getZoom());
    spots = states.map((s) => {
      const at = map.latLngToContainerPoint([s.y, s.x]);
      return [at.x, at.y];
    });
    pen.font = "600 12px Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
    pen.textAlign = "center";
    const { blast } = playback;
    if (blast && clock.time < blast.opens) {
      // The ground that is closed, or will be.
      const at = map.latLngToContainerPoint([blast.y, blast.x]);
      const far = 2 ** map.getZoom();
      const [shut, since] = [clock.time > blast.closes, clock.time - blast.at];
      pen.beginPath();
      pen.arc(at.x, at.y, blast.clear * far, 0, 2 * Math.PI);
      pen.fillStyle = shut ? "rgb(200 55 45 / 0.2)" : "rgb(200 55 45 / 0.05)";
      pen.fill();
      pen.lineWidth = 2.5;
      pen.strokeStyle = "#a8322a";
      pen.setLineDash(shut ? [] : [8, 7]);
      pen.stroke();
      pen.setLineDash([]);
      const dust = since >= 0 && since < DUST_S;
      pen.beginPath();
      pen.arc(at.x, at.y, dust ? Math.max(12, 45 * far) * (1 - Math.exp(-since / 12)) + 4 : 6, 0, 2 * Math.PI);
      pen.fillStyle = dust ? `rgb(150 128 98 / ${0.85 * (1 - since / DUST_S)})` : "#a8322a";
      pen.fill();
    }
    for (const fall of playback.rockfalls.filter((one) => isClosed(one, clock.time))) {
      pen.beginPath();
      for (const [x, y] of fall.line) {
        const at = map.latLngToContainerPoint([y!, x!]);
        pen.lineTo(at.x, at.y);
      }
      pen.lineWidth = 7;
      pen.strokeStyle = "#a8322a";
      pen.stroke();
      const at = map.latLngToContainerPoint([fall.y, fall.x]);
      // A pile of three stones.
      for (const [dx, dy, r] of [[-6, 3, 6], [6, 3, 6], [0, -5, 7]] as const) {
        pen.beginPath();
        pen.arc(at.x + dx, at.y + dy, r, 0, 2 * Math.PI);
        pen.fillStyle = "#7b6d5a";
        pen.fill();
        pen.lineWidth = 2;
        pen.strokeStyle = "#fff";
        pen.stroke();
      }
    }
    const works = (site: { x: number; y: number }) => !closedOff(blast, site.x, site.y, clock.time);
    if (sites) {
      // Working machines: small squares. A shovel has a line for its arm.
      const square = (x: number, y: number, metres: number, arm?: [number, number], colour = "#f7bd16") => {
        const at = map.latLngToContainerPoint([y, x]);
        const r = Math.max(4, metres * 2 ** map.getZoom());
        if (arm) {
          const [east, north] = arm;
          const long = Math.max(13, 11 * 2 ** map.getZoom());
          pen.beginPath();
          pen.moveTo(at.x, at.y);
          pen.lineTo(at.x + east * long, at.y - north * long);
          pen.lineWidth = 3;
          pen.strokeStyle = "#1f2b33";
          pen.stroke();
        }
        pen.fillStyle = colour;
        pen.strokeStyle = "#1f2b33";
        pen.lineWidth = 2;
        pen.fillRect(at.x - r, at.y - r, 2 * r, 2 * r);
        pen.strokeRect(at.x - r, at.y - r, 2 * r, 2 * r);
      };
      const line = (points: [number, number][], colour: string, thick: number) => {
        pen.beginPath();
        for (const [x, y] of points) {
          const at = map.latLngToContainerPoint([y, x]);
          pen.lineTo(at.x, at.y);
        }
        pen.lineWidth = thick;
        pen.strokeStyle = colour;
        pen.stroke();
      };
      for (const site of sites.plants) {
        // The belt, or the road, to the tunnel's mouth.
        const path: [number, number][] = [[site.x, site.y], [site.x + site.east * site.belt, site.y + site.north * site.belt]];
        if (site.mill) {
          path.push([site.mill.x, site.mill.y]);
          if (site.tunnel) path.push([site.tunnel.x, site.tunnel.y]);
        }
        if (site.tunnel) path.push([site.tunnel.x + site.tunnel.east * site.tunnel.far, site.tunnel.y + site.tunnel.north * site.tunnel.far]);
        line(path, "#1f2b33", 4);
        line(path, "#ffffff", 1.5);
        square(...path.at(-1)!, 5);
        if (site.mill) square(site.mill.x, site.mill.y, 14);
        square(site.x + site.east * 20, site.y + site.north * 20, 5);
      }
      for (const site of sites.draglines) {
        const angle = Math.atan2(site.north, site.east) - (Math.PI / 2) * draglineAt(clock.time).swing;
        const arm: [number, number][] = [[site.x, site.y], [site.x + 40 * Math.cos(angle), site.y + 40 * Math.sin(angle)]];
        line(arm, "#1f2b33", 3);
        square(site.x, site.y, 6);
      }
      for (const site of sites.shovels) {
        const stop = playback.stops.get(site.place);
        const swing = stop ? diggingAt(stop, clock.time, playback.timing).swing : 0;
        const [from, to] = [site.pile, site.truck].map(([x, y]) => Math.atan2(y - site.y, x - site.x)) as [number, number];
        const angle = from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * swing;
        square(site.x, site.y, 3.5, [Math.cos(angle), Math.sin(angle)], shovelBroken(playback, site.place, clock.time) ? "#a8322a" : undefined);
      }
      for (const site of sites.drills.filter(works)) square(site.x, site.y, 3);
      for (const site of sites.dozers.filter(works)) {
        const { along } = dumpDozerAt(clock.time, site.radius);
        square(site.x + site.east * along, site.y + site.north * along, 2.5);
      }
      for (const [truck, kmh] of [[playback.trucks[0], WATER_KMH], [playback.trucks.at(-1), GRADER_KMH]] as const) {
        const at = truck && patrolAt(truck.loaded, truck.empty, clock.time, kmh);
        if (at && works(at)) square(at.x, at.y, 3);
      }
    }
    const order = states.map((_, i) => i).filter((i) => i !== picked);
    if (followed) order.push(picked); // on top
    for (const i of order) {
      const [x, y] = spots[i]!;
      const r = i === picked ? radius * 1.4 : radius;
      if (x < -50 || y < -50 || x > wide + 50 || y > high + 50) continue;
      pen.beginPath();
      pen.arc(x, y, r, 0, 2 * Math.PI);
      pen.fillStyle = colours[i]!;
      pen.fill();
      pen.lineWidth = 1.8;
      pen.strokeStyle = "#1f2b33";
      pen.stroke();
      if (states[i]!.fill < 0.5) {
        pen.beginPath();
        pen.arc(x, y, r * 0.42, 0, 2 * Math.PI);
        pen.fillStyle = "#ffffff";
        pen.fill();
      }
      if (states[i]!.doing === "broken down") {
        // A red cross, so that it does not depend on the colour alone.
        const arm = r * 0.75;
        for (const [ink, thick] of [["#ffffff", 5.5], ["#a8322a", 3]] as const) {
          pen.beginPath();
          pen.moveTo(x - arm, y - arm);
          pen.lineTo(x + arm, y + arm);
          pen.moveTo(x + arm, y - arm);
          pen.lineTo(x - arm, y + arm);
          pen.lineWidth = thick;
          pen.strokeStyle = ink;
          pen.stroke();
        }
      }
      if (showNames || i === picked) {
        pen.lineWidth = 4;
        pen.strokeStyle = "rgb(246 248 247 / 0.95)";
        pen.strokeText(names[i]!, x, y - r - 5);
        pen.fillStyle = "#1f2b33";
        pen.fillText(names[i]!, x, y - r - 5);
      }
    }
  };

  // Clicks on a truck are taken before the map sees them. Buttons on the map still work.
  let from = [0, 0];
  const down = (event: PointerEvent) => { from = [event.clientX, event.clientY]; };
  const click = (event: MouseEvent) => {
    if (show().choosingRoad) return;
    if ((event.target as Element).closest(".leaflet-control") || Math.hypot(event.clientX - from[0]!, event.clientY - from[1]!) > 5) return;
    const frame = box.getBoundingClientRect();
    const [x, y] = [event.clientX - frame.left, event.clientY - frame.top];
    let best = -1;
    let least = CLICK_PX;
    spots.forEach(([a, b], i) => {
      const gap = Math.hypot(a - x, b - y);
      if (gap <= least) [best, least] = [i, gap];
    });
    if (best < 0) return;
    event.stopPropagation();
    show().onPick(best);
  };
  box.addEventListener("pointerdown", down, true);
  box.addEventListener("click", click, true);
  // While Leaflet stretches the picture to zoom, dots would be in the wrong place.
  const zoomStart = () => {
    hidden = true;
    draw();
  };
  const zoomEnd = () => {
    hidden = false;
    draw();
  };
  const moved = () => { if (!moving) draw(); };
  const dragged = () => show().onPick(-1); // moving the map by hand stops following
  map.on("zoomstart", zoomStart).on("zoomend", zoomEnd).on("move resize", moved).on("dragstart", dragged);
  const stop = show().clock.listen(draw);
  draw();
  return {
    draw,
    remove: () => {
      stop();
      map.off("zoomstart", zoomStart).off("zoomend", zoomEnd).off("move resize", moved).off("dragstart", dragged);
      box.removeEventListener("pointerdown", down, true);
      box.removeEventListener("click", click, true);
      canvas.remove();
    },
  };
}
