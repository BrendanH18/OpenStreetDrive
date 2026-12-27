// A wide table that a small screen sets out as cards: one row each, every figure under its column's name.
// The layout is css/pages.css (.stacked); this only names the cells, and keeps the table's roles, which a
// browser drops when a row is no longer displayed as a table row.

/** A column's name, without the sort arrow or the notes under it. */
export function columnName(header) {
  const named = header.querySelector(".sort-btn > span") ?? header.querySelector("button") ?? header;
  const text = (named.textContent ?? "").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Names every cell of a table after its column. A cell across several columns, and the row's own title, need no name. */
export function labelCells(table) {
  const names = [...(table.tHead?.rows[0]?.cells ?? [])].map(columnName);
  for (const part of table.children) if (part.matches("thead, tbody, tfoot")) part.setAttribute("role", "rowgroup");
  for (const row of table.rows) {
    row.setAttribute("role", "row");
    const heads = row.parentElement === table.tHead;
    let column = 0;
    for (const cell of row.cells) {
      cell.setAttribute("role", heads ? "columnheader" : cell.matches("th") ? "rowheader" : "cell");
      if (!heads) {
        const name = column > 0 && cell.colSpan === 1 ? names[column] : "";
        if (name) cell.dataset.label = name;
        cell.toggleAttribute("data-empty", !cell.textContent.trim() && !cell.firstElementChild);
      }
      column += cell.colSpan;
    }
  }
}

/** Sets a table up to stack on a small screen, now and each time its rows are drawn again. */
export function stackTable(table) {
  table.classList.add("stacked");
  table.setAttribute("role", "table");
  labelCells(table);
  // (names are attributes, so naming the cells does not call this again)
  if (globalThis.MutationObserver)
    new MutationObserver(() => labelCells(table)).observe(table, { childList: true, subtree: true });
  return table;
}

// Slash focuses the table search unless the user is typing in another field.
export function tableSearchShortcut(findSearch) {
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "/" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      event.target.matches?.("select, input, textarea, [contenteditable]")
    )
      return;
    const search = findSearch();
    if (!search) return;
    event.preventDefault();
    search.focus();
    search.select();
  });
}
