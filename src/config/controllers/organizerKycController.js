
const { OrganizerKYC, sequelize } = require("../models");
const cloudinary = require("../cloudinary");
const path = require("path");
const { Readable } = require("stream");
const { randomUUID } = require("crypto");
const auditLog = require("../../utils/auditLog");

const KYC_FOLDER = "envenza/kyc";

const FILE_CONFIG = {
  aadhar: {
    resourceType: "image",
    formatField: "aadhar_format",
    documentField: "aadhar_document",
  },
  pan: {
    resourceType: "image",
    formatField: "pan_format",
    documentField: "pan_document",
  },
  video: {
    resourceType: "video",
    formatField: "verification_video_format",
    documentField: "verification_video",
  },
};

// Verify actual file content instead of trusting only the extension/MIME type.
function validateFileSignature(file) {
  const buffer = file.buffer;

  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    throw new Error("Invalid or empty uploaded file.");
  }

  const mime = file.mimetype;

  if (mime === "application/pdf") {
    if (buffer.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error("Invalid PDF file content.");
    }
    return;
  }

  if (mime === "image/jpeg") {
    if (
      buffer[0] !== 0xff ||
      buffer[1] !== 0xd8 ||
      buffer[2] !== 0xff
    ) {
      throw new Error("Invalid JPEG file content.");
    }
    return;
  }

  if (mime === "image/png") {
    const pngSignature = Buffer.from([
      0x89, 0x50, 0x4e, 0x47,
      0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    if (!buffer.subarray(0, 8).equals(pngSignature)) {
      throw new Error("Invalid PNG file content.");
    }
    return;
  }

  if (mime === "image/webp") {
    if (
      buffer.subarray(0, 4).toString() !== "RIFF" ||
      buffer.subarray(8, 12).toString() !== "WEBP"
    ) {
      throw new Error("Invalid WebP file content.");
    }
    return;
  }

  if (
    mime === "video/mp4" ||
    mime === "video/quicktime"
  ) {
    if (buffer.subarray(4, 8).toString() !== "ftyp") {
      throw new Error("Invalid MP4/MOV file content.");
    }
    return;
  }

  if (mime === "video/x-matroska") {
    const mkvSignature = Buffer.from([
      0x1a, 0x45, 0xdf, 0xa3,
    ]);

    if (!buffer.subarray(0, 4).equals(mkvSignature)) {
      throw new Error("Invalid MKV file content.");
    }
    return;
  }

  throw new Error("Unsupported KYC file type.");
}

function uploadAuthenticatedFile(file, organizerId, fieldName) {
  const config = FILE_CONFIG[fieldName];

  const extension = path
    .extname(file.originalname || "")
    .toLowerCase()
    .replace(".", "");

  const folder = `${KYC_FOLDER}/organizer_${organizerId}`;
  const publicId = `${fieldName}-${randomUUID()}`;

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: config.resourceType,
        type: "authenticated",
        overwrite: false,
        unique_filename: false,
        use_filename: false,
        timeout: 120000,
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }

        if (!result || !result.public_id) {
          return reject(
            new Error("Cloudinary did not return a valid asset ID.")
          );
        }

        resolve({
          public_id: result.public_id,
          format: result.format || extension,
          resource_type: config.resourceType,
        });
      }
    );

    Readable.from([file.buffer]).pipe(uploadStream);
  });
}

async function deleteCloudinaryAsset(asset) {
  if (!asset || !asset.public_id) return;

  // Only delete assets belonging to this KYC folder.
  if (!asset.public_id.startsWith(`${KYC_FOLDER}/`)) {
    return;
  }

  try {
    await cloudinary.uploader.destroy(asset.public_id, {
      resource_type: asset.resource_type,
      type: "authenticated",
      invalidate: true,
    });
  } catch (error) {
    // Cleanup failure must not undo a successful KYC database update.
    console.error("KYC Cloudinary cleanup failed:", error?.name || "Error");
  }
}

function getUploadedFiles(req) {
  return {
    aadhar: req.files?.aadhar?.[0],
    pan: req.files?.pan?.[0],
    video: req.files?.video?.[0],
  };
}

