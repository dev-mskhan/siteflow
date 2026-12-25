// apps/server/src/modules/ai/graph/runner.ts
//
// Executes any registered agent graph for a given RunContext.
//
// Responsibilities:
//   - Resolves the correct graph builder for ctx.agent
//   - Compiles the graph with the shared PostgresSaver checkpointer
//   - Runs the graph with a wall-clock timeout (AbortSignal)
//   - Enforces maxSteps, maxToolCalls via a step counter hooked on node execution
//   - Calls BudgetGuard.assertBudget() before every LLM-touching node
//   - Detects graph interrupt() (AWAITING_APPROVAL pause)
//   - Surfaces all limit / budget errors as clean RunFailed outcomes
//   - Returns a RunResult with output, token counts, cost

import { createLogger } from '@siteflow/observability/server';
import type { RunContext } from '../core/run-context.js';
import type { AgentName, AgentRunOutput } from '../core/types.js';
import { getCheckpointer } from './checkpointer.js';
import { UsageAccumulator } from '../cost/usage.service.js';
import { BudgetGuard } from '../guardrails/budget-guard.js';
import { buildTraceHandle } from '../observability/tracing.js';
import { attachRunTraceHandle, attachMemory } from '../core/run-context.js';
import { getMemoryStore } from '../memory/memory-store.js';
import {
  AgentNotFoundError,
  MaxStepsExceededError,
  RunTimeoutError,
  RunCancelledError,
} from '../core/errors.js';
import { AgentRunRepository } from '../runs/agent-run.repository.js';
import { redactPII, sanitizeUserFacingText } from '../guardrails/output-guard.js';
import { getDb } from '../../../lib/db/index.js';
import { projects } from '@siteflow/database/schema';
import { and, eq } from 'drizzle-orm';
import { AiUsageService } from '../usage/ai-usage.service.js';
import { AiUsageRepository } from '../usage/ai-usage.repository.js';
import { EntitlementService } from '../../billing/entitlement.service.js';

// ── Graph registry ────────────────────────────────────────────────────────────
// Add new agents here — never import them directly in worker code.

import { buildEchoGraph } from '../agents/echo/graph.js';
import { buildCostFinancialGraph } from '../agents/cost-financial/graph.js';
import { buildProcurementGraph } from '../agents/procurement/graph.js';
import { buildEchoApprovalGraph } from '../agents/echo-approval/graph.js';
import { buildEchoLoopGraph } from '../agents/echo-loop/graph.js';
import { buildEchoSlowGraph } from '../agents/echo-slow/graph.js';
import { buildComplianceGraph } from '../agents/compliance/graph.js';
import { buildEstimatingBoqGraph } from '../agents/estimating-boq/graph.js';
import { buildCoordinatorGraph } from '../agents/coordinator/graph.js';
import { buildReportsGraph } from '../agents/reports/graph.js';
import { buildSupportGraph } from '../agents/support/graph.js';

interface CompiledGraphLike {
  stream(input: unknown, config: unknown): Promise<AsyncIterable<unknown>>;
  getState(config: unknown): Promise<{ next?: readonly string[]; values?: unknown }>;
}

type GraphBuilder = (ctx: RunContext, acc: UsageAccumulator) => {
  compile(options: { checkpointer: unknown }): CompiledGraphLike;
};

// LangGraph's StateGraph types don't structurally match CompiledGraphLike, so the
// builders are cast at the registry boundary; runtime shape is identical.
const GRAPH_REGISTRY: Record<AgentName, GraphBuilder> = {
  'support':         (ctx, acc) => buildSupportGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'echo':            (ctx, acc) => buildEchoGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'cost-financial':  (ctx, acc) => buildCostFinancialGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'procurement':     (ctx, acc) => buildProcurementGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'echo-approval':   (ctx, acc) => buildEchoApprovalGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'echo-loop':       (ctx, acc) => buildEchoLoopGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'echo-slow':       (ctx) => buildEchoSlowGraph(ctx) as unknown as ReturnType<GraphBuilder>,
  'compliance':      (ctx, acc) => buildComplianceGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'estimating-boq':  (ctx, acc) => buildEstimatingBoqGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'coordinator':     (ctx, acc) => buildCoordinatorGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
  'reports':         (ctx, acc) => buildReportsGraph(ctx, acc) as unknown as ReturnType<GraphBuilder>,
};

