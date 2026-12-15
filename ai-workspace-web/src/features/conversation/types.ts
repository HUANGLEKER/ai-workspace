import type { ChatMessage, TokenUsage } from '@/types'

export interface ConversationSessionItem {
  id: number
  title: string
  modelName?: string
  systemPrompt?: string
  pinned: boolean
  favorite: boolean
  updateTime?: string
}

export type ConversationMessage = ChatMessage & {
  usage?: TokenUsage | null
}

export interface StarterPrompt {
  title: string
  description: string
  prompt: string
}
