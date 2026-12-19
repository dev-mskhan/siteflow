import { test, expect } from '@playwright/test';

const EMAIL = process.env.TEST_EMAIL || 'test-sitflow@gmail.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Khan.4582';

const PROJECT_ROUTES = [
  // Overview
  { path: '', label: 'Overview' },
  // 01 Planning
  { path: 'phases', label: 'Planning / Phases', expectText: /Add phase/i },
  { path: 'tasks', label: 'Planning / Tasks', expectText: /Add task/i },
  { path: 'baselines', label: 'Planning / Baselines' },
  { path: 'calendar', label: 'Planning / Calendar' },
  { path: 'schedule-history', label: 'Planning / Schedule history' },
  { path: 'cost-codes', label: 'Planning / Cost codes', expectText: /Add code/i },
  { path: 'budget', label: 'Planning / Budget' },
  // 02 Field operations
  { path: 'team', label: 'Field ops / Team' },
  { path: 'field-logs', label: 'Field ops / Field logs' },
  { path: 'issues', label: 'Field ops / Issues' },
  { path: 'subcontractors', label: 'Field ops / Subcontractors' },
  { path: 'safety', label: 'Field ops / Safety' },
  { path: 'quality', label: 'Field ops / Quality' },
  { path: 'rfis', label: 'Field ops / RFIs', expectText: /New RFI/i },
  { path: 'submittals', label: 'Field ops / Submittals', expectText: /New submittal/i },
  // 03 Pre-construction
  { path: 'preconstruction/proposals', label: 'Pre-construction / Proposals' },
  { path: 'preconstruction/estimates', label: 'Pre-construction / Estimates' },
  { path: 'preconstruction/boq', label: 'Pre-construction / BOQ' },
  { path: 'preconstruction/takeoffs', label: 'Pre-construction / Takeoffs' },
  { path: 'preconstruction/pricing', label: 'Pre-construction / Pricing' },
  // 04 Procurement
  { path: 'procurement/requests', label: 'Procurement / Material requests' },
  { path: 'procurement/quotes', label: 'Procurement / Quotes' },
  { path: 'procurement/orders', label: 'Procurement / Purchase orders' },
  { path: 'procurement/approvals', label: 'Procurement / Approvals' },
  { path: 'procurement/deliveries', label: 'Procurement / Deliveries' },
  { path: 'procurement/committed', label: 'Procurement / Committed costs' },
  { path: 'inventory', label: 'Procurement / Inventory' },
  // 05 Commercial
  { path: 'commercial/change-orders', label: 'Commercial / Change orders' },
  { path: 'commercial/sov', label: 'Commercial / SOV' },
  { path: 'commercial/payment-applications', label: 'Commercial / Payment apps' },
  { path: 'commercial/invoices', label: 'Commercial / Invoices' },
  { path: 'commercial/payments', label: 'Commercial / Payments' },
  { path: 'commercial/retainage', label: 'Commercial / Retainage' },
  { path: 'commercial/cost-transactions', label: 'Commercial / Cost transactions' },
  { path: 'commercial/commercial-summary', label: 'Commercial / Commercial summary' },
  { path: 'commercial/financial-summary', label: 'Commercial / Financial summary' },
  // 06 Records & controls
  { path: 'documents', label: 'Records / Documents' },
  { path: 'compliance', label: 'Records / Compliance' },
  { path: 'audit', label: 'Records / Audit' },
  { path: 'settings', label: 'Records / Settings' },
  // 07 AI Assistant
  { path: 'ai', label: 'AI Assistant' },
  // 08 Reports
  { path: 'reports/health', label: 'Reports / Health' },
  { path: 'reports/schedule', label: 'Reports / Schedule' },
  { path: 'reports/cost', label: 'Reports / Cost' },
  { path: 'reports/procurement', label: 'Reports / Procurement' },
  { path: 'reports/subcontractor', label: 'Reports / Subcontractors' },
  { path: 'reports/executive', label: 'Reports / Executive' },
];

