// Validate optimization receipts only when the member starts an optimization.
import {z} from 'zod';
import {MemberExecutionVersionSchema as Version, ModelSelectionSchema, ExecutionGrantMetadataSchema} from '../../../contracts/execution/v1/member-execution';
import {MemberExecutionHttpRunMetadataSchema} from '../../../contracts/execution/v1/member-execution-http';
import {ModelStepApprovalMetadataSchema, ModelStepMetadataSchema, ModelStepUsageSchema} from '../../../contracts/execution/v2/model-step';

export {ExecutionGrantMetadataSchema,MemberExecutionHttpRunMetadataSchema,ModelStepApprovalMetadataSchema,ModelStepMetadataSchema,ModelStepUsageSchema};
export const WorkReceipt = z.object({workId:z.uuid(),aggregateVersion:Version,state:z.literal('draft')});
export const Result = z.object({workId:z.uuid(),resultId:z.uuid(),provenance:z.literal('model'),text:z.string().min(1).max(16384),
  model:z.object({stepId:z.uuid(),selection:ModelSelectionSchema,evidenceOrigin:z.enum(['provider_https','synthetic_local_fixture']),usage:ModelStepUsageSchema})});
