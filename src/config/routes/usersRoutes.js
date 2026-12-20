
const express = require("express");
const router = express.Router();
const upload = require("../uploadCloudinary");
const {
  selectCity,
  getUserProfile,
  updateUserProfile,
  getUserProfileStats,
  getAllUsers,
} = require("../controllers/userController");

const protect = require("../../middleware/requireAuth");
const adminOnly = require("../../middleware/adminOnly");
const rateLimits = require("../../middleware/rateLimits");

// ======================================================
// USER PROFILE ROUTES
// ======================================================

// Get current user's profile
router.get(
  "/profile",
  protect,
  getUserProfile
);

// Update current user's profile
// Supports optional profile image upload.
router.put(
  "/profile/update",
  protect,
  rateLimits.profileUpload,
  upload.single("profile_image"),
  updateUserProfile
);

// Get current user's profile statistics
router.get(
  "/profile/stats",
  protect,
  getUserProfileStats
);

// Admin - get all users
router.get(
  "/admin/users",
  protect,
  adminOnly,
  getAllUsers
);

// Select user's city
router.post(
  "/select-city",
  protect,
  rateLimits.profileUpload,
  selectCity
);

module.exports = router;