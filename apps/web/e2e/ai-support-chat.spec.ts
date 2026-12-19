import { test, expect } from '@playwright/test';

const EMAIL = process.env.TEST_EMAIL || 'test-sitflow@gmail.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Khan.4582';

test('AI Support Chat: same-thread follow-ups, SiteFlow-only guardrail, clean formatting, and Agent Runs filtering', async ({
  page,
}) => {
  let createConvCount = 0;

  page.on('response', (res) => {
    if (res.url().endsWith('/ai/conversations') && res.request().method() === 'POST') {
      createConvCount += 1;
    }
  });

  await page.goto('/login');
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/org\/([0-9a-f-]+)/i, { timeout: 30_000 });
  const orgId = page.url().match(/\/org\/([0-9a-f-]+)/i)?.[1];
  expect(orgId).toBeTruthy();

  await page.evaluate((url) => {
    window.history.pushState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, `/org/${orgId}/ai/chat?agent=support`);
  await page.waitForLoadState('networkidle');

  const input = page.getByPlaceholder(/Ask Support Chat/i);
  await expect(input).toBeVisible({ timeout: 10_000 });

  // 1. First message (SiteFlow question)
  await input.fill('How do I create my first project in SiteFlow?');
  const msg1Res = page.waitForResponse(
    (r) =>
      r.url().includes('/ai/conversations/') &&
      r.url().endsWith('/messages') &&
      r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Send message' }).click();
  expect((await msg1Res).status()).toBe(202);
  expect(createConvCount).toBe(1);

  // Wait for assistant reply and re-enabled input
  await expect(input).toBeEnabled({ timeout: 45_000 });
  const chatBody1 = await page.locator('body').innerText();
  expect(chatBody1).not.toContain('**');
  expect(chatBody1).toMatch(/Projects/i);

  // 2. Second message via Enter key (off-topic guardrail test) — MUST stay in same conversation
  await input.fill('What is the capital of France?');
  const msg2Res = page.waitForResponse(
    (r) =>
      r.url().includes('/ai/conversations/') &&
      r.url().endsWith('/messages') &&
      r.request().method() === 'POST',
  );
  await input.press('Enter');
  expect((await msg2Res).status()).toBe(202);
  expect(createConvCount, 'Follow-up message must reuse same conversation').toBe(1);

  await expect(input).toBeEnabled({ timeout: 45_000 });
  const chatBody2 = await page.locator('body').innerText();
  expect(chatBody2).toMatch(/SiteFlow/i);

  // 3. Agent Runs page should exclude 'support' runs
  await page.evaluate((url) => {
    window.history.pushState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, `/org/${orgId}/ai/runs`);
  await page.waitForLoadState('networkidle');
  const tableText = await page.locator('table').innerText();
  expect(tableText).not.toMatch(/\bsupport\b/);
});
