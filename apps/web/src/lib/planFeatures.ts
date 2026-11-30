import type { PlanId, PlanLimits } from '@siteflow/shared';

export type ModuleFeatureKey = keyof PlanLimits['features'];
export type AiCapabilityKey =
  | 'ai.supportChat'
  | 'ai.specialistAgents'
  | 'ai.coordinatorRouting'
  | 'ai.apiRuns'
  | 'ai.voiceInput'
  | 'ai.memoryAndLearning'
  | 'ai.bindingApprovals';

export type PlanGateKey = ModuleFeatureKey | AiCapabilityKey;

export interface PlanFeatureMeta {
  title: string;
  requiredPlan: Exclude<PlanId, 'trial'>;
  requiredPlanLabel: string;
  description: string;
}

export const PLAN_FEATURE_META: Record<PlanGateKey, PlanFeatureMeta> = {
  documentAi: {
    title: 'Document AI & BOQ Extraction',
    requiredPlan: 'starter',
    requiredPlanLabel: 'Starter',
    description:
      'Automated invoice OCR, document analysis, and BOQ extraction are included on Starter, Professional, and Enterprise plans.',
  },
  procurementChain: {
    title: 'Full Procurement Chain',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'End-to-end Material Requests, Vendor Quotes, Approvals, Purchase Orders, Deliveries, and Committed Costs require Professional or Enterprise.',
  },
  subcontractorMgmt: {
    title: 'Subcontractor Management & Retainage',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Project subcontractor assignments, performance tracking, and certified retainage workflows require Professional or Enterprise.',
  },
  changeOrders: {
    title: 'Change Order Workflows',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Formal change order creation, review, approval, and budget impact tracking require Professional or Enterprise.',
  },
  aiaPaymentApps: {
    title: 'AIA Payment Applications & SOV',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Schedule of Values, AIA G702/G703 payment applications, and invoice settlement workflows require Professional or Enterprise.',
  },
  costControl: {
    title: 'Cost Control & Financial Summaries',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Budget vs. committed vs. actual cost control, cost transactions, and commercial/financial summaries require Professional or Enterprise.',
  },
  conversationalAi: {
    title: 'Specialist AI Agents',
    requiredPlan: 'starter',
    requiredPlanLabel: 'Starter',
    description:
      'Free Trial includes Dashboard Support Chat only. Upgrade to Starter ($20/mo) or above to unlock all 5 live project-data AI agents.',
  },
  advancedReporting: {
    title: 'Portfolio & Executive Reporting',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Cross-project portfolio health dashboards, executive summaries, and scheduled report exports require Professional or Enterprise.',
  },
  'ai.supportChat': {
    title: 'Dashboard Support Chat',
    requiredPlan: 'starter',
    requiredPlanLabel: 'Starter',
    description: 'Interactive dashboard help and workflow guidance.',
  },
  'ai.specialistAgents': {
    title: '5 Specialist AI Agents',
    requiredPlan: 'starter',
    requiredPlanLabel: 'Starter',
    description:
      'Cost & Finance, Procurement, Safety & Compliance, Estimating & BOQ, and Reports agents are available on Starter, Professional, and Enterprise plans. Free Trial includes Dashboard Support Chat only.',
  },
  'ai.coordinatorRouting': {
    title: 'Coordinator Auto-Routing',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Automatic multi-agent Coordinator routing across domains requires Professional or Enterprise. On Starter, select any of the 5 specialist agents directly.',
  },
  'ai.apiRuns': {
    title: 'Direct API Agent Runs',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Programmatic agent run execution and automation require Professional or Enterprise.',
  },
  'ai.voiceInput': {
    title: 'Voice AI Input',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Voice recording and transcription for AI agent conversations require Professional or Enterprise.',
  },
  'ai.memoryAndLearning': {
    title: 'AI Memory & Knowledge Learning',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Persistent workspace AI memory and organization knowledge approvals require Professional or Enterprise.',
  },
  'ai.bindingApprovals': {
    title: 'AI Action Approvals',
    requiredPlan: 'professional',
    requiredPlanLabel: 'Professional',
    description:
      'Human-in-the-loop binding tool approvals for AI agents require Professional or Enterprise.',
  },
};

export const PLAN_DISPLAY_NAMES: Record<PlanId | 'none', string> = {
  trial: 'Free Trial',
  starter: 'Starter',
  professional: 'Professional',
  enterprise: 'Enterprise',
  none: 'No Plan',
};
