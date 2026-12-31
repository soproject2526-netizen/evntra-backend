const { test, expect } = require('@playwright/test');

test.describe('SEC-G: Payments, Orders & Webhook Safety (Unauthenticated / Tamper Checks)', () => {
  test('SEC-G09: Razorpay webhook with invalid signature returns 401', async ({ request }) => {
    const res = await request.post('/api/payments/razorpay/webhook', {
      headers: { 'x-razorpay-signature': '0'.repeat(64) },
      data: {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_fake', order_id: 'order_fake' } } },
      },
    });
    expect(res.status()).toBe(401);
  });

  test('SEC-G12: Unauthenticated order create returns 401', async ({ request }) => {
    const res = await request.post('/api/orders', {
      data: { event_id: 1, ticket_type: 'VIP', quantity: 1 },
    });
    expect(res.status()).toBe(401);
  });

  test('SEC-G12b: Unauthenticated payment create returns 401', async ({ request }) => {
    const res = await request.post('/api/payments', {
      data: { order_id: 1, payment_method: 'RAZORPAY' },
    });
    expect(res.status()).toBe(401);
  });
});
