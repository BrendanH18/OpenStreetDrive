// A moment of your own drive seen from above, drawn as SVG in the style of the challenge pictures
// (ui/challenge-art.js) from the real street: the map's asphalt and buildings, your way there, what came
// next and everyone around you (lab/key-moment.js). Your car always points right. Display only.
import {
  DAY,
  NIGHT,
  SNOW,
  STOP,
  WATCH,
  WHITE,
  YOU,
  at,
  bike,
  box,
  bus,
  car,
  circle,
  goose,
  person,
  rect,
  shape,
  stroke,
  words,
} from "./challenge-art.js";
import { SCENE_REACH_M } from "../lab/key-moment.js";

export const PICTURE_WIDTH = 640,
  PICTURE_HEIGHT = 360;
const CLOSE_PX_M = 10, // (a moment shows 64 m of street)
  ART_PX_M = 8, // (what a metre is in the challenge pictures' cars)
  WALK_M = 2.6,
  YOU_AT = [0.44, 0.52];

const n = (v) => Math.round(v * 10) / 10;
const line = (points, closed = false) =>
  points.length ? `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${closed ? "Z" : ""}` : "";

// Each point moved `offset` metres to the right of the way the line runs.
function beside(points, offset) {
  if (!offset) return points;
  return points.map(([x, y], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)],
      [bx, by] = points[Math.min(points.length - 1, i + 1)];
    const long = Math.hypot(bx - ax, by - ay) || 1;
    return [x + ((by - ay) / long) * offset, y - ((bx - ax) / long) * offset];
  });
}

// The streets and buildings within `reach` metres of a place. `toPx` puts a map point on the picture.
function streets(map, [cx, cy], reach, toPx, scale, look, { fine = true } = {}) {
  const inside = (points) =>
    points.some(([x, y], i) => {
      if (Math.abs(x - cx) < reach && Math.abs(y - cy) < reach) return true;
      if (!i) return false;
      // (a long straight edge can cross the picture with both its ends outside)
      const [ax, ay] = points[i - 1];
      const long = (x - ax) ** 2 + (y - ay) ** 2;
      const t = long ? Math.max(0, Math.min(1, ((cx - ax) * (x - ax) + (cy - ay) * (y - ay)) / long)) : 0;
      return Math.hypot(ax + t * (x - ax) - cx, ay + t * (y - ay) - cy) < reach;
    });
  const px = (points) => line(points.map(toPx));
  const parks = [],
    walks = [],
    roads = [],
    paint = [];
  for (const area of map.parks ?? [])
    if (area.closed && area.rings.some(inside))
      parks.push(
        shape(
          area.rings.map((ring) => line(ring.map(toPx), true)).join(""),
          area.kind === "water" ? "#28506e" : look.tree[0],
          'fill-rule="evenodd"',
        ),
      );
  const ends = new Map(); // (a junction is where edges stop short of each other: their ends are joined over it)
  for (const edge of map.edges.values()) {
    const [left, right] = edge.asphalt ?? [-edge.width / 2, edge.width / 2];
    for (const [node, end] of [
      [edge.from, edge.pts[0]],
      [edge.to, edge.pts.at(-1)],
    ])
      if (Math.abs(end[0] - cx) < reach * 1.5 && Math.abs(end[1] - cy) < reach * 1.5) {
        if (!ends.has(node)) ends.set(node, []);
        ends.get(node).push({ end, width: Math.min(edge.width, right - left) });
      }
    if (!inside(edge.pts)) continue;
    const middle = px(beside(edge.pts, (left + right) / 2));
    walks.push(stroke(middle, look.walk, n((right - left + 2 * WALK_M) * scale), 'stroke-linecap="butt"'));
    roads.push(stroke(middle, look.road, n((right - left) * scale), 'stroke-linecap="round"'));
    if (!fine) continue;
    if (!edge.oneway && edge.from < edge.to)
      paint.push(stroke(px(edge.pts), look.centre, 1.6, 'stroke-dasharray="14 10" stroke-linecap="butt"'));
    for (let i = 1; i < (edge.lane_offsets?.length ?? 0); i++)
      paint.push(
        stroke(
          px(beside(edge.pts, (edge.lane_offsets[i - 1] + edge.lane_offsets[i]) / 2)),
          look.paint,
          1.4,
          'stroke-dasharray="12 14" stroke-linecap="butt" opacity=".7"',
        ),
      );
  }
  for (const [id, list] of ends) {
    const node = map.nodes.get(id);
    if (!node || list.length < 2) continue;
    const hub = [node.x, node.y];
    for (const { end, width } of list) roads.push(stroke(px([end, hub]), look.road, n(width * scale)));
  }
  const houses = (map.pack?.buildings ?? [])
    .filter((b) => Math.abs(b.pts[0][0] - cx) < reach * 1.5 && Math.abs(b.pts[0][1] - cy) < reach * 1.5)
    .map((b, i) =>
      shape(
        line(b.pts.map(toPx), true),
        look.house[i % look.house.length],
        fine ? `stroke="${look.ridge}" stroke-width="1"` : "",
      ),
    );
  return [...parks, ...walks, ...houses, ...roads, ...paint].join("");
}

