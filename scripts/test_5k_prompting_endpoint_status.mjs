import assert from "node:assert/strict";
import { checkDecisionEndpoints, registerDecisionAgents } from "../static/js/brain/decision.js";
import { checkedStatus } from "../static/js/brain/endpoints.js";
import { checkLlmEndpoints, registerLlmAgents } from "../static/js/brain/llm.js";
import { agentDefinition } from "../static/js/brain/registry.js";
globalThis.document = { querySelector: () => null };

const endpoint = (name, kind = "llm") => ({
  id: `${kind}:${name}`,
  name,
  label: `Model ${name}`,
  model: "stub",
  endpoint: "http://127.0.0.1:9/v1",
  usable: true,
  timeout_s: 2,
});
const a = endpoint("alpha");
const b = endpoint("beta");
const c = endpoint(a.name, "decision");

const probes = {
  "/api/llm/check": [{ name: a.name, status: "ready" }],
  "/api/decision/check": [{ name: c.name, status: "unreachable" }],
};
globalThis.fetch = async (url) => {
  assert.ok(Object.hasOwn(probes, url), `Unexpected probe ${url}`);
  return { ok: true, json: async () => ({ endpoints: probes[url] }) };
};

assert.equal(registerLlmAgents({ endpoints: [a] }).join(), a.id);
assert.equal(registerDecisionAgents({ endpoints: [c] }).join(), c.id);
await checkLlmEndpoints();
await checkDecisionEndpoints();
for (const [register, model, status] of [
  [registerLlmAgents, a, "ready"],
  [registerDecisionAgents, c, "unreachable"],
]) {
  assert.equal(checkedStatus(model.id), status);
  for (const endpoints of [null, "not an array", { endpoints: [] }, true, false, 0, ""]) {
    assert.equal(register({ endpoints }).length, 0);
    assert.equal(agentDefinition(model.id).label, model.label);
    assert.equal(checkedStatus(model.id), status);
  }
}
for (const incomplete of [
  { ...a, model: null },
  { ...a, label: "" },
  { ...a, endpoint: " " },
  { ...a, usable: "yes" },
  { ...a, name: "beta" },
]) {
  assert.equal(registerLlmAgents({ endpoints: [incomplete] }).length, 0);
  assert.equal(agentDefinition(a.id).label, a.label);
  assert.equal(checkedStatus(a.id), "ready");
}
const invalidEntries = [
  null,
  false,
  [],
  {},
  endpoint(""),
  endpoint("Invalid"),
  endpoint("n".repeat(33)),
  Object.create(a),
  { ...b, id: "decision:beta" },
];
assert.equal(registerLlmAgents({ endpoints: [a, ...invalidEntries, b] }).join(), b.id);
assert.equal(agentDefinition("llm:"), undefined);
assert.equal(agentDefinition("decision:beta"), undefined);
assert.equal(agentDefinition(b.id).available, true);
assert.equal(registerLlmAgents({ endpoints: [a, { ...a, model: null }, b] }).length, 0);
assert.equal(agentDefinition(a.id).llm.model, "stub");
probes["/api/llm/check"] = [
  null,
  {},
  {
    name: {
      toString: () => {
        throw new Error("should never run");
      },
    },
    status: "no key",
  },
  { name: a.name, status: "key rejected" },
  Object.create({ name: a.name, status: "unreachable" }),
  Object.assign(Object.create({ status: "no key" }), { name: a.name }),
];
await checkLlmEndpoints();
assert.equal(checkedStatus(a.id), "key rejected");
assert.equal(agentDefinition(a.id).available, true);
assert.equal(registerLlmAgents({ endpoints: [] }).sort().join(), [a.id, b.id].sort().join());
assert.equal(agentDefinition(a.id), undefined);
assert.equal(agentDefinition(b.id), undefined);
assert.equal(checkedStatus(a.id), undefined);
assert.equal(agentDefinition(c.id).available, true);
assert.equal(checkedStatus(c.id), "unreachable");
assert.equal(registerDecisionAgents({ endpoints: [] }).join(), c.id);
assert.equal(agentDefinition(c.id), undefined);
assert.equal(checkedStatus(c.id), undefined);