exports.submitKYC = async (req, res) => {
  const organizerId = req.user?.id;

  if (!organizerId) {
    return res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
  }

  if (req.user.role !== "organizer") {
    return res.status(403).json({
      success: false,
      message: "Only registered organizers can submit KYC.",
    });
  }

  const files = getUploadedFiles(req);

  if (!files.aadhar || !files.pan || !files.video) {
    return res.status(400).json({
      success: false,
      message: "Aadhaar, PAN and verification video are all required.",
    });
  }

  const uploadedAssets = [];

  try {
    // Do not allow replacing an in-review or approved KYC submission.
    // Re-submission is only allowed after a rejection.
    const existingSubmission = await OrganizerKYC.findOne({
      where: { organizer_id: organizerId },
      attributes: ["id", "status"],
    });

    if (existingSubmission && existingSubmission.status === "pending") {
      return res.status(409).json({
        success: false,
        message: "Your KYC documents are already under review.",
      });
    }

    if (existingSubmission && existingSubmission.status === "approved") {
      return res.status(409).json({
        success: false,
        message: "Your KYC is already approved.",
      });
    }

    // Validate all three files before uploading any of them.
    for (const fieldName of ["aadhar", "pan", "video"]) {
      validateFileSignature(files[fieldName]);
    }

    // Upload all three files as private authenticated Cloudinary assets.
    const aadharAsset = await uploadAuthenticatedFile(
      files.aadhar,
      organizerId,
      "aadhar"
    );
    uploadedAssets.push(aadharAsset);

    const panAsset = await uploadAuthenticatedFile(
      files.pan,
      organizerId,
      "pan"
    );
    uploadedAssets.push(panAsset);

    const videoAsset = await uploadAuthenticatedFile(
      files.video,
      organizerId,
      "video"
    );
    uploadedAssets.push(videoAsset);

    const transaction = await sequelize.transaction();

    let oldAssets = [];

    try {
      const existingKYC = await OrganizerKYC.findOne({
        where: { organizer_id: organizerId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (existingKYC && existingKYC.status === "approved") {
        throw new Error("KYC_ALREADY_APPROVED");
      }

      if (existingKYC && existingKYC.status === "pending") {
        throw new Error("KYC_ALREADY_PENDING");
      }

      if (existingKYC) {
        oldAssets = [
          {
            public_id: existingKYC.aadhar_document,
            resource_type: "image",
          },
          {
            public_id: existingKYC.pan_document,
            resource_type: "image",
          },
          {
            public_id: existingKYC.verification_video,
            resource_type: "video",
          },
        ];

        await existingKYC.update(
          {
            aadhar_document: aadharAsset.public_id,
            aadhar_format: aadharAsset.format,

            pan_document: panAsset.public_id,
            pan_format: panAsset.format,

            verification_video: videoAsset.public_id,
            verification_video_format: videoAsset.format,

            // Every new submission requires a fresh admin decision.
            status: "pending",
            rejection_reason: null,
            verified_by: null,
            verified_at: null,
          },
          { transaction }
        );
      } else {
        await OrganizerKYC.create(
          {
            organizer_id: organizerId,

            aadhar_document: aadharAsset.public_id,
            aadhar_format: aadharAsset.format,

            pan_document: panAsset.public_id,
            pan_format: panAsset.format,

            verification_video: videoAsset.public_id,
            verification_video_format: videoAsset.format,

            status: "pending",
            rejection_reason: null,
            verified_by: null,
            verified_at: null,
          },
          { transaction }
        );
      }

      await transaction.commit();
    } catch (databaseError) {
      await transaction.rollback();
      throw databaseError;
    }

    // Delete replaced KYC assets only after the new DB record is committed.
    for (const oldAsset of oldAssets) {
      await deleteCloudinaryAsset(oldAsset);
    }

    auditLog({
      actorId: organizerId,
      actorRole: "organizer",
      action: "KYC_SUBMITTED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
    });

    return res.status(200).json({
      success: true,
      message: "KYC documents submitted successfully.",
      data: {
        status: "pending",
        message: "Your documents are awaiting admin verification.",
      },
    });
  } catch (error) {
    // Remove newly uploaded files if the submission fails.
    for (const asset of uploadedAssets) {
      await deleteCloudinaryAsset(asset);
    }

    if (error?.message === "KYC_ALREADY_APPROVED") {
      return res.status(409).json({
        success: false,
        message: "Your KYC is already approved.",
      });
    }

    if (error?.message === "KYC_ALREADY_PENDING") {
      return res.status(409).json({
        success: false,
        message: "Your KYC documents are already under review.",
      });
    }

    console.error("Organizer KYC submission error:", error?.name || "Error");

    const validationMessages = [
      "Invalid or empty uploaded file.",
      "Invalid PDF file content.",
      "Invalid JPEG file content.",
      "Invalid PNG file content.",
      "Invalid WebP file content.",
      "Invalid MP4/MOV file content.",
      "Invalid MKV file content.",
      "Unsupported KYC file type.",
    ];

    if (validationMessages.includes(error.message)) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "KYC submission failed. Please try again.",
    });
  }
};


/*
 * GET /api/organizer/kyc/status
 *
 * Returns the KYC status of the currently authenticated organizer.
 */
exports.getKYCStatus = async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (req.user.role !== "organizer") {
      return res.status(403).json({
        success: false,
        message: "Only organizers can access KYC status.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: {
        organizer_id: req.user.id,
      },
      attributes: [
        "status",
        "rejection_reason",
        "verified_at",
        "createdAt",
        "updatedAt",
      ],
    });

    // A valid organizer who has not submitted KYC yet.
    if (!kyc) {
      return res.status(200).json({
        success: true,
        message: "KYC has not been submitted yet.",
        data: {
          status: "not_submitted",
          rejection_reason: null,
          verified_at: null,
          submitted_at: null,
          updated_at: null,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Organizer KYC status fetched successfully.",
      data: {
        status: kyc.status,
        rejection_reason: kyc.rejection_reason,
        verified_at: kyc.verified_at,
        submitted_at: kyc.createdAt,
        updated_at: kyc.updatedAt,
      },
    });
  } catch (error) {
    console.error("Organizer KYC Status Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch organizer KYC status.",
    });
  }
};
