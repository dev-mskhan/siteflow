// apps/server/src/modules/billing/feature-gate.middleware.ts
// Feature gate middleware — checks plan feature flags & AI capabilities before allowing access

import type { FastifyRequest, FastifyReply } from 'fastify';
import { entitlementService, EntitlementError } from './entitlement.service.js';
import { getDb } from '../../lib/db/index.js';
import { createErrorResponse } from '../../shared/response.js';
import type { PlanLimits } from '@siteflow/shared';

type BooleanAiCapability = Exclude<
  keyof PlanLimits['ai'],
  'maxModelTier' | 'runLimits' | 'maxConcurrentRuns'
>;

function handleEntitlementReply(
  err: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (err instanceof EntitlementError) {
    return reply.code(403).send({
      ...createErrorResponse(
        err.entitlementCode,
        err.message,
        err.metadata,
        request.id,
      ),
      // Preserve top-level metadata for callers/tests inspecting error.metadata
      error: {
        code: err.entitlementCode,
        message: err.message,
        ...(err.metadata !== undefined && { metadata: err.metadata }),
      },
    }) as unknown as void;
  }
  throw err;
}

/**
 * Feature gate middleware factory.
 * Checks if the organization's current plan includes the specified feature.
 * Must be used AFTER organizationContext middleware (requires req.organizationId).
 * Can be used standalone or chained with permission checks.
 */
export function requirePlanFeature(feature: keyof PlanLimits['features']) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const organizationId =
      request.orgContext?.organizationId ?? (request as { organizationId?: string }).organizationId;

    if (!organizationId) {
      return reply.code(500).send(
        createErrorResponse(
          'INTERNAL_SERVER_ERROR',
          'Feature gate middleware requires organizationContext',
          undefined,
          request.id,
        ),
      );
    }

    try {
      await entitlementService.assertPlanFeature(organizationId, feature, getDb());
    } catch (err) {
      return handleEntitlementReply(err, request, reply);
    }
  };
}

/**
 * AI capability gate middleware factory.
 * Checks plan-level AI capabilities (`supportChat`, `specialistAgents`, `coordinatorRouting`,
 * `apiRuns`, `voiceInput`, `memoryAndLearning`, `bindingApprovals`).
 */
export function requireAiCapability(capability: BooleanAiCapability) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const organizationId =
      request.orgContext?.organizationId ?? (request as { organizationId?: string }).organizationId;

    if (!organizationId) {
      return reply.code(500).send(
        createErrorResponse(
          'INTERNAL_SERVER_ERROR',
          'AI capability gate middleware requires organizationContext',
          undefined,
          request.id,
        ),
      );
    }

    try {
      await entitlementService.assertAiCapability(organizationId, capability, getDb());
    } catch (err) {
      return handleEntitlementReply(err, request, reply);
    }
  };
}
