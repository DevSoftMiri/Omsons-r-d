import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import { Benchmarking } from '../models/Benchmarking.js';
import { Project } from '../models/Project.js';
import { publishBenchmarking, subscribeToBenchmarking } from '../utils/benchmarkingEvents.js';
import { mergeBenchmarkingTable } from '../utils/benchmarkingMerge.js';
import { withConcurrentWriteRetry } from '../utils/concurrentWrite.js';

function makeId(prefix) {
  return `${prefix}_${new mongoose.Types.ObjectId().toString()}`;
}

function makeColumns(count) {
  return Array.from({ length: count }, () => ({ id: makeId('col') }));
}

function makeRows(count, columns) {
  return Array.from({ length: count }, () => ({
    id: makeId('row'),
    cells: columns.reduce((cells, column) => {
      cells[column.id] = '';
      return cells;
    }, {})
  }));
}

function makeBlankTable(name = 'Benchmarking Table', columnCount = 5, rowCount = 5) {
  const columns = makeColumns(columnCount);
  return {
    name,
    columns,
    rows: makeRows(rowCount, columns)
  };
}

async function findProject(identifier) {
  const query = mongoose.isValidObjectId(identifier) ? { _id: identifier } : { productCode: identifier };
  const project = await Project.findOne(query);
  if (!project) {
    const error = new Error('Project not found');
    error.statusCode = 404;
    throw error;
  }
  return project;
}

async function getOrCreateBenchmarking(projectId) {
  return withConcurrentWriteRetry(async () => {
    const benchmarking = await Benchmarking.findOneAndUpdate(
      { project: projectId },
      { $setOnInsert: { project: projectId, tables: [makeBlankTable()], reviewStatus: 'draft' } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    if (!benchmarking.tables.length) {
      benchmarking.tables.push(makeBlankTable());
      await benchmarking.save();
    }

    return benchmarking;
  }, 'Another editor is setting up this benchmarking sheet. Reload the page and try again.');
}

function hasMeaningfulData(benchmarking) {
  return benchmarking.tables.some((table) =>
    table.rows.some((row) => Object.values(row.cells instanceof Map ? Object.fromEntries(row.cells) : row.cells || {}).some((value) => String(value || '').trim()))
  );
}

function refreshStageLocks(project) {
  project.stages.forEach((stage, index) => {
    if (stage.status === 'Completed') {
      stage.progress = 100;
      return;
    }
    const previousComplete = index === 0 || project.stages.slice(0, index).every((candidate) => candidate.status === 'Completed');
    stage.status = previousComplete ? 'Pending' : 'Locked';
    stage.progress = 0;
  });
  project.currentStage = project.stages.find((stage) => stage.status !== 'Completed')?.name || 'Final Stage';
  if (project.stages.every((stage) => stage.status === 'Completed')) project.status = 'Completed';
}

function serializeCsv(table) {
  const rows = table.rows.map(row => table.columns.map(column => row.cells.get(column.id) || ''));
  if (table.columns.some(column => column.label !== undefined)) rows.unshift(table.columns.map(column => column.label || ''));
  return rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
}

function parseCsv(text) {
  return text
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split(',').map((cell) => cell.replace(/^"|"$/g, '').replace(/""/g, '"')));
}

export const getBenchmarking = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  res.json(await getOrCreateBenchmarking(project._id));
});

export const streamBenchmarking = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const pendingUpdates = [];
  let ready = false;
  const sendWorkbook = (workbook) => {
    if (res.destroyed || res.writableEnded) return;
    res.write(`event: workbook\ndata: ${JSON.stringify(workbook)}\n\n`);
  };
  const unsubscribe = subscribeToBenchmarking(project._id, (workbook) => {
    if (ready) sendWorkbook(workbook);
    else pendingUpdates.push(workbook);
  });
  let heartbeat;
  let closed = false;
  const cleanup = () => {
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    unsubscribe();
  };
  res.on('close', cleanup);

  let workbook;
  try {
    workbook = await getOrCreateBenchmarking(project._id);
  } catch (error) {
    unsubscribe();
    throw error;
  }
  if (closed) return;

  res.set({
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Content-Type': 'text/event-stream',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  sendWorkbook(workbook);
  ready = true;
  pendingUpdates.forEach(sendWorkbook);
  heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
  }, 25000);
});

export const createBenchmarkingTable = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const columnCount = Math.max(1, Math.min(Number(req.body.initialColumns) || 5, 50));
  const rowCount = Math.max(1, Math.min(Number(req.body.initialRows) || 5, 200));
  const imported = req.body.importedTable;
  if (imported && (!Array.isArray(imported.columns) || !Array.isArray(imported.rows) || !imported.columns.length || !imported.rows.length || imported.columns.length * imported.rows.length > 100000)) {
    res.status(400);
    throw new Error('Imported table must contain between 1 and 100,000 cells.');
  }
  const columns = makeColumns(columnCount);

  const saved = await withConcurrentWriteRetry(async () => {
    // Re-read on every attempt so the new table is appended to the latest version.
    const benchmarking = await getOrCreateBenchmarking(project._id);
    benchmarking.tables.push({
      name: req.body.name || `Table ${benchmarking.tables.length + 1}`,
      columns: req.body.importedTable?.columns || columns,
      rows: req.body.importedTable?.rows || makeRows(rowCount, columns)
    });
    await benchmarking.save();
    return benchmarking;
  }, 'Another editor is saving this benchmarking sheet. Reload the page and add the table again.');

  publishBenchmarking(project._id, saved);
  res.status(201).json(saved);
});

