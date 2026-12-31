
const multer = require("multer");
const path = require("path");

// KYC files stay in memory temporarily.
// The controller will upload their buffers directly to Cloudinary.
const storage = multer.memoryStorage();

const ALLOWED_TYPES = {
  aadhar: {
    "application/pdf": [".pdf"],
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/webp": [".webp"],
  },
  pan: {
    "application/pdf": [".pdf"],
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/webp": [".webp"],
  },
  video: {
    "video/mp4": [".mp4"],
    "video/quicktime": [".mov"],
    "video/x-matroska": [".mkv"],
  },
};

function fileFilter(req, file, cb) {
  const allowedExtensions = ALLOWED_TYPES[file.fieldname];

  if (!allowedExtensions) {
    const err = new Error(`Unexpected KYC file field: ${file.fieldname}`); err.status = 400; return cb(err, false);
  }

  const extension = path.extname(file.originalname || "").toLowerCase();
  const allowedForMime = allowedExtensions[file.mimetype];

  if (!allowedForMime || !allowedForMime.includes(extension)) {
    const err = new Error(`Invalid file type for ${file.fieldname}.`); err.status = 400; return cb(err, false);
  }

  cb(null, true);
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 3,
    fields: 10,
  },
});

module.exports = upload.fields([
  { name: "aadhar", maxCount: 1 },
  { name: "pan", maxCount: 1 },
  { name: "video", maxCount: 1 },
]);