// ── Result type ───────────────────────────────────────────────────────────────

export interface RunResult {
  output: AgentRunOutput;
  tokensIn: number;
  tokensOut: number;
  costUsd: string;
  traceId: string | undefined;
  /** true when the graph paused at an interrupt() — worker transitions to AWAITING_APPROVAL */
  interrupted: boolean;
}

// ── Runner ────────────────────────────────────────────────────────────────────

const logger = createLogger({ name: 'ai-runner' });

export async function executeRun(ctx: RunContext, initialInput?: Record<string, unknown>): Promise<RunResult> {
  const { runId, threadId, limits } = ctx;

  logger.info({ runId, agent: ctx.agent }, 'Runner: starting graph execution');

  // ── 1. Resolve graph builder ──────────────────────────────────────────────
  const builder = GRAPH_REGISTRY[ctx.agent as keyof typeof GRAPH_REGISTRY];
  if (!builder) throw new AgentNotFoundError(ctx.agent);

  // ── 2. Create per-run accumulator + budget guard + memory ─────────────────
  const runInput = initialInput ?? ctx.input ?? {};
  const traceHandle = buildTraceHandle(ctx, runInput);
  
  // Attach memory store
  const memoryStore = getMemoryStore();
  const memory = memoryStore.forContext(ctx);
  let runCtx = attachMemory(ctx, memory);
  runCtx = attachRunTraceHandle(runCtx, traceHandle);
  
  const accumulator = new UsageAccumulator(runCtx);
  const budgetGuard = new BudgetGuard(runCtx, accumulator);

  // ── 3. Compile graph with checkpointer ───────────────────────────────────
  const checkpointer = await getCheckpointer();
  const compiledGraph = builder(runCtx, accumulator).compile({ checkpointer });

  // ── 4. Build LangGraph config ─────────────────────────────────────────────
  // thread_id == runId ensures each run has its own isolated checkpoint thread.
  // checkpoint_ns is blank (single-graph, no subgraphs).
  const lgConfig = {
    configurable: { thread_id: threadId, checkpoint_ns: '' },
    // Pass the recursion limit so LangGraph enforces it natively
    recursionLimit: limits.maxSteps,
  };

  // ── 5. Wall-clock timeout via AbortSignal ─────────────────────────────────
  const abort = AbortSignal.timeout(limits.timeoutMs);

  // ── 6. Step counter — enforced via streamEvents ───────────────────────────
  let stepCount = 0;
  const repo = new AgentRunRepository();

  try {
    // ── Phase 11.1: Check AI usage limit (pre-flight) ─────────────────────
    // Q5 Decision: Hard stop when monthly limit reached.
    // Throws AiUsageLimitExceededError (429) if limit exceeded.
    const usageService = new AiUsageService(
      new AiUsageRepository(),
      new EntitlementService(),
    );
    await usageService.checkUsageAllowed(ctx.organizationId);

    // Initial budget check before any LLM call
    await budgetGuard.assertBudget();

    let finalOutput: AgentRunOutput | null = null;
    let interrupted = false;

    // stream('values') yields the full state after each node completes
    const stream = await compiledGraph.stream(
      { input: runInput },
      { ...lgConfig, signal: abort },
    );

    for await (const chunk of stream) {
      if (abort.aborted) {
        throw new RunTimeoutError(runId, limits.timeoutMs);
      }

      stepCount++;
      if (stepCount > limits.maxSteps) {
        throw new MaxStepsExceededError(runId, limits.maxSteps);
      }

      // Check cooperative cancellation every 2 steps
      if (stepCount % 2 === 0) {
        const cancelled = await repo.isCancelled(runId);
        if (cancelled) {
          throw new RunCancelledError(runId);
        }
      }

      // Check budget after every node that could have triggered an LLM call
      await budgetGuard.assertBudget();

      // Capture final state output if present
      if (chunk && typeof chunk === 'object') {
        const state = chunk as Record<string, unknown>;
        if (state['output'] && typeof state['output'] === 'object') {
          finalOutput = state['output'] as AgentRunOutput;
        } else {
          // In 'updates' streamMode, chunk is keyed by node name: { [nodeName]: nodeOutput }
          for (const nodeKey of Object.keys(state)) {
            const nodeVal = state[nodeKey];
            if (nodeVal && typeof nodeVal === 'object' && 'output' in nodeVal && (nodeVal as any)['output']) {
              finalOutput = (nodeVal as any)['output'] as AgentRunOutput;
            }
          }
        }
      }
    }

    // Detect interrupt: graph paused waiting for human approval
    const currentState = await compiledGraph.getState(lgConfig);
    if (!finalOutput && currentState?.values && typeof currentState.values === 'object' && 'output' in currentState.values) {
      finalOutput = (currentState.values as any)['output'] as AgentRunOutput;
    }
    if (currentState.next && currentState.next.length > 0) {
      interrupted = true;
      logger.info({ runId, next: currentState.next }, 'Graph interrupted — awaiting approval');
      await repo.updateRunningTokens(runId, accumulator.tokensIn, accumulator.tokensOut);
    }

    // Flush usage to daily aggregate (non-fatal)
    await accumulator.flush();
    traceHandle.end(
      finalOutput,
      'DEFAULT',
      interrupted ? 'AWAITING_APPROVAL' : 'SUCCEEDED',
    );

    // ── Response-level PII redaction & UUID scrubbing ─────────────────────
    // Scan the agent's final LLM-generated output for PII and replace any raw
    // database UUIDs with human-readable project names/codes before saving.
    let projectLabel: string | undefined;
    if (ctx.projectId) {
      try {
        const [proj] = await getDb()
          .select({ name: projects.name, projectNumber: projects.projectNumber })
          .from(projects)
          .where(and(eq(projects.id, ctx.projectId), eq(projects.organizationId, ctx.organizationId)))
          .limit(1);
        if (proj) {
          projectLabel = proj.projectNumber ? `${proj.name} (${proj.projectNumber})` : proj.name;
        }
      } catch {
        // Non-fatal fallback
      }
    }

    let safeOutput: typeof finalOutput = finalOutput
      ? redactPII(finalOutput, `${ctx.agent}:final_output`)
      : null;

    if (safeOutput) {
      const scrubOpts = { projectId: ctx.projectId, projectLabel };
      const scrubbedSummary = sanitizeUserFacingText(safeOutput.summary, scrubOpts);
      let scrubbedAnswer = safeOutput.answer;
      if (scrubbedAnswer && typeof scrubbedAnswer === 'object' && !Array.isArray(scrubbedAnswer)) {
        const ansObj = scrubbedAnswer as Record<string, unknown>;
        if (typeof ansObj.narrative === 'string') {
          scrubbedAnswer = {
            ...ansObj,
            narrative: sanitizeUserFacingText(ansObj.narrative, scrubOpts),
          };
        }
      }
      safeOutput = {
        ...safeOutput,
        summary: scrubbedSummary,
        answer: scrubbedAnswer,
      };
    }

    return {
      output: safeOutput ?? {
        answer: null,
        summary: 'Run completed with no output.',
        citations: [],
      },
      tokensIn:  accumulator.tokensIn,
      tokensOut: accumulator.tokensOut,
      costUsd:   accumulator.totalCostUsd,
      traceId:   traceHandle.getTraceId(),
      interrupted,
    };
  } catch (err) {
    // Flush whatever usage we accumulated before failing
    await accumulator.flush();
    traceHandle.end(err, 'ERROR', 'FAILED');

    if (
      err instanceof MaxStepsExceededError ||
      err instanceof RunTimeoutError ||
      err instanceof RunCancelledError
    ) {
      throw err; // worker handles these as terminal transitions
    }

    // Timeout from AbortSignal comes as a DOMException with name 'TimeoutError' or 'AbortError'
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new RunTimeoutError(runId, limits.timeoutMs);
    }

    throw err;
  }
}

