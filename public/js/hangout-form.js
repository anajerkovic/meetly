// "Add time" / "Add place" and the remove buttons on the hangout form.
// The server sends every row; extra rows are hidden. Without this script they are all shown.
for (const addButton of document.querySelectorAll('[data-add-row]')) {
  const list = document.querySelector(`[data-rows="${addButton.dataset.addRow}"]`);
  const rows = [...list.children];

  const updateAddButton = () => {
    addButton.hidden = rows.every((row) => !row.hidden);
  };

  addButton.addEventListener('click', () => {
    const next = rows.find((row) => row.hidden);
    if (!next) return;
    next.hidden = false;
    next.querySelector('input:not([type="hidden"]), select').focus();
    updateAddButton();
  });

  for (const row of rows) {
    const removeButton = row.querySelector('[data-remove-row]');
    removeButton.hidden = false;
    removeButton.addEventListener('click', () => {
      // Empty rows are ignored by the server, so clearing a row removes it.
      for (const field of row.querySelectorAll('input, select')) field.value = '';
      row.hidden = true;
      // Keep the cleared row at the end, so the next "Add" reuses it after the visible ones.
      list.append(row);
      rows.splice(rows.indexOf(row), 1);
      rows.push(row);
      updateAddButton();
      addButton.focus();
    });
  }

  updateAddButton();
}
