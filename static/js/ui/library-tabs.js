import { h } from "../common.js";
import { tabAfter } from "./hud-layout.js";

const TAB_KEY = "jev-fsd-library-tab-v1";

// The four views share one driver and one set of controls. Keep each panel
// mounted so a search, an unfinished goal or an import preview survives a switch.
export function libraryTabs(sections) {
  const panels = sections.map(({ id, content }) =>
    h("div", { role: "tabpanel", id: `library-${id}`, "aria-labelledby": `library-tab-${id}` }, content),
  );
  const tabs = sections.map(({ id, title, count }, index) =>
    h(
      "button",
      {
        type: "button",
        role: "tab",
        id: `library-tab-${id}`,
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
    if (remember) {
      try {
        sessionStorage.setItem(TAB_KEY, sections[index].id);
      } catch {
        // The tabs still work when storage is blocked.
      }
    }
  }
  let saved;
  try {
    saved = sessionStorage.getItem(TAB_KEY);
  } catch {
    // Start on Challenges when storage is unavailable.
  }
  select(
    Math.max(
      0,
      sections.findIndex(({ id }) => id === saved),
    ),
    false,
  );
  return {
    bar: h("div", { class: "library-tabs", role: "tablist", "aria-label": "Drive library" }, tabs),
    panels,
    select,
  };
}
