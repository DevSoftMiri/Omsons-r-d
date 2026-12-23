import { Router } from 'express';
import {
  completeBenchmarking,
  createBenchmarkingTable,
  deleteBenchmarkingTable,
  exportBenchmarkingTable,
  getBenchmarking,
  importBenchmarkingTable,
  streamBenchmarking,
  updateBenchmarkingTable
} from '../controllers/benchmarkingController.js';
import { completeAttachmentUpload, createAttachmentUpload, deleteAttachment, listAttachments, uploadAttachment } from '../controllers/attachmentController.js';
import { updateProject, requireProjectEditor, projectCreationOptions, addProjectStage, deleteProjectStage, addProjectTeamMember, createProject, deleteProject, getProject, listProjectTeamCandidates, listProjects, removeProjectTeamMember, reorderProjectStages, updateProjectReportTo, updateProjectStatus, updateStage } from '../controllers/projectController.js';
import { getBomWorkspace, updateBomWorkspace } from '../controllers/bomWorkspaceController.js';
import { getProjectModule, updateProjectModule } from '../controllers/projectModuleController.js';
import {
  addPrerequisiteDocument,
  deletePrerequisiteDocument,
  deletePrerequisite,
  completePrerequisiteUpload,
  createPrerequisiteUpload,
  listPrerequisites,
  reviewPrerequisite,
  updatePrerequisiteDocument,
  uploadPrerequisite
} from '../controllers/prerequisiteController.js';
import { authorize, protect } from '../middleware/authMiddleware.js';
import { attachmentUpload, prerequisiteUpload } from '../middleware/uploadMiddleware.js';

const router = Router();

router.route('/').get(protect, listProjects).post(protect, authorize('Admin', 'Staff'), createProject);
router.get('/creation-options', protect, authorize('Admin', 'Staff'), projectCreationOptions);
router.patch('/:id', protect, authorize('Admin', 'Staff'), requireProjectEditor, updateProject);
router.get('/:id/benchmarking/events', protect, streamBenchmarking);
router.get('/:id/benchmarking', protect, getBenchmarking);
router.get('/:id/bom-workspace', protect, getBomWorkspace);
router.put('/:id/bom-workspace', protect, updateBomWorkspace);
router.get('/:id/modules/:module', protect, getProjectModule);
router.put('/:id/modules/:module', protect, updateProjectModule);
router.post('/:id/benchmarking/tables', protect, createBenchmarkingTable);
router.patch('/:id/benchmarking/tables/:tableId', protect, updateBenchmarkingTable);
router.delete('/:id/benchmarking/tables/:tableId', protect, deleteBenchmarkingTable);
router.post('/:id/benchmarking/tables/:tableId/import', protect, importBenchmarkingTable);
router.get('/:id/benchmarking/tables/:tableId/export', protect, exportBenchmarkingTable);
router.patch('/:id/benchmarking/complete', protect, completeBenchmarking);
router.get('/:id/team-candidates', protect, listProjectTeamCandidates);
router.patch('/:id/team-members', protect, authorize('Admin'), addProjectTeamMember);
router.delete('/:id/team-members/:userId', protect, authorize('Admin'), removeProjectTeamMember);
router.patch('/:id/report-to', protect, authorize('Admin'), updateProjectReportTo);
router.post('/:id/stages', protect, authorize('Admin', 'Staff'), requireProjectEditor, addProjectStage);
router.delete('/:id/stages/:stageId', protect, authorize('Admin', 'Staff'), requireProjectEditor, deleteProjectStage);
router.patch('/:id/stages/reorder', protect, authorize('Admin', 'Staff'), requireProjectEditor, reorderProjectStages);
router.patch('/:id/status', protect, authorize('Admin', 'Staff'), requireProjectEditor, updateProjectStatus);
router.delete('/:id', protect, authorize('Admin'), deleteProject);
router.get('/:id/attachments', protect, listAttachments);
router.post('/:id/attachments/upload-url', protect, createAttachmentUpload);
router.post('/:id/attachments/complete', protect, completeAttachmentUpload);
router.post('/:id/attachments/upload', protect, attachmentUpload.single('file'), uploadAttachment);
router.delete('/:id/attachments/:attachmentId', protect, deleteAttachment);
router.get('/:id/prerequisites', protect, listPrerequisites);
router.post('/:id/prerequisites/documents', protect, authorize('Admin'), addPrerequisiteDocument);
router.patch('/:id/prerequisites/documents/:type', protect, authorize('Admin'), updatePrerequisiteDocument);
router.delete('/:id/prerequisites/documents/:type', protect, authorize('Admin'), deletePrerequisiteDocument);
router.post('/:id/prerequisites/:type/upload', protect, prerequisiteUpload.single('file'), uploadPrerequisite);
router.post('/:id/prerequisites/:type/upload-url', protect, createPrerequisiteUpload);
router.post('/:id/prerequisites/:type/complete', protect, completePrerequisiteUpload);
router.patch('/:id/prerequisites/:certificateId/review', protect, authorize('Admin'), reviewPrerequisite);
router.delete('/:id/prerequisites/:certificateId', protect, authorize('Admin'), deletePrerequisite);
router.get('/:id', protect, getProject);
router.patch('/:id/stages/:stage', protect, updateStage);

export default router;
