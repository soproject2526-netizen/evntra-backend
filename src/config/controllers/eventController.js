const { Event, EventMedia, EventSubcategory, User, OrganizerKYC } = require('../models');
const notificationService = require('../../services/notificationService');
const cloudinary = require("../cloudinary");
const { Readable } = require("stream");
const fs = require('fs');
const path = require('path');
const jwt = require("jsonwebtoken");
const { validateFileBuffer } = require("../../utils/fileMagicBytes");

function uploadBufferToCloudinary(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.buffer) {
      const err = new Error("Invalid uploaded file");
      err.status = 400;
      return reject(err);
    }

    const magicCheck = validateFileBuffer(file.buffer, file.mimetype);
    if (!magicCheck.valid) {
      const err = new Error(magicCheck.reason || "Invalid file content");
      err.status = 400;
      return reject(err);
    }

    const isVideo =
      file.mimetype &&
      file.mimetype.startsWith("video/");

    const resourceType = isVideo ? "video" : "image";

    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: "events",
        resource_type: resourceType,
        use_filename: true,
        unique_filename: true,
        overwrite: false,
      },

      (error, result) => {
        if (error) {
          console.error("Cloudinary upload error:", error?.name || "Error");

          return reject(error);
        }

        if (!result || !result.secure_url) {
          return reject(
            new Error(
              "Cloudinary upload completed without a secure URL"
            )
          );
        }

        resolve(result);
      }
    );

    Readable.from(file.buffer).pipe(uploadStream);
  });
}

