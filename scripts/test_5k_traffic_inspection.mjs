import assert, { assertFields } from "./safe_assert.mjs";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";

function fixture() {
  const control = { id: "stop", type: "stop", s_line: 55 };
  const map = {
    edges: new Map([
      ["a", { from: "source", to: "corner", lanes: 2, limit: 12, control }],
      ["b", { from: "corner", to: "destination", lanes: 2, limit: 10 }],
    ]),
    nodes: new Map([["corner", { x: 60, y: 0 }]]),
    lane: () => ({
      pts: [
        [0, 0],
        [60, 0],
      ],
    }),
  };
  const fleet = Object.create(NpcFleet.prototype);
  const actor = new Vehicle(20, 0, 0, 5);
  const rng = () => assert.fail("inspection must not draw random numbers");
  const queue = {
    vehicle: actor,
    junction: "corner",
    edge: "a",
    heading: 0,
    arrived: 7,
    lastB: 0.5,
    turn: "right",
    tick: 10,
    going: true,
    since: 8,
  };
  const slot = { reserved: { owner: actor, sFrom: 30, sTo: 35 } };
  Object.assign(fleet, {
    map,
    vehicles: [actor],
    target: 1,
    pulled: 0,
    nextPull: 1,
    nextPark: 2,
    emergency: { next: -1 },
    buses: { next: 14, target: 0 },
    streetcars: { next: 15, target: 0 },
    schoolBuses: { next: 16, target: 0 },
    trains: { next: 17, target: 0 },
    plows: { nextPlow: 18, plowTarget: 0 },
  });
  fleet.world = {
    map,
    npcs: fleet.vehicles,
    ego: new Vehicle(),
    t: 10.25,
    tick: 10,
    allWay: { entries: new Map([[actor, queue]]) },
    parked: { slots: [slot] },
  };
  const path = new NpcPath(map, rng, { world: fleet.world });
  Object.assign(path, {
    pts: [
      [0, 0],
      [60, 0],
      [120, 0],
    ],
    cum: [0, 60, 120],
    length: 120,
    s: 20,
    edges: [
      { id: "a", lane: 0, to: "corner", limit: 12, sStart: 0, sEnd: 60, control: { ...control } },
      { id: "b", lane: 0, to: "destination", limit: 10, sStart: 60, sEnd: 120, control: null },
    ],
  });
  Object.assign(actor, {
    id: "car_1",
    spec: { ...actor.spec },
    path,
    v0: 12,
    driver: { aMax: 1.5, b: 2, T: 1.2, s0: 2, react: 0.5, lcRate: 1 },
    lead: { gap: -0.5, v: -2 },
    stopMem: Object.assign(new StopMemory(), { state: "completed", controlId: "stop", stoppedFor: 0.7, stops: 1 }),
  });
  return { fleet, actor, queue, slot };
}

function laneChange({ actor }, overrides) {
  actor.lc = { dir: 1, to: 1, edge: "a", width: 3.5, t: 0, T: 3.5, ...overrides };
}
function pull({ actor }, overrides) {
  actor.pull = { lat: 3, T: 3.5, t: 0, wait: 1, ...overrides };
}
function backoff({ actor }, overrides) {
  actor.backoff = { left: 5, t: 1, ...overrides };
}
function parking({ actor, slot }, overrides) {
  actor.parking = { slot, start: 20, end: 34, lat: 3, t: 1, ...overrides };
}

// Each case corrupts a fresh fixture and names the diagnostic the inspector must return.
function fieldCases(select, cases, field, expected) {
  return Object.entries(cases).map(([code, patch]) => [
    code,
    (state) => Object.assign(select(state), patch),
    field,
    expected,
  ]);
}

