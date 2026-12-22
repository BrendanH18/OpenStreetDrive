// A field that finds a corner by name as it is typed: a text box with a list under it, worked with the
// arrow keys and Enter (the ARIA combobox pattern). Explore's planner has one for each end of a trip.
import { h } from "../common.js";
import { driveIcon } from "./drive-icons.js";

const SHOWN = 7;
let made = 0;

export const plainText = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// The corners whose names hold every word typed, those that start with the first word before the rest.
export function matchPlaces(places, typed) {
  const words = plainText(typed).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found = places.filter((place) => {
    place.plain ??= plainText(place.name);
    return words.every((word) => place.plain.includes(word));
  });
  const early = (place) => (place.plain.split(" & ").some((street) => street.startsWith(words[0])) ? 0 : 1);
  return found.sort((a, b) => early(a) - early(b));
}

export class PlaceField {
  constructor({ label, icon, placeholder, places, onPick, onClear }) {
    Object.assign(this, { places, onPick, onClear });
    const id = `place-${++made}`;
    this.found = [];
    this.active = -1;
    this.place = null;
    this.list = h("ul", { id: `${id}-list`, class: "place-list", role: "listbox", "aria-label": label, hidden: true });
    this.input = h("input", {
      id,
      type: "text",
      role: "combobox",
      placeholder,
      autocomplete: "off",
      spellcheck: "false",
      "aria-autocomplete": "list",
      "aria-expanded": "false",
      "aria-controls": `${id}-list`,
      oninput: () => this.search(),
      onfocus: () => this.input.select(),
      onblur: () => this.settle(),
      onkeydown: (ev) => this.key(ev),
    });
    this.clear = h(
      "button",
      {
        type: "button",
        class: "icon-button",
        "aria-label": `Clear ${label.toLowerCase()}`,
        hidden: true,
        onclick: () => this.onClear(),
      },
      driveIcon("close"),
    );
    this.element = h(
      "div",
      { class: "place-field" },
      driveIcon(icon),
      h("label", { for: id }, label),
      this.input,
      this.clear,
      this.list,
    );
  }

  // Shows what is chosen: a place, or the words for having none (`rest`: "The car, on West 8th Avenue").
  set(place, rest = "") {
    this.place = place;
    this.rest = rest;
    this.input.value = place?.name ?? rest;
    this.clear.hidden = !place;
    this.close();
  }

  search() {
    this.found = matchPlaces(this.places(), this.input.value);
    this.active = this.found.length ? 0 : -1;
    this.render();
  }

  render() {
    const typed = this.input.value.trim();
    const shown = this.found.slice(0, SHOWN);
    const more = this.found.length - shown.length;
    this.list.replaceChildren(
      ...shown.map((place, i) =>
        h(
          "li",
          {
            id: `${this.list.id}-${i}`,
            role: "option",
            "aria-selected": String(i === this.active),
            // (pressed before the field loses the focus and puts its old name back)
            onpointerdown: (ev) => ev.preventDefault(),
            onclick: () => this.pick(place),
          },
          place.name,
        ),
      ),
      typed && !shown.length ? h("li", { class: "place-none", role: "presentation" }, "No corner by that name") : "",
      more > 0 ? h("li", { class: "place-none", role: "presentation" }, `${more} more: keep typing`) : "",
    );
    this.list.hidden = !typed;
    this.input.setAttribute("aria-expanded", String(!this.list.hidden));
    if (this.active >= 0) this.input.setAttribute("aria-activedescendant", `${this.list.id}-${this.active}`);
    else this.input.removeAttribute("aria-activedescendant");
    this.list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  key(ev) {
    if (ev.isComposing) return;
    const open = !this.list.hidden;
    if (ev.key === "Escape" && open) {
      // (the first Escape closes the list; the next one is Explore's)
      ev.preventDefault();
      ev.stopPropagation();
      this.settle();
    } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && open && this.found.length) {
      ev.preventDefault();
      const n = Math.min(SHOWN, this.found.length);
      this.active = (this.active + (ev.key === "ArrowDown" ? 1 : n - 1)) % n;
      this.render();
    } else if (ev.key === "Enter" && open) {
      ev.preventDefault();
      if (this.found[this.active]) this.pick(this.found[this.active]);
    }
  }

  pick(place) {
    this.set(place);
    this.onPick(place);
  }

  close() {
    this.found = [];
    this.active = -1;
    this.list.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }

  // Leaving without choosing puts back what was chosen before.
  settle() {
    this.input.value = this.place?.name ?? this.rest ?? "";
    this.close();
  }
}
