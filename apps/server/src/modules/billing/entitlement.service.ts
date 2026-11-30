// apps/server/src/modules/billing/entitlement.service.ts
// Phase 10 — Plan 11: Transactional entitlement admission
// Enforces approved limits atomically in PostgreSQL at consuming operation boundaries.

import { count, eq, and, notInArray, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../lib/db/index.js';
import {
  projects,
  organizationMemberships,
  agentRuns,
} from '@siteflow/database/schema';
import {
  saasTrials,
  saasSubscriptions,
} from '@siteflow/database/schema';
import {
  APPROVED_LIMITS,
  type PlanLimits,
  type PlanId,
} from '@siteflow/shared';
import {
  SPECIALIST_AGENTS,
  type AgentName,
} from '../ai/core/types.js';
import {
  checkEntitlementLimit,
  checkRestrictedStateAccess,
  resolveEntitlementState,
  isWithinGracePeriod,
  type SubscriptionState,
} from './entitlement.policy.js';
import { ForbiddenError } from '../auth/auth.errors.js';
import { createLogger } from '@siteflow/observability/server';

const logger = createLogger({ name: 'entitlement-service' });

// Statuses excluded from the active-projects count (D-04)
const NON_ACTIVE_PROJECT_STATUSES: ('COMPLETED' | 'CANCELLED' | 'ARCHIVED')[] = [
  'COMPLETED',
  'CANCELLED',
  'ARCHIVED',
];

// ── EntitlementError ──────────────────────────────────────────────────────────

export type EntitlementErrorCode =
  | 'LIMIT_EXCEEDED'
  | 'ACCESS_RESTRICTED'
  | 'NO_ENTITLEMENT'
  | 'TRIAL_EXPIRED'
  | 'FEATURE_RESTRICTED';

/**
 * Thrown when an entitlement limit is exceeded or the subscription state blocks the operation.
 * Maps to HTTP 403 with a LIMIT_EXCEEDED, FEATURE_RESTRICTED, or ACCESS_RESTRICTED code (D-04, D-09).
 */
export class EntitlementError extends ForbiddenError {
  override readonly code: EntitlementErrorCode;
  public readonly entitlementCode: EntitlementErrorCode;
  public readonly dimension?: string;
  public readonly current?: number;
  public readonly limit?: number;
  public readonly metadata?: Record<string, any>;

  constructor(params: {
    message: string;
    entitlementCode: EntitlementErrorCode;
    dimension?: string;
    current?: number;
    limit?: number;
    metadata?: Record<string, any>;
  }) {
    super(params.message);
    this.name = 'EntitlementError';
    this.code = params.entitlementCode;
    this.entitlementCode = params.entitlementCode;
    this.dimension = params.dimension;
    this.current = params.current;
    this.limit = params.limit;
    this.metadata = params.metadata;
  }
}

// ── EntitlementService ────────────────────────────────────────────────────────

export class EntitlementService {
  // ── Resolve effective limits for an organization ──────────────────────────

  /**
   * Resolves the effective entitlement limits for an organization.
   * Checks (in priority order):
   *   1. Active paid subscription → plan limits
   *   2. Active trial → Professional-tier limits (D-01)
   *   3. None → null (no entitlement)
   *
   * Also returns the current subscription state for gate checks.
   */
  async resolveEffectiveLimits(
    organizationId: string,
    tx?: any,
  ): Promise<{
    planId: PlanId | null;
    limits: PlanLimits | null;
    state: SubscriptionState;
    graceStartsAt: Date | null;
    graceRemaining?: number;
    isGracePeriod?: boolean;
  }> {
    const db = tx ?? getDb();

    // Check paid subscription first
    const sub = await db
      .select({
        planId: saasSubscriptions.planId,
        status: saasSubscriptions.status,
        graceStartsAt: saasSubscriptions.graceStartsAt,
        currentPeriodEnd: saasSubscriptions.currentPeriodEnd,
      })
      .from(saasSubscriptions)
      .where(
        and(
          eq(saasSubscriptions.organizationId, organizationId),
          eq(saasSubscriptions.isCurrent, true),
        ),
      )
      .limit(1);

    if (sub[0]) {
      const dbStatus = sub[0].status as string;
      const graceStartsAt = sub[0].graceStartsAt ?? null;

      // Map DB status to entitlement state
      const stateMap: Record<string, SubscriptionState> = {
        TRIALING: 'TRIALING',
        ACTIVE: 'ACTIVE',
        PAST_DUE: 'PAST_DUE',
        CANCELED: 'CANCELED',
        UNPAID: 'UNPAID',
        RESTRICTED: 'RESTRICTED',
      };
      const state = (stateMap[dbStatus] ?? 'NO_SUBSCRIPTION') as SubscriptionState;

      // For PAST_DUE, check grace window
      const gracePeriodActive = state === 'PAST_DUE' && isWithinGracePeriod(graceStartsAt);
      const paidThroughPeriod =
        state === 'CANCELED' &&
        sub[0].currentPeriodEnd !== null &&
        sub[0].currentPeriodEnd > new Date();
      const entitlementState = resolveEntitlementState(state, gracePeriodActive, paidThroughPeriod);

      const planId = sub[0].planId as PlanId;
      if (entitlementState.canPerformLimitedOps) {
        // Resolve limits from the local approved catalog (never trust DB limits column directly)
        const limits = APPROVED_LIMITS[planId] ?? null;
        return { planId, limits, state: entitlementState.state, graceStartsAt };
      }

      return { planId, limits: null, state: entitlementState.state, graceStartsAt };
    }

    // No paid subscription — check for an active trial
    const trial = await db
      .select({
        status: saasTrials.status,
        expiresAt: saasTrials.expiresAt,
      })
      .from(saasTrials)
      .where(eq(saasTrials.organizationId, organizationId))
      .limit(1);

    if (trial[0] && trial[0].status === 'ACTIVE') {
      const now = new Date();
      
      if (trial[0].expiresAt > now) {
        // Trial is still active — return trial limits (Support Chat only for AI)
        return {
          planId: 'trial',
          limits: APPROVED_LIMITS.trial,
          state: 'TRIALING' as SubscriptionState,
          graceStartsAt: null,
        };
      }
      
      if (trial[0].expiresAt <= now) {
        // Trial expired - check grace period (3 days)
        const GRACE_PERIOD_DAYS = 3;
        const gracePeriodEnd = new Date(
          trial[0].expiresAt.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000
        );
        
        if (now < gracePeriodEnd) {
          // Still in grace period
          const graceRemaining = Math.ceil(
            (gracePeriodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
          );
          
          logger.info(
            { organizationId, graceRemaining, gracePeriodEnd },
            'Organization in trial grace period'
          );
          
          return {
            planId: 'trial',
            limits: APPROVED_LIMITS.trial,
            state: 'GRACE_PERIOD' as any,
            graceStartsAt: trial[0].expiresAt,
            graceRemaining,
            isGracePeriod: true,
          };
        }
        
        // Grace period ended
        logger.warn(
          { organizationId, trialEndedAt: trial[0].expiresAt },
          'Trial grace period ended'
        );
        
        return { planId: 'trial', limits: null, state: 'EXPIRED' as any, graceStartsAt: null };
      }
    }

    return { planId: null, limits: null, state: 'NO_SUBSCRIPTION', graceStartsAt: null };
  }

  // ── Count active projects for an organization ─────────────────────────────

  /**
   * Counts all non-CANCELLED, non-ARCHIVED projects for the organization.
   * Must be called inside a PostgreSQL transaction for race-safe admission.
   */
  async countActiveProjects(organizationId: string, tx: any): Promise<number> {
    const result = await tx
      .select({ cnt: count() })
      .from(projects)
      .where(
        and(
          eq(projects.organizationId, organizationId),
          notInArray(projects.status, NON_ACTIVE_PROJECT_STATUSES),
        ),
      );
    return Number(result[0]?.cnt ?? 0);
  }

  // ── Count active org members ──────────────────────────────────────────────

  /**
   * Counts all ACTIVE organization memberships (team members limit = org users per D-04).
   * Must be called inside a PostgreSQL transaction for race-safe admission.
   */
  async countActiveOrgMembers(organizationId: string, tx: any): Promise<number> {
    const result = await tx
      .select({ cnt: count() })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.status, 'ACTIVE'),
        ),
      );
    return Number(result[0]?.cnt ?? 0);
  }

  async lockOrganizationUsage(organizationId: string, tx: any): Promise<void> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`siteflow-entitlement:${organizationId}`}, 0))`,
    );
  }

  // ── Feature gates ─────────────────────────────────────────────────────────

  /**
   * Asserts that the organization's current plan includes the specified feature.
   * Throws FEATURE_RESTRICTED (HTTP 403) if the feature is disabled for the plan.
   * Must be called inside a PostgreSQL transaction when combined with other gates.
   */
  async assertPlanFeature(
    organizationId: string,
    feature: keyof PlanLimits['features'],
    tx?: any,
  ): Promise<void> {
    const db = tx ?? getDb();
    const { limits } = await this.resolveEffectiveLimits(organizationId, db);

    if (!limits) {
      logger.warn({ organizationId, feature }, 'Feature access blocked: no active subscription or trial');
      throw new EntitlementError({
        message: 'No active subscription or trial. Start a trial or subscribe to access this feature.',
        entitlementCode: 'NO_ENTITLEMENT',
        metadata: {
          feature,
          startTrialUrl: `/organizations/${organizationId}/billing/trial`,
        },
      });
    }

    if (!limits.features[feature]) {
      logger.info(
        { organizationId, feature, plan: limits },
        'Feature access blocked: not included in current plan',
      );
      throw new EntitlementError({
        message: `This feature is not available on your current plan. Upgrade to access ${feature}.`,
        entitlementCode: 'FEATURE_RESTRICTED',
        metadata: {
          feature,
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
        },
      });
    }

    logger.debug({ organizationId, feature }, 'Feature access granted');
  }

  /**
   * Asserts that the organization's plan enables a specific boolean AI capability
   * (e.g. `supportChat`, `specialistAgents`, `coordinatorRouting`, `voiceInput`,
   * `memoryAndLearning`, `bindingApprovals`, `apiRuns`).
   */
  async assertAiCapability(
    organizationId: string,
    capability: Exclude<keyof PlanLimits['ai'], 'maxModelTier' | 'runLimits' | 'maxConcurrentRuns'>,
    tx?: any,
  ): Promise<{ planId: PlanId; limits: PlanLimits }> {
    const db = tx ?? getDb();
    const { planId, limits, state } = await this.resolveEffectiveLimits(organizationId, db);

    if (!limits || !planId) {
      throw new EntitlementError({
        message:
          (state as string) === 'EXPIRED'
            ? 'Your free trial has ended. Subscribe to a plan to continue using AI features.'
            : 'No active subscription or trial. Start a trial or subscribe to access AI features.',
        entitlementCode: (state as string) === 'EXPIRED' ? 'TRIAL_EXPIRED' : 'NO_ENTITLEMENT',
        metadata: {
          capability,
          startTrialUrl: `/organizations/${organizationId}/billing/trial`,
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=starter`,
        },
      });
    }

    if (!limits.ai[capability]) {
      const targetPlan =
        capability === 'specialistAgents' ? 'starter' : 'professional';
      const friendlyMessages: Record<string, string> = {
        specialistAgents:
          'The 5 specialist AI agents (Cost, Procurement, Compliance, Estimating & Reports) are available on Starter, Professional, and Enterprise plans. Free Trial includes Dashboard Support Chat only.',
        coordinatorRouting:
          'Automatic multi-agent Coordinator routing requires the Professional or Enterprise plan.',
        apiRuns:
          'Direct API agent runs require the Professional or Enterprise plan.',
        voiceInput:
          'Voice input for AI agents requires the Professional or Enterprise plan.',
        memoryAndLearning:
          'Persistent AI memory and knowledge learning require the Professional or Enterprise plan.',
        bindingApprovals:
          'AI human-in-the-loop binding approvals require the Professional or Enterprise plan.',
        supportChat:
          'Dashboard support chat is not enabled on your current plan.',
      };

      throw new EntitlementError({
        message: friendlyMessages[capability] ?? `AI capability '${capability}' requires a plan upgrade.`,
        entitlementCode: 'FEATURE_RESTRICTED',
        metadata: {
          feature: `ai.${capability}`,
          currentPlan: planId,
          requiredPlan: targetPlan,
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=${targetPlan}`,
        },
      });
    }

    return { planId, limits };
  }

  /**
   * Authoritative admission check before creating a conversation or queuing an AI run.
   * Enforces agent tier restrictions (Trial = support only; Paid = 5 specialist agents),
   * channel restrictions (voice/api), and per-org concurrent run caps.
   */
  async assertCanStartAiRun(
    organizationId: string,
    opts: {
      agent: AgentName | string;
      channel?: 'api' | 'chat' | 'voice';
      trigger?: 'USER' | 'EVENT' | 'SCHEDULE' | 'AGENT';
      checkConcurrency?: boolean;
    },
    tx?: any,
  ): Promise<{ planId: PlanId; limits: PlanLimits }> {
    const db = tx ?? getDb();
    const { planId, limits, state } = await this.resolveEffectiveLimits(organizationId, db);

    if (!limits || !planId) {
      throw new EntitlementError({
        message:
          (state as string) === 'EXPIRED'
            ? 'Your free trial has ended. Subscribe to continue using AI features.'
            : 'No active subscription or trial. Start a trial or subscribe to use AI features.',
        entitlementCode: (state as string) === 'EXPIRED' ? 'TRIAL_EXPIRED' : 'NO_ENTITLEMENT',
        metadata: {
          agent: opts.agent,
          startTrialUrl: `/organizations/${organizationId}/billing/trial`,
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=starter`,
        },
      });
    }

    const agent = opts.agent as AgentName;
    const channel = opts.channel ?? 'chat';
    const trigger = opts.trigger ?? 'USER';

    // 1. Agent access check
    if (agent === 'support') {
      if (!limits.ai.supportChat) {
        throw new EntitlementError({
          message: 'Dashboard support chat is not available on your current plan.',
          entitlementCode: 'FEATURE_RESTRICTED',
          metadata: { feature: 'ai.supportChat', currentPlan: planId },
        });
      }
    } else if (agent === 'coordinator') {
      if (!limits.ai.coordinatorRouting) {
        throw new EntitlementError({
          message:
            planId === 'trial'
              ? 'Free Trial includes Dashboard Support Chat only. Upgrade to Starter for the 5 specialist agents, or Professional for Coordinator auto-routing.'
              : 'Multi-agent Coordinator auto-routing is available on Professional and Enterprise plans. On Starter, select any of the 5 specialist agents directly.',
          entitlementCode: 'FEATURE_RESTRICTED',
          metadata: {
            feature: 'ai.coordinatorRouting',
            agent,
            currentPlan: planId,
            requiredPlan: 'professional',
            upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
          },
        });
      }
    } else if (SPECIALIST_AGENTS.has(agent)) {
      if (!limits.ai.specialistAgents) {
        throw new EntitlementError({
          message:
            'The 5 specialist AI agents are not included in the Free Trial (which includes Dashboard Support Chat only). Upgrade to Starter, Professional, or Enterprise to unlock all 5 specialist agents.',
          entitlementCode: 'FEATURE_RESTRICTED',
          metadata: {
            feature: 'ai.specialistAgents',
            agent,
            currentPlan: planId,
            requiredPlan: 'starter',
            upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=starter`,
          },
        });
      }
    }

    // 2. Channel checks (skip internal coordinator -> specialist sub-runs)
    if (channel === 'voice' && !limits.ai.voiceInput) {
      throw new EntitlementError({
        message: 'Voice AI input requires the Professional or Enterprise plan.',
        entitlementCode: 'FEATURE_RESTRICTED',
        metadata: {
          feature: 'ai.voiceInput',
          currentPlan: planId,
          requiredPlan: 'professional',
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
        },
      });
    }

    if (
      channel === 'api' &&
      trigger === 'USER' &&
      !agent.startsWith('echo') &&
      agent !== 'support' &&
      !limits.ai.apiRuns
    ) {
      throw new EntitlementError({
        message: 'Direct API agent runs require the Professional or Enterprise plan. Use AI Chat on Starter.',
        entitlementCode: 'FEATURE_RESTRICTED',
        metadata: {
          feature: 'ai.apiRuns',
          currentPlan: planId,
          requiredPlan: 'professional',
          upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
        },
      });
    }

    // 3. Concurrent top-level run cap (sub-runs from coordinator don't double-count)
    if (opts.checkConcurrency && trigger !== 'AGENT') {
      const [{ cnt }] = await db
        .select({ cnt: count() })
        .from(agentRuns)
        .where(
          and(
            eq(agentRuns.organizationId, organizationId),
            inArray(agentRuns.status, ['QUEUED', 'RUNNING']),
            isNull(agentRuns.parentRunId),
          ),
        );
      const activeRuns = Number(cnt ?? 0);
      if (activeRuns >= limits.ai.maxConcurrentRuns) {
        throw new EntitlementError({
          message: `Concurrent AI run limit reached (${activeRuns}/${limits.ai.maxConcurrentRuns}) for the ${planId} plan. Wait for active runs to finish or upgrade your plan.`,
          entitlementCode: 'LIMIT_EXCEEDED',
          dimension: 'aiConcurrentRuns',
          current: activeRuns,
          limit: limits.ai.maxConcurrentRuns,
          metadata: {
            currentPlan: planId,
            upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
          },
        });
      }
    }

    return { planId, limits };
  }

  // ── Admission gates ───────────────────────────────────────────────────────

  /**
   * Asserts that the organization may create a new project.
   * Checks subscription state and active-projects limit (D-04).
   *
   * MUST be called inside the same PostgreSQL transaction as the project INSERT
   * to prevent race conditions.
   */
  async assertCanCreateProject(organizationId: string, tx: any): Promise<void> {
    await this.lockOrganizationUsage(organizationId, tx);
    const { limits, state } = await this.resolveEffectiveLimits(organizationId, tx);

    if (!limits) {
      logger.warn({ organizationId, state }, 'Project creation blocked: no active subscription or trial');
      throw new EntitlementError({
        message: 'No active subscription or trial. Start a trial or subscribe to create projects.',
        entitlementCode: 'NO_ENTITLEMENT',
      });
    }

    // Restricted-state gate (D-09): project:create is blocked
    const stateCheck = checkRestrictedStateAccess('project:create');
    if (state === 'RESTRICTED' || state === 'UNPAID') {
      throw new EntitlementError({
        message: stateCheck.allowed ? 'Operation allowed' : stateCheck.message,
        entitlementCode: 'ACCESS_RESTRICTED',
      });
    }

    // Count projects under lock in same transaction (race-safe)
    const current = await this.countActiveProjects(organizationId, tx);
    const check = checkEntitlementLimit('activeProjects', current, limits);

    if (!check.allowed) {
      logger.info(
        { organizationId, current, limit: check.limit },
        'Project creation blocked: activeProjects limit exceeded',
      );
      throw new EntitlementError({
        message: check.message,
        entitlementCode: 'LIMIT_EXCEEDED',
        dimension: 'activeProjects',
        current: check.current,
        limit: check.limit,
      });
    }

    logger.debug({ organizationId, current, limit: check.limit }, 'Project creation admitted by entitlement check');
  }

  /**
   * Asserts that existing projects may be modified. Restricted post-grace states
   * block writes per D-09; reads and exports are never gated here.
   */
  async assertCanModifyProject(organizationId: string, tx: any): Promise<void> {
    await this.lockOrganizationUsage(organizationId, tx);
    const { limits, state } = await this.resolveEffectiveLimits(organizationId, tx);

    const stateCheck = checkRestrictedStateAccess('project:update');
    if (!stateCheck.allowed && (state === 'RESTRICTED' || state === 'UNPAID')) {
      throw new EntitlementError({
        message: stateCheck.message,
        entitlementCode: 'ACCESS_RESTRICTED',
      });
    }

    if (!limits) {
      throw new EntitlementError({
        message: 'No active subscription or trial. Start a trial or subscribe to modify projects.',
        entitlementCode: 'NO_ENTITLEMENT',
      });
    }
  }

  /**
   * Asserts that the organization may create or accept an organization invitation.
   * Checks subscription state and teamMembers limit (D-04).
   *
   * MUST be called inside the same PostgreSQL transaction as the invitation or
   * membership write to prevent race conditions and pending-seat overbooking.
   */
  async assertCanInviteMember(organizationId: string, tx: any): Promise<void> {
    await this.assertCanUseMemberSeat(organizationId, tx);
  }

  async assertCanAcceptInvitation(
    organizationId: string,
    tx: any,
  ): Promise<void> {
    await this.assertCanUseMemberSeat(organizationId, tx);
  }

  private async assertCanUseMemberSeat(organizationId: string, tx: any): Promise<void> {
    await this.lockOrganizationUsage(organizationId, tx);
    const { limits, state } = await this.resolveEffectiveLimits(organizationId, tx);

    if (!limits) {
      if ((state as string) === 'EXPIRED') {
        logger.warn(
          { organizationId },
          'Member invite blocked: trial expired',
        );
        throw new EntitlementError({
          message: 'Your trial has ended. Upgrade to Professional to continue inviting team members.',
          entitlementCode: 'TRIAL_EXPIRED',
          metadata: {
            upgradeUrl: `/organizations/${organizationId}/billing/checkout?planId=professional`,
          },
        });
      }

      logger.warn({ organizationId, state }, 'Member add blocked: no active subscription or trial');
      throw new EntitlementError({
        message: 'No active subscription or trial. Start a trial or subscribe to add team members.',
        entitlementCode: 'NO_ENTITLEMENT',
        metadata: {
          startTrialUrl: `/organizations/${organizationId}/billing/trial`,
        },
      });
    }

    // Grace period check - allow operation but log it
    if ((state as string) === 'GRACE_PERIOD') {
      logger.info(
        { organizationId },
        'Member invite during trial grace period - allowed',
      );
      return;
    }

    // Restricted-state gate (D-09): member:invite is blocked post-grace
    if (state === 'RESTRICTED' || state === 'UNPAID') {
      throw new EntitlementError({
        message: "Inviting new team members is not available while your subscription is restricted. Update your payment method to restore access.",
        entitlementCode: 'ACCESS_RESTRICTED',
      });
    }

    const activeMembers = await this.countActiveOrgMembers(organizationId, tx);
    const check = checkEntitlementLimit('teamMembers', activeMembers, limits);

    if (!check.allowed) {
      logger.info(
        { organizationId, current: activeMembers, limit: check.limit },
        'Organization invitation blocked: teamMembers limit exceeded',
      );
      throw new EntitlementError({
        message: check.message,
        entitlementCode: 'LIMIT_EXCEEDED',
        dimension: 'teamMembers',
        current: check.current,
        limit: check.limit,
      });
    }

    logger.debug({ organizationId, current: activeMembers, limit: check.limit }, 'Organization seat admitted by entitlement check');
  }
}

export const entitlementService = new EntitlementService();
