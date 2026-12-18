import { ExcelTableActions } from './ExcelTableActions';
import { Edit3, Maximize2, MoreVertical, X } from 'lucide-react';
import type { ChangeEvent, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { BenchmarkingToolbar } from './BenchmarkingToolbar';
import { SpreadsheetGrid } from './SpreadsheetGrid';
import type { BenchmarkingTableData, SelectedCell } from './types';

export function BenchmarkingTable({
  index,
  table,
  selectedCell,
  onSelectCell,
  onChangeTable: persistTable,
  onImportCsv,
  onExportCsv,
  onDeleteTable,
  editableColumnLabels = false,
  isCellEditable,
  rowActions,
  readOnly = false,
  hideColumnLetters = false,
  cellEditor,
  fitToViewport = false
}: {
  index: number;
  table: BenchmarkingTableData;
  selectedCell: SelectedCell | null;
  onSelectCell: (cell: SelectedCell) => void;
  onChangeTable: (table: BenchmarkingTableData) => void;
  onImportCsv: (table: BenchmarkingTableData, file: File) => void;
  onExportCsv: (table: BenchmarkingTableData) => void;
  onDeleteTable: (table: BenchmarkingTableData) => void;
  editableColumnLabels?: boolean;
  isCellEditable?: (rowIndex: number, columnId: string) => boolean;
  rowActions?: (rowIndex: number, rowId: string) => ReactNode;
  readOnly?: boolean;
  hideColumnLetters?: boolean;
  cellEditor?: (rowIndex: number, columnId: string) => 'yes-no' | 'readonly' | undefined;
  fitToViewport?: boolean;
}) {
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(table.name);
  const [fullscreen, setFullscreen] = useState(false);
  const tableRef = useRef(table);

  useEffect(() => {
    tableRef.current = table;
    setDraftName(table.name);
  }, [table]);

  const history = useRef<{ past: BenchmarkingTableData[]; future: BenchmarkingTableData[] }>({ past: [], future: [] });
  function onChangeTable(next: BenchmarkingTableData) {
    const current = tableRef.current;
    history.current.past.push(current);
    const historyLimit = Math.max(2, Math.min(100, Math.floor(200000 / Math.max(1, current.rows.length * current.columns.length))));
    while (history.current.past.length > historyLimit) history.current.past.shift();
    history.current.future = [];
    tableRef.current = next;
    persistTable(next);
  }
  function travel(redo: boolean) {
    const source = redo ? history.current.future : history.current.past;
    const next = source.pop();
    if (!next) return;
    (redo ? history.current.past : history.current.future).push(tableRef.current);
    tableRef.current = next;
    persistTable(next);
  }

  function updateCell(rowId: string, columnId: string, value: string) {
    const current = tableRef.current;
    onChangeTable({
      ...current,
      rows: current.rows.map((row) => row.id === rowId ? { ...row, literalCells: row.literalCells?.filter(id => id !== columnId), cells: { ...row.cells, [columnId]: value } } : row)
    });
  }

  function addRow() {
    onChangeTable({
      ...table,
      rows: [
        ...table.rows,
        {
          id: `row_${crypto.randomUUID()}`,
          cells: table.columns.reduce<Record<string, string>>((cells, column) => {
            cells[column.id] = '';
            return cells;
          }, {})
        }
      ]
    });
  }

  function addColumn() {
    const column = { id: `col_${crypto.randomUUID()}` };
    onChangeTable({
      ...table,
      columns: [...table.columns, column],
      rows: table.rows.map((row) => ({ ...row, cells: { ...row.cells, [column.id]: '' } }))
    });
  }

  function deleteRow(rowId: string) {
    onChangeTable({ ...table, rows: table.rows.filter((row) => row.id !== rowId) });
  }

  function deleteColumn(columnId: string) {
    onChangeTable({
      ...table,
      columns: table.columns.filter((column) => column.id !== columnId),
      rows: table.rows.map((row) => {
        const cells = { ...row.cells };
        delete cells[columnId];
        return { ...row, cells };
      })
    });
  }

  function resizeColumn(columnId: string, width: number) {
    onChangeTable({
      ...table,
      columns: table.columns.map((column) => column.id === columnId ? { ...column, width } : column)
    });
  }

  function updateColumnLabel(columnId: string, label: string) {
    onChangeTable({
      ...table,
      columns: table.columns.map((column) => column.id === columnId ? { ...column, label } : column)
    });
  }

  function pasteCells(startRowId: string, startColumnId: string, values: string[][]) {
    const rowStart = table.rows.findIndex((row) => row.id === startRowId);
    const columnStart = table.columns.findIndex((column) => column.id === startColumnId);
    const rows = table.rows.map((row) => ({ ...row, cells: { ...row.cells } }));

    values.forEach((pasteRow, pasteRowIndex) => {
      const targetRow = rows[rowStart + pasteRowIndex];
      if (!targetRow) return;
      pasteRow.forEach((value, pasteColumnIndex) => {
        const targetColumn = table.columns[columnStart + pasteColumnIndex];
        if (targetColumn) {
          targetRow.cells[targetColumn.id] = value;
          targetRow.literalCells = targetRow.literalCells?.filter(id => id !== targetColumn.id);
        }
      });
    });

    onChangeTable({ ...table, rows });
  }

  function saveName() {
    const name = draftName.trim();
    if (name) onChangeTable({ ...table, name });
    else setDraftName(table.name);
    setRenaming(false);
  }

  function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) onImportCsv(table, file);
    event.target.value = '';
  }

  const content = (
    <>
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold text-white">{index + 1}</span>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Benchmark table</p>
          {renaming ? (
            <input className="field h-9 w-72" value={draftName} onBlur={saveName} onChange={(event) => setDraftName(event.target.value)} onKeyDown={(event) => {
              if (event.key === 'Enter') saveName();
              if (event.key === 'Escape') {
                setDraftName(table.name);
                setRenaming(false);
              }
            }} autoFocus />
          ) : (
          <button disabled={readOnly} className="inline-flex min-w-0 items-center gap-2 rounded-md px-1 py-1 font-bold text-slate-800 transition hover:bg-slate-100 hover:text-primary disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-slate-800" onClick={() => setRenaming(true)}>
              <span className="truncate">{table.name}</span>
              <Edit3 size={15} />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="icon-button h-9 w-9 text-primary transition hover:bg-sky-50" onClick={() => setFullscreen(true)} title="Open full-window table" aria-label="Open full-window table">
            <Maximize2 size={16} />
          </button>
          {!readOnly ? <BenchmarkingToolbar
            excelActions={<ExcelTableActions table={table} onImport={onChangeTable} />}
            onAddColumn={addColumn}
            onAddRow={addRow}
            onDelete={() => onDeleteTable(table)}
            onExport={() => onExportCsv(table)}
            onImport={importFile}
          /> : <p className="text-xs font-semibold text-slate-500">Read-only: only auditors can edit this section.</p>}
        </div>
      </div>
      <SpreadsheetGrid
        selectedCell={selectedCell}
        table={table}
        onCellChange={updateCell}
        onChangeTable={readOnly ? () => undefined : onChangeTable}
        onUndo={() => travel(false)}
        onRedo={() => travel(true)}
        onDeleteColumn={readOnly ? () => undefined : deleteColumn}
        onDeleteRow={readOnly ? () => undefined : deleteRow}
        onPasteCells={pasteCells}
        onResizeColumn={readOnly ? () => undefined : resizeColumn}
        onSelectCell={onSelectCell}
        editableColumnLabels={editableColumnLabels}
        isCellEditable={isCellEditable}
        rowActions={rowActions}
        hideColumnLetters={hideColumnLetters}
        cellEditor={cellEditor}
        fitToViewport={fitToViewport}
        onColumnLabelChange={readOnly ? () => undefined : updateColumnLabel}
      />
      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-xs text-slate-400">
        <span>{table.rows.length} rows &middot; {table.columns.length} columns &middot; Formulas supported</span>
        <MoreVertical size={17} />
      </div>
    </>
  );

  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-soft">
      {!fullscreen ? content : null}
      {fullscreen ? (
        <div className="fixed inset-0 z-[70] flex flex-col bg-slate-100 p-3 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div>
              <p className="text-sm font-semibold text-primary">Full Table View</p>
              <h2 className="text-xl font-bold">{table.name}</h2>
            </div>
            <button className="icon-button h-10 w-10" onClick={() => setFullscreen(false)} aria-label="Close full-window table">
              <X size={18} />
            </button>
          </div>
          <section className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            {content}
          </section>
        </div>
      ) : null}
    </section>
  );
}
