import { test, expect } from '@playwright/test';

const EMAIL = process.env.TEST_EMAIL || 'test-sitflow@gmail.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Khan.4582';

test.describe('Operations, Reports & Pro Plan E2E', () => {
  test('tests billing upgrade flow, Operations module, Reports, and Pro-gated features', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const server5xx: string[] = [];
    const api404s: string[] = [];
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
      }
    });

    const spaGo = async (url: string, label: string) => {
      currentLabel = label;
      await page.evaluate((u) => {
        window.history.pushState({}, '', u);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, url);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);
      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `ErrorBoundary on ${label}`).not.toContain(
        'Unexpected Application Error!',
      );
      expect(bodyText, `Redirected to login on ${label}`).not.toContain(
        'Sign in to SiteFlow',
      );
      expect(bodyText, `Blank body on ${label}`).not.toBe('');
      return bodyText;
    };

    // 1. Login
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/org\/([0-9a-f-]+)/i, { timeout: 30_000 });
    const orgId = page.url().match(/\/org\/([0-9a-f-]+)/i)?.[1];
    expect(orgId).toBeTruthy();

    // Fetch current /me entitlements
    const meData = await page.evaluate(async (oid) => {
      const r = await fetch(`/api/v1/organizations/${oid}/me`, { credentials: 'include' });
      return r.json();
    }, orgId!);
    let features = meData?.data?.entitlements?.limits?.features ?? {};
    const billingState = meData?.data?.entitlements?.billingState;
    const planId = meData?.data?.entitlements?.planId;
    console.log('Initial billing state:', { billingState, planId, features });

    // 2. Check Billing & upgrade to Professional via real Stripe Checkout if not active Pro
    await spaGo(`/org/${orgId}/settings/billing`, 'Billing & Plan');
    const proCard = page.getByText('Professional', { exact: false }).first();
    await expect(proCard).toBeVisible();

    if (!features.advancedReporting) {
      const subscribeBtn = page.getByRole('button', { name: /Subscribe/i }).first();
      const subBtnVisible = await subscribeBtn.isVisible().catch(() => false);
      console.log('Subscribe button visible:', subBtnVisible);
      if (subBtnVisible) {
        await proCard.click().catch(() => {});
        const checkoutResPromise = page
          .waitForResponse((r) => r.url().includes('/billing/checkout'), { timeout: 10000 })
          .catch(() => null);
        await subscribeBtn.click();
        const checkoutRes = await checkoutResPromise;
        console.log('Checkout API status:', checkoutRes?.status());
        if (checkoutRes && checkoutRes.status() === 201) {
          await page.waitForURL(/checkout\.stripe\.com/, {
            timeout: 30_000,
            waitUntil: 'domcontentloaded',
          });
          // Stripe's hosted checkout renders card inputs inside an iframe
          let cardFrame: import('@playwright/test').Frame | null = null;
          for (let i = 0; i < 30; i++) {
            for (const f of page.frames()) {
              const visible = await f
                .getByRole('textbox', { name: 'Card number' })
                .isVisible()
                .catch(() => false);
              if (visible) {
                cardFrame = f;
                break;
              }
            }
            if (cardFrame) break;
            await page.waitForTimeout(500);
          }
          expect(cardFrame, 'Expected Stripe card iframe').toBeTruthy();

          await cardFrame!.getByRole('textbox', { name: 'Card number' }).fill('4242424242424242');
          await cardFrame!.getByRole('textbox', { name: 'Expiration (MM/YY)' }).fill('12/28');
          await cardFrame!.getByRole('textbox', { name: 'Security code' }).fill('424');
          const nameInput = cardFrame!.getByRole('textbox', { name: 'Name on card' });
          if (await nameInput.isVisible().catch(() => false)) {
            await nameInput.fill('Test Smith');
          }
          const payBtn = cardFrame!
            .getByRole('button', { name: /^(Subscribe|Pay)/i })
            .first();
          await payBtn.click();

          await page.waitForURL(/localhost:3001/, {
            timeout: 60_000,
            waitUntil: 'domcontentloaded',
          });
          await page.waitForLoadState('networkidle');

          // Poll /me until Stripe webhook (via ngrok + immediate worker) unlocks Pro features
          for (let attempt = 0; attempt < 20; attempt++) {
            const refreshed = await page.evaluate(async (oid) => {
              const r = await fetch(`/api/v1/organizations/${oid}/me`, { credentials: 'include' });
              return r.json();
            }, orgId!);
            const nextFeatures = refreshed?.data?.entitlements?.limits?.features ?? {};
            if (nextFeatures.advancedReporting) {
              features = nextFeatures;
              console.log('Upgraded to Professional! Unlocked features:', features);
              break;
            }
            await page.waitForTimeout(1500);
          }
        }
      }
    }

    // Re-enter app shell with fresh org context so Redux OrgBootstrap picks up new entitlements
    await page.goto(`/org/${orgId}/dashboard`);
    await page.waitForLoadState('networkidle');

    // 3. Operations Module — Suppliers
    await spaGo(`/org/${orgId}/suppliers`, 'Operations / Suppliers');
    await expect(page.getByRole('heading', { name: /Suppliers/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /New supplier|Add supplier/i }).first()).toBeVisible();
    const supplierLink = page.locator(`a[href*="/org/${orgId}/suppliers/"]`).first();
    if (await supplierLink.isVisible().catch(() => false)) {
      const href = await supplierLink.getAttribute('href');
      if (href) {
        await spaGo(href, 'Operations / Supplier Detail');
      }
    }

    // 4. Operations Module — Subcontractors
    const subText = await spaGo(`/org/${orgId}/subcontractors`, 'Operations / Subcontractors');
    if (features.subcontractorMgmt) {
      await expect(page.getByRole('heading', { name: /Subcontractors/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /New subcontractor/i })).toBeVisible();
      const subLink = page.locator(`a[href*="/org/${orgId}/subcontractors/"]`).first();
      if (await subLink.isVisible().catch(() => false)) {
        const href = await subLink.getAttribute('href');
        if (href) {
          await spaGo(href, 'Operations / Subcontractor Detail');
        }
      }
    } else {
      expect(subText).toMatch(/Upgrade|Pro|Subcontractor/i);
    }

    // 5. Operations Module — Materials
    await spaGo(`/org/${orgId}/materials`, 'Operations / Materials');
    await expect(page.getByRole('heading', { name: /Materials/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Add material|New material/i }).first()).toBeVisible();

    // 6. Operations Module — Tenders
    await spaGo(`/org/${orgId}/tenders`, 'Operations / Tenders');
    await expect(page.getByRole('heading', { name: /Tenders/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /New tender/i })).toBeVisible();
    const tenderLink = page.locator(`a[href*="/org/${orgId}/tenders/"]`).first();
    if (await tenderLink.isVisible().catch(() => false)) {
      const href = await tenderLink.getAttribute('href');
      if (href) {
        await spaGo(href, 'Operations / Tender Detail');
      }
    }

    // 7. Reports Module — Portfolio Report
    const portText = await spaGo(`/org/${orgId}/reports/portfolio`, 'Reports / Portfolio');
    if (features.advancedReporting) {
      await expect(page.getByRole('heading', { name: /Portfolio report/i })).toBeVisible();
    } else {
      expect(portText).toMatch(/Upgrade|Pro|Advanced Reporting/i);
    }

    // 8. Project-level Reports + Pro-gated Project Submodules
    await spaGo(`/org/${orgId}/projects`, 'Projects List');
    const firstProj = page.locator(`a[href*="/org/${orgId}/projects/"]`).first();
    await expect(firstProj).toBeVisible();
    const projHref = await firstProj.getAttribute('href');
    const projectId = projHref?.match(/\/projects\/([0-9a-f-]+)/i)?.[1];
    expect(projectId).toBeTruthy();

    for (const r of ['health', 'schedule', 'cost', 'procurement', 'subcontractor', 'executive']) {
      await spaGo(`/org/${orgId}/projects/${projectId}/reports/${r}`, `Project Reports / ${r}`);
    }

    for (const p of [
      'commercial/change-orders',
      'commercial/sov',
      'commercial/payment-applications',
      'procurement/requests',
      'procurement/orders',
      'inventory',
    ]) {
      await spaGo(`/org/${orgId}/projects/${projectId}/${p}`, `Project Pro / ${p}`);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(server5xx, `5xx API errors: ${server5xx.join('\n')}`).toEqual([]);
    expect(api404s, `404 API errors: ${api404s.join('\n')}`).toEqual([]);
  });
});
