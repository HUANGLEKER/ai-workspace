import { createContext, useContext } from 'react'

export interface WorkflowLookupValue {
  kbNames: Map<number, string>
  agentNames: Map<number, string>
}

const defaultLookup: WorkflowLookupValue = {
  kbNames: new Map(),
  agentNames: new Map(),
}

export const WorkflowLookupContext = createContext<WorkflowLookupValue>(defaultLookup)

export function useWorkflowLookup() {
  return useContext(WorkflowLookupContext)
}
