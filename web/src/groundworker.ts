// Runs beside the page, so that the page never freezes while the ground is prepared.

import { earthPicture, groundTile, shapeGround, unpack, type Detail, type Ground, type GroundRoad, type Light, type Tile } from "./ground";
import facts from "./ground/ground.json";
import fine from "./ground/heights_5m.bin?url";
import middle from "./ground/heights_10m.bin?url";
import coarse from "./ground/heights_20m.bin?url";

const FILES: Record<Detail, string> = { 5: fine, 10: middle, 20: coarse };

export interface GroundJob {
  detail: Detail;
  roads: GroundRoad[];
  centre: { x: number; y: number; height: number };
  flat: [number, number, number]; // colours for level and steep ground
  steep: [number, number, number];
  light: Light;
}

export interface MadeGround {
  ground: Ground; // after shaping
  cells: number; // across one tile
  tiles: Tile[];
  earth: Uint8Array; // the ground in earth colours, one dot per height
}

async function make({ detail, roads, centre, flat, steep, light }: GroundJob): Promise<MadeGround> {
  const reply = await fetch(FILES[detail]);
  if (!reply.ok || !reply.body) throw new Error("The ground file could not be downloaded.");
  const unzipped = new Response(reply.body.pipeThrough(new DecompressionStream("gzip")));
  const bytes = new Uint8Array(await unzipped.arrayBuffer());
  const cells = facts.tile_m / detail;
  const [columns, rows] = [facts.across * cells + 1, facts.down * cells + 1];
  const real: Ground = { west: facts.west, north: facts.north, cell: detail, columns, rows, heights: unpack(bytes, columns, rows, facts.lowest_m, facts.step_m) };
  const ground = { ...real, heights: shapeGround(real, roads) };
  const tiles: Tile[] = [];
  for (let row = 0; row < facts.down; row++)
    for (let column = 0; column < facts.across; column++) tiles.push(groundTile(ground, cells, column, row, centre));
  return { ground, cells, tiles, earth: earthPicture(ground, flat, steep, light) };
}

self.onmessage = (event: MessageEvent<GroundJob>) => {
  make(event.data).then(
    (made) => {
      const parts = made.tiles.flatMap((t) => [t.at.buffer, t.uv.buffer]);
      // Hands the memory over instead of copying it.
      (self as unknown as Worker).postMessage(made, [made.ground.heights.buffer, made.earth.buffer, ...parts] as Transferable[]);
    },
    (error: unknown) => (self as unknown as Worker).postMessage({ problem: String(error) }),
  );
};
