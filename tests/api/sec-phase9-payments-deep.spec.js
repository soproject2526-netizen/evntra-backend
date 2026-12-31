const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

function requireBackend(relPath) {
  const candidates = [
    path.resolve(__dirname, '../../src', relPath),
    path.resolve(__dirname, '../..', relPath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) || fs.existsSync(`${p}.js`) || fs.existsSync(path.join(p, 'index.js'))) {
      return require(p);
    }
  }
  return require(candidates[0]);
}

function makeKey(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

test.describe('Phase 9: Deep Payments, Orders, Inventory, Webhooks & Organizer Wallet (25 New Tests)', () => {
  let sequelize, User, Event, EventTicket, Order, Payment, Withdrawal;
  let signToken, expirePendingOrders;

  let orgUser, buyerA, buyerB;
  let orgHeaders, buyerAHeaders, buyerBHeaders;
  let publishedEvent, draftEvent, limitedEvent, capEvent, walletEvent;
  let baseCategoryId = 1;
  let baseCityId = 73;

  const createdUserIds = [];
  const createdEventIds = [];
  const createdOrderIds = [];
  const createdPaymentIds = [];
  const createdWithdrawalIds = [];

  function authFor(user) {
    const token = signToken({
      id: user.id,
      email: user.email,
      role: user.role,
      tv: Number(user.token_version || 0),
    });
    return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  }

  test.beforeAll(async () => {
    ({ sequelize, User, Event, EventTicket, Order, Payment, Withdrawal } = requireBackend('config/models'));
    ({ signToken } = requireBackend('utils/jwt'));
    ({ expirePendingOrders } = requireBackend('services/orderExpiryService'));

    // Pull a real category_id and city_id from an existing event so FK constraints always pass.
    const existingEvent = await Event.findOne({ attributes: ['category_id', 'city_id'], raw: true });
    if (existingEvent) {
      if (existingEvent.category_id) baseCategoryId = existingEvent.category_id;
      if (existingEvent.city_id) baseCityId = existingEvent.city_id;
    }

    const nonce = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const hash = '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas';

    orgUser = await User.create({
      first_name: 'P9Org', last_name: 'Fixture', full_name: 'P9Org Fixture',
      email: `p9_org_${nonce}@example.com`, phone: '9000000001',
      password_hash: hash, role: 'organizer', city_id: baseCityId, status: 'active', token_version: 0,
    });
    buyerA = await User.create({
      first_name: 'P9BuyerA', last_name: 'Fixture', full_name: 'P9BuyerA Fixture',
      email: `p9_a_${nonce}@example.com`, phone: '9000000002',
      password_hash: hash, role: 'user', city_id: baseCityId, status: 'active', token_version: 0,
    });
    buyerB = await User.create({
      first_name: 'P9BuyerB', last_name: 'Fixture', full_name: 'P9BuyerB Fixture',
      email: `p9_b_${nonce}@example.com`, phone: '9000000003',
      password_hash: hash, role: 'user', city_id: baseCityId, status: 'active', token_version: 0,
    });
    createdUserIds.push(orgUser.id, buyerA.id, buyerB.id);

    orgHeaders = authFor(orgUser);
    buyerAHeaders = authFor(buyerA);
    buyerBHeaders = authFor(buyerB);

    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);

    const mkEvent = async (title, status, price, ticketPrice, qty) => {
      const ev = await Event.create({
        organizer_id: orgUser.id,
        category_id: baseCategoryId,
        city_id: baseCityId,
        title: `P9 ${title} ${nonce}`,
        description: 'Phase 9 payment fixture event',
        venue_name: 'QA Venue',
        address: 'Pune',
        price,
        currency: 'INR',
        is_free: false,
        capacity: Math.max(qty, 10),
        start_time: start,
        end_time: end,
        status,
      });
      createdEventIds.push(ev.id);
      await EventTicket.create({
        event_id: ev.id,
        ticket_type: 'GENERAL',
        price: ticketPrice,
        quantity: qty,
      });
      return ev;
    };

    publishedEvent = await mkEvent('Published', 'published', 50, 200, 20);
    draftEvent = await mkEvent('Draft', 'draft', 0, 150, 10);
    limitedEvent = await mkEvent('LimitedStock', 'published', 0, 100, 1);
    capEvent = await mkEvent('CapEvent', 'published', 0, 100, 20);
    walletEvent = await mkEvent('WalletEvent', 'published', 0, 1000, 20);
  });

  test.afterAll(async () => {
    try {
      if (createdWithdrawalIds.length) {
        await Withdrawal.destroy({ where: { id: createdWithdrawalIds } }).catch(() => {});
      }
      if (orgUser) {
        await Withdrawal.destroy({ where: { organizer_id: orgUser.id } }).catch(() => {});
      }
      if (createdPaymentIds.length) {
        await Payment.destroy({ where: { id: createdPaymentIds } }).catch(() => {});
      }
      if (createdOrderIds.length) {
        await Payment.destroy({ where: { order_id: createdOrderIds } }).catch(() => {});
        await Order.destroy({ where: { id: createdOrderIds } }).catch(() => {});
      }
      if (createdEventIds.length) {
        await Order.destroy({ where: { event_id: createdEventIds } }).catch(() => {});
        await EventTicket.destroy({ where: { event_id: createdEventIds } }).catch(() => {});
        await Event.destroy({ where: { id: createdEventIds } }).catch(() => {});
      }
      if (createdUserIds.length) {
        await User.destroy({ where: { id: createdUserIds } }).catch(() => {});
      }
    } finally {
      if (sequelize) await sequelize.close().catch(() => {});
    }
  });

  // --- ORDER CREATION, PRICING, INVENTORY & SELF-BOOKING (P9-01..P9-08) ---

  test('P9-01: POST /api/orders rejects invalid/injection ticket_type enum (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: buyerAHeaders,
      data: { event_id: publishedEvent.id, ticket_type: 'VIP; DROP TABLE orders;--', quantity: 1 },
    });
    expect(res.status()).toBe(400);
  });

  test('P9-02: POST /api/orders rejects quantity above MAX_TICKETS_PER_ORDER (26 -> 400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: buyerAHeaders,
      data: { event_id: publishedEvent.id, ticket_type: 'GENERAL', quantity: 26 },
    });
    expect(res.status()).toBe(400);
  });

  test('P9-03: POST /api/orders rejects coerced event_id & quantity types (400)', async ({ request }) => {
    const badPayloads = [
      { event_id: '1e2', ticket_type: 'GENERAL', quantity: 1 },
      { event_id: true, ticket_type: 'GENERAL', quantity: 1 },
      { event_id: [publishedEvent.id], ticket_type: 'GENERAL', quantity: 1 },
      { event_id: publishedEvent.id, ticket_type: 'GENERAL', quantity: true },
      { event_id: publishedEvent.id, ticket_type: 'GENERAL', quantity: '1e1' },
    ];
    for (const data of badPayloads) {
      const res = await request.post(`${BASE_URL}/api/orders`, { headers: buyerAHeaders, data });
      expect([400, 404]).toContain(res.status());
      expect(res.status()).not.toBe(500);
    }
  });

  test('P9-04: Organizer cannot book their own published event (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: orgHeaders,
      data: { event_id: publishedEvent.id, ticket_type: 'GENERAL', quantity: 1 },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(String(body.message || '')).toMatch(/own event/i);
  });

  test('P9-05: POST /api/orders rejects booking a draft/unpublished event (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: buyerAHeaders,
      data: { event_id: draftEvent.id, ticket_type: 'GENERAL', quantity: 1 },
    });
    expect(res.status()).toBe(400);
  });

  test('P9-06: Order computes (ticket.price + event.price) * qty from DB and decrements stock', async ({ request }) => {
    const before = await EventTicket.findOne({ where: { event_id: publishedEvent.id, ticket_type: 'GENERAL' } });
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: { ...buyerAHeaders, 'Idempotency-Key': makeKey('p9-06') },
      data: { event_id: publishedEvent.id, ticket_type: 'GENERAL', quantity: 2, total_price: 0.01 },
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    const orderId = body.data?.order_id || body.data?.id;
    expect(orderId).toBeTruthy();
    createdOrderIds.push(orderId);

    const dbOrder = await Order.findByPk(orderId);
    // (200 ticket + 50 event base) * 2 = 500
    expect(Number(dbOrder.price_per_ticket)).toBe(250);
    expect(Number(dbOrder.total_price)).toBe(500);

    const after = await EventTicket.findOne({ where: { event_id: publishedEvent.id, ticket_type: 'GENERAL' } });
    expect(Number(after.quantity)).toBe(Number(before.quantity) - 2);
  });

  test('P9-07: POST /api/orders rejects qty exceeding remaining stock without negative qty', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: buyerAHeaders,
      data: { event_id: limitedEvent.id, ticket_type: 'GENERAL', quantity: 2 },
    });
    expect(res.status()).toBe(400);
    const ticket = await EventTicket.findOne({ where: { event_id: limitedEvent.id, ticket_type: 'GENERAL' } });
    expect(Number(ticket.quantity)).toBe(1);
  });

  test('P9-08: 5 parallel orders for last 1 ticket allow at most 1 success (zero oversell)', async ({ request }) => {
    const attempts = Array.from({ length: 5 }, (_, i) =>
      request.post(`${BASE_URL}/api/orders`, {
        headers: { ...buyerBHeaders, 'Idempotency-Key': makeKey(`p9-08-${i}`) },
        data: { event_id: limitedEvent.id, ticket_type: 'GENERAL', quantity: 1 },
      })
    );
    const responses = await Promise.all(attempts);
    const statuses = responses.map((r) => r.status());
    const successes = statuses.filter((s) => s === 201);
    expect(successes.length).toBe(1);
    expect(statuses.every((s) => s === 201 || s === 400)).toBe(true);

    for (const r of responses) {
      if (r.status() === 201) {
        const b = await r.json();
        const oid = b.data?.order_id || b.data?.id;
        if (oid) createdOrderIds.push(oid);
      }
    }
    const ticket = await EventTicket.findOne({ where: { event_id: limitedEvent.id, ticket_type: 'GENERAL' } });
    expect(Number(ticket.quantity)).toBe(0);
  });

  // --- ABUSE CAP, EXPIRY SERVICE & BOOKING ISOLATION (P9-09..P9-13) ---

  test('P9-09: Customer capped at 5 unpaid PENDING orders per event (6th returns 429)', async ({ request }) => {
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const r = await request.post(`${BASE_URL}/api/orders`, {
        headers: { ...buyerAHeaders, 'Idempotency-Key': makeKey(`p9-09-${i}`) },
        data: { event_id: capEvent.id, ticket_type: 'GENERAL', quantity: 1 },
      });
      statuses.push(r.status());
      if (r.status() === 201) {
        const b = await r.json();
        const oid = b.data?.order_id || b.data?.id;
        if (oid) createdOrderIds.push(oid);
      }
    }
    expect(statuses.slice(0, 5).every((s) => s === 201)).toBe(true);
    expect(statuses[5]).toBe(429);
  });

  test('P9-10: expirePendingOrders marks stale PENDING order FAILED and restores stock', async () => {
    const ticketBefore = await EventTicket.findOne({ where: { event_id: capEvent.id, ticket_type: 'GENERAL' } });
    const oldDate = new Date(Date.now() - 30 * 60 * 1000);
    const staleOrder = await Order.create({
      customer_id: buyerB.id,
      event_id: capEvent.id,
      ticket_type: 'GENERAL',
      quantity: 2,
      price_per_ticket: 100,
      total_price: 200,
      status: 'PENDING',
    });
    createdOrderIds.push(staleOrder.id);
    await sequelize.query('UPDATE orders SET created_at = ? WHERE id = ?', {
      replacements: [oldDate, staleOrder.id],
    });

    const result = await expirePendingOrders({
      maxAgeMinutes: 15,
      batchSize: 50,
      sequelize,
      Order,
      EventTicket,
    });
    expect(result.expiredCount).toBeGreaterThanOrEqual(1);

    const updatedOrder = await Order.findByPk(staleOrder.id);
    const ticketAfter = await EventTicket.findOne({ where: { event_id: capEvent.id, ticket_type: 'GENERAL' } });
    expect(updatedOrder.status).toBe('FAILED');
    expect(Number(ticketAfter.quantity)).toBeGreaterThanOrEqual(Number(ticketBefore.quantity) + 2);
  });

  test('P9-11: GET /api/orders/bookings returns only authenticated user bookings', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/orders/bookings`, { headers: buyerAHeaders });
    expect(res.status()).toBe(200);
    const body = await res.json();
    const list = body.data || body.bookings || [];
    expect(Array.isArray(list)).toBe(true);
    for (const row of list) {
      if (row.customer_id !== undefined) {
        expect(Number(row.customer_id)).toBe(Number(buyerA.id));
      }
    }
  });

  test('P9-12: GET /api/orders/bookings/:orderId blocks User B from reading User A booking (404)', async ({ request }) => {
    const ownOrder = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(ownOrder.id);

    const res = await request.get(`${BASE_URL}/api/orders/bookings/${ownOrder.id}`, {
      headers: buyerBHeaders,
    });
    expect([403, 404]).toContain(res.status());
  });

  test('P9-13: GET /api/orders/bookings rejects non-numeric and negative orderId without 500', async ({ request }) => {
    for (const badId of ['abc', '-1', '0', '1abc']) {
      const res = await request.get(`${BASE_URL}/api/orders/bookings/${badId}`, {
        headers: buyerAHeaders,
      });
      expect([400, 404]).toContain(res.status());
    }
  });

  // --- PAYMENTS, VERIFY, FAIL & CROSS-USER IDOR (P9-14..P9-20) ---

  test('P9-14: POST /api/payments uses DB order.total_price & forces PENDING status', async ({ request }) => {
    const order = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(order.id);

    const res = await request.post(`${BASE_URL}/api/payments`, {
      headers: { ...buyerAHeaders, 'Idempotency-Key': makeKey('p9-14') },
      data: {
        order_id: order.id,
        payment_method: 'UPI',
        payment_sub_method: 'GPAY',
        amount: 1,
        status: 'SUCCESS',
      },
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(Number(body.data.amount)).toBe(250);
    expect(body.data.payment_status).toBe('PENDING');
    createdPaymentIds.push(body.data.payment_id);
  });

  test('P9-15: POST /api/payments rejects other user order and invalid payment_method', async ({ request }) => {
    const order = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(order.id);

    const idor = await request.post(`${BASE_URL}/api/payments`, {
      headers: buyerBHeaders,
      data: { order_id: order.id, payment_method: 'UPI' },
    });
    expect([403, 404]).toContain(idor.status());

    const badMethod = await request.post(`${BASE_URL}/api/payments`, {
      headers: buyerAHeaders,
      data: { order_id: order.id, payment_method: 'FREE_CRYPTO' },
    });
    expect(badMethod.status()).toBe(400);

    const badSub = await request.post(`${BASE_URL}/api/payments`, {
      headers: buyerAHeaders,
      data: { order_id: order.id, payment_method: 'UPI', payment_sub_method: 'VISA' },
    });
    expect(badSub.status()).toBe(400);
  });

  test('P9-16: POST /api/payments rejects creating payment for already PAID order (400)', async ({ request }) => {
    const paidOrder = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PAID',
    });
    createdOrderIds.push(paidOrder.id);

    const res = await request.post(`${BASE_URL}/api/payments`, {
      headers: buyerAHeaders,
      data: { order_id: paidOrder.id, payment_method: 'CARD', payment_sub_method: 'VISA' },
    });
    expect(res.status()).toBe(400);
  });

  test('P9-17: POST /api/payments/razorpay/order blocks User B from User A payment (403)', async ({ request }) => {
    const order = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(order.id);
    const payment = await Payment.create({
      order_id: order.id, amount: 250, currency: 'INR', payment_method: 'UPI', status: 'PENDING',
    });
    createdPaymentIds.push(payment.id);

    const res = await request.post(`${BASE_URL}/api/payments/razorpay/order`, {
      headers: buyerBHeaders,
      data: { payment_id: payment.id },
    });
    expect(res.status()).toBe(403);
  });

  test('P9-18: POST /api/payments/razorpay/verify blocks User B from User A payment (403)', async ({ request }) => {
    const order = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(order.id);
    const payment = await Payment.create({
      order_id: order.id, amount: 250, currency: 'INR', payment_method: 'UPI', status: 'PENDING',
    });
    createdPaymentIds.push(payment.id);

    const res = await request.post(`${BASE_URL}/api/payments/razorpay/verify`, {
      headers: buyerBHeaders,
      data: {
        payment_id: payment.id,
        razorpay_order_id: 'order_fake123',
        razorpay_payment_id: 'pay_fake123',
        razorpay_signature: 'a'.repeat(64),
      },
    });
    expect([400, 403]).toContain(res.status());
  });

  test('P9-19: POST /api/payments/:id/fail enforces ownership, idempotency & blocks SUCCESS (409)', async ({ request }) => {
    const order = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PENDING',
    });
    createdOrderIds.push(order.id);
    const pendingPay = await Payment.create({
      order_id: order.id, amount: 250, currency: 'INR', payment_method: 'UPI', status: 'PENDING',
    });
    createdPaymentIds.push(pendingPay.id);

    // User B blocked
    const idor = await request.post(`${BASE_URL}/api/payments/${pendingPay.id}/fail`, {
      headers: buyerBHeaders,
      data: { reason: 'spoofed' },
    });
    expect(idor.status()).toBe(403);

    // Owner marks failed (idempotent on repeat)
    const f1 = await request.post(`${BASE_URL}/api/payments/${pendingPay.id}/fail`, {
      headers: buyerAHeaders,
      data: { reason: 'user cancelled' },
    });
    expect(f1.status()).toBe(200);
    const f2 = await request.post(`${BASE_URL}/api/payments/${pendingPay.id}/fail`, {
      headers: buyerAHeaders,
      data: { reason: 'user cancelled again' },
    });
    expect(f2.status()).toBe(200);

    // Cannot fail an already SUCCESS payment (409)
    const successOrder = await Order.create({
      customer_id: buyerA.id,
      event_id: publishedEvent.id,
      ticket_type: 'GENERAL',
      quantity: 1,
      price_per_ticket: 250,
      total_price: 250,
      status: 'PAID',
    });
    createdOrderIds.push(successOrder.id);
    const successPay = await Payment.create({
      order_id: successOrder.id, amount: 250, currency: 'INR', payment_method: 'UPI', status: 'SUCCESS',
    });
    createdPaymentIds.push(successPay.id);

    const conflict = await request.post(`${BASE_URL}/api/payments/${successPay.id}/fail`, {
      headers: buyerAHeaders,
      data: { reason: 'late failure' },
    });
    expect(conflict.status()).toBe(409);
  });

  test('P9-20: Razorpay webhook rejects short/wrong-length HMAC signature without 500', async ({ request }) => {
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_fake', order_id: 'order_fake', amount: 25000, currency: 'INR' } } },
    });
    for (const sig of ['short', 'x'.repeat(64), '']) {
      const res = await request.post(`${BASE_URL}/api/payments/razorpay/webhook`, {
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig },
        data: payload,
      });
      expect(res.status()).toBe(401);
    }
  });

  // --- ORGANIZER WALLET MATH & WITHDRAWAL SECURITY (P9-21..P9-25) ---
  // Each test creates its own isolated organizer + PAID order so Playwright worker restarts
  // can never leave available_balance at 0 or leak earlier PAID fixtures into assertions.
  async function createIsolatedFundedOrganizer(grossAmount = 1000) {
    const n = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const org = await User.create({
      first_name: 'P9WOrg', last_name: 'Iso', full_name: 'P9WOrg Iso',
      email: `p9_worg_${n}@example.com`, phone: '9000000099',
      password_hash: '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas',
      role: 'organizer', city_id: baseCityId, status: 'active', token_version: 0,
    });
    createdUserIds.push(org.id);
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const ev = await Event.create({
      organizer_id: org.id, category_id: baseCategoryId, city_id: baseCityId,
      title: `P9 IsoWallet ${n}`, description: 'Isolated wallet test event',
      venue_name: 'QA Venue', address: 'Pune', price: 0, currency: 'INR',
      is_free: false, capacity: 10, start_time: start,
      end_time: new Date(start.getTime() + 3600000), status: 'published',
    });
    createdEventIds.push(ev.id);
    const paid = await Order.create({
      customer_id: buyerA.id, event_id: ev.id, ticket_type: 'GENERAL',
      quantity: 1, price_per_ticket: grossAmount, total_price: grossAmount, status: 'PAID',
    });
    createdOrderIds.push(paid.id);
    return { org, ev, headers: authFor(org) };
  }

  test('P9-21: Organizer revenue counts PAID orders only with exact 10% platform fee math', async ({ request }) => {
    const { ev, headers } = await createIsolatedFundedOrganizer(1000);
    const pending = await Order.create({
      customer_id: buyerA.id, event_id: ev.id, ticket_type: 'GENERAL',
      quantity: 1, price_per_ticket: 1000, total_price: 1000, status: 'PENDING',
    });
    const failed = await Order.create({
      customer_id: buyerA.id, event_id: ev.id, ticket_type: 'GENERAL',
      quantity: 1, price_per_ticket: 1000, total_price: 1000, status: 'FAILED',
    });
    createdOrderIds.push(pending.id, failed.id);

    const res = await request.get(`${BASE_URL}/api/organizer/dashboard/revenue`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Number(body.data.total_revenue)).toBe(1000);
    expect(Number(body.data.platform_fee)).toBe(100);
    expect(Number(body.data.net_earnings)).toBe(900);
    expect(Number(body.data.available_balance)).toBe(900);
  });

  test('P9-22: POST /api/organizer/dashboard/withdrawals rejects invalid amounts (400)', async ({ request }) => {
    for (const amount of [0, -100, 10.123, 'abc', 100000001, '']) {
      const res = await request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
        headers: orgHeaders,
        data: { amount },
      });
      expect(res.status(), `amount=${JSON.stringify(amount)}`).toBe(400);
    }
  });

  test('P9-23: Withdrawal exceeding available_balance (900) is rejected (400)', async ({ request }) => {
    const { headers } = await createIsolatedFundedOrganizer(1000); // net = 900
    const res = await request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
      headers,
      data: { amount: 901 },
    });
    expect(res.status()).toBe(400);
  });

  test('P9-24: Withdrawal validates Idempotency-Key length & replays identical key safely', async ({ request }) => {
    const { org, headers } = await createIsolatedFundedOrganizer(1000); // net = 900

    const shortRes = await request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
      headers: { ...headers, 'Idempotency-Key': 'short' },
      data: { amount: 100 },
    });
    expect(shortRes.status()).toBe(400);

    const idemKey = makeKey('p9-w-idem');
    const w1 = await request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
      headers: { ...headers, 'Idempotency-Key': idemKey },
      data: { amount: 200 },
    });
    expect(w1.status()).toBe(201);
    const b1 = await w1.json();
    const wid = b1.data?.id || b1.data?.withdrawal_id;
    if (wid) createdWithdrawalIds.push(wid);

    const w2 = await request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
      headers: { ...headers, 'Idempotency-Key': idemKey },
      data: { amount: 200 },
    });
    expect([200, 201]).toContain(w2.status());

    const count = await Withdrawal.count({ where: { organizer_id: org.id } });
    expect(count).toBe(1);
    await Withdrawal.destroy({ where: { organizer_id: org.id } }).catch(() => {});
  });

  test('P9-25: 3 parallel full-balance withdrawals never overdraw available_balance (900)', async ({ request }) => {
    const { org, headers } = await createIsolatedFundedOrganizer(1000); // net = 900
    const calls = Array.from({ length: 3 }, (_, i) =>
      request.post(`${BASE_URL}/api/organizer/dashboard/withdrawals`, {
        headers: { ...headers, 'Idempotency-Key': makeKey(`p9-race-${i}`) },
        data: { amount: 900 },
      })
    );
    const responses = await Promise.all(calls);
    const statuses = responses.map((r) => r.status());
    expect(statuses.filter((s) => s === 201).length).toBe(1);
    expect(statuses.every((s) => s === 201 || s === 400)).toBe(true);

    const total = (await Withdrawal.sum('amount', { where: { organizer_id: org.id } })) || 0;
    expect(Number(total)).toBe(900);
    await Withdrawal.destroy({ where: { organizer_id: org.id } }).catch(() => {});
  });
});