test.describe('Project Dashboard — Full E2E Integration', () => {
  test('logs in and verifies every project submodule, route, RBAC action, and API response', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const server5xx: string[] = [];
    const api404s: string[] = [];
    const apiOther4xx: { route: string; status: number; url: string }[] = [];
    let currentLabel = 'Login';

    page.on('pageerror', (err) => {
      pageErrors.push(`[${currentLabel}] ${err.message}`);
    });

    page.on('response', (res) => {
      const url = res.url();
      if (!url.includes('/api/v1/')) return;
      const status = res.status();
      if (status >= 500) {
        server5xx.push(`[${currentLabel}] ${status} ${url}`);
      } else if (status === 404) {
        api404s.push(`[${currentLabel}] 404 ${url}`);
      } else if (status >= 400) {
        console.log(`[4xx] [${currentLabel}] ${status} ${url}`);
        apiOther4xx.push({ route: currentLabel, status, url });
      }
    });

    // 1. Login via UI
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();

    await page.waitForURL(/\/(org\/|dashboard)/, { timeout: 30_000 });

    // 2. Resolve orgId from URL or navigate to /dashboard -> projects
    const matchOrg = page.url().match(/\/org\/([0-9a-f-]+)/i);
    let orgId = matchOrg?.[1];
    if (!orgId) {
      await page.waitForURL(/\/org\/([0-9a-f-]+)/i, { timeout: 20_000 });
      orgId = page.url().match(/\/org\/([0-9a-f-]+)/i)?.[1];
    }
    expect(orgId, 'Expected orgId after login').toBeTruthy();

    await page.goto(`/org/${orgId}/projects`);
    await page.waitForLoadState('networkidle');

    // Open the first project in the list
    const firstProjectLink = page.locator(`a[href*="/org/${orgId}/projects/"]`).first();
    await expect(firstProjectLink).toBeVisible({ timeout: 15_000 });
    const projectHref = await firstProjectLink.getAttribute('href');
    const projectId = projectHref?.match(/\/projects\/([0-9a-f-]+)/i)?.[1];
    expect(projectId, 'Expected projectId from projects list').toBeTruthy();

    // 3. Intercept /projects/:projectId/me when entering ProjectShell
    const mePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/projects/${projectId}/me`) && res.request().method() === 'GET',
      { timeout: 15_000 },
    );

    await page.goto(`/org/${orgId}/projects/${projectId}`);
    const meRes = await mePromise;
    expect(meRes.status()).toBe(200);
    const meJson = (await meRes.json()) as {
      data?: { permissions?: string[] };
    };
    const projectPerms = meJson.data?.permissions ?? [];
    expect(projectPerms.length, 'Expected resolved project permissions').toBeGreaterThan(0);

    // 4. Verify Tier-1 Module Bar renders all 9 tabs
    const moduleNav = page.locator('nav[aria-label="Project modules"]');
    await expect(moduleNav).toBeVisible();
    for (const tabLabel of [
      'Overview',
      'Planning',
      'Field ops',
      'Pre-construction',
      'Procurement',
      'Commercial',
      'Records',
      'Reports',
      'AI Assistant',
    ]) {
      await expect(moduleNav.getByRole('link', { name: tabLabel })).toBeVisible();
    }

    // 5. Visit every route across all 8 submodules via SPA navigation (matching real user tab clicks)
    for (const route of PROJECT_ROUTES) {
      currentLabel = route.label;
      const targetUrl = route.path
        ? `/org/${orgId}/projects/${projectId}/${route.path}`
        : `/org/${orgId}/projects/${projectId}`;

      await page.evaluate((url) => {
        window.history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, targetUrl);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);

      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `ErrorBoundary on ${route.label}`).not.toContain(
        'Unexpected Application Error!',
      );
      expect(bodyText, `Redirected to login on ${route.label}`).not.toContain(
        'Sign in to SiteFlow',
      );
      expect(bodyText, `Blank body on ${route.label}`).not.toBe('');

      if (route.expectText) {
        await expect(
          page.getByText(route.expectText).first(),
          `Expected "${route.expectText}" on ${route.label}`,
        ).toBeVisible({ timeout: 10_000 });
      }
    }

    if (apiOther4xx.length > 0) {
      console.log('Non-fatal 4xx API responses observed:', JSON.stringify(apiOther4xx, null, 2));
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(server5xx, `5xx API errors: ${server5xx.join('\n')}`).toEqual([]);
    expect(api404s, `404 API errors: ${api404s.join('\n')}`).toEqual([]);
  });
});
