// Settings > Agents: the list of drivers the drive lab keeps (ui/lab.js, "Active agent") shown whole, each
// with a line on what it is and, where it can't drive yet, what it is waiting for. The list itself stays
// the setting, so the lab goes on filling it and reading it.

import { agentDefinitions } from "../brain/registry.js";
import { choiceGroup } from "./choice-group.js";

const LINES = {
  rules: "Drives by the rules of the road, worked out on this device. Free, and it needs no connection.",
};

// What a driver's button holds. `definition` is its entry in brain/registry.js.
export function agentLine(definition) {
  if (!definition) return {};
  const { id, label, description, note, available } = definition;
  const about = LINES[id] ?? description ?? "";
  const waiting = available === false ? `${note ? `${note[0].toUpperCase()}${note.slice(1)}` : "Not ready"}.` : note;
  return { name: label, help: [about, waiting].filter(Boolean).join(" ") };
}

export function showAgents(panel) {
  const select = panel?.querySelector("select[aria-label='Active agent']");
  if (!select) return null;
  const find = (option) => agentDefinitions().find((definition) => definition.id === option.value);
  return choiceGroup(select, {
    kind: "choices choice-lines agent-choices",
    describe: (option) => agentLine(find(option)),
  });
}
