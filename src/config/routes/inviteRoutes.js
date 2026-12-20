const express = require("express");
const router = express.Router();

const {
  getInviteFriends,
  sendInvite,
  bulkInvite,
  getMyInvites,
  getReceivedInvites,
  acceptInvite,
  rejectInvite,
} = require("../controllers/inviteController");

const authMiddleware = require("../../middleware/authMiddleware");
const rateLimits = require("../../middleware/rateLimits");

router.get("/friends", authMiddleware, rateLimits.invite, getInviteFriends);
router.post("/send", authMiddleware, rateLimits.invite, sendInvite);
router.post("/bulk", authMiddleware, rateLimits.invite, bulkInvite);
router.get("/my-invites", authMiddleware, getMyInvites);
router.get("/received", authMiddleware, getReceivedInvites);
router.patch("/:id/accept", authMiddleware, rateLimits.invite, acceptInvite);
router.patch("/:id/reject", authMiddleware, rateLimits.invite, rejectInvite);

module.exports = router;