/**
 * Resume a graph that was paused at an interrupt() (AWAITING_APPROVAL).
 * Called by approval.service after an APPROVED decision.
 *
 * @param ctx          — same RunContext as the original run
 * @param resumeVal    — the value to inject as the interrupt result
 * @param initialUsage — previous tokens consumed before pause, so limits are not reset
 */
export async function resumeRun(
  ctx: RunContext,
  resumeVal: unknown,
  initialUsage?: { tokensIn: number; tokensOut: number },
): Promise<RunResult> {
  const { runId, threadId, limits } = ctx;
  logger.info({ runId }, 'Runner: resuming interrupted graph');

  const builder = GRAPH_REGISTRY[ctx.agent as keyof typeof GRAPH_REGISTRY];
  if (!builder) throw new AgentNotFoundError(ctx.agent);

  const traceHandle = buildTraceHandle(ctx, ctx.input ?? { resumed: true });
  const runCtx = attachRunTraceHandle(ctx, traceHandle);
  const accumulator = new UsageAccumulator(
    runCtx,
    initialUsage?.tokensIn ?? 0,
    initialUsage?.tokensOut ?? 0,
  );
  const budgetGuard = new BudgetGuard(runCtx, accumulator);
  const checkpointer = await getCheckpointer();
  const compiledGraph = builder(runCtx, accumulator).compile({ checkpointer });

  const lgConfig = {
    configurable: { thread_id: threadId, checkpoint_ns: '' },
    recursionLimit: limits.maxSteps,
  };

  const abort = AbortSignal.timeout(limits.timeoutMs);
  let stepCount = 0;

  try {
    await budgetGuard.assertBudget();

    let finalOutput: AgentRunOutput | null = null;

    // null as input = resume from checkpoint; resumeVal is the Command value
    const { Command } = await import('@langchain/langgraph');
    const stream = await compiledGraph.stream(
      new Command({ resume: resumeVal }),
      { ...lgConfig, signal: abort },
    );

    for await (const chunk of stream) {
      if (abort.aborted) throw new RunTimeoutError(runId, limits.timeoutMs);

      stepCount++;
      if (stepCount > limits.maxSteps) throw new MaxStepsExceededError(runId, limits.maxSteps);

      await budgetGuard.assertBudget();

      if (chunk && typeof chunk === 'object') {
        const state = chunk as Record<string, unknown>;
        if (state['output'] && typeof state['output'] === 'object') {
          finalOutput = state['output'] as AgentRunOutput;
        } else {
          for (const nodeKey of Object.keys(state)) {
            const nodeVal = state[nodeKey];
            if (nodeVal && typeof nodeVal === 'object' && 'output' in nodeVal && (nodeVal as any)['output']) {
              finalOutput = (nodeVal as any)['output'] as AgentRunOutput;
            }
          }
        }
      }
    }

    // Capture state values if not caught in chunk
    const currentState = await compiledGraph.getState(lgConfig);
    if (!finalOutput && currentState?.values && typeof currentState.values === 'object' && 'output' in currentState.values) {
      finalOutput = (currentState.values as any)['output'] as AgentRunOutput;
    }

    await accumulator.flush();
    traceHandle.end(finalOutput, 'DEFAULT', 'SUCCEEDED');

    // Check if still interrupted (e.g. multiple approval steps)
    const interrupted = !!(currentState.next && currentState.next.length > 0);

    const safeResumeOutput = finalOutput
      ? redactPII(finalOutput, `${ctx.agent}:resume_output`)
      : null;

    return {
      output: safeResumeOutput ?? { answer: null, summary: 'Resumed run completed.', citations: [] },
      tokensIn:  accumulator.tokensIn,
      tokensOut: accumulator.tokensOut,
      costUsd:   accumulator.totalCostUsd,
      traceId:   traceHandle.getTraceId(),
      interrupted,
    };
  } catch (err) {
    await accumulator.flush();
    traceHandle.end(err, 'ERROR', 'FAILED');
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new RunTimeoutError(runId, limits.timeoutMs);
    }
    throw err;
  }
}
