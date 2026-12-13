export type WorkflowRunStatus =
  | 'PENDING'
  | 'DISPATCHING'
  | 'RUNNING'
  | 'WAITING'
  | 'APPROVAL_REQUIRED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'CANCELLED'
export const isWorkflowTerminal = (status: string) =>
  ['SUCCEEDED', 'FAILED', 'UNKNOWN', 'CANCELLED'].includes(status)
