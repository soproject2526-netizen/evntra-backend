// src/config/models/index.js

const fs = require("fs");
const path = require("path");
const Sequelize = require("sequelize");

const sequelize = require("../db");

const db = {};

/*
 * ============================================================
 * LOAD ALL MODELS
 * ============================================================
 *
 * Every model in this directory is loaded exactly once.
 *
 * IMPORTANT:
 * We do NOT manually require individual models again.
 * This prevents duplicate Sequelize model instances.
 */
fs.readdirSync(__dirname)
  .filter((file) => {
    return file !== "index.js" && file.endsWith(".js");
  })
  .forEach((file) => {
    const modelFactory = require(path.join(__dirname, file));

    const model = modelFactory(
      sequelize,
      Sequelize.DataTypes
    );

    db[model.name] = model;
  });


/*
 * ============================================================
 * CORE SEQUELIZE REFERENCES
 * ============================================================
 */
db.Sequelize = Sequelize;
db.sequelize = sequelize;


/*
 * ============================================================
 * RUN MODEL-LEVEL ASSOCIATIONS
 * ============================================================
 *
 * Models which define their own associate() method are allowed
 * to create their relationships here.
 *
 * This is the PRIMARY association system.
 *
 * We do NOT blindly recreate the same associations below.
 */
Object.keys(db).forEach((modelName) => {
  const model = db[modelName];

  if (
    model &&
    typeof model.associate === "function"
  ) {
    model.associate(db);
  }
});


/*
 * ============================================================
 * SAFE ASSOCIATION HELPERS
 * ============================================================
 *
 * Some older models in this project may not have an
 * associate() method and therefore still need relationships
 * defined here.
 *
 * Before creating an association, we check whether the same
 * alias already exists.
 *
 * This prevents errors such as:
 *
 * AssociationError:
 * You have used the alias comments in two separate
 * associations.
 */
function hasAssociation(model, alias) {
  if (!model || !alias) {
    return false;
  }

  return Boolean(model.associations?.[alias]);
}


function safeHasMany(source, target, options) {
  if (!source || !target) {
    return;
  }

  if (options?.as && hasAssociation(source, options.as)) {
    return;
  }

  source.hasMany(target, options);
}


function safeHasOne(source, target, options) {
  if (!source || !target) {
    return;
  }

  if (options?.as && hasAssociation(source, options.as)) {
    return;
  }

  source.hasOne(target, options);
}


function safeBelongsTo(source, target, options) {
  if (!source || !target) {
    return;
  }

  if (options?.as && hasAssociation(source, options.as)) {
    return;
  }

  source.belongsTo(target, options);
}


function safeBelongsToMany(source, target, options) {
  if (!source || !target) {
    return;
  }

  if (options?.as && hasAssociation(source, options.as)) {
    return;
  }

  source.belongsToMany(target, options);
}


/*
 * ============================================================
 * USER RELATIONSHIPS
 * ============================================================
 */

safeHasMany(db.User, db.Event, {
  foreignKey: "organizer_id",
  as: "organized_events",
});


safeHasMany(db.User, db.Like, {
  foreignKey: "user_id",
});


safeHasMany(db.User, db.Comment, {
  foreignKey: "user_id",
  as: "comments",
});


safeHasMany(db.User, db.Notification, {
  foreignKey: "user_id",
  as: "notifications",
});


safeHasMany(db.User, db.Message, {
  foreignKey: "sender_id",
  as: "messages",
});

/*
 * ============================================================
 * USER -> WITHDRAWALS
 * ============================================================
 */

safeHasMany(db.User, db.Withdrawal, {
  foreignKey: "organizer_id",
  as: "withdrawals",
});

// User belongs to selected City.
safeBelongsTo(db.User, db.City, {
  foreignKey: "city_id",
  as: "city",
});
/*
 * ============================================================
 * CITY / EVENT
 * ============================================================
 */

safeHasMany(db.City, db.Event, {
  foreignKey: "city_id",
  as: "events",
});


safeBelongsTo(db.Event, db.City, {
  foreignKey: "city_id",
  as: "city",
});


/*
 * ============================================================
 * CATEGORY / SUBCATEGORY / EVENT
 * ============================================================
 */

safeHasMany(db.Category, db.Subcategory, {
  foreignKey: "category_id",
  as: "subcategories",
});


safeBelongsTo(db.Subcategory, db.Category, {
  foreignKey: "category_id",
  as: "category",
});


safeHasMany(db.Category, db.Event, {
  foreignKey: "category_id",
  as: "events",
});


safeBelongsTo(db.Event, db.Category, {
  foreignKey: "category_id",
  as: "category",
});


/*
 * ============================================================
 * EVENT <-> SUBCATEGORY
 * ============================================================
 */