const fixtures = [
  // Fleet
  ...fieldCases(({ fleet }) => fleet.world, {
    fleet_world_link: { npcs: [] },
    fleet_clock: { t: NaN },
    fleet_tick: { tick: 1.3 },
  }),
  ["fleet_map_link", ({ fleet }) => Object.assign(fleet.world, { map: { ...fleet.map } })],
  ["fleet_ego_member", ({ fleet }) => fleet.vehicles.push(fleet.world.ego)],
  ["fleet_duplicate_object", ({ fleet, actor }) => fleet.vehicles.push(actor)],
  ["fleet_duplicate_id", ({ fleet, actor }) => fleet.vehicles.push({ ...actor })],

  ...fieldCases(({ fleet }) => fleet, {
    fleet_car_target: { target: -1 },
    fleet_pull_sequence: { pulled: 0.5 },
    fleet_pull_timer: { nextPull: Infinity },
    fleet_park_timer: { nextPark: NaN },
  }),

  ["fleet_emergency_timer", ({ fleet }) => Object.assign(fleet.emergency, { next: NaN })],
  ...fieldCases(({ fleet }) => fleet.buses, {
    fleet_bus_timer: { next: NaN },
    fleet_bus_target: { target: -1 },
  }),
  ...fieldCases(({ fleet }) => fleet.streetcars, {
    fleet_tram_timer: { next: Infinity },
    fleet_tram_target: { target: 0.5 },
  }),
  ...fieldCases(({ fleet }) => fleet.schoolBuses, {
    fleet_school_timer: { next: -1 },
    fleet_school_target: { target: NaN },
  }),
  ...fieldCases(({ fleet }) => fleet.trains, {
    fleet_train_timer: { next: Infinity },
    fleet_train_target: { target: Infinity },
  }),
  ...fieldCases(({ fleet }) => fleet.plows, {
    fleet_plow_timer: { nextPlow: NaN },
    fleet_plow_target: { plowTarget: -1 },
  }),

  // Actor
  ["actor_identity", ({ actor }) => delete actor.id],
  ...fieldCases(({ actor }) => actor, {
    actor_position: { y: NaN },
    actor_heading: { psi: Infinity },
    actor_speed: { v: NaN },
    actor_lateral_speed: { vy: NaN },
    actor_yaw_rate: { r: Infinity },
    actor_steering: { delta: Infinity },
    actor_pedal: { a: NaN },
    actor_signal: { signal: "forward" },
    actor_cap: { v0: NaN },
    actor_frozen: { frozen: Infinity },
    actor_waiting: { waiting: -1 },
    actor_ready: { ready: NaN },
    actor_standoff: { standoff: NaN },
    actor_hold: { holdFor: Infinity },
    actor_park_wait: { parkWait: NaN },
    actor_parked: { parked: true },
    actor_parking_conflict: { parking: {}, pull: {} },
    actor_lane_change_conflict: { parking: {}, lc: {} },
    lane_change_cooldown: { lcCooldown: NaN },
  }),

  ["actor_spec", ({ actor }) => delete actor.spec],
  ...fieldCases(({ actor }) => actor.spec, {
    actor_length: { length: 0 },
    actor_width: { width: -1 },
    actor_overhang: { rearOverhang: 6 },
    actor_wheelbase: { wheelbase: 0 },
    actor_brake: { maxBrake: 0 },
  }),

  ["actor_path", ({ actor }) => delete actor.path],

  // Driver
  ...fieldCases(({ actor }) => actor.driver, {
    driver_positive_accel: { aMax: 0 },
    driver_comfort_brake: { b: 0 },
    driver_headway: { T: -1 },
    driver_standstill_gap: { s0: -1 },
    driver_reaction: { react: Infinity },
    driver_lane_change_rate: { lcRate: NaN },
  }),

  // Path
  ["path_map", ({ fleet, actor }) => Object.assign(actor.path, { map: { ...fleet.map } })],
  ...fieldCases(({ actor }) => actor.path, {
    path_points: { pts: [[0, 0]] },
    path_length: { length: -1 },
    path_length_table: { length: 130 },
    path_progress: { s: NaN },
    path_progress_range: { s: 130 },
    path_edges: { edges: [] },
    path_constraints_world: { constraintsWorld: {} },
    path_random: { random: null },
  }),
  ["path_cumulative_size", ({ actor }) => actor.path.cum.pop()],
  [
    "path_cumulative_origin",
    ({ actor }) => {
      actor.path.cum[0] = 1;
    },
  ],

  // Point
  [
    "path_point_shape",
    ({ actor }) => {
      actor.path.pts[1] = [60];
    },
    "vertex_index",
    1,
  ],
  [
    "path_point_coordinate",
    ({ actor }) => {
      actor.path.pts[1][0] = NaN;
    },
    "vertex_index",
    1,
  ],
  [
    "path_distance_sample",
    ({ actor }) => {
      actor.path.cum[1] = NaN;
    },
    "vertex_index",
    1,
  ],
  [
    "path_distance_order",
    ({ actor }) => {
      actor.path.cum[1] = -1;
    },
    "vertex_index",
    1,
  ],
  [
    "path_distance_geometry",
    ({ actor }) => {
      actor.path.cum[1] = 50;
    },
    "vertex_index",
    1,
  ],

  // Edge
  [
    "path_edge_record",
    ({ actor }) => {
      actor.path.edges[1] = null;
    },
    "edge_index",
    1,
  ],
  ...fieldCases(
    ({ actor }) => actor.path.edges[1],
    {
      path_edge_unmapped: { id: "missing" },
      path_edge_lane: { lane: 3 },
      path_edge_interval: { sEnd: -1 },
      path_edge_destination: { to: "wrong" },
      path_edge_limit: { limit: 0 },
      path_edge_limit_mapped: { limit: 99 },
      path_edge_control_presence: { control: { type: "stop", id: "stop", s_line: 20 } },
    },
    "edge_index",
    1,
  ),

  [
    "path_edge_lane_geometry",
    ({ fleet }) => Object.assign(fleet.map, { lane: (id) => (id === "a" ? {} : null) }),
    "edge_index",
    1,
  ],

  [
    "path_edge_order",
    ({ actor }) => {
      actor.path.edges[1].sStart += 2;
    },
    "edge_index",
    1,
  ],
  ["path_edge_connection", ({ fleet }) => Object.assign(fleet.map.edges.get("b"), { from: "other" }), "edge_index", 1],
  [
    "path_edge_end",
    ({ actor }) => {
      actor.path.edges[1].sEnd -= 5;
    },
    "edge_index",
    1,
  ],

  ...fieldCases(
    ({ actor }) => actor.path.edges[0].control,
    {
      path_edge_control_identity: { id: "wrong" },
      path_edge_control_type: { type: "go" },
      path_edge_control_point: { s_line: NaN },
    },
    "edge_index",
    0,
  ),

  [
    "path_edge_control_stale",
    ({ actor }) => {
      actor.path.edges[0].control.s_line += 1;
    },
    "edge_index",
    0,
  ],

  // Maneuver
  ["lane_change_direction", (s) => laneChange(s, { dir: 0 })],
  ["lane_change_lane", (s) => laneChange(s, { to: 8 })],
  ["lane_change_edge", (s) => laneChange(s, { edge: "missing" })],
  ["lane_change_adjacency", (s) => laneChange(s, { to: 0 })],
  ["lane_change_width", (s) => laneChange(s, { width: 0 })],
  ["lane_change_duration", (s) => laneChange(s, { T: 0 })],
  ["lane_change_elapsed", (s) => laneChange(s, { t: -1 })],

  ["pull_offset", (s) => pull(s, { lat: NaN })],
  ["pull_duration", (s) => pull(s, { T: 0 })],
  ["pull_elapsed", (s) => pull(s, { t: -1 })],
  ["pull_wait", (s) => pull(s, { wait: Infinity })],
  ["backoff_distance", (s) => backoff(s, { left: Infinity })],
  ["backoff_timer", (s) => backoff(s, { t: NaN })],
  ["parking_distance", (s) => parking(s, { end: 1 })],
  ["parking_side", (s) => parking(s, { lat: NaN })],
  ["parking_timer", (s) => parking(s, { t: -1 })],
  ["parking_slot", (s) => parking(s, { slot: {} })],
  [
    "parking_owner",
    (s) => {
      parking(s);
      s.slot.reserved.owner = {};
    },
  ],
  [
    "parking_occupant",
    (s) => {
      parking(s);
      s.slot.occupant = {};
    },
  ],

  // Queue
  ...fieldCases(
    ({ queue }) => queue,
    {
      stop_queue_key: { vehicle: {} },
      stop_queue_junction: { junction: "missing" },
      stop_queue_edge: { edge: "missing" },
      stop_queue_heading: { heading: Infinity },
      stop_queue_arrival: { arrived: 20 },
      stop_queue_progress: { lastB: NaN },
      stop_queue_turn: { turn: "unknown" },
      stop_queue_tick: { tick: 20 },
      stop_queue_departure: { since: -1 },
    },
    "queue",
    true,
  ),

  // Leader
  ...fieldCases(({ actor }) => actor.lead, {
    leader_gap: { gap: Infinity },
    leader_speed: { v: NaN },
  }),

  // Memory
  ...fieldCases(({ actor }) => actor.stopMem, {
    stop_memory_state: { state: "ready" },
    stop_memory_time: { stoppedFor: NaN },
    stop_memory_count: { stops: -1 },
    stop_memory_control: { controlId: null },
  }),
];

