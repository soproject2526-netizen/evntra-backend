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

router.get("/friends", authMiddleware, getInviteFriends);
router.post("/send", authMiddleware, sendInvite);
router.post("/bulk", authMiddleware, bulkInvite);
router.get("/my-invites", authMiddleware, getMyInvites);
router.get("/received", authMiddleware, getReceivedInvites);
router.patch("/:id/accept", authMiddleware, acceptInvite);
router.patch("/:id/reject", authMiddleware, rejectInvite);

module.exports = router;
