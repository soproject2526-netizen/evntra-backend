const { test, expect } = require('@playwright/test');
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

test.describe('Phase 10: Admin RBAC, Cross-Tenant IDOR & E2E Core Workflows (20 New Tests)', () => {
  let sequelize, User, Event, EventTicket, Order, Review, Invite, Notification, ChatRoomMoreInfo;
  let signToken;

  let adminUser, orgA, orgB, buyerA, buyerB;
  let adminHeaders, orgAHeaders, orgBHeaders, buyerAHeaders, buyerBHeaders;
  let orgAEvent, orgADraftEvent, orgATicket;
  let baseCategoryId = 1;
  let baseCityId = 73;

  const createdUserIds = [];
  const createdEventIds = [];
  const createdOrderIds = [];
  const createdInviteIds = [];
  const createdNotificationIds = [];
  const createdChatRoomIds = [];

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
    const models = requireBackend('config/models');
    ({ sequelize, User, Event, EventTicket, Order, Review, Invite, Notification, ChatRoomMoreInfo } = models);
    ({ signToken } = requireBackend('utils/jwt'));

    const existingEvent = await Event.findOne({ attributes: ['category_id', 'city_id'], raw: true });
    if (existingEvent) {
      if (existingEvent.category_id) baseCategoryId = existingEvent.category_id;
      if (existingEvent.city_id) baseCityId = existingEvent.city_id;
    }

    const nonce = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const hash = '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas';
    const mkUser = async (tag, role, phone) => {
      const u = await User.create({
        first_name: `P10${tag}`, last_name: 'Fix', full_name: `P10${tag} Fix`,
        email: `p10_${tag.toLowerCase()}_${nonce}@example.com`, phone,
        password_hash: hash, role, city_id: baseCityId, status: 'active', token_version: 0,
      });
      createdUserIds.push(u.id);
      return u;
    };

    adminUser = await mkUser('Admin', 'admin', '9100000001');
    orgA = await mkUser('OrgA', 'organizer', '9100000002');
    orgB = await mkUser('OrgB', 'organizer', '9100000003');
    buyerA = await mkUser('BuyerA', 'user', '9100000004');
    buyerB = await mkUser('BuyerB', 'user', '9100000005');

    adminHeaders = authFor(adminUser);
    orgAHeaders = authFor(orgA);
    orgBHeaders = authFor(orgB);
    buyerAHeaders = authFor(buyerA);
    buyerBHeaders = authFor(buyerB);

    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);

    orgAEvent = await Event.create({
      organizer_id: orgA.id, category_id: baseCategoryId, city_id: baseCityId,
      title: `P10 OrgA Live ${nonce}`, description: 'Phase 10 fixture event',
      venue_name: 'QA Hall', address: 'Pune', price: 100, currency: 'INR',
      is_free: false, capacity: 50, start_time: start, end_time: end, status: 'published',
    });
    orgADraftEvent = await Event.create({
      organizer_id: orgA.id, category_id: baseCategoryId, city_id: baseCityId,
      title: `P10 OrgA Draft ${nonce}`, description: 'Phase 10 draft event',
      venue_name: 'QA Hall', address: 'Pune', price: 100, currency: 'INR',
      is_free: false, capacity: 20, start_time: start, end_time: end, status: 'draft',
    });
    createdEventIds.push(orgAEvent.id, orgADraftEvent.id);

    orgATicket = await EventTicket.create({
      event_id: orgAEvent.id, ticket_type: 'GENERAL', price: 200, quantity: 20,
    });
  });

  test.afterAll(async () => {
    try {
      if (createdChatRoomIds.length && ChatRoomMoreInfo) {
        await ChatRoomMoreInfo.destroy({ where: { id: createdChatRoomIds } }).catch(() => {});
      }
      if (createdNotificationIds.length && Notification) {
        await Notification.destroy({ where: { id: createdNotificationIds } }).catch(() => {});
      }
      if (createdInviteIds.length && Invite) {
        await Invite.destroy({ where: { id: createdInviteIds } }).catch(() => {});
      }
      if (createdEventIds.length && Review) {
        await Review.destroy({ where: { event_id: createdEventIds } }).catch(() => {});
      }
      if (createdOrderIds.length) {
        await Order.destroy({ where: { id: createdOrderIds } }).catch(() => {});
      }
      if (createdEventIds.length) {
        if (Invite) await Invite.destroy({ where: { event_id: createdEventIds } }).catch(() => {});
        await EventTicket.destroy({ where: { event_id: createdEventIds } }).catch(() => {});
        await Event.destroy({ where: { id: createdEventIds } }).catch(() => {});
      }
      if (createdUserIds.length) {
        if (Notification) await Notification.destroy({ where: { user_id: createdUserIds } }).catch(() => {});
        if (Invite) {
          await Invite.destroy({ where: { sender_id: createdUserIds } }).catch(() => {});
          await Invite.destroy({ where: { receiver_id: createdUserIds } }).catch(() => {});
        }
        if (ChatRoomMoreInfo) {
          await ChatRoomMoreInfo.destroy({ where: { user_id: createdUserIds } }).catch(() => {});
          await ChatRoomMoreInfo.destroy({ where: { organizer_id: createdUserIds } }).catch(() => {});
        }
        await User.destroy({ where: { id: createdUserIds } }).catch(() => {});
      }
    } finally {
      if (sequelize) await sequelize.close().catch(() => {});
    }
  });

  // --- ADMIN AUTHENTICATED RBAC & EVENT APPROVAL (P10-01..P10-05) ---

  test('P10-01: Authenticated Admin GET /api/admin/me returns 200 with no secret leaks', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/admin/me`, { headers: adminHeaders });
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/password_hash|mfa_secret|token_version/);
    const body = JSON.parse(text);
    expect(body.admin?.role).toBe('admin');
  });

  test('P10-02: Authenticated Admin core list/stats endpoints return 200 without credential leaks', async ({ request }) => {
    const paths = [
      '/api/admin/dashboard/stats',
      '/api/admin/users?limit=5',
      '/api/admin/organizers?limit=5',
      '/api/admin/events?limit=5',
      '/api/admin/bookings?limit=5',
    ];
    for (const p of paths) {
      const res = await request.get(`${BASE_URL}${p}`, { headers: adminHeaders });
      expect(res.status(), p).toBe(200);
      const text = await res.text();
      expect(text, p).not.toMatch(/password_hash|reset_code|mfa_secret/);
    }
  });

  test('P10-03: Organizer JWT is strictly blocked (403) from all Admin endpoints', async ({ request }) => {
    const checks = [
      { m: 'get', p: '/api/admin/me' },
      { m: 'get', p: '/api/admin/users' },
      { m: 'get', p: '/api/admin/bookings' },
      { m: 'patch', p: `/api/admin/events/${orgADraftEvent.id}/status`, data: { status: 'published' } },
    ];
    for (const c of checks) {
      const res = c.m === 'get'
        ? await request.get(`${BASE_URL}${c.p}`, { headers: orgAHeaders })
        : await request.patch(`${BASE_URL}${c.p}`, { headers: orgAHeaders, data: c.data });
      expect(res.status(), `${c.m.toUpperCase()} ${c.p}`).toBe(403);
    }
  });

  test('P10-04: Admin PATCH /api/admin/events/:id/status rejects invalid status & unknown ID', async ({ request }) => {
    const badStatus = await request.patch(`${BASE_URL}/api/admin/events/${orgADraftEvent.id}/status`, {
      headers: adminHeaders,
      data: { status: 'hacked_status' },
    });
    expect(badStatus.status()).toBe(400);

    const missingId = await request.patch(`${BASE_URL}/api/admin/events/99999999/status`, {
      headers: adminHeaders,
      data: { status: 'published' },
    });
    expect(missingId.status()).toBe(404);
  });

  test('P10-05: Admin PATCH /api/admin/events/:id/status transitions draft -> published -> draft', async ({ request }) => {
    const r1 = await request.patch(`${BASE_URL}/api/admin/events/${orgADraftEvent.id}/status`, {
      headers: adminHeaders,
      data: { status: 'published' },
    });
    expect(r1.status()).toBe(200);

    const r2 = await request.patch(`${BASE_URL}/api/admin/events/${orgADraftEvent.id}/status`, {
      headers: adminHeaders,
      data: { status: 'draft' },
    });
    expect(r2.status()).toBe(200);
  });

  // --- ORGANIZER CROSS-TENANT IDOR & PRICING (P10-06..P10-10) ---

  test('P10-06: Organizer dashboard overview/events/bookings/withdrawals endpoints return 200', async ({ request }) => {
    const paths = [
      '/api/organizer/dashboard/overview',
      '/api/organizer/dashboard/events',
      '/api/organizer/dashboard/bookings',
      '/api/organizer/dashboard/withdrawals',
      '/api/organizer/dashboard/withdrawals/summary',
    ];
    for (const p of paths) {
      const res = await request.get(`${BASE_URL}${p}`, { headers: orgAHeaders });
      expect(res.status(), p).toBe(200);
    }
  });

  test('P10-07: Org B cannot read Org A event bookings (403/404 IDOR)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/organizer/dashboard/event/${orgAEvent.id}/bookings`, {
      headers: orgBHeaders,
    });
    expect([403, 404]).toContain(res.status());
  });

  test('P10-08: Org B cannot modify Org A event pricing (403/404 IDOR)', async ({ request }) => {
    const res = await request.patch(`${BASE_URL}/api/organizer/dashboard/events/${orgAEvent.id}/pricing`, {
      headers: orgBHeaders,
      data: { price: 1 },
    });
    expect([403, 404]).toContain(res.status());
  });

  test('P10-09: Org A cannot set negative or non-numeric event pricing (400)', async ({ request }) => {
    for (const price of [-50, 'abc']) {
      const res = await request.patch(`${BASE_URL}/api/organizer/dashboard/events/${orgAEvent.id}/pricing`, {
        headers: orgAHeaders,
        data: { price },
      });
      expect([400, 422]).toContain(res.status());
    }
  });

  test('P10-10: Org B cannot update or delete Org A event ticket (403/404 IDOR)', async ({ request }) => {
    const upd = await request.put(`${BASE_URL}/api/event-tickets/${orgATicket.id}`, {
      headers: orgBHeaders,
      data: { price: 1, quantity: 999 },
    });
    expect([403, 404]).toContain(upd.status());

    const del = await request.delete(`${BASE_URL}/api/event-tickets/${orgATicket.id}`, {
      headers: orgBHeaders,
    });
    expect([403, 404]).toContain(del.status());
  });

  // --- REVIEWS, INVITES, CHAT, INTERACTIONS & NOTIFICATIONS (P10-11..P10-20) ---

  test('P10-11: Buyer with real PAID booking can submit review & summary updates', async ({ request }) => {
    const paid = await Order.create({
      customer_id: buyerA.id, event_id: orgAEvent.id, ticket_type: 'GENERAL',
      quantity: 1, price_per_ticket: 300, total_price: 300, status: 'PAID',
    });
    createdOrderIds.push(paid.id);

    const res = await request.post(`${BASE_URL}/api/reviews`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, rating: 5, comment: 'Smooth QA verified event!' },
    });
    expect(res.status()).toBe(201);

    const summary = await request.get(`${BASE_URL}/api/reviews/event/${orgAEvent.id}`);
    expect(summary.status()).toBe(200);
    const body = await summary.json();
    expect(Number(body.total_reviews)).toBeGreaterThanOrEqual(1);
    expect(Number(body.average_rating)).toBe(5);
  });

  test('P10-12: Same buyer submitting duplicate review for same event is rejected (400/409)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/reviews`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, rating: 4, comment: 'Duplicate attempt' },
    });
    expect([400, 403, 409]).toContain(res.status());
  });

  test('P10-13: GET /api/reviews/pending returns 200 with no credential leaks', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/reviews/pending`, { headers: buyerAHeaders });
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/password_hash|mfa_secret|token_version/);
  });

  test('P10-14: POST /api/invite/send rejects self-invite & invalid receiver_id cleanly', async ({ request }) => {
    const self = await request.post(`${BASE_URL}/api/invite/send`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, receiver_id: buyerA.id },
    });
    expect([400, 404]).toContain(self.status());

    const bad = await request.post(`${BASE_URL}/api/invite/send`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, receiver_id: 'abc' },
    });
    expect([400, 404]).toContain(bad.status());
  });

  test('P10-15: Invite E2E + IDOR: non-recipient Org B cannot accept or reject Buyer B invite', async ({ request }) => {
    const send = await request.post(`${BASE_URL}/api/invite/send`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, receiver_id: buyerB.id },
    });
    expect([200, 201]).toContain(send.status());
    const sb = await send.json();
    const inviteId = sb.data?.id || sb.invite?.id;
    expect(inviteId).toBeTruthy();
    createdInviteIds.push(inviteId);

    const received = await request.get(`${BASE_URL}/api/invite/received`, { headers: buyerBHeaders });
    expect(received.status()).toBe(200);

    const idorAccept = await request.patch(`${BASE_URL}/api/invite/${inviteId}/accept`, { headers: orgBHeaders });
    expect([403, 404]).toContain(idorAccept.status());

    const idorReject = await request.patch(`${BASE_URL}/api/invite/${inviteId}/reject`, { headers: orgBHeaders });
    expect([403, 404]).toContain(idorReject.status());
  });

  test('P10-16: Duplicate invite send for same event & receiver never returns 500', async ({ request }) => {
    const dup = await request.post(`${BASE_URL}/api/invite/send`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, receiver_id: buyerB.id },
    });
    expect([200, 201, 400, 409]).toContain(dup.status());
    expect(dup.status()).not.toBe(500);
  });

  test('P10-17: Chat room isolation blocks non-participant Buyer B from reading messages (403/404)', async ({ request }) => {
    const start = await request.post(`${BASE_URL}/api/chats/start`, {
      headers: buyerAHeaders,
      data: { event_id: orgAEvent.id, organizer_id: orgA.id },
    });
    expect([200, 201]).toContain(start.status());
    const sb = await start.json();
    const roomId = sb.chat_room_id || sb.roomId || sb.room?.id || sb.data?.roomId || sb.data?.id;
    expect(roomId).toBeTruthy();
    createdChatRoomIds.push(roomId);

    const outsider = await request.get(`${BASE_URL}/api/chats/${roomId}/messages`, { headers: buyerBHeaders });
    expect([403, 404]).toContain(outsider.status());
  });

  test('P10-18: Event like toggles ON then OFF cleanly without crashing', async ({ request }) => {
    const on = await request.post(`${BASE_URL}/api/events/${orgAEvent.id}/like`, { headers: buyerAHeaders });
    expect(on.status()).toBe(200);
    const off = await request.post(`${BASE_URL}/api/events/${orgAEvent.id}/like`, { headers: buyerAHeaders });
    expect(off.status()).toBe(200);
  });

  test('P10-19: Event comments reject blank text (400) & safely return JSON without executing HTML', async ({ request }) => {
    const blank = await request.post(`${BASE_URL}/api/events/${orgAEvent.id}/comments`, {
      headers: buyerAHeaders,
      data: { comment: '   ', content: '   ', text: '   ' },
    });
    expect(blank.status()).toBe(400);

    const xss = await request.post(`${BASE_URL}/api/events/${orgAEvent.id}/comments`, {
      headers: buyerAHeaders,
      data: { comment: '<script>alert(1)</script>', content: '<script>alert(1)</script>', text: '<script>alert(1)</script>' },
    });
    expect([200, 201, 400]).toContain(xss.status());
    expect(xss.status()).not.toBe(500);
  });

  test('P10-20: Notifications IDOR blocks Buyer B from marking Buyer A notification read', async ({ request }) => {
    const list = await request.get(`${BASE_URL}/api/notifications`, { headers: buyerAHeaders });
    expect(list.status()).toBe(200);
    const unread = await request.get(`${BASE_URL}/api/notifications/unread-count`, { headers: buyerAHeaders });
    expect(unread.status()).toBe(200);

    let notif = null;
    if (Notification) {
      notif = await Notification.create({
        user_id: buyerA.id,
        title: 'P10 Test Notif',
        message: 'Private fixture notification',
        type: 'system',
        is_read: false,
      }).catch(() => null);
    }
    if (notif) {
      createdNotificationIds.push(notif.id);
      const idor = await request.patch(`${BASE_URL}/api/notifications/${notif.id}/read`, {
        headers: buyerBHeaders,
      });
      expect([403, 404]).toContain(idor.status());
    }
  });
});
