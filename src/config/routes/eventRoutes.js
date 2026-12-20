
const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");

const eventController = require("../controllers/eventController");
const eventsController = require("../controllers/eventsController");
const { getEventDetail } = require("../controllers/eventDetailController");

const requireAuth = require("../../middleware/requireAuth");
const authOptional = require("../../middleware/authOptional");
const rateLimits = require("../../middleware/rateLimits");

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  try {
    const allowedMimeTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/quicktime",
      "video/x-matroska",
    ];

    const allowedExtensions = [
      ".jpg",
      ".jpeg",
      ".png",
      ".webp",
      ".mp4",
      ".mov",
      ".mkv",
    ];

    const extension = path
      .extname(file.originalname || "")
      .toLowerCase();

    const mimeAllowed = allowedMimeTypes.includes(file.mimetype);
    const extensionAllowed = allowedExtensions.includes(extension);

    if (!mimeAllowed || !extensionAllowed) {
      return cb(
        new Error(
          "Unsupported media format. Please upload JPG, JPEG, PNG, WEBP, MP4, MOV or MKV."
        ),
        false
      );
    }

    cb(null, true);
  } catch (error) {
    cb(error, false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
});

// CREATE EVENT
// Authentication and KYC approval are checked by the controller.
router.post(
  "/",
  requireAuth,
  rateLimits.eventCreate,
  upload.array("media", 10),
  eventController.createEvent
);

// BECOME ORGANIZER
router.post(
  "/become-organizer",
  requireAuth,
  rateLimits.eventCreate,
  eventController.becomeOrganizer
);

// PUBLIC EVENT LIST
router.get(
  "/",
  authOptional,
  eventsController.listEvents
);

// PUBLIC EVENT DETAILS
router.get(
  "/:id",
  authOptional,
  getEventDetail
);

// UPLOAD EVENT MEDIA
router.post(
  "/upload-media",
  requireAuth,
  rateLimits.mediaUpload,
  upload.single("media"),
  eventController.uploadEventMedia
);

// UPDATE EVENT MEDIA
router.put(
  "/:id",
  requireAuth,
  rateLimits.mediaUpload,
  upload.array("media", 10),
  eventController.updateEventMedia
);

module.exports = router;
