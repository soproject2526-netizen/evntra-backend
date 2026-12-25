const multer = require("multer");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const crypto = require("crypto");
const path = require("path");
const cloudinary = require("./cloudinary");

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

const storage = new CloudinaryStorage({
  cloudinary,
  params: (req, file) => ({
    folder: "evntra/profile_images",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    resource_type: "image",
    public_id: `profile_${req.user?.id || "anon"}_${crypto.randomBytes(12).toString("hex")}`,
  }),
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || "").toLowerCase();

  if (ALLOWED_MIME.has(file.mimetype) && ALLOWED_EXT.has(ext)) {
    return cb(null, true);
  }
  const err = new Error("Only JPG, PNG and WebP images are allowed"); err.status = 400; return cb(err, false);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
});

module.exports = upload;
