import { isTaskRuleScene, type TaskRuleScene } from './task-rules.js';
import { z } from 'zod';

export const FlowSourceTypeSchema = z.enum(['page', 'external']);

export const FlowExternalEntryTypeSchema = z.enum([
  'qrcode',
  'miniprogram_launch',
  'app_launch',
  'push_msg',
  'share_card',
  'h5_link',
  'other',
]);

export const FlowActionTypeSchema = z.enum([
  'forward',
  'return_to_source',
  'toast_stay',
  'stay_end',
]);

const flowRuleFields = {
  pageId: z.string().trim().min(1, 'pageId is required'),
  requirementId: z.string().trim().nullable().optional(),
  parentRuleId: z.string().trim().nullable().optional(),
  modalEntryFile: z.string().trim().max(200),
  entryCode: z.string().trim().max(80),
  scenarioName: z.string().trim().max(80),
  sourceType: FlowSourceTypeSchema,
  sourcePageId: z.string().trim().nullable().optional(),
  externalEntryType: z.union([FlowExternalEntryTypeSchema, z.literal('')]),
  externalEntryLabel: z.string().trim().max(200),
  triggerLabel: z.string().trim().max(120),
  conditionExpr: z.string().trim().max(240),
  actionType: FlowActionTypeSchema,
  targetPageId: z.string().trim().nullable().optional(),
  targetEntryCode: z.string().trim().max(80),
  feedbackText: z.string().trim().max(500),
  paramsNote: z.string().trim().max(240),
  sortOrder: z.number().int(),
};

export const CreateFlowRuleSchema = z.object({
  ...flowRuleFields,
  modalEntryFile: flowRuleFields.modalEntryFile.default(''),
  entryCode: flowRuleFields.entryCode.default(''),
  scenarioName: flowRuleFields.scenarioName.default('主流程'),
  sourceType: flowRuleFields.sourceType.default('page'),
  externalEntryType: flowRuleFields.externalEntryType.default(''),
  externalEntryLabel: flowRuleFields.externalEntryLabel.default(''),
  triggerLabel: flowRuleFields.triggerLabel.default(''),
  conditionExpr: flowRuleFields.conditionExpr.default(''),
  actionType: flowRuleFields.actionType.default('forward'),
  targetEntryCode: flowRuleFields.targetEntryCode.default(''),
  feedbackText: flowRuleFields.feedbackText.default(''),
  paramsNote: flowRuleFields.paramsNote.default(''),
  sortOrder: flowRuleFields.sortOrder.default(0),
});

export const UpdateFlowRuleSchema = z.object(flowRuleFields).omit({ pageId: true }).partial();

export const UploadWorkOrderAttachmentSchema = z.object({
  fileName: z.string().trim().min(1, 'fileName is required').max(200),
  mimeType: z.string().trim().max(120).optional().default('application/octet-stream'),
  dataBase64: z.string().min(1, 'dataBase64 is required'),
  workOrderId: z.string().trim().nullable().optional(),
});

export const PolishWorkOrderPromptSchema = z.object({
  ruleScene: z.custom<TaskRuleScene>(isTaskRuleScene).nullish(),
  scene: z.enum(['new', 'refactor', 'quick_fix', 'project_tidy']).optional().default('new'),
  goal: z.string().optional().default(''),
  requirementId: z.string().trim().optional(),
  newReqTitle: z.string().trim().optional(),
  endpointIds: z.array(z.string().trim()).optional().default([]),
  tidyScopes: z.array(z.string().trim()).optional().default([]),
  attachmentIds: z.array(z.string().trim()).optional().default([]),
});
