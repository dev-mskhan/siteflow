import { useParams } from 'react-router-dom';
import { APPROVED_LIMITS, type PlanId, type PlanLimits } from '@siteflow/shared';
import { useGetBillingStatusQuery } from '../features/billing/billingApi';
import { usePermission } from '../features/org/usePermission';
import { useAppSelector } from '../app/store';
import type { PlanGateKey } from '../lib/planFeatures';

export type EffectivePlanId = PlanId | 'none';

export function useBillingStatus() {
  const { orgId } = useParams<{ orgId: string }>();
  const canReadBilling = usePermission('billing:read');
  const bootstrapEntitlements = useAppSelector((s) => s.org.entitlements);

  const { data: queriedBilling, isLoading, isError, refetch } = useGetBillingStatusQuery(
    { orgId: orgId! },
    { skip: !orgId || !canReadBilling },
  );

  const billing = canReadBilling
    ? (queriedBilling ?? bootstrapEntitlements ?? undefined)
    : (bootstrapEntitlements ?? undefined);

  const billingState = billing?.billingState ?? 'none';

  const planId: EffectivePlanId = (() => {
    if (!billing) return 'none';
    if (billing.planId) return billing.planId;
    if (billing.subscription?.planId) return billing.subscription.planId as PlanId;
    if (billingState === 'trial' || billingState === 'trial_grace') return 'trial';
    return 'none';
  })();

  const hasPaidPeriodRemaining =
    billingState === 'canceled' &&
    Boolean(billing?.subscription?.currentPeriodEnd) &&
    new Date(billing!.subscription!.currentPeriodEnd!) > new Date();

  const isTrial = billingState === 'trial' || billingState === 'trial_grace';
  const isExpired =
    billingState === 'trial_expired' ||
    (billingState === 'canceled' && !hasPaidPeriodRemaining);
  const isPastDue = billingState === 'past_due';
  const isActive =
    billingState === 'active' ||
    billingState === 'trial' ||
    billingState === 'trial_grace' ||
    hasPaidPeriodRemaining;
  const trialDaysLeft = billing?.trial?.daysRemaining ?? 0;
  const graceDaysLeft = billing?.trial?.gracePeriodRemainingDays ?? 0;

  const limits: PlanLimits | null = (() => {
    if (billing?.limits) return billing.limits;
    if (planId !== 'none' && !isExpired) {
      return APPROVED_LIMITS[planId] ?? null;
    }
    return null;
  })();

  function isFeatureAvailable(key: PlanGateKey): boolean {
    // Only fall back to permissive when neither billing query nor bootstrap entitlements exist (e.g. dev bypass)
    if (!billing) return !canReadBilling;
    if (!limits || isExpired) return false;

    if (key.startsWith('ai.')) {
      const aiKey = key.slice(3) as keyof PlanLimits['ai'];
      const val = limits.ai?.[aiKey];
      return typeof val === 'boolean' ? val : false;
    }
    const featureKey = key as keyof PlanLimits['features'];
    return Boolean(limits.features?.[featureKey]);
  }

  function canUseAgent(agentId: string): boolean {
    if (agentId === 'support') return isFeatureAvailable('ai.supportChat');
    if (agentId === 'coordinator') return isFeatureAvailable('ai.coordinatorRouting');
    return isFeatureAvailable('ai.specialistAgents');
  }

  return {
    billing,
    billingState,
    planId,
    limits,
    isLoading,
    isError,
    canReadBilling,
    isTrial,
    isExpired,
    isPastDue,
    isActive,
    trialDaysLeft,
    graceDaysLeft,
    isFeatureAvailable,
    canUseAgent,
    refetch,
  };
}
