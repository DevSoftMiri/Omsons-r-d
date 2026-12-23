function toPlain(value) {
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, item]) => [key, toPlain(item)]));
  }
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value.toObject === 'function') return toPlain(value.toObject());
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toPlain(item)]));
  }
  return value;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function equal(left, right) {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

function conflict(path) {
  const error = new Error(`Another editor changed ${path}. Copy your unsaved changes, reload the sheet, and reapply them.`);
  error.statusCode = 409;
  return error;
}

function mergeValue(current, base, incoming, path) {
  if (equal(base, incoming)) return current;
  if (equal(current, base) || equal(current, incoming)) return incoming;
  throw conflict(path);
}

function mergeRow(current, base, incoming, path) {
  const merged = { ...current };
  const keys = new Set([...Object.keys(base), ...Object.keys(incoming)]);

  for (const key of keys) {
    if (key === 'id') continue;
    if (key === 'cells') {
      const currentCells = current.cells || {};
      const baseCells = base.cells || {};
      const incomingCells = incoming.cells || {};
      const cells = { ...currentCells };
      const cellIds = new Set([...Object.keys(baseCells), ...Object.keys(incomingCells)]);
      for (const cellId of cellIds) {
        cells[cellId] = mergeValue(
          currentCells[cellId],
          baseCells[cellId],
          incomingCells[cellId],
          `${path}.${cellId}`
        );
        if (cells[cellId] === undefined) delete cells[cellId];
      }
      merged.cells = cells;
      continue;
    }
    merged[key] = mergeValue(current[key], base[key], incoming[key], `${path}.${key}`);
    if (merged[key] === undefined) delete merged[key];
  }

  return merged;
}

function mergeRows(currentRows, baseRows, incomingRows) {
  const currentById = new Map(currentRows.map((row) => [row.id, row]));
  const baseById = new Map(baseRows.map((row) => [row.id, row]));
  const incomingById = new Map(incomingRows.map((row) => [row.id, row]));
  const mergedById = new Map(currentById);

  for (const [id, base] of baseById) {
    const current = currentById.get(id);
    const incoming = incomingById.get(id);

    if (!incoming) {
      if (current && !equal(current, base)) throw conflict(`row ${id}`);
      mergedById.delete(id);
      continue;
    }
    if (!current) {
      if (!equal(incoming, base)) throw conflict(`row ${id}`);
      continue;
    }
    mergedById.set(id, mergeRow(current, base, incoming, `row ${id}`));
  }

  for (const [id, incoming] of incomingById) {
    if (baseById.has(id)) continue;
    const current = currentById.get(id);
    if (current && !equal(current, incoming)) throw conflict(`row ${id}`);
    mergedById.set(id, incoming);
  }

  const baseIds = baseRows.map((row) => row.id);
  const incomingBaseIds = incomingRows.map((row) => row.id).filter((id) => baseById.has(id));
  const currentBaseIds = currentRows.map((row) => row.id).filter((id) => baseById.has(id));
  const incomingReordered = !equal(incomingBaseIds, baseIds.filter((id) => incomingById.has(id)));
  const currentReordered = !equal(currentBaseIds, baseIds.filter((id) => currentById.has(id)));
  if (incomingReordered && currentReordered && !equal(incomingBaseIds, currentBaseIds)) {
    throw conflict('row order');
  }

  const preferredIds = incomingReordered ? incomingRows.map((row) => row.id) : currentRows.map((row) => row.id);
  for (const id of incomingRows.map((row) => row.id)) {
    if (!preferredIds.includes(id)) preferredIds.push(id);
  }
  for (const id of currentRows.map((row) => row.id)) {
    if (!preferredIds.includes(id)) preferredIds.push(id);
  }
  return preferredIds.filter((id) => mergedById.has(id)).map((id) => mergedById.get(id));
}

export function mergeBenchmarkingTable(currentValue, baseValue, incomingValue) {
  const current = toPlain(currentValue);
  const base = toPlain(baseValue);
  const incoming = toPlain(incomingValue);
  const merged = { ...current };

  merged.name = mergeValue(current.name, base.name, incoming.name, 'table name');
  merged.columns = mergeValue(current.columns, base.columns, incoming.columns, 'columns');
  merged.rows = mergeRows(current.rows || [], base.rows || [], incoming.rows || []);
  return merged;
}