safeBelongsToMany(db.Event, db.Subcategory, {
  through: db.EventSubcategory,
  foreignKey: "event_id",
  otherKey: "subcategory_id",
  as: "subcategories",
});


safeBelongsToMany(db.Subcategory, db.Event, {
  through: db.EventSubcategory,
  foreignKey: "subcategory_id",
  otherKey: "event_id",
  as: "events",
});


/*
 * ============================================================
 * EVENT -> ORGANIZER
 * ============================================================
 */

safeBelongsTo(db.Event, db.User, {
  foreignKey: "organizer_id",
  as: "organizer",
});

/*
 * ============================================================
 * WITHDRAWAL -> ORGANIZER
 * ============================================================
 */

safeBelongsTo(db.Withdrawal, db.User, {
  foreignKey: "organizer_id",
  as: "organizer",
});


/*
 * ============================================================
 * EVENT -> MEDIA
 * ============================================================
 */

safeHasMany(db.Event, db.EventMedia, {
  foreignKey: "event_id",
  as: "media",
});


safeBelongsTo(db.EventMedia, db.Event, {
  foreignKey: "event_id",
  as: "event",
});


/*
 * ============================================================
 * ORGANIZER BUSINESS INFORMATION
 * ============================================================
 */

safeHasOne(db.User, db.OrganizerBusinessInfo, {
  foreignKey: "organizer_id",
  as: "business_info",
});


safeBelongsTo(db.OrganizerBusinessInfo, db.User, {
  foreignKey: "organizer_id",
  as: "organizer",
});


/*
 * ============================================================
 * ORGANIZER KYC
 * ============================================================
 */

safeHasOne(db.User, db.OrganizerKYC, {
  foreignKey: "organizer_id",
  as: "kyc",
});


safeBelongsTo(db.OrganizerKYC, db.User, {
  foreignKey: "organizer_id",
  as: "organizer",
});


/*
 * ============================================================
 * EVENT -> LIKES / COMMENTS
 * ============================================================
 */

safeHasMany(db.Event, db.Like, {
  foreignKey: "event_id",
});


safeBelongsTo(db.Like, db.Event, {
  foreignKey: "event_id",
  as: "event",
});


safeHasMany(db.Event, db.Comment, {
  foreignKey: "event_id",
  as: "comments",
});


safeBelongsTo(db.Comment, db.Event, {
  foreignKey: "event_id",
  as: "event",
});


safeBelongsTo(db.Comment, db.User, {
  foreignKey: "user_id",
  as: "user",
});


safeBelongsTo(db.Comment, db.Comment, {
  foreignKey: "parent_id",
  as: "parent",
});


safeHasMany(db.Comment, db.Comment, {
  foreignKey: "parent_id",
  as: "replies",
});


/*
 * ============================================================
 * CHAT ROOMS / MESSAGES
 * ============================================================
 */

safeHasOne(db.Event, db.ChatRoom, {
  foreignKey: "event_id",
  as: "chat_room",
});


safeBelongsTo(db.ChatRoom, db.Event, {
  foreignKey: "event_id",
  as: "event",
});


safeHasMany(db.ChatRoom, db.Message, {
  foreignKey: "room_id",
  as: "messages",
});


safeBelongsTo(db.Message, db.ChatRoom, {
  foreignKey: "room_id",
  as: "room",
});


safeBelongsTo(db.Message, db.User, {
  foreignKey: "sender_id",
  as: "sender",
});


/*
 * ============================================================
 * NOTIFICATIONS
 * ============================================================
 */

safeBelongsTo(db.Notification, db.User, {
  foreignKey: "user_id",
  as: "user",
});


/*
 * ============================================================
 * ORDER / PAYMENT
 * ============================================================
 *
 * These relationships should normally come from:
 *
 * order.js
 * payment.js
 *
 * through their associate() methods.
 *
 * The safe helpers below make the index compatible with the
 * current architecture without creating duplicate aliases.
 */


/*
 * Order -> Event
 */
safeBelongsTo(db.Order, db.Event, {
  foreignKey: "event_id",
  as: "event",
});


/*
 * Order -> Customer/User
 *
 * IMPORTANT:
 * The actual orders table uses customer_id.
 */
safeBelongsTo(db.Order, db.User, {
  foreignKey: "customer_id",
  as: "customer",
});


/*
 * User -> Orders
 */
safeHasMany(db.User, db.Order, {
  foreignKey: "customer_id",
  as: "orders",
});


/*
 * Order -> Payments
 */
safeHasMany(db.Order, db.Payment, {
  foreignKey: "order_id",
  as: "payments",
});


/*
 * Payment -> Order
 */
safeBelongsTo(db.Payment, db.Order, {
  foreignKey: "order_id",
  as: "order",
});


/*
 * ============================================================
 * EXPORT
 * ============================================================
 */

module.exports = db;