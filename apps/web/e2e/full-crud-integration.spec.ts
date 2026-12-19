import { test, expect } from '@playwright/test';

const EMAIL = process.env.TEST_EMAIL || 'test-sitflow@gmail.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Khan.4582';

test.describe('Full Frontend-to-Backend CRUD Integration', () => {
  test('creates real records through UI across Operations, Planning, Field Ops, Pre-con, Procurement, Commercial, and Reports', async ({
    page,
  }) => {
    const tag = Date.now().toString().slice(-5);
    const pageErrors: string[] = [];
    const server5xx: string[] = [];
    let stepLabel = 'Login';

    page.on('pageerror', (err) => pageErrors.push(`[${stepLabel}] ${err.message}`));
    page.on('response', (res) => {
      if (res.url().includes('/api/v1/') && res.status() >= 500) {
        server5xx.push(`[${stepLabel}] ${res.status()} ${res.url()}`);
      }
    });

    const spaGo = async (url: string, label: string) => {
      stepLabel = label;
      await page.evaluate((u) => {
        window.history.pushState({}, '', u);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, url);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);
    };

    // ── Login ────────────────────────────────────────────────────────────────
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/org\/([0-9a-f-]+)/i, { timeout: 30_000 });
    const orgId = page.url().match(/\/org\/([0-9a-f-]+)/i)?.[1];
    expect(orgId).toBeTruthy();

    // ── 1. Operations: Supplier ──────────────────────────────────────────────
    await spaGo(`/org/${orgId}/suppliers`, 'Create Supplier');
    await page.getByRole('button', { name: /New supplier/i }).click();
    await page.getByPlaceholder('Company (Pvt) Ltd').fill(`Apex Steel ${tag} Ltd`);
    await page.locator('form input, div input').nth(1).fill(`Apex Steel ${tag}`);
    const supRes = page.waitForResponse(
      (r) => r.url().endsWith('/suppliers') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Create supplier/i }).click();
    expect((await supRes).status()).toBe(201);
    await expect(page.getByText(`Apex Steel ${tag}`).first()).toBeVisible();

    // ── 2. Operations: Subcontractor ─────────────────────────────────────────
    await spaGo(`/org/${orgId}/subcontractors`, 'Create Subcontractor');
    await page.getByRole('button', { name: /New subcontractor/i }).click();
    await page.getByPlaceholder('Al-Barkat Construction (Pvt) Ltd').fill(`Summit MEP ${tag} LLC`);
    // Fill display name (second text input in create panel)
    const subPanel = page.locator('div', { hasText: 'New subcontractor' }).filter({ has: page.getByPlaceholder('Al-Barkat Construction (Pvt) Ltd') }).last();
    await subPanel.locator('input').nth(1).fill(`Summit MEP ${tag}`);
    const subRes = page.waitForResponse(
      (r) => r.url().endsWith('/subcontractors') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Create subcontractor/i }).click();
    expect((await subRes).status()).toBe(201);
    await expect(page.getByText(`Summit MEP ${tag}`).first()).toBeVisible();

    // ── 3. Operations: Material ──────────────────────────────────────────────
    await spaGo(`/org/${orgId}/materials`, 'Create Material');
    await page.getByRole('button', { name: /New material/i }).click();
    const matPanel = page.locator('div', { hasText: 'Material code *' }).filter({ has: page.getByRole('button', { name: /Create material/i }) }).last();
    await matPanel.locator('input').nth(0).fill(`MAT-${tag}`);
    await matPanel.locator('input').nth(1).fill(`Portland Cement ${tag}`);
    await matPanel.locator('input').nth(2).fill('BAG');
    const matRes = page.waitForResponse(
      (r) => r.url().endsWith('/materials') && r.request().method() === 'POST',
    );
    await matPanel.getByRole('button', { name: /Create material/i }).click();
    expect((await matRes).status()).toBe(201);
    await expect(page.getByText(`Portland Cement ${tag}`).first()).toBeVisible();

    // ── 4. Operations: Tender ────────────────────────────────────────────────
    await spaGo(`/org/${orgId}/tenders`, 'Create Tender');
    await page.getByRole('button', { name: /New tender/i }).click();
    const tenderPanel = page.locator('div', { hasText: 'New tender opportunity' }).filter({ has: page.getByRole('button', { name: /Create tender/i }) }).last();
    await tenderPanel.locator('input').nth(0).fill(`Civic Center Phase ${tag}`);
    await tenderPanel.locator('input').nth(1).fill(`Metro Authority ${tag}`);
    await tenderPanel.locator('input[type="datetime-local"]').fill('2027-06-30T12:00');
    const tendRes = page.waitForResponse(
      (r) => r.url().endsWith('/tenders') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Create tender/i }).click();
    expect((await tendRes).status()).toBe(201);
    await expect(page.getByText(`Civic Center Phase ${tag}`).first()).toBeVisible();

    // ── Resolve active Project ID ────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects`, 'Open Project');
    const firstProj = page.locator(`a[href*="/org/${orgId}/projects/"]`).first();
    const projHref = await firstProj.getAttribute('href');
    const projectId = projHref?.match(/\/projects\/([0-9a-f-]+)/i)?.[1];
    expect(projectId).toBeTruthy();

    // ── 5. Planning: Phase ───────────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/phases`, 'Create Phase');
    await page.getByRole('button', { name: /Add phase/i }).click();
    await page.getByPlaceholder('Phase name').fill(`Superstructure ${tag}`);
    const phaseRes = page.waitForResponse(
      (r) => r.url().endsWith('/phases') && r.request().method() === 'POST',
    );
    await page.locator('form button[type="submit"]').click();
    expect((await phaseRes).status()).toBe(201);
    await expect(page.getByText(`Superstructure ${tag}`).first()).toBeVisible();

    // ── 6. Planning: Cost Code ───────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/cost-codes`, 'Create Cost Code');
    await page.getByRole('button', { name: /Add code/i }).click();
    await page.getByPlaceholder('CODE-01').fill(`CC-${tag}`);
    await page.getByPlaceholder('Description (optional)').fill(`Concrete Work ${tag}`);
    const ccRes = page.waitForResponse(
      (r) => r.url().endsWith('/cost-codes') && r.request().method() === 'POST',
    );
    await page.locator('form button[type="submit"]').click();
    expect((await ccRes).status()).toBe(201);
    await expect(page.getByText(`CC-${tag}`).first()).toBeVisible();

    // ── 7. Planning: Task ────────────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/tasks`, 'Create Task');
    await page.getByRole('button', { name: /Add task/i }).click();
    await page.getByPlaceholder('Task name').fill(`Pour Slab ${tag}`);
    const taskRes = page.waitForResponse(
      (r) => r.url().endsWith('/tasks') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Create task/i }).click();
    expect((await taskRes).status()).toBe(201);
    await expect(page.getByText(`Pour Slab ${tag}`).first()).toBeVisible();

    // ── 8. Field Ops: Issue ──────────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/issues`, 'Create Issue');
    await page.getByRole('button', { name: /Report issue|New issue/i }).click();
    await page.getByPlaceholder('Brief description of the issue').fill(`Rebar Spacing Check ${tag}`);
    const issueRes = page.waitForResponse(
      (r) => r.url().endsWith('/issues') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Report issue|Create issue|Submit/i }).last().click();
    expect((await issueRes).status()).toBe(201);

    // ── 9. Field Ops: RFI (Create + Detail + Submit) ─────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/rfis`, 'Create & Submit RFI');
    await page.getByRole('button', { name: /New RFI/i }).click();
    const rfiPanel = page.locator('div', { hasText: 'New RFI' }).filter({ has: page.getByRole('button', { name: /Create RFI/i }) }).last();
    await rfiPanel.locator('input').first().fill(`Slab Thickness Clarification ${tag}`);
    await rfiPanel.locator('textarea').fill(`Please confirm slab thickness at Grid B-${tag}.`);
    const rfiCreateRes = page.waitForResponse(
      (r) => r.url().endsWith('/rfis') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Create RFI/i }).click();
    expect((await rfiCreateRes).status()).toBe(201);
    // Detail view should render with Submit RFI button
    const submitRfiBtn = page.getByRole('button', { name: /Submit RFI/i });
    await expect(submitRfiBtn).toBeVisible({ timeout: 10_000 });
    const rfiSubRes = page.waitForResponse(
      (r) => r.url().includes('/rfis/') && r.url().endsWith('/submit') && r.request().method() === 'POST',
    );
    await submitRfiBtn.click();
    expect((await rfiSubRes).status()).toBe(200);
    await expect(page.getByText('OPEN').first()).toBeVisible();

    // ── 10. Field Ops: Submittal ─────────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/submittals`, 'Create Submittal');
    await page.getByRole('button', { name: /New submittal/i }).click();
    const subMittalPanel = page.locator('div', { hasText: 'New submittal' }).filter({ has: page.getByRole('button', { name: /^Create$/i }) }).last();
    await subMittalPanel.locator('input').first().fill(`Concrete Mix Design ${tag}`);
    const submRes = page.waitForResponse(
      (r) => r.url().endsWith('/submittals') && r.request().method() === 'POST',
    );
    await subMittalPanel.getByRole('button', { name: /^Create$/i }).click();
    expect((await submRes).status()).toBe(201);
    await expect(page.getByText(`Concrete Mix Design ${tag}`).first()).toBeVisible();

    // ── 11. Pre-construction: Proposal ───────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/preconstruction/proposals`, 'Create Proposal');
    await page.getByRole('button', { name: /New proposal/i }).click();
    const propPanel = page.locator('div', { hasText: 'New proposal' }).filter({ has: page.getByRole('button', { name: /Create/i }) }).last();
    await propPanel.locator('input').first().fill(`Fit-Out Proposal ${tag}`);
    const propRes = page.waitForResponse(
      (r) => r.url().endsWith('/proposals') && r.request().method() === 'POST',
    );
    await propPanel.getByRole('button', { name: /Create/i }).last().click();
    expect((await propRes).status()).toBe(201);

    // ── 12. Commercial: Change Order ─────────────────────────────────────────
    await spaGo(`/org/${orgId}/projects/${projectId}/commercial/change-orders`, 'Create Change Order');
    await page.getByRole('button', { name: /New change order/i }).click();
    const coPanel = page.locator('div', { hasText: 'Cost Code *' }).filter({ has: page.getByRole('button', { name: /Create/i }) }).last();
    await coPanel.locator('input').first().fill(`Additional Excavation ${tag}`);
    const costCodeSelect = coPanel.locator('select').first();
    const firstValidOpt = await costCodeSelect.locator('option').nth(1).getAttribute('value').catch(() => null);
    if (firstValidOpt) {
      await costCodeSelect.selectOption(firstValidOpt);
    }
    await coPanel.getByPlaceholder('0.00').fill('15000.00');
    const coRes = page.waitForResponse(
      (r) => r.url().endsWith('/change-orders') && r.request().method() === 'POST',
    );
    await coPanel.getByRole('button', { name: /Create/i }).last().click();
    expect((await coRes).status()).toBe(201);

    // ── 13. Reports: Portfolio & Executive ───────────────────────────────────
    await spaGo(`/org/${orgId}/reports/portfolio`, 'Verify Portfolio Report');
    await expect(page.getByRole('heading', { name: /Portfolio report/i })).toBeVisible();
    await spaGo(`/org/${orgId}/projects/${projectId}/reports/executive`, 'Verify Executive Report');

    expect(pageErrors, `Page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(server5xx, `5xx errors: ${server5xx.join('\n')}`).toEqual([]);
  });
});
