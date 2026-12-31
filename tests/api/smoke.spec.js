const { test, expect } = require('@playwright/test');

test('SEC-E10: /health returns only { status: "ok" }', async ({ request }) => {
  const res = await request.get('/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});

test('SEC-E02: X-Powered-By header is hidden', async ({ request }) => {
  const res = await request.get('/health');
  expect(res.headers()['x-powered-by']).toBeUndefined();
});

test('SEC-E08: Disallowed HTTP method TRACE returns 405', async ({ request }) => {
  const res = await request.fetch('/api/events', { method: 'TRACE' });
  expect(res.status()).toBe(405);
});
