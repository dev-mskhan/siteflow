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

    const cleanPlainText = (text: string): string => {
      return text
        // Convert <Step title="..."> tags to clean plain headings and strip <Steps> wrappers
        .replace(/<Steps[^>]*>/gi, '')
        .replace(/<\/Steps>/gi, '')
        .replace(/<Step\b[^>]*title="([^"]*)"[^>]*>/gi, '\n$1\n')
        .replace(/<Step\b[^>]*>/gi, '\n')
        .replace(/<\/Step>/gi, '\n')
        // Strip markdown code fences
        .replace(/```[a-zA-Z]*\s*/g, '')
        .replace(/```/g, '')
        // Strip markdown headings (# Heading -> Heading)
        .replace(/^#{1,6}\s+/gm, '')
        // Strip inline code backticks
        .replace(/`([^`]+)`/g, '$1')
        // Strip bold/italic asterisks (***text***, **text**, *text*)
        .replace(/\*{1,3}([^*\n]+)\*{1,3}/g, '$1')
        // Strip any remaining stray asterisk runs (e.g. ** or ***)
        .replace(/\*+/g, '')
        // Collapse excessive blank lines
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    };

    const truncateCleanly = (text: string, maxLen = 3900): string => {
      if (text.length <= maxLen) return text;
      const slice = text.slice(0, maxLen);
      const lastBoundary = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '));
      return (lastBoundary > maxLen * 0.6 ? slice.slice(0, lastBoundary + 1) : slice).trim();
    };

    const extractJsonFallbackText = (raw: string): string | null => {
      const decodeJsonString = (value: string): string =>
        value
          .replace(/\\n/g, '\n')
          .replace(/\\"/g, '"')
          .replace(/\\t/g, '\t')
          .replace(/\\\\/g, '\\');

      const summaryMatch = /"summary"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(raw);
      if (summaryMatch?.[1]) return decodeJsonString(summaryMatch[1]);

      const narrativeMatch = /"narrative"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(raw);
      if (narrativeMatch?.[1]) {
        const parts = [decodeJsonString(narrativeMatch[1])];
        const stepsBlockMatch = /"steps"\s*:\s*\[([\s\S]*?)\]/.exec(raw);
        if (stepsBlockMatch?.[1]) {
          const stepItems = [...stepsBlockMatch[1].matchAll(/"((?:\\.|[^"\\])*)"/g)].map(
            (m, i) => `${i + 1}. ${decodeJsonString(m[1] ?? '')}`,
          );
          if (stepItems.length > 0) parts.push(stepItems.join('\n'));
        }
        return parts.join('\n\n');
      }

      // Handle truncated JSON where "summary" or "narrative" value was cut off before closing quote
      const partialMatch = /"(?:summary|narrative)"\s*:\s*"((?:\\.|[^"\\])*)$/.exec(raw);
      if (partialMatch?.[1]) return decodeJsonString(partialMatch[1]);

      return null;
    };

    const formatParsedJson = (parsed: unknown): string | null => {
      if (!parsed || typeof parsed !== 'object') return null;
      const obj = parsed as {
        summary?: unknown;
        answer?: {
          narrative?: unknown;
          steps?: unknown;
          upgradeHint?: unknown;
        };
      };

      if (typeof obj.summary === 'string' && obj.summary.trim().length > 0) {
        return obj.summary.trim();
      }

      const parts: string[] = [];
      if (typeof obj.answer?.narrative === 'string' && obj.answer.narrative.trim().length > 0) {
        parts.push(obj.answer.narrative.trim());
      }
      if (Array.isArray(obj.answer?.steps)) {
        const steps = obj.answer.steps
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s, i) => `${i + 1}. ${s.trim()}`);
        if (steps.length > 0) parts.push(steps.join('\n'));
      }
      if (typeof obj.answer?.upgradeHint === 'string' && obj.answer.upgradeHint.trim().length > 0) {
        parts.push(obj.answer.upgradeHint.trim());
      }

      return parts.length > 0 ? parts.join('\n\n') : null;
    };

    const parseSupportOutput = (rawText: string): SupportOutput => {
      const trimmed = rawText.trim();
      const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
      const candidate = (fenced?.[1] ?? trimmed).trim();

      if (candidate.startsWith('{')) {
        try {
          const parsed: unknown = JSON.parse(candidate);
          const validated = validateOutput(parsed, supportOutputSchema, 'support');
          const plainSummary = truncateCleanly(
            cleanPlainText(formatParsedJson(validated) ?? validated.summary),
          );
          return {
            answer: {
              ...validated.answer,
              narrative: cleanPlainText(validated.answer.narrative),
              steps: validated.answer.steps.map((s) => cleanPlainText(s)),
            },
            summary: plainSummary,
            citations: validated.citations,
          };
        } catch {
          const extracted = extractJsonFallbackText(candidate);
          if (extracted) {
            const plain = truncateCleanly(cleanPlainText(extracted));
            return {
              answer: { narrative: plain, steps: [] },
              summary: plain,
              citations: [],
            };
          }
        }
      }

      const plain = truncateCleanly(cleanPlainText(trimmed));
      return {
        answer: { narrative: plain, steps: [] },
        summary: plain,
        citations: [],
      };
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