{
  const { fleet, actor, queue } = fixture();
  const snapshot = fleet.inspectTraffic();
  assert.equal(snapshot.issues.length, 0, JSON.stringify(snapshot.issues));
  assertFields(snapshot, { tick: 10, time_s: 10.25, vehicle_count: 1 });
  assert.equal(fleet.world.allWay.entries.get(actor) === queue, true);
  assert.equal(actor.stopMem.completed, true);

  Object.assign(actor, { path: undefined, stopMem: undefined, rail: { dir: 1, s: 20 } });
  assert.equal(fleet.inspectTraffic().issues.length, 0, "track-only vehicles need no road path or stop memory");
}

for (const missing of ["stopMem", "update", "reset"]) {
  const { fleet, actor } = fixture();
  if (missing === "stopMem") actor.stopMem = undefined;
  else actor.stopMem[missing] = undefined;
  const issue = fleet.inspectTraffic().issues.find((item) => item.code === "actor_stop_memory");
  assert.equal(issue?.vehicle_id, "car_1", `missing ${missing}`);
}

{
  const { fleet, actor, queue } = fixture();
  const second = { ...actor, id: "car_2", x: NaN };
  fleet.vehicles.push(null, second);
  fleet.world.allWay.entries.set(actor, null).set(second, { ...queue, vehicle: second, heading: Infinity });
  const issues = JSON.parse(JSON.stringify(fleet.inspectTraffic().issues));
  const issue = (code, id) => issues.find((item) => item.code === code && item.vehicle_id === id);
  assert.equal(issue("actor_record")?.vehicle_index, 1);
  assert.equal(issue("actor_position", "car_2")?.vehicle_index, 2);
  assert.equal(issue("stop_queue_record", "car_1")?.queue, true);
  assert.equal(issue("stop_queue_heading", "car_2")?.queue, true);
}

for (const maneuver of [laneChange, pull, backoff, parking]) {
  const state = fixture();
  maneuver(state);
  const { issues } = state.fleet.inspectTraffic();
  assert.equal(issues.length, 0, `${maneuver.name}: ${JSON.stringify(issues)}`);
}

for (const [code, damage, field, expected] of fixtures) {
  const state = fixture();
  damage(state);
  const issues = state.fleet.inspectTraffic().issues;
  const issue = issues.find((each) => each.code === code);
  assert.ok(Boolean(issue), `${code}: got ${issues.map((each) => each.code).join(", ")}`);
  if (field) assert.equal(issue[field], expected, code);
  if (!code.startsWith("fleet_") && code !== "actor_identity") assert.equal(issue.vehicle_id, "car_1", code);
  assert.equal(typeof JSON.stringify(issues), "string", code);
}
console.log(`${fixtures.length} traffic invariant fixtures passed`);
