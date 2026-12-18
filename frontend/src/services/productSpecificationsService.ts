export interface ProductSpecificationRow {
  id: string;
  parameter: string;
  specification: string;
  tolerance: string;
}

export interface ProductSpecificationsData {
  summary: string;
  rows: ProductSpecificationRow[];
  lastSaved: string;
}

export const defaultProductSpecificationRows: ProductSpecificationRow[] = [
  // One row per parameter with specification (lower value / text) and tolerance (upper limit)
  { id: 'capacity', parameter: 'Capacity', specification: '', tolerance: '' },
  { id: 'power-consumption', parameter: 'Power Consumption', specification: '', tolerance: '' },
  { id: 'temperature-range', parameter: 'Temperature Range', specification: '', tolerance: '' },
  { id: 'temperature-accuracy', parameter: 'Temperature Accuracy', specification: '', tolerance: '' },
  { id: 'temperature-uniformity', parameter: 'Temperature Uniformity', specification: '', tolerance: '' },
  { id: 'control-type', parameter: 'Control Type', specification: '', tolerance: '' },
  { id: 'display-type', parameter: 'Display Type', specification: '', tolerance: '' },
  { id: 'setpoint-control-resolution', parameter: 'Setpoint / Control Resolution', specification: '', tolerance: '' },
  { id: 'timer-range', parameter: 'Timer Range', specification: '', tolerance: '' },
  { id: 'timer-resolution', parameter: 'Timer Resolution', specification: '', tolerance: '' },
  { id: 'heating-element', parameter: 'Heating Element', specification: '', tolerance: '' },
  { id: 'temperature-sensor', parameter: 'Temperature Sensor', specification: '', tolerance: '' },
  { id: 'keypad-type', parameter: 'Keypad Type', specification: '', tolerance: '' },
  { id: 'indicator-leds', parameter: 'Indicator LEDs', specification: '', tolerance: '' },
  { id: 'alarm-system', parameter: 'Alarm System', specification: '', tolerance: '' },
  { id: 'power-supply', parameter: 'Power Supply', specification: '', tolerance: '' },
  { id: 'chamber-material', parameter: 'Chamber Material', specification: '', tolerance: '' },
  { id: 'outer-body', parameter: 'Outer Body', specification: '', tolerance: '' },
  { id: 'construction', parameter: 'Construction', specification: '', tolerance: '' },
  { id: 'lid-type', parameter: 'Lid Type', specification: '', tolerance: '' },
  { id: 'drain', parameter: 'Drain', specification: '', tolerance: '' }
];

export function productSpecificationsStorageKey(projectCode: string) {
  return `product-specifications:${projectCode}`;
}

export function readProductSpecifications(projectCode: string): ProductSpecificationsData {
  return {
    summary: '',
    rows: defaultProductSpecificationRows,
    lastSaved: new Date().toISOString()
  };
}

export async function fetchProductSpecifications(projectCode: string) {
  const { fetchProjectModule } = await import('./projectModuleService');
  const result = await fetchProjectModule<ProductSpecificationsData>(projectCode, 'product-specifications');
  const fallback = readProductSpecifications(projectCode);
  return result.data ? {
    summary: result.data.summary || '',
    rows: normalizeRows(result.data.rows),
    lastSaved: result.updatedAt || fallback.lastSaved
  } : fallback;
}

export async function saveProductSpecifications(projectCode: string, data: Pick<ProductSpecificationsData, 'summary' | 'rows'>) {
  const payload: ProductSpecificationsData = {
    summary: data.summary,
    rows: normalizeRows(data.rows),
    lastSaved: new Date().toISOString()
  };
  const { updateProjectModule } = await import('./projectModuleService');
  const result = await updateProjectModule(projectCode, 'product-specifications', payload);
  return { ...payload, lastSaved: result.updatedAt };
}

function normalizeRows(rows: unknown): ProductSpecificationRow[] {
  if (!Array.isArray(rows) || !rows.length) return defaultProductSpecificationRows;
  const normalized = rows
    .map((row, index) => {
      const item = row as Partial<ProductSpecificationRow>;
      return {
        id: item.id || `spec-${index + 1}`,
        parameter: String(item.parameter || '').trim(),
        specification: String(item.specification || '').trim(),
        tolerance: String(item.tolerance || '').trim()
      };
    })
    .filter((row) => row.parameter || row.specification);
  return normalized.length ? normalized : defaultProductSpecificationRows;
}
