import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AddTableModal } from '../../../components/benchmarking/AddTableModal';
import { BenchmarkingTable } from '../../../components/benchmarking/BenchmarkingTable';
import { DeleteTableDialog } from '../../../components/benchmarking/DeleteTableDialog';
import type { BenchmarkingTableData, SelectedCell } from '../../../components/benchmarking/types';
import { ProjectStageHeader } from '../../../components/ProjectStageHeader';
import { StageResponseBuilder } from '../../../components/stageResponses/StageResponseBuilder';
import { useToast } from '../../../components/ToastProvider';
import { useStageCompletion } from '../../../hooks/useStageCompletion';
import { useDebouncedAutosave } from '../../../hooks/useDebouncedAutosave';
import { defaultProductSpecificationRows, fetchProductSpecifications } from '../../../services/productSpecificationsService';
import type { ProductSpecificationRow } from '../../../services/productSpecificationsService';
import { fetchProjectAttachments, uploadProjectAttachment, type ProjectAttachment } from '../../../services/attachmentService';
import { resolveFileUrl } from '../../../utils/fileActions';
import { showMissingFieldsToast } from '../../../utils/requiredFields';
import { useProjectWorkspace } from './context';
import { calculateValidationResult } from './validationResult';
import { useAppSelector } from '../../../hooks';
import { useAppDispatch } from '../../../hooks';
import { fetchTestingValidation, hasTestingValidationBackend, saveTestingValidation, completeTestingValidation } from '../../../services/testingValidationService';
import { readStageResponses } from '../../../services/stageResponseService';
import { upsertProject } from '../../../store';
import type { Project } from '../../../types';


// The Validation table must mirror Product Specifications exactly: only
// parameters that are actually present there may appear as test rows.
// Untouched default placeholder rows (no specification, no tolerance) are
// excluded so empty template fields never leak into Testing & Validation.
function relevantSpecifications(specifications: ProductSpecificationRow[]) {
  const defaultRowIds = new Set(defaultProductSpecificationRows.map((row) => row.id));
  return specifications.filter((row) =>
    row.parameter.trim()
    && (row.specification.trim() || row.tolerance.trim() || !defaultRowIds.has(row.id))
  );
}

function makeDefaultTables(specifications: ProductSpecificationRow[]) {
  const specs = relevantSpecifications(specifications);
  if (specs.length === 0) return [];

  return [
    makeTable('Validation', [
      ['Test Name', 'Required Parameter', 'Tolerance', 'Observed Parameter', 'Results'],
      ...specs.map((row) => [
        row.parameter,
        row.specification,
        row.tolerance,
        '',
        ''
      ])
    ])
  ];
}

