import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import { Project } from '../models/Project.js';
import { TestingValidation } from '../models/TestingValidation.js';

function projectQuery(identifier) {
  return mongoose.isValidObjectId(identifier) ? { _id: identifier } : { productCode: identifier };
}

function extractNumber(value) {
  const match = String(value || '').match(/[\d,]+(?:\.\d+)?/);
  return match ? Number(match[0].replace(/,/g, '')) : null;
}

async function findAccessibleProject(req, res) {
  const project = await Project.findOne(projectQuery(req.params.id));
  if (!project) { res.status(404); throw new Error('Project not found'); }
  if (req.user.role === 'Staff' && !project.teamMembers.some((member) => String(member) === String(req.user._id))) {
    res.status(403); throw new Error('Project is not assigned to this staff account');
  }
  return project;
}

function validateTables(tables) {
  if (!Array.isArray(tables) || tables.length > 100) return false;
  return tables.every((table) => table && typeof table === 'object' && Array.isArray(table.columns) && Array.isArray(table.rows) && table.columns.length <= 100 && table.rows.length <= 1000);
}

function applyValidationResults(tables) {
  return tables.map((table) => {
    const ids = validationColumnIds(table);
    if (!ids.required || !ids.observed || !ids.results) return table;
    return { ...table, rows: table.rows.map((row, index) => {
      if (index === 0) return row;
      const requiredValue = String(row.cells?.[ids.required] || '').trim();
      const toleranceValue = String(row.cells?.[ids.tolerance] || '').trim();
      const observedValue = String(row.cells?.[ids.observed] || '').trim().toLowerCase();
      const target = extractNumber(requiredValue);
      const allowed = extractNumber(toleranceValue);
      const measured = extractNumber(observedValue);
      const result = !requiredValue || !observedValue ? 'Pending'
        : !toleranceValue ? (observedValue === 'yes' ? 'Pass' : observedValue === 'no' ? 'Fail' : 'Pending')
        : [target, allowed, measured].every(Number.isFinite) && allowed >= 0 ? (Math.abs(measured - target) <= allowed ? 'Pass' : 'Fail') : 'Pending';
      return { ...row, cells: { ...row.cells, [ids.results]: result } };
    }) };
  });
}

function validationColumnIds(table) {
  const ids = { testName: '', required: '', tolerance: '', observed: '', results: '' };
  const headerRow = table.rows?.[0];
  if (!headerRow) return ids;
  (table.columns || []).forEach((column) => {
    const header = String(headerRow.cells?.[column.id] || column.label || '').trim().toLowerCase();
    if (header === 'test name' || header === 'parameter') ids.testName = column.id;
    if (header === 'required parameter') ids.required = column.id;
    if (header === 'tolerance') ids.tolerance = column.id;
    if (header === 'observed parameter') ids.observed = column.id;
    if (header === 'results') ids.results = column.id;
  });
  return ids;
}

function hasAllTestResultsPassed(tables) {
  const results = tables.flatMap((table) => {
    const headerRow = table.rows?.[0];
    const resultIds = (table.columns || [])
      .filter((column) => ['result', 'results'].includes(String(headerRow?.cells?.[column.id] || column.label || '').trim().toLowerCase()))
      .map((column) => column.id);
    if (!resultIds.length) return [];
    return (table.rows || []).slice(1)
      .filter((row) => Object.values(row.cells || {}).some((value) => String(value || '').trim()))
      .flatMap((row) => resultIds.map((columnId) => String(row.cells?.[columnId] || '').trim().toLowerCase()));
  });
  return results.length > 0 && results.every((result) => result === 'pass');
}

export const getTestingValidation = asyncHandler(async (req, res) => {
  const project = await findAccessibleProject(req, res);
  const data = await TestingValidation.findOne({ project: project._id });
  res.json(data || { project: project._id, tables: [], reviewStatus: 'draft', completedAt: null });
});

export const saveTestingValidation = asyncHandler(async (req, res) => {
  if (!['Auditor', 'Admin'].includes(req.user.role)) { res.status(403); throw new Error('Only auditors or admins can edit Testing & Validation data'); }
  const project = await findAccessibleProject(req, res);
  if (!validateTables(req.body.tables)) { res.status(400); throw new Error('Invalid Testing & Validation tables'); }
  const data = await TestingValidation.findOneAndUpdate(
    { project: project._id },
    { project: project._id, tables: applyValidationResults(req.body.tables), reviewStatus: 'draft', completedAt: undefined, updatedBy: req.user._id },
    { new: true, upsert: true, runValidators: true }
  );
  res.json(data);
});

export const completeTestingValidation = asyncHandler(async (req, res) => {
  const project = await findAccessibleProject(req, res);
  const data = await TestingValidation.findOne({ project: project._id });
  if (!data?.tables?.length) { res.status(409); throw new Error('Testing & Validation data is required'); }
  const evaluatedTables = applyValidationResults(data.tables);
  if (!hasAllTestResultsPassed(evaluatedTables)) {
    res.status(409); throw new Error('All Testing & Validation test results must be Pass before completing the stage');
  }
  const stageIndex = project.stages.findIndex((stage) => stage.name.toLowerCase() === 'testing & validation');
  if (stageIndex < 0) { res.status(404); throw new Error('Testing & Validation stage is not configured'); }
  const previousComplete = stageIndex === 0 || project.stages.slice(0, stageIndex).every((stage) => stage.status === 'Completed');
  if (!previousComplete && !(req.user.role === 'Admin' && req.body.adminOverride)) { res.status(409); throw new Error('Previous stage must be completed first'); }
  data.reviewStatus = 'completed';
  data.completedAt = new Date();
  data.updatedBy = req.user._id;
  data.tables = evaluatedTables;
  data.markModified('tables');
  project.stages[stageIndex].status = 'Completed';
  project.stages[stageIndex].progress = 100;
  project.stages[stageIndex].completedAt = new Date();
  project.stages.forEach((stage, index) => { if (stage.status !== 'Completed') stage.status = index > 0 && project.stages[index - 1].status !== 'Completed' ? 'Locked' : 'Pending'; });
  project.currentStage = project.stages.find((stage) => stage.status !== 'Completed')?.name || 'Final Stage';
  await Promise.all([data.save(), project.save()]);
  res.json({ testingValidation: data, project });
});
