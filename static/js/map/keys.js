// The names the spatial grids and the lane lists are filed under ("12,-3" for a cell, "w123:0" for a lane), each
// made once. Traffic looks things up by them thousands of times a step, and joining the parts of a name and hashing
// it anew each time took several times as long as finding what is under it.

const MOST = 1 << 16; // names kept of each kind, before starting again
let cells = new Map(), // column -> row -> name
  cellCount = 0,
  lastColumn = null, // the column asked for last, whose rows are usually asked for one after another
  lastRows = null;

// `${i},${j}`, for whole numbers i and j.
export function cellKey(i, j) {
  if (i !== lastColumn || !lastRows) {
    lastRows = cells.get(i);
    if (!lastRows) cells.set(i, (lastRows = new Map()));
    lastColumn = i;
  }
  let name = lastRows.get(j);
  if (name === undefined) {
    if (cellCount++ >= MOST) {
      cells = new Map([[i, (lastRows = new Map())]]);
      cellCount = 1;
    }
    lastRows.set(j, (name = `${i},${j}`));
  }
  return name;
}

let lanes = new Map(), // edge -> names, by lane
  laneCount = 0;

// `${edge}:${lane}`, for an edge's id and a lane's index.
export function laneKey(edge, lane) {
  if (!(lane >= 0 && lane < 32) || typeof edge !== "string" || !Number.isInteger(lane)) return `${edge}:${lane}`;
  let names = lanes.get(edge);
  if (!names) {
    if (laneCount++ >= MOST) {
      lanes = new Map();
      laneCount = 1;
    }
    lanes.set(edge, (names = []));
  }
  while (names.length <= lane) names.push(`${edge}:${names.length}`);
  return names[lane];
}
