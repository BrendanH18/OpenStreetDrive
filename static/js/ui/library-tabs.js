import { textSetting } from "./preferences.js";
import { h } from "../common.js";
import { tabAfter } from "./hud-layout.js";

const activeTab = textSetting("jev-fsd-library-tab-v1", () => globalThis.sessionStorage);

// The four views share one driver and one set of controls. Keep each panel
// mounted so a search, an unfinished goal or an import preview survives a switch.
export function libraryTabs(sections) {
  return sectionTabs(sections, "library", "Drive library", activeTab);
}

export function sectionTabs(sections, prefix, label, preference) {
  const panels = sections.map(({ id, content }) =>
    h("div", { role: "tabpanel", id: `${prefix}-${id}`, "aria-labelledby": `${prefix}-tab-${id}` }, content),
  );
  const tabs = sections.map(({ id, title, count }, index) =>
    h(
      "button",
      {
        type: "button",
        role: "tab",
        id: `${prefix}-tab-${id}`,
        "aria-label": count == null ? title : `${title} (${count})`,
        "aria-controls": panels[index].id,
        onclick: () => select(index),
        onkeydown(event) {
          if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
          const next = tabAfter(tabs, event.currentTarget, event.key);
          if (!next) return;
          event.preventDefault();
          event.stopPropagation();
          select(tabs.indexOf(next));
          next.focus();
        },
      },
      title,
      count == null ? null : h("span", {}, count),
    ),
  );
  function select(index, remember = true) {
    for (const [i, tab] of tabs.entries()) {
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute("aria-selected", String(i === index));
      panels[i].hidden = i !== index;
    }
    if (remember) preference?.write(sections[index].id);
  }
  const saved = preference?.read();
  select(
    Math.max(
      0,
      sections.findIndex(({ id }) => id === saved),
    ),
    false,
  );
  return {
    bar: h("div", { class: `${prefix}-tabs`, role: "tablist", "aria-label": label }, tabs),
    panels,
    select,
  };
}
