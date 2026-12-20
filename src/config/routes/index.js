// src/config/routes/index.js

const express = require("express");

const router = express.Router();


/*
 * ============================================================
 * EVENT ROUTES
 * ============================================================
 */

router.use(
  "/events",
  require("./eventRoutes")
);

router.use(
  "/events",
  require("./events")
);


/*
 * ============================================================
 * ORGANIZER ROUTES
 * ============================================================
 */

router.use(
  "/organizer",
  require("./organizer/organizerKycRoutes")
);

router.use(
  "/organizer",
  require("./organizer/organizerBusinessRoutes")
);


/*
 * ============================================================
 * EVENT INTERACTIONS
 * ============================================================
 */

router.use(
  "/events",
  require("./interactionRoutes")
);


/*
 * ============================================================
 * MEDIA
 * ============================================================
 */

router.use(
  "/media",
  require("./mediaRoutes")
);


/*
 * ============================================================
 * DASHBOARD
 * ============================================================
 */

router.use(
  "/dashboard",
  require("./dashboardRoutes")
);


/*
 * ============================================================
 * CHATS
 * ============================================================
 */

router.use(
  "/chats",
  require("./chats")
);


/*
 * ============================================================
 * CALENDAR
 * ============================================================
 */

router.use(
  "/calendar",
  require("./calendarRoutes")
);


/*
 * ============================================================
 * AUTH
 * ============================================================
 */

router.use(
  "/auth",
  require("./authRoutes")
);


/*
 * ============================================================
 * CITIES
 * ============================================================
 */

router.use(
  "/cities",
  require("./cityRoutes")
);


/*
 * ============================================================
 * USERS
 * ============================================================
 */

router.use(
  "/users",
  require("./usersRoutes")
);


/*
 * ============================================================
 * INVITES
 * ============================================================
 */

router.use(
  "/invite",
  require("./inviteRoutes")
);


/*
 * ============================================================
 * REVIEWS
 * ============================================================
 */

router.use(
  "/reviews",
  require("./reviewRoutes")
);


/*
 * ============================================================
 * EVENT TICKETS
 * ============================================================
 */

router.use(
  "/event-tickets",
  require("./eventTicketsRoutes")
);


/*
 * ============================================================
 * ORGANIZER DASHBOARD
 * ============================================================
 */

router.use(
  "/organizer/dashboard",
  require("./organizer/organizerDashboardRoutes")
);


/*
 * ============================================================
 * NOTIFICATIONS
 * ============================================================
 */

router.use(
  "/notifications",
  require("../routes/notifications")
);


/*
 * ============================================================
 * ORDERS
 * ============================================================
 */

router.use(
  "/orders",
  require("./orderRoutes")
);


/*
 * ============================================================
 * PAYMENTS
 * ============================================================
 */

router.use(
  "/payments",
  require("./paymentsRoutes")
);


/*
 * ============================================================
 * SANDBOX PAYMENTS
 * ============================================================
 *
 * Development/testing only.
 *
 * This route must NOT be used as a real payment gateway.
 */

// Sandbox payment endpoints are strictly non-production.
if (process.env.NODE_ENV !== 'production') {
  router.use(
    "/sandbox-payments",
    require("./sandboxRoutes")
  );
}

/*
 * ============================================================
 * ADMIN ROUTES
 * ============================================================
 */

router.use(
  "/admin",
  require("./adminRoutes")
);


module.exports = router;