const lookOf = ({ weather, night }) => (weather === "snow" ? SNOW : night ? NIGHT : DAY);
const page = (body, look) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PICTURE_WIDTH} ${PICTURE_HEIGHT}" width="${PICTURE_WIDTH}" height="${PICTURE_HEIGHT}">${rect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT, look.ground)}${body}</svg>`;

const LONG = new Set(["bus", "school_bus", "streetcar", "train"]);
const TALL = new Set(["delivery_van", "snow_plow", "collection_truck", "fire_truck", "tow_truck", "ambulance"]);
function actor(other, x, y, turn, look, i) {
  const [long, wide] = other.half.map((half) => half * 2 * ART_PX_M);
  const scale = CLOSE_PX_M / ART_PX_M;
  const colour = other.about ? WATCH : other.parked ? look.car[3] : look.car[i % 3];
  let body;
  if (other.kind === "person") body = person(0, 0, 0, other.about ? WATCH : "#cdd8e2", 0.72);
  else if (other.kind === "bike") body = bike(0, 0, 0, other.about ? WATCH : "#cdd8e2");
  else if (other.kind === "goose") body = goose(-long / 4, 0, long / 12, 0);
  else if (LONG.has(other.kind) || TALL.has(other.kind))
    body =
      other.kind === "bus" || other.kind === "school_bus"
        ? at(0, 0, 0, bus(0, 0, 0, other.kind === "school_bus" ? "#f2b632" : "#d7dee6"), n((long / 74) * 100) / 100)
        : box(0, 0, 0, colour, long, wide, (a, b) =>
            rect(-a + 3, -b + 3, long * 0.55, wide - 6, "#000", 'rx="2" opacity=".12"'),
          );
  else body = car(0, 0, 0, colour, { long, wide });
  return at(x, y, turn, body, scale);
}

// The moment itself (lab/key-moment.js momentScene).
export function momentPicture(map, scene) {
  const { you } = scene;
  const look = lookOf(scene);
  const c = Math.cos(you.psi),
    s = Math.sin(you.psi);
  const [ox, oy] = [PICTURE_WIDTH * YOU_AT[0], PICTURE_HEIGHT * YOU_AT[1]];
  const toPx = ([x, y]) => {
    const dx = x - you.x,
      dy = y - you.y;
    return [ox + (dx * c + dy * s) * CLOSE_PX_M, oy - (dy * c - dx * s) * CLOSE_PX_M];
  };
  const turnOf = (psi) => (-(psi - you.psi) * 180) / Math.PI;
  const long = you.half[0] * 2 * ART_PX_M,
    wide = you.half[1] * 2 * ART_PX_M,
    scale = CLOSE_PX_M / ART_PX_M;
  const about = scene.others.find((other) => other.about);
  const ring = (fill, attrs) => {
    if (!about) return "";
    const [x, y] = toPx([about.x, about.y]);
    if (about.kind === "person" || about.kind === "bike")
      return circle(x, y, about.kind === "bike" ? 24 : 20, fill, attrs);
    const [a, b] = about.half.map((half) => half * CLOSE_PX_M + 11);
    return at(x, y, turnOf(about.psi), rect(-a, -b, 2 * a, 2 * b, fill, `rx="13" ${attrs}`));
  };
  // (where the two touched: the nearest point of the other's outline to the middle of the car)
  const touched = () => {
    const ca = Math.cos(about.psi),
      sa = Math.sin(about.psi),
      dx = you.x - about.x,
      dy = you.y - about.y;
    const [along, across] = [dx * ca + dy * sa, dy * ca - dx * sa].map((d, i) =>
      Math.max(-about.half[i], Math.min(about.half[i], d)),
    );
    return toPx([about.x + along * ca - across * sa, about.y + along * sa + across * ca]);
  };
  return page(
    [
      streets(map, [you.x, you.y], SCENE_REACH_M, toPx, CLOSE_PX_M, look),
      scene.before.length > 1
        ? stroke(line([...scene.before, [you.x, you.y]].map(toPx)), YOU, 7, 'opacity=".55" stroke-linecap="round"')
        : "",
      scene.after.length > 1
        ? stroke(line([[you.x, you.y], ...scene.after].map(toPx)), YOU, 5, 'stroke-dasharray="1 11" opacity=".9"')
        : "",
      scene.trail.length > 1
        ? stroke(line(scene.trail.map(toPx)), WATCH, 5, 'stroke-dasharray="1 10" opacity=".9"')
        : "",
      ring(WATCH, 'opacity=".16"'),
      scene.others
        .map((other, i) => {
          const [x, y] = toPx([other.x, other.y]);
          return actor(other, x, y, turnOf(other.psi), look, i);
        })
        .join(""),
      at(
        ox,
        oy,
        0,
        rect(-long / 2 - 5, -wide / 2 - 5, long + 10, wide + 10, YOU, 'rx="9" opacity=".22"') +
          car(0, 0, 0, YOU, { long, wide, braking: scene.braking }),
        scale,
      ),
      ring("none", `stroke="${WATCH}" stroke-width="3"`),
      scene.hit && about ? burst(...touched()) : "",
    ].join(""),
    look,
  );
}