// CREATE EVENT
async function createEvent(req, res) {
  let transaction;
  const uploadedCloudinaryAssets = [];

  try {
    transaction = await Event.sequelize.transaction();
    const {
      category_id,
      subcategory_ids,
      title,
      description,
      city_id,
      venue_name,
      address,
      lat,
      lng,
      price,
      currency,
      is_free,
      capacity,
      start_time,
      end_time,
    } = req.body;

    // Normalize subcategory_ids: multipart clients may send a JSON string,
    // a comma separated string, or repeated fields parsed as an array.
    let normalizedSubcategoryIds = subcategory_ids;

    if (typeof normalizedSubcategoryIds === "string") {
      const trimmed = normalizedSubcategoryIds.trim();

      if (trimmed.startsWith("[")) {
        try {
          normalizedSubcategoryIds = JSON.parse(trimmed);
        } catch (parseError) {
          normalizedSubcategoryIds = [];
        }
      } else if (trimmed.length > 0) {
        normalizedSubcategoryIds = trimmed.split(",");
      } else {
        normalizedSubcategoryIds = [];
      }
    }

    if (!Array.isArray(normalizedSubcategoryIds)) {
      normalizedSubcategoryIds = [];
    }

    normalizedSubcategoryIds = normalizedSubcategoryIds
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0);

    const organizer_id = req.user.id;

    if (!organizer_id) {
      if (!transaction.finished) {
        await transaction.rollback();
      }

      return res.status(401).json({
        success: false,
        message: "Unauthorized: No user found",
      });
    }

    // ----- Input validation (never trust client types/bounds) -----
    const fail = (message, status = 400) => {
      if (transaction && !transaction.finished) {
        try { transaction.rollback(); } catch (e) { /* ignore */ }
      }
      return res.status(status).json({ success: false, message });
    };

    const positiveInt = (v) => {
      const n = Number(v);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };
    const cleanText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

    const titleClean = cleanText(title, 201);
    const descriptionClean = typeof description === 'string' ? description.trim().slice(0, 5000) : '';
    const venueClean = cleanText(venue_name, 201);
    const addressClean = cleanText(address, 501);
    const categoryId = positiveInt(category_id);
    const cityId = positiveInt(city_id);

    if (!titleClean || titleClean.length > 200 || !venueClean || venueClean.length > 200 || !addressClean || addressClean.length > 500) {
      return fail('Invalid title, venue_name or address');
    }
    if (!start_time || !categoryId || !cityId) {
      return fail('title, start_time, category_id, city_id, venue_name and address are required');
    }

    const startDate = new Date(start_time);
    if (Number.isNaN(startDate.getTime())) return fail('Invalid start_time');

    let endDate = null;
    if (end_time !== undefined && end_time !== null && end_time !== '') {
      endDate = new Date(end_time);
      if (Number.isNaN(endDate.getTime()) || endDate <= startDate) {
        return fail('Invalid end_time');
      }
    }

    const freeRaw = is_free;
    const isFree = freeRaw === true || freeRaw === 1 || freeRaw === '1' || String(freeRaw).toLowerCase() === 'true';
    const priceNum = isFree ? 0 : Number(price);
    if (!isFree && (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 10000000)) {
      return fail('Invalid price');
    }

    const currencyClean = currency === undefined || currency === null || currency === ''
      ? 'INR'
      : String(currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currencyClean)) return fail('Invalid currency');

    const capacityNum = capacity === undefined || capacity === null || capacity === ''
      ? 0
      : Number(capacity);
    if (!Number.isInteger(capacityNum) || capacityNum < 0 || capacityNum > 1000000) {
      return fail('Invalid capacity');
    }

    const parseCoord = (v, min, max) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
    };
    const latNum = parseCoord(lat, -90, 90);
    const lngNum = parseCoord(lng, -180, 180);
    if (latNum === undefined || lngNum === undefined) return fail('Invalid coordinates');

    if (normalizedSubcategoryIds.length > 50) {
      return fail('Too many subcategories');
    }
    normalizedSubcategoryIds = [...new Set(normalizedSubcategoryIds)];


    const user = await User.findByPk(req.user.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!user || user.role !== "organizer") {
      if (!transaction.finished) {
        await transaction.rollback();
      }

      return res.status(403).json({
        success: false,
        message: "Only organizers can create events.",
      });
    }

    // Organizer access requires an admin-approved application (no ID uploads).
    // This also blocks legacy accounts flipped by the old one-tap "+" flow.
    const kyc = await OrganizerKYC.findOne({
      where: { organizer_id: user.id },
      attributes: ["status"],
      transaction,
    });

    if (!kyc || kyc.status !== "approved") {
      if (!transaction.finished) {
        await transaction.rollback();
      }

      return res.status(403).json({
        success: false,
        message:
          "Organizer application must be approved before creating events. Apply from Profile > Become an Organizer.",
        requiresApproval: true,
      });
    }

    // --------------------------------------------------
    // CREATE EVENT
    // --------------------------------------------------

    const event = await Event.create(
      {
        organizer_id,
        category_id: categoryId,
        title: titleClean,
        description: descriptionClean,
        city_id: cityId,
        venue_name: venueClean,
        address: addressClean,
        lat: latNum,
        lng: lngNum,
        price: priceNum,
        currency: currencyClean,
        is_free: isFree,
        capacity: capacityNum,
        start_time: startDate,
        end_time: endDate,
        status: "published",
      },
      { transaction }
    );

    // --------------------------------------------------
    // SUBCATEGORIES
    // --------------------------------------------------

    if (normalizedSubcategoryIds.length > 0) {
      const mappings = normalizedSubcategoryIds.map((subId) => ({
        event_id: event.id,
        subcategory_id: subId,
      }));

      await EventSubcategory.bulkCreate(
        mappings,
        { transaction }
      );
    }

    // --------------------------------------------------
    // CLOUDINARY MEDIA
    // --------------------------------------------------

    let primaryMedia = null;

    if (req.files && req.files.length > 0) {

      for (let i = 0; i < req.files.length; i++) {
        const file = req.files[i];

        const isVideo =
          file.mimetype &&
          file.mimetype.startsWith("video/");

        const mediaType = isVideo
          ? "video"
          : "image";

        let cloudinaryResult;

        try {
          cloudinaryResult =
            await uploadBufferToCloudinary(file);
        } catch (uploadError) {
          console.error("Cloudinary media upload failed:", uploadError?.name || "Error");

          throw new Error(
            "Media upload failed"
          );
        }

        // ------------------------------------------------
        // TRACK CLOUDINARY ASSET FOR CLEANUP
        // ------------------------------------------------

        uploadedCloudinaryAssets.push({
          public_id:
            cloudinaryResult.public_id,

          resource_type:
            cloudinaryResult.resource_type,
        });

        // ------------------------------------------------
        // SAVE MEDIA TO MYSQL
        // ------------------------------------------------

        const media = await EventMedia.create(
          {
            event_id: event.id,

            media_type: mediaType,

            original_filename:
              file.originalname,

            storage_filename:
              cloudinaryResult.public_id,

            url:
              cloudinaryResult.secure_url,

            order_index: i,

            width:
              cloudinaryResult.width || null,

            height:
              cloudinaryResult.height || null,

            duration_seconds:
              cloudinaryResult.duration || null,

            mime_type:
              file.mimetype,

            storage_provider:
              "cloudinary",

            storage_path:
              cloudinaryResult.public_id,

            transcoded: 1,
          },
          { transaction }
        );

        if (i === 0) {
          primaryMedia = {
            id: media.id,
            media_type: media.media_type,
            url: media.url,
          };
        }
      }
    }

    // --------------------------------------------------
    // COMMIT DATABASE
    // --------------------------------------------------

    await transaction.commit();

    // --------------------------------------------------
    // FETCH SAVED MEDIA
    // --------------------------------------------------

    const mediaList = await EventMedia.findAll({
      where: {
        event_id: event.id,
      },

      order: [
        ["order_index", "ASC"],
      ],
    });

    const media = mediaList.map((m) => ({
      id: m.id,
      media_type: m.media_type,
      url: m.url,
      original_filename:
        m.original_filename,
    }));

    await notificationService.notifySafely({
      userId: organizer_id,
      type: notificationService.NOTIFICATION_TYPES.EVENT_CREATED,
      title: "Event Created",
      message: `Your event "${event.title}" has been created and published.`,
      referenceType: "EVENT",
      referenceId: event.id,
    });

    // --------------------------------------------------
    // SUCCESS RESPONSE
    // --------------------------------------------------

    return res.status(201).json({
      success: true,

      message:
        "Event created successfully",

      event: {
        id: event.id,
        title: event.title,
        description: event.description,
        start_time: event.start_time,
        end_time: event.end_time,
        venue_name: event.venue_name,
        address: event.address,
        lat: event.lat,
        lng: event.lng,
        price: event.price,
        is_free: event.is_free,

        primary_media:
          primaryMedia,

        media: media,
      },
    });

  } catch (error) {
    console.error("Event creation failed:", error?.name || "Error");

    // --------------------------------------------------
    // DATABASE ROLLBACK
    // --------------------------------------------------

    try {
      if (!transaction.finished) {
        await transaction.rollback();
      }
    } catch (rollbackError) {
      console.error("Event media rollback failed:", rollbackError?.name || "Error");
    }

    // --------------------------------------------------
    // CLOUDINARY CLEANUP
    // --------------------------------------------------

    for (const asset of uploadedCloudinaryAssets) {
      try {
        if (!asset.public_id) {
          continue;
        }

        await cloudinary.uploader.destroy(
          asset.public_id,
          {
            resource_type:
              asset.resource_type || "image",
          }
        );

      } catch (cleanupError) {
        console.error("Cloudinary cleanup failed:", cleanupError?.name || "Error");
      }
    }

    return res.status(500).json({
      success: false,
      message:
        "Event creation failed",
    });
  }
}