export function TestingValidation() {
  const { project } = useProjectWorkspace();
  const dispatch = useAppDispatch();
  const { completeStage } = useStageCompletion(project);
  const { showToast } = useToast();
  const userRole = useAppSelector((state) => state.auth.user?.role);
  const canEditTestValues = userRole === 'auditor' || userRole === 'admin';
  const [tables, setTables] = useState<BenchmarkingTableData[]>([]);
  const [backendReady, setBackendReady] = useState(false);
  const [lastSaved, setLastSaved] = useState('');
  const [saveState, setSaveState] = useState<'Saving...' | 'Saved'>('Saved');
  const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BenchmarkingTableData | null>(null);
  const [testReports, setTestReports] = useState<ProjectAttachment[]>([]);
  const [sourceSpecifications, setSourceSpecifications] = useState<ProductSpecificationRow[]>([]);
  const specificationsRef = useRef<ProductSpecificationRow[]>([]);
  const didMount = useRef(false);

  useEffect(() => {
    let active = true;

    // Auto-populate the Validation table from Product Specifications so
    // technical specifications flow into Testing & Validation automatically.
    // Only populate when tables are empty so the auditor's own edits are
    // never overwritten on re-render.
    fetchProductSpecifications(project.productCode).then((saved) => {
      if (!active) return;
      const specifications = saved.rows.filter((row) => row.parameter.trim() || row.specification.trim());
      specificationsRef.current = specifications;
      setSourceSpecifications(specifications);
      if (specifications.length > 0) {
        setTables((current) => current.length === 0
          ? makeDefaultTables(specifications)
          : hydrateValidationTables(current, specifications).map(applyValidationResults));
      }
    }).catch((error: unknown) => {
      if (!active) return;
      showToast({
        tone: 'error',
        title: 'Unable to load Product Specifications',
        message: error instanceof Error ? error.message : 'Could not load the saved technical specifications.'
      });
    });

    if (!hasTestingValidationBackend()) return;
    fetchTestingValidation(project.productCode)
      .then(async (workbook) => {
        if (!active) return;
        let nextTables = workbook.tables || [];
        // Staff-created Testing & Validation response tables are stored in the
        // shared stage-response module. Show them when no formal Auditor
        // workbook exists yet, so read-only users still see shared content.
        if (!nextTables.length) {
          const blocks = await readStageResponses(project.productCode, 'Testing & Validation');
          nextTables = blocks.filter((block): block is Extract<typeof block, { type: 'table' }> => block.type === 'table').map((block) => block.table);
        }
        if (active) {
          // Backend data takes priority over auto-populated defaults.
          if (nextTables.length > 0) {
            setTables(hydrateValidationTables(nextTables.map(normalizeValidationTable), specificationsRef.current).map(applyValidationResults));
          }
          setLastSaved(workbook.updatedAt || '');
          setBackendReady(true);
        }
      })
      .catch(() => { if (active) setBackendReady(true); });
    return () => { active = false; };
  }, [project.productCode]);

  useDebouncedAutosave({
    value: tables,
    enabled: backendReady && hasTestingValidationBackend() && canEditTestValues,
    save: (value) => saveTestingValidation(project.productCode, value),
    onSaving: () => setSaveState('Saving...'),
    onSaved: (result) => { setLastSaved((result as { updatedAt?: string }).updatedAt || new Date().toISOString()); setSaveState('Saved'); },
    onError: () => setSaveState('Saving...')
  });

  useEffect(() => {
    let active = true;
    fetchProjectAttachments(project.productCode, 'Testing & Validation')
      .then((attachments) => { if (active) setTestReports(attachments); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [project.productCode]);

  const hasMeaningfulData = useMemo(
    () => tables.some((table) => table.rows.slice(1).some((row) => Object.values(row.cells).some((value) => value.trim()))),
    [tables]
  );
  const displayTables = useMemo(
    () => hydrateValidationTables(tables, sourceSpecifications).map(applyValidationResults),
    [tables, sourceSpecifications]
  );
  const hasValidationTable = displayTables.some(isValidationTable);
  const allTestResultsPassed = hasAllTestResultsPassed(displayTables);
  const hasFailingResult = useMemo(() => displayTables.some(hasFailResult), [displayTables]);
  const canComplete = canEditTestValues && hasValidationTable && hasMeaningfulData && allTestResultsPassed && !hasFailingResult && saveState === 'Saved';

  function updateTable(table: BenchmarkingTableData) {
    setTables((current) => current.map((candidate) => candidate._id === table._id ? applyValidationResults(table) : candidate));
  }

  function updateObservedValue(table: BenchmarkingTableData, rowId: string, value: string) {
    const ids = validationColumnIds(table);
    if (!ids.observed) return;
    updateTable({
      ...table,
      rows: table.rows.map((row) => row.id === rowId
        ? { ...row, cells: { ...row.cells, [ids.observed]: value } }
        : row)
    });
  }

  async function attachTestReport(rowId: string, file: File) {
    try {
      const report = await uploadProjectAttachment(project.productCode, 'Testing & Validation', file, rowId);
      setTestReports((current) => [report, ...current.filter((item) => item.sectionId !== rowId)]);
      showToast({ tone: 'success', title: 'Test report attached', message: 'The report is now linked to this test.' });
    } catch (error) {
      showToast({ tone: 'error', title: 'Attachment failed', message: error instanceof Error ? error.message : 'Unable to attach test report.' });
    }
  }

  function createTable(values: { name: string; initialColumns: number; initialRows: number; importedTable?: BenchmarkingTableData }) {
    const columns = Array.from({ length: values.initialColumns }, () => ({ id: makeId('col') }));
    const rows = Array.from({ length: values.initialRows }, () => ({
      id: makeId('row'),
      cells: columns.reduce<Record<string, string>>((cells, column) => {
        cells[column.id] = '';
        return cells;
      }, {})
    }));
    setTables((current) => [...current, { ...(values.importedTable || { columns, rows }), _id: makeId('table'), name: values.name }]);
    setShowAddModal(false);
  }

  function confirmDeleteTable() {
    if (!deleteTarget) return;
    setTables((current) => current.filter((table) => table._id !== deleteTarget._id));
    setDeleteTarget(null);
  }

  async function importCsv(table: BenchmarkingTableData, file: File) {
    const imported = makeTable(table.name, parseCsv(await file.text()));
    setTables((current) => current.map((candidate) => candidate._id === table._id ? { ...imported, _id: table._id } : candidate));
  }

  function exportCsv(table: BenchmarkingTableData) {
    const csv = table.rows
      .map((row) => table.columns.map((column) => `"${(row.cells[column.id] || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${project.productCode}-${table.name.replace(/\s+/g, '-')}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function handleCompleteStage() {
    const missing = [
      !hasValidationTable ? 'Testing & Validation table' : '',
      !hasMeaningfulData ? 'Testing and validation data' : '',
      !allTestResultsPassed ? 'All test results must be Pass' : '',
      hasFailingResult ? 'Resolve failed results' : '',
      saveState !== 'Saved' ? 'Saved changes' : ''
    ].filter(Boolean);
    if (showMissingFieldsToast(showToast, missing)) return;
    if (hasTestingValidationBackend()) {
      void completeTestingValidation(project.productCode).then((result) => dispatch(upsertProject(result.project as Project))).catch((error) => showToast({ tone: 'error', title: 'Could not complete stage', message: error instanceof Error ? error.message : 'Unable to complete Testing & Validation.' }));
    } else completeStage('Testing & Validation');
  }

  return (
    <div className="mx-auto min-w-0 max-w-full space-y-4 overflow-visible text-sm 2xl:max-w-[1500px]">
      <TopCrumbs title={project.name} code={project.productCode} />
      <ProjectStageHeader project={project} currentStage="Testing & Validation" />
      <StageResponseBuilder projectCode={project.productCode} stageName="Testing & Validation" mode="controls" />

      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Testing & Validation</h2>
          <p className="mt-1.5 text-sm text-slate-600">Maintain customizable validation tables, test checks, observed parameters and result status for this product.</p>
        </div>
        {canEditTestValues ? <button className="primary-button h-10" onClick={() => setShowAddModal(true)}><Plus size={18} />Add Table</button> : null}
      </section>

      {displayTables.map((table, index) => isValidationTable(table) ? (
        <ValidationResultsTable
          key={table._id}
          index={index}
          table={table}
          canEdit={canEditTestValues}
          reports={testReports}
          onObservedValueChange={(rowId, value) => updateObservedValue(table, rowId, value)}
          onAttachReport={attachTestReport}
        />
      ) : (
        <BenchmarkingTable
          key={table._id}
          index={index}
          selectedCell={selectedCell}
          table={table}
          onChangeTable={updateTable}
          onDeleteTable={setDeleteTarget}
          onExportCsv={exportCsv}
          onImportCsv={importCsv}
          onSelectCell={setSelectedCell}
          readOnly={!canEditTestValues}
        />
      ))}

      {canEditTestValues ? <button className="w-full rounded-lg border border-dashed border-blue-200 bg-white p-8 text-center text-primary shadow-soft" onClick={() => setShowAddModal(true)}>
        <Plus className="mx-auto" size={38} />
        <span className="mt-2 block font-bold">Add Another Custom Table</span>
        <span className="mt-1 block text-sm text-slate-500">Create additional validation sheets with custom fields</span>
      </button> : null}

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-3 shadow-soft">
        <div className="flex flex-wrap items-center gap-4 text-sm text-slate-500">
          <span>Last saved: {formatDateTime(lastSaved)}</span>
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 font-bold text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            {saveState}
          </span>
        </div>
        <div className="text-right">
          <p className={`mb-2 h-5 overflow-hidden text-sm font-semibold text-amber-700 ${canComplete || !canEditTestValues ? 'invisible' : ''}`}>Save changes and ensure every test result is Pass before completing this stage.</p>
          <button className={`primary-button h-10 min-w-72 justify-center ${!canComplete ? 'cursor-not-allowed bg-slate-300 hover:bg-slate-300' : ''}`} aria-disabled={!canComplete} disabled={!canComplete} onClick={handleCompleteStage}>
            <Check size={18} />
            Mark Testing & Validation Complete
          </button>
        </div>
      </section>

      {canEditTestValues ? <AddTableModal open={showAddModal} onClose={() => setShowAddModal(false)} onCreate={createTable} /> : null}
      <DeleteTableDialog table={deleteTarget} onCancel={() => setDeleteTarget(null)} onConfirm={confirmDeleteTable} />
      <StageResponseBuilder projectCode={project.productCode} stageName="Testing & Validation" mode="blocks" />
    </div>
  );
}

function TestReportAction({ report, onAttach }: { report?: ProjectAttachment; onAttach: (file: File) => void }) {
  const url = resolveFileUrl(report);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="inline-flex cursor-pointer items-center justify-center rounded-md bg-primary px-2 py-1 text-[11px] font-bold text-white hover:bg-primary/90">
        {report ? 'Replace Report' : 'Attach Test Report'}
        <input className="hidden" type="file" accept="*/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) onAttach(file); event.target.value = ''; }} />
      </label>
      {report && url ? <a className="truncate text-[11px] font-semibold text-primary underline" href={url} target="_blank" rel="noreferrer" title={report.name}>Open: {report.name}</a> : null}
    </div>
  );
}

function ValidationResultsTable({
  index,
  table,
  canEdit,
  reports,
  onObservedValueChange,
  onAttachReport
}: {
  index: number;
  table: BenchmarkingTableData;
  canEdit: boolean;
  reports: ProjectAttachment[];
  onObservedValueChange: (rowId: string, value: string) => void;
  onAttachReport: (rowId: string, file: File) => void;
}) {
  const ids = validationColumnIds(table);
  const testNameId = ids.testName || table.columns[0]?.id || '';

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-soft">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h3 className="font-bold text-slate-800">{index + 1}. Product Specification Validation</h3>
        <span className="text-xs text-slate-500">Required values and tolerance are from Product Specifications</span>
      </div>
      <div className="w-full overflow-x-auto">
        <table className="min-w-[900px] w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 text-left text-xs font-bold uppercase text-slate-600">
              <th className="border border-slate-200 px-3 py-2">Test Name</th>
              <th className="border border-slate-200 px-3 py-2">Required Parameter</th>
              <th className="border border-slate-200 px-3 py-2">Tolerance (+/-)</th>
              <th className="border border-slate-200 px-3 py-2">Observed Parameter</th>
              <th className="border border-slate-200 px-3 py-2">Results</th>
              <th className="border border-slate-200 px-3 py-2">Test Report</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(1).map((row) => {
              const tolerance = ids.tolerance ? row.cells[ids.tolerance] || '' : '';
              const result = ids.results ? row.cells[ids.results] || 'Pending' : 'Pending';
              const report = reports.find((item) => item.sectionId === row.id);
              return (
                <tr key={row.id}>
                  <td className="border border-slate-200 px-3 py-2 font-medium">{row.cells[testNameId] || ''}</td>
                  <td className="border border-slate-200 px-3 py-2">{row.cells[ids.required] || ''}</td>
                  <td className="border border-slate-200 px-3 py-2">{tolerance}</td>
                  <td className="border border-slate-200 p-0">
                    {tolerance.trim() ? (
                      <input
                        className="h-10 w-full bg-transparent px-3 outline-none focus:ring-2 focus:ring-inset focus:ring-primary disabled:text-slate-500"
                        aria-label={`Observed parameter for ${row.cells[testNameId] || 'test'}`}
                        value={ids.observed ? row.cells[ids.observed] || '' : ''}
                        disabled={!canEdit}
                        onChange={(event) => onObservedValueChange(row.id, event.target.value)}
                      />
                    ) : (
                      <select
                        className="h-10 w-full bg-transparent px-3 outline-none focus:ring-2 focus:ring-inset focus:ring-primary disabled:text-slate-500"
                        aria-label={`Observed result for ${row.cells[testNameId] || 'test'}`}
                        value={ids.observed ? row.cells[ids.observed] || '' : ''}
                        disabled={!canEdit}
                        onChange={(event) => onObservedValueChange(row.id, event.target.value)}
                      >
                        <option value="">Select result</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    )}
                  </td>
                  <td className={`border border-slate-200 px-3 py-2 ${result === 'Pass' ? 'bg-emerald-50 text-emerald-800' : result === 'Fail' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'}`}>
                    {result}
                  </td>
                  <td className="border border-slate-200 px-3 py-2">
                    {canEdit ? <TestReportAction report={report} onAttach={(file) => onAttachReport(row.id, file)} /> : report?.name || ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TopCrumbs({ title, code }: { title: string; code: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <Link to="../overview" relative="path" className="icon-button h-10 w-10"><ChevronRight className="rotate-180" size={18} /></Link>
        <h1 className="text-xl font-bold">{title}</h1>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 text-sm text-slate-500">
        <Link to="/projects" className="hover:text-primary">Projects</Link>
        <ChevronRight size={15} />
        <Link to="../overview" relative="path">{code}</Link>
        <ChevronRight size={15} />
        <span className="font-bold text-ink">Testing & Validation</span>
      </div>
    </div>
  );
}

function makeTable(name: string, values: string[][]): BenchmarkingTableData {
  const columnCount = Math.max(...values.map((row) => row.length));
  const columns = Array.from({ length: columnCount }, (_, index) => ({ id: `col_${index + 1}` }));
  return {
    _id: makeId('table'),
    name,
    columns,
    rows: values.map((row, rowIndex) => ({
      id: `row_${rowIndex + 1}`,
      cells: columns.reduce<Record<string, string>>((cells, column, columnIndex) => {
        cells[column.id] = row[columnIndex] || '';
        return cells;
      }, {})
    }))
  };
}

function hasFailResult(table: BenchmarkingTableData) {
  const resultColumnIds = table.columns
    .filter((column) => (table.rows[0]?.cells[column.id] || '').trim().toLowerCase() === 'results')
    .map((column) => column.id);
  return table.rows.slice(1).some((row) => resultColumnIds.some((columnId) => row.cells[columnId]?.trim().toLowerCase() === 'fail'));
}

function hasAllTestResultsPassed(tables: BenchmarkingTableData[]) {
  const results = tables.flatMap((table) => {
    const resultIds = table.columns
      .filter((column) => ['result', 'results'].includes(validationColumnHeader(table, column.id)))
      .map((column) => column.id);
    if (resultIds.length === 0) return [];
    return table.rows.slice(1)
      .filter((row) => Object.values(row.cells).some((value) => value.trim()))
      .flatMap((row) => resultIds.map((columnId) => row.cells[columnId] || ''));
  });
  return results.length > 0 && results.every((result) => result.trim().toLowerCase() === 'pass');
}

function isValidationTable(table: BenchmarkingTableData) {
  if (!table.rows[0]) return false;
  const headers = new Set(table.columns.map((column) => validationColumnHeader(table, column.id)));
  return ['required parameter', 'tolerance', 'observed parameter', 'results'].every((header) => headers.has(header));
}

function normalizeValidationTable(table: BenchmarkingTableData) {
  if (!isValidationTable(table)) return table;
  const reportColumns = table.columns.filter((column) =>
    validationColumnHeader(table, column.id) === 'test report'
  );
  if (reportColumns.length === 0) return table;
  const reportIds = new Set(reportColumns.map((column) => column.id));
  return {
    ...table,
    columns: table.columns.filter((column) => !reportIds.has(column.id)),
    rows: table.rows.map((row) => {
      const cells = { ...row.cells };
      reportColumns.forEach((column) => { delete cells[column.id]; });
      return { ...row, cells };
    })
  };
}

function hydrateValidationTables(tables: BenchmarkingTableData[], specifications: ProductSpecificationRow[]) {
  // Without a usable specification set (not loaded yet, or none saved) the
  // tables are left untouched rather than emptied.
  if (!relevantSpecifications(specifications).length) return tables;
  if (!tables.some(isValidationTable)) {
    const defaultTables = makeDefaultTables(specifications);
    if (!defaultTables.length) return tables;
    if (tables.some((table) => table.name.trim().toLowerCase() === 'validation')) {
      defaultTables[0].name = 'Technical Specification Validation';
    }
    return [...tables, ...defaultTables];
  }
  return tables.map((table) => {
    if (!isValidationTable(table)) return table;
    const ids = validationColumnIds(table);
    const testNameId = ids.testName || table.columns[0]?.id || '';
    const requiredId = ids.required;
    const toleranceId = ids.tolerance;
    if (!testNameId || !requiredId) return table;
    const populatedRows = table.rows.slice(1).filter((row) => (row.cells[testNameId] || '').trim());
    const unassignedRows = [...populatedRows];
    const orderedRows: BenchmarkingTableData['rows'] = [];

    relevantSpecifications(specifications).forEach((specification) => {
      const parameter = normalizeParameter(specification.parameter);
      const exactIndex = unassignedRows.findIndex((row) =>
        normalizeParameter(row.cells[testNameId] || '') === parameter
        && normalizeParameter(row.cells[requiredId] || '') === normalizeParameter(specification.specification)
        && normalizeParameter(toleranceId ? row.cells[toleranceId] || '' : '') === normalizeParameter(specification.tolerance)
      );
      const matchingIndex = exactIndex >= 0
        ? exactIndex
        : unassignedRows.findIndex((row) => normalizeParameter(row.cells[testNameId] || '') === parameter);
      const existing = matchingIndex >= 0 ? unassignedRows.splice(matchingIndex, 1)[0] : null;

      if (existing) {
        orderedRows.push({
          ...existing,
          cells: {
            ...existing.cells,
            [requiredId]: specification.specification,
            ...(toleranceId ? { [toleranceId]: specification.tolerance } : {})
          }
        });
        return;
      }

      const cells = table.columns.reduce<Record<string, string>>((result, column) => {
        result[column.id] = '';
        return result;
      }, {});
      cells[testNameId] = specification.parameter;
      cells[requiredId] = specification.specification;
      if (toleranceId) cells[toleranceId] = specification.tolerance;
      orderedRows.push({ id: makeId('row'), cells });
    });

    // Rows left in `unassignedRows` no longer exist in Product Specifications
    // (renamed or deleted parameters saved in an earlier workbook). They are
    // dropped so the Validation table never shows extra fields.
    return {
      ...table,
      rows: [table.rows[0], ...orderedRows]
    };
  });
}

function normalizeParameter(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function validationColumnIds(table: BenchmarkingTableData) {
  const headerRow = table.rows[0];
  const ids = { testName: '', required: '', tolerance: '', observed: '', results: '' };
  if (!headerRow) return ids;
  table.columns.forEach((column) => {
    const header = validationColumnHeader(table, column.id);
    if (header === 'test name' || header === 'parameter') ids.testName = column.id;
    if (header === 'required parameter') ids.required = column.id;
    if (header === 'tolerance') ids.tolerance = column.id;
    if (header === 'observed parameter') ids.observed = column.id;
    if (header === 'results') ids.results = column.id;
  });
  return ids;
}

function validationColumnHeader(table: BenchmarkingTableData, columnId: string) {
  const headerCell = table.rows[0]?.cells[columnId]?.trim();
  return (headerCell || table.columns.find((column) => column.id === columnId)?.label || '').trim().toLowerCase();
}

function applyValidationResults(table: BenchmarkingTableData) {
  if (!isValidationTable(table)) return table;
  const ids = validationColumnIds(table);
  return {
    ...table,
    rows: table.rows.map((row, index) => index === 0 ? row : {
      ...row,
      cells: {
        ...row.cells,
        [ids.results]: calculateValidationResult(row.cells[ids.required] || '', row.cells[ids.tolerance] || '', row.cells[ids.observed] || '')
      }
    })
  };
}

function parseCsv(csv: string) {
  const rows: string[][] = [];
  let cell = '';
  let row: string[] = [];
  let quoted = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    const next = csv[index + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows.length ? rows : [['']];
}

function makeId(prefix: string) {
  return `${prefix}_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(16).slice(2)}`}`;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
