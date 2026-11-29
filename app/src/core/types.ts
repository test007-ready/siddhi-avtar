export type ApprovalMode = 'manual' | 'auto' | 'full';

export type MessagePartType =
  | 'text'
  | 'reasoning'
  | 'tool-call'
  | 'tool-result'
  | 'source'
  | 'approval'
  | 'thinking';

export interface MessagePart {
  type: MessagePartType;
  content: string;
  data?: unknown;
  state?: 'pending' | 'running' | 'completed' | 'failed';
}

export interface UiElement {
  id: string;
  text: string;
  className?: string;
  editable?: boolean;
  clickable?: boolean;
  secure?: boolean;
  contentDesc?: string;
  resourceId?: string;
  viewId?: string;
  hintText?: string;
  visibleToUser?: boolean;
  bounds?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    centerX: number;
    centerY: number;
    width: number;
    height: number;
  };
}

export interface UiTree {
  displayId: number;
  app: string;
  screen: string;
  elements: UiElement[];
  capturedAt: number;
}

export type ToolName =
  | 'get_ui_tree'
  | 'tap_element'
  | 'type_text'
  | 'swipe'
  | 'app_launch'
  | 'wait'
  | 'screenshot'
  | 'get_device_info'
  | 'go_back'
  | 'go_home'
  | 'get_notifications';

export interface ToolCall {
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
  state?: 'pending' | 'running' | 'completed' | 'failed';
  result?: unknown;
  error?: string;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

export interface ToolDef {
  name: ToolName;
  description: string;
  args: string;
  sideEffect: 'read' | 'write';
  requiresApproval?: boolean;
}

export interface ApprovalRequest {
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
  summary: string;
  targetText?: string;
  requiresApproval: boolean;
}

export interface ApprovalDecision {
  approved: boolean;
  args?: Record<string, unknown>;
}

export type AgentEvent =
  | { type: 'step'; index: number }
  | { type: 'thought'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'tool_result'; call: ToolCall; result: ToolResult }
  | { type: 'approval_request'; request: ApprovalRequest }
  | { type: 'approval_resolved'; id: string; approved: boolean }
  | { type: 'stream_start' }
  | { type: 'stream_token'; text: string }
  | { type: 'stream_end' }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string }
  | { type: 'plan'; steps: string[] }
  | { type: 'reflection'; critique: string; revision: string };

export interface ChatMessage {
  id: string;
  convId: string;
  role: 'user' | 'agent' | 'system' | 'tool';
  kind: 'text' | 'thought' | 'thinking' | 'tool' | 'approval' | 'error' | 'final';
  parts?: MessagePart[];
  text: string;
  detail?: string;
  timestamp: number;
  reactions?: Record<string, number>;
  parentId?: string;
  isRegenerated?: boolean;
  toolCallId?: string;
  streaming?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  lastMessage?: string;
  mode: ApprovalMode;
}

export interface PlanStep {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  tool?: ToolName;
  args?: Record<string, unknown>;
  result?: unknown;
}

export interface ModelAction {
  thought?: string;
  tool?: ToolName;
  args?: Record<string, unknown>;
  requires_approval?: boolean;
  final?: string;
  plan?: PlanStep[];
}

export interface GenerationConfig {
  temperature: number;
  topP: number;
  topK: number;
  maxTokens: number;
  stopSequences: string[];
  thinkingBudget: number;
  streamBatchThreshold: number;
}

export interface PerformanceMetrics {
  timeToFirstToken: number;
  tokensPerSecond: number;
  totalTokens: number;
  totalTime: number;
  acceptedSpeculativeTokens: number;
  kvCacheSize: number;
}