// Organizer onboarding is an application + admin KYC approval flow, never an
// instant role switch. Kept as an explicit endpoint so older app builds get a
// clear response instead of silently changing their database role.
async function becomeOrganizer(req, res) {
  return res.status(403).json({
    success: false,
    requiresKyc: true,
    message:
      "Organizer access requires an approved organizer application. Apply from Profile > Become an Organizer.",
  });
}
// 🟢 UPLOAD EVENT MEDIA
// 🟢 UPLOAD SINGLE EVENT MEDIA TO CLOUDINARY
async function uploadEventMedia(req, res) {
  try {
    if (!req.user || !["organizer", "admin"].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Organizer access only",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "No file uploaded"
      });
    }

    if (!req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: "Uploaded file buffer is missing"
      });
    }

    const isVideo =
      req.file.mimetype &&
      req.file.mimetype.startsWith("video/");

    const mediaType = isVideo ? "video" : "image";

    const cloudinaryResult =
      await uploadBufferToCloudinary(req.file);

    return res.status(201).json({
      success: true,
      message: "Media uploaded successfully",
      media_type: mediaType,
      url: cloudinaryResult.secure_url,
      filename: cloudinaryResult.public_id,
      public_id: cloudinaryResult.public_id,
      resource_type: cloudinaryResult.resource_type
    });

  } catch (error) {
    console.error("Media upload error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Media upload failed",
    });
  }
}

