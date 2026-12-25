const fs = require("fs");
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");

const ALLOWED_MIME = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/webp", [".webp"]],
]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = "uploads/profile_images";

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    cb(null, dir);
  },

  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const userId = req.user?.id || "anon";
    const filename = `user_${userId}_${crypto.randomBytes(16).toString("hex")}${ext}`;
    cb(null, filename);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedExts = ALLOWED_MIME.get(file.mimetype);
  const ext = path.extname(file.originalname || "").toLowerCase();

  if (allowedExts && allowedExts.includes(ext)) {
    return cb(null, true);
  }

  const err = new Error("Only JPG, PNG and WebP images are allowed"); err.status = 400; return cb(err, false);
};

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
    files: 1,
  },
  fileFilter,
});

module.exports = upload;