export const updateBenchmarkingTable = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const hasBaseTable = req.body.baseTable && typeof req.body.baseTable === 'object';

  const saved = await withConcurrentWriteRetry(async () => {
    const benchmarking = await getOrCreateBenchmarking(project._id);
    let table = benchmarking.tables.id(req.params.tableId);

    if (!table) {
      if (!Array.isArray(req.body.columns) || !Array.isArray(req.body.rows)) {
        res.status(404);
        throw new Error('Benchmarking table not found');
      }
      benchmarking.tables.push({
        name: req.body.name || `Table ${benchmarking.tables.length + 1}`,
        columns: req.body.columns,
        rows: req.body.rows
      });
      table = benchmarking.tables[benchmarking.tables.length - 1];
    }

    if (hasBaseTable && table.isNew === false) {
      const merged = mergeBenchmarkingTable(table.toObject(), req.body.baseTable, {
        name: req.body.name,
        columns: req.body.columns,
        rows: req.body.rows
      });
      table.name = merged.name;
      table.columns = merged.columns;
      table.rows = merged.rows;
    } else {
      if (req.body.name !== undefined) table.name = req.body.name;
      if (req.body.columns !== undefined) table.columns = req.body.columns;
      if (req.body.rows !== undefined) table.rows = req.body.rows;
    }

    table.updatedAt = new Date();
    benchmarking.reviewStatus = 'draft';
    benchmarking.completedAt = undefined;
    await benchmarking.save();
    return benchmarking;
  }, 'Another editor is saving this table. Copy your unsaved changes, reload the sheet, and reapply them.');

  publishBenchmarking(project._id, saved);
  res.json(saved);
});

export const deleteBenchmarkingTable = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);

  const saved = await withConcurrentWriteRetry(async () => {
    const benchmarking = await getOrCreateBenchmarking(project._id);
    const table = benchmarking.tables.id(req.params.tableId);

    if (!table) {
      res.status(404);
      throw new Error('Benchmarking table not found');
    }

    table.deleteOne();
    await benchmarking.save();
    return benchmarking;
  }, 'Another editor is saving this benchmarking sheet. Reload the page and delete the table again.');

  publishBenchmarking(project._id, saved);
  res.status(204).end();
});

export const importBenchmarkingTable = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const matrix = parseCsv(req.body.csv || '');

  const saved = await withConcurrentWriteRetry(async () => {
    const benchmarking = await getOrCreateBenchmarking(project._id);
    const table = benchmarking.tables.id(req.params.tableId);

    if (!table) {
      res.status(404);
      throw new Error('Benchmarking table not found');
    }

    const columnCount = Math.max(...matrix.map((row) => row.length), 1);
    const columns = makeColumns(columnCount);
    table.columns = columns;
    table.rows = matrix.map((row) => ({
      id: makeId('row'),
      cells: columns.reduce((cells, column, index) => {
        cells[column.id] = row[index] || '';
        return cells;
      }, {})
    }));
    await benchmarking.save();
    return benchmarking;
  }, 'Another editor is saving this benchmarking sheet. Reload the page and import the file again.');

  publishBenchmarking(project._id, saved);
  res.json(saved);
});

export const exportBenchmarkingTable = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const benchmarking = await getOrCreateBenchmarking(project._id);
  const table = benchmarking.tables.id(req.params.tableId);

  if (!table) {
    res.status(404);
    throw new Error('Benchmarking table not found');
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${project.productCode}-${table.name.replace(/\s+/g, '-')}.csv"`);
  res.send(serializeCsv(table));
});

export const completeBenchmarking = asyncHandler(async (req, res) => {
  const project = await findProject(req.params.id);
  const benchmarking = await getOrCreateBenchmarking(project._id);

  if (!benchmarking.tables.length || !hasMeaningfulData(benchmarking)) {
    res.status(409);
    throw new Error('At least one saved benchmarking table with data is required');
  }

  const stageIndex = project.stages.findIndex((stage) => stage.name.toLowerCase() === 'benchmarking');
  if (stageIndex < 0) {
    res.status(404);
    throw new Error('Benchmarking stage is not configured for this project');
  }

  const previousComplete = stageIndex === 0 || project.stages.slice(0, stageIndex).every((stage) => stage.status === 'Completed');
  const canOverride = req.user?.role === 'Admin' && req.body?.adminOverride;
  if (!previousComplete && !canOverride) {
    res.status(409);
    throw new Error('Previous stage must be completed first');
  }

  // Both documents are re-read before each attempt, so an autosave landing mid-completion
  // only costs a retry instead of failing the stage sign-off.
  const savedBenchmarking = await withConcurrentWriteRetry(async () => {
    const latest = await getOrCreateBenchmarking(project._id);
    latest.reviewStatus = 'completed';
    latest.completedAt = new Date();
    await latest.save();
    return latest;
  }, 'Another editor is saving this benchmarking sheet. Reload the page and complete the stage again.');

  const savedProject = await withConcurrentWriteRetry(async () => {
    const latest = await findProject(req.params.id);
    const index = latest.stages.findIndex((stage) => stage.name.toLowerCase() === 'benchmarking');
    if (index < 0) {
      res.status(404);
      throw new Error('Benchmarking stage is not configured for this project');
    }
    latest.stages[index].status = 'Completed';
    latest.stages[index].progress = 100;
    latest.stages[index].completedAt = new Date();
    latest.stages[index].approvedBy = req.user?._id;
    refreshStageLocks(latest);
    await latest.save();
    return latest;
  }, 'This project was updated by someone else. Reload the page and complete the stage again.');

  publishBenchmarking(project._id, savedBenchmarking);
  res.json({ benchmarking: savedBenchmarking, project: savedProject });
});