//  UPDATE EVENT MEDIA (SAVE TO event_media TABLE)
// 🟢 UPDATE EVENT MEDIA
// SAVE MULTIPLE MEDIA FILES TO CLOUDINARY + event_media TABLE
async function updateEventMedia(req, res) {
  const transaction = await Event.sequelize.transaction();

  const uploadedCloudinaryAssets = [];

  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "A valid event ID is required"
      });
    }

    const event = await Event.findByPk(id, { transaction });

    if (!event) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "Event not found"
      });
    }

    // Only the organizer who owns this event can update its media.
    if ( !req.user || event.organizer_id !== req.user.id
    ) {
      await transaction.rollback();

      return res.status(403).json({
        success: false,
        message: "You are not authorized to update this event."
      });
    }

    if (!req.files || req.files.length === 0) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "No files uploaded"
      });
    }

    const mediaEntries = [];

    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];

      if (!file.buffer) {
        throw new Error(
          `Uploaded file buffer is missing for ${file.originalname}`
        );
      }

      const isVideo =
        file.mimetype &&
        file.mimetype.startsWith("video/");

      const mediaType = isVideo
        ? "video"
        : "image";

      // Upload to Cloudinary
      const cloudinaryResult =
        await uploadBufferToCloudinary(file);

      if (
        !cloudinaryResult ||
        !cloudinaryResult.secure_url
      ) {
        throw new Error(
          "Media upload failed"
        );
      }

      // Keep track of uploaded assets.
      // If database insertion fails later,
      // these files will be deleted from Cloudinary.
      uploadedCloudinaryAssets.push({
        public_id: cloudinaryResult.public_id,
        resource_type:
          cloudinaryResult.resource_type ||
          (isVideo ? "video" : "image")
      });

      const media = await EventMedia.create(
        {
          event_id: id,

          media_type: mediaType,

          original_filename:
            file.originalname,

          storage_filename:
            cloudinaryResult.public_id,

          url:
            cloudinaryResult.secure_url,

          order_index: i,

          width:
            cloudinaryResult.width || null,

          height:
            cloudinaryResult.height || null,

          duration_seconds:
            cloudinaryResult.duration || null,

          mime_type:
            file.mimetype,

          storage_provider:
            "cloudinary",

          storage_path:
            cloudinaryResult.public_id,

          transcoded:
            1
        },
        {
          transaction
        }
      );

      mediaEntries.push({
        id: media.id,
        media_type: media.media_type,
        original_filename: media.original_filename,
        url: media.url,
        order_index: media.order_index
      });
    }

    await transaction.commit();

    await notificationService.notifySafely({
      userId: event.organizer_id,
      type: notificationService.NOTIFICATION_TYPES.EVENT_UPDATED,
      title: "Event Updated",
      message: `Media for "${event.title}" was updated successfully.`,
      referenceType: "EVENT",
      referenceId: event.id,
    });

    return res.status(201).json({
      success: true,
      message: "Media uploaded successfully",
      event_id: Number(id),
      total_uploaded: mediaEntries.length,
      media: mediaEntries
    });

  } catch (error) {
    console.error("Update event media error:", error?.name || "Error");

    // Rollback database changes
    if (transaction && !transaction.finished) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error("Event media rollback failed:", rollbackError?.name || "Error");
      }
    }

    // Delete any Cloudinary files that were already uploaded
    // before the database operation failed.
    for (const asset of uploadedCloudinaryAssets) {
      try {
        await cloudinary.uploader.destroy(
          asset.public_id,
          {
            resource_type:
              asset.resource_type
          }
        );

      } catch (cleanupError) {
        console.error("Cloudinary cleanup failed:", cleanupError?.name || "Error");
      }
    }

    return res.status(500).json({
      success: false,
      message: "Media upload failed",
    });
  }
}


module.exports = {
  createEvent,
  uploadEventMedia,
  updateEventMedia,
  becomeOrganizer
};