const burst = (x, y) =>
  shape(
    `${Array.from({ length: 16 }, (_, i) => {
      const angle = (i * Math.PI) / 8,
        r = i % 2 ? 9 : 21;
      return `${i ? "L" : "M"}${n(x + r * Math.cos(angle))} ${n(y + r * Math.sin(angle))}`;
    }).join("")}Z`,
    STOP,
    `stroke="${WHITE}" stroke-width="2" stroke-linejoin="round"`,
  );

// Search outwards in steps of one badge diameter, keeping clustered numbers inside the picture.
function numberMark([cx, cy], number, placed) {
  const step = 24;
  for (let radius = 0; radius <= PICTURE_WIDTH; radius += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      const x = cx + dx;
      if (x < step / 2 || x > PICTURE_WIDTH - step / 2) continue;
      const dy = radius - Math.abs(dx);
      for (const y of [cy - dy, cy + dy]) {
        if (y < step / 2 || y > PICTURE_HEIGHT - step / 2) continue;
        if (placed.some(([a, b]) => Math.hypot(a - x, b - y) < step)) continue;
        placed.push([x, y]);
        return (
          circle(x, y, 11, WATCH, 'stroke="#0b1119" stroke-width="2"') +
          words(x, y + 4.5, 13, "#0b1119", String(number))
        );
      }
    }
  }
  return "";
}

// The last planned route, north up, with numbers for events the recording can locate.
export function routePicture(map, scene) {
  const look = lookOf(scene);
  const marks = scene.marks.slice(0, 12);
  const points = [...scene.route, scene.end, ...marks.map((mark) => mark.position)];
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const middle = [(west + east) / 2, (south + north) / 2];
  const scale = Math.min(
    (PICTURE_WIDTH - 110) / Math.max(60, east - west),
    (PICTURE_HEIGHT - 84) / Math.max(40, north - south),
  );
  const toPx = ([x, y]) => [PICTURE_WIDTH / 2 + (x - middle[0]) * scale, PICTURE_HEIGHT / 2 - (y - middle[1]) * scale];
  const way = line(scene.route.map(toPx));
  const [sx, sy] = toPx(scene.route[0]),
    [ex, ey] = toPx(scene.end);
  const placed = [];
  return page(
    [
      streets(map, middle, PICTURE_WIDTH / 2 / scale + 30, toPx, scale, look, { fine: false }),
      stroke(way, "#0b1119", 11, 'opacity=".45"'),
      stroke(way, YOU, 6),
      circle(sx, sy, 7, WHITE, `stroke="${YOU}" stroke-width="4"`),
      circle(ex, ey, 9, scene.arrived ? "#57d27f" : STOP, 'stroke="#0b1119" stroke-width="3"'),
      ...marks.map(({ position, number }) => numberMark(toPx(position), number, placed)),
    ].join(""),
    look,
  );
}

export const pictureUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg.replace(/\s+\/>/g, "/>"))}`;
