// apps/server/src/modules/ai/agents/support/graph.ts
//
// Dashboard Support Chat Agent — available on ALL plans including Free Trial.
// Uses ONLY read_okf_page (no live org/project DB tools, no coordinator sub-runs).

import { StateGraph, Annotation, END, messagesStateReducer } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { HumanMessage, SystemMessage, AIMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import type { BaseMessage } from '@langchain/core/messages';
import { createModel } from '../../graph/model-factory.js';
import { getAgent } from '../../core/agent-registry.js';
import { getToolsForAgent } from '../../tools/tool-registry.js';
import { executeTool } from '../../tools/tool-factory.js';
import { validateOutput } from '../../guardrails/output-guard.js';
import { supportOutputSchema, type SupportOutput } from './output.schema.js';
import { SYSTEM_PROMPT, PROMPT_VERSION } from './prompts.js';
import type { RunContext } from '../../core/run-context.js';
import type { UsageAccumulator } from '../../cost/usage.service.js';
import type { AgentRunOutput } from '../../core/types.js';

const ALLOWED_TOOLS = ['read_okf_page'];

const SupportState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  input: Annotation<Record<string, unknown>>(),
  output: Annotation<AgentRunOutput | null>({ default: () => null, reducer: (_, b) => b }),
  toolCalls: Annotation<number>({ default: () => 0, reducer: (a, b) => a + b }),
  toolNames: Annotation<string[]>({ default: () => [], reducer: (a, b) => [...a, ...b] }),
  promptVersion: Annotation<string>({ default: () => PROMPT_VERSION, reducer: (_, b) => b }),
});

export function buildSupportGraph(ctx: RunContext, acc: UsageAccumulator) {
  const toolDefs = getToolsForAgent(ALLOWED_TOOLS);

  const langchainTools = toolDefs.map((def) =>
    tool(
      async (args: unknown) => {
        const result = await executeTool(def.name, args, ctx);
        if (!result.ok) return `Error: ${result.message}`;
        return JSON.stringify(result.data);
      },
      {
        name: def.name,
        description: def.description,
        schema: def.argsSchema,
      },
    ),
  );

  const manifest = getAgent(ctx.agent);
  if (!manifest) throw new Error(`Agent "${ctx.agent}" is not registered`);

  const model = createModel(ctx.modelTier ?? manifest.tier, { accumulator: acc });
  if (!model.bindTools) {
    throw new Error(`The model for "${ctx.agent}" does not support tool binding`);
  }
  const modelWithTools = model.bindTools(langchainTools);

  async function agentNode(
    state: typeof SupportState.State,
  ): Promise<Partial<typeof SupportState.State>> {
    const messages: BaseMessage[] =
      state.messages.length === 0
        ? [
            new SystemMessage(SYSTEM_PROMPT),
            new HumanMessage(
              typeof state.input.question === 'string'
                ? state.input.question
                : JSON.stringify(state.input),
            ),
          ]
        : state.messages;

    const response = await modelWithTools.invoke(messages);

    if (response.tool_calls && response.tool_calls.length > 0) {
      return { messages: [response], toolCalls: response.tool_calls.length };
    }

    const content =
      typeof response.content === 'string' ? response.content : JSON.stringify(response.content);

    const parseSupportOutput = (rawText: string): SupportOutput => {
      const trimmed = rawText.trim();
      const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
      try {
        const parsed: unknown = JSON.parse(fenced?.[1] ?? trimmed);
        return validateOutput(parsed, supportOutputSchema, 'support');
      } catch {
        // Fallback gracefully if a lightweight/fake model replies in plain text
        return {
          answer: { narrative: trimmed, steps: [] },
          summary: trimmed.slice(0, 1450),
          citations: [],
        };
      }
    };

    const validated = parseSupportOutput(content);
    return {
      messages: [response],
      output: {
        answer: validated.answer,
        summary: validated.summary,
        citations: validated.citations,
      },
    };
  }

  function shouldContinue(state: typeof SupportState.State): 'tools' | typeof END {
    const last = state.messages[state.messages.length - 1];
    if (last instanceof AIMessage && last.tool_calls && last.tool_calls.length > 0) {
      return 'tools';
    }
    return END;
  }

  const toolNode = new ToolNode(langchainTools);

  async function toolNodeWithCapture(
    state: typeof SupportState.State,
  ): Promise<Partial<typeof SupportState.State>> {
    const toolOutput = await toolNode.invoke(state, {});
    const newMessages = (toolOutput as { messages?: BaseMessage[] }).messages ?? [];
    const toolNames: string[] = [];
    for (const msg of newMessages) {
      if (msg instanceof ToolMessage && msg.name) {
        toolNames.push(msg.name);
      }
    }
    return { ...toolOutput, toolNames };
  }

  return new StateGraph(SupportState)
    .addNode('agent', agentNode)
    .addNode('tools', toolNodeWithCapture)
    .addEdge('__start__', 'agent')
    .addConditionalEdges('agent', shouldContinue, { tools: 'tools', [END]: END })
    .addEdge('tools', 'agent');
}
