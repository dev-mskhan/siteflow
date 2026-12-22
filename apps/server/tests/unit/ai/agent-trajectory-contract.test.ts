import { describe, it, expect } from 'vitest';
import {
  sanitizeUserFacingText,
  enforceFigureProvenance,
} from '../../../src/modules/ai/guardrails/output-guard.js';
import { getAgent, listAgents } from '../../../src/modules/ai/core/agent-registry.js';
import { getTool } from '../../../src/modules/ai/tools/tool-registry.js';

// Register all tools by importing tool definitions
import '../../../src/modules/ai/tools/definitions/cost.tools.js';
import '../../../src/modules/ai/tools/definitions/procurement.tools.js';
import '../../../src/modules/ai/tools/definitions/compliance.tools.js';
import '../../../src/modules/ai/tools/definitions/estimating-boq.tools.js';
import '../../../src/modules/ai/tools/definitions/knowledge.tools.js';

describe('Tier 1: AI Agent Contracts, Guardrails & Provenance', () => {
  it('scrubs raw database UUIDs and replaces projectId with human-readable project label', () => {
    const projectId = '097c98cb-9457-4786-bc95-e7b8e8644a40';
    const budgetId = 'f07ae507-18a7-4ea0-9b4c-0fba20770ee9';
    const raw = `For project ${projectId}, starter phase budget (${budgetId}, revision 1) is 120000.00 USD.`;

    const clean = sanitizeUserFacingText(raw, {
      projectId,
      projectLabel: 'sample project (PRJ-0001)',
    });

    expect(clean).toContain('sample project (PRJ-0001)');
    expect(clean).not.toContain(projectId);
    expect(clean).not.toContain(budgetId);
    expect(clean).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('allows array-length counts and non-numeric "Unavailable" labels in enforceFigureProvenance', () => {
    const toolResults = [
      {
        purchaseOrders: [{ poNumber: 'PO-TEST-001', status: 'DRAFT' }],
      },
    ];

    expect(() =>
      enforceFigureProvenance(
        [
          { label: 'Open Purchase Orders', value: 1 },
          { label: 'Forecast', value: 'Unavailable', currency: 'USD' },
        ],
        toolResults,
        'procurement',
      ),
    ).not.toThrow();
  });

  it('rejects invented numeric figures in enforceFigureProvenance', () => {
    const toolResults = [{ purchaseOrders: [{ poNumber: 'PO-TEST-001' }] }];

    expect(() =>
      enforceFigureProvenance(
        [{ label: 'Invented Total', value: '999999.00', currency: 'USD' }],
        toolResults,
        'cost-financial',
      ),
    ).toThrow(/Figure provenance violation/);
  });

  it('registers all 7 production agents with valid non-mock RBAC permissions on their tools', () => {
    const expectedAgents = [
      'support',
      'cost-financial',
      'procurement',
      'compliance',
      'estimating-boq',
      'reports',
      'coordinator',
    ];
    const registered = listAgents().map((a) => a.name);
    for (const name of expectedAgents) {
      expect(registered).toContain(name);
      const manifest = getAgent(name)!;
      expect(manifest.outputSchema).toBeDefined();
    }

    // Verify domain tools use seeded RBAC keys (project:read / document:read), not unseeded dot-keys
    const domainTools = [
      'get_financial_summary',
      'list_purchase_orders',
      'check_delivery_status',
      'list_safety_events',
      'list_permits',
      'list_boqs',
      'list_estimates',
      'list_cost_codes',
    ];
    for (const toolName of domainTools) {
      const def = getTool(toolName);
      expect(def, `Tool ${toolName} must be registered`).toBeDefined();
      expect(['project:read', 'document:read', '']).toContain(def!.requiredPermission);
    }
  });
});
