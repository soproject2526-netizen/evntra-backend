const { sequelize } = require("./models");

// Creates only tables that are missing from the database.
// Plain `CREATE TABLE IF NOT EXISTS` statements are used (instead of
// `Model.sync`) because Sequelize sync would try to add foreign keys whose
// column types differ from the existing legacy tables.
const CREATE_TABLE_STATEMENTS = [
  {
    label: "orders",
    sql: `
      CREATE TABLE IF NOT EXISTS \`orders\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`event_id\` INT NOT NULL,
        \`customer_id\` INT NOT NULL,
        \`ticket_type\` ENUM('VIP', 'GENERAL') NOT NULL,
        \`quantity\` INT NOT NULL,
        \`price_per_ticket\` DECIMAL(10, 2) NOT NULL,
        \`total_price\` DECIMAL(10, 2) NOT NULL,
        \`status\` ENUM('PENDING', 'PAID', 'FAILED') NOT NULL DEFAULT 'PENDING',
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`orders_event_id\` (\`event_id\`),
        KEY \`orders_customer_id\` (\`customer_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "payments",
    sql: `
      CREATE TABLE IF NOT EXISTS \`payments\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT NOT NULL,
        \`amount\` DECIMAL(10, 2) NOT NULL,
        \`currency\` VARCHAR(10) NOT NULL DEFAULT 'INR',
        \`payment_method\` VARCHAR(50) NOT NULL,
        \`payment_sub_method\` VARCHAR(50) NULL,
        \`status\` ENUM('PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'PENDING',
        \`gateway_order_id\` VARCHAR(100) NULL,
        \`gateway_payment_id\` VARCHAR(100) NULL,
        \`gateway_signature\` VARCHAR(255) NULL,
        \`transaction_id\` VARCHAR(150) NULL,
        \`failure_reason\` VARCHAR(500) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`payments_gateway_payment_id_unique\` (\`gateway_payment_id\`),
        KEY \`payments_order_id\` (\`order_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "event_tickets",
    sql: `
      CREATE TABLE IF NOT EXISTS \`event_tickets\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`event_id\` BIGINT UNSIGNED NOT NULL,
        \`ticket_type\` ENUM('VIP', 'GENERAL') NOT NULL,
        \`price\` DECIMAL(10, 2) NOT NULL,
        \`quantity\` INT NOT NULL,
        PRIMARY KEY (\`id\`),
        KEY \`event_tickets_event_id\` (\`event_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "withdrawals",
    sql: `
      CREATE TABLE IF NOT EXISTS \`withdrawals\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`organizer_id\` INT NOT NULL,
        \`amount\` DECIMAL(10, 2) NOT NULL,
        \`status\` ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
        \`requested_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`withdrawals_organizer_id\` (\`organizer_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "invites",
    sql: `
      CREATE TABLE IF NOT EXISTS \`invites\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`sender_id\` INT NOT NULL,
        \`receiver_id\` INT NOT NULL,
        \`event_id\` BIGINT UNSIGNED NULL,
        \`status\` ENUM('sent', 'accepted', 'rejected') NOT NULL DEFAULT 'sent',
        \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "reviews",
    sql: `
      CREATE TABLE IF NOT EXISTS \`reviews\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`user_id\` BIGINT UNSIGNED NOT NULL,
        \`event_id\` BIGINT UNSIGNED NOT NULL,
        \`organizer_id\` BIGINT UNSIGNED NOT NULL,
        \`rating\` INT NOT NULL,
        \`comment\` TEXT NOT NULL,
        \`is_anonymous\` TINYINT(1) NOT NULL DEFAULT 0,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`reviews_user_id_event_id_unique\` (\`user_id\`, \`event_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "audit_logs",
    sql: `
      CREATE TABLE IF NOT EXISTS \`audit_logs\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`actor_id\` INT NULL,
        \`actor_role\` VARCHAR(30) NULL,
        \`action\` VARCHAR(100) NOT NULL,
        \`target_type\` VARCHAR(50) NULL,
        \`target_id\` VARCHAR(100) NULL,
        \`outcome\` VARCHAR(20) NOT NULL DEFAULT 'success',
        \`request_id\` VARCHAR(100) NULL,
        \`details\` JSON NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_audit_logs_actor\` (\`actor_id\`),
        KEY \`idx_audit_logs_action\` (\`action\`),
        KEY \`idx_audit_logs_created_at\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
  {
    label: "notifications",
    sql: `
      CREATE TABLE IF NOT EXISTS \`notifications\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`user_id\` INT NOT NULL,
        \`type\` VARCHAR(50) NOT NULL DEFAULT 'GENERAL',
        \`title\` VARCHAR(255) NOT NULL,
        \`message\` TEXT NOT NULL,
        \`reference_type\` VARCHAR(50) NULL,
        \`reference_id\` BIGINT NULL,
        \`is_read\` TINYINT(1) NOT NULL DEFAULT 0,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_notifications_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
  },
];

async function ensureColumn(table, column, definition) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) AS total
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?`,
    { replacements: [table, column] },
  );

  const exists = Number(rows?.[0]?.total || 0) > 0;
  if (!exists) {
    await sequelize.query(
      `ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`,
    );
  }
}

async function ensureUniqueIndex(table, indexName, columns) {
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) AS total
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?`,
    { replacements: [table, indexName] },
  );

  if (Number(rows?.[0]?.total || 0) === 0) {
    const columnList = columns.map((column) => `\`${column}\``).join(", ");
    await sequelize.query(
      `ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${indexName}\` (${columnList})`,
    );
  }
}

async function ensureSchema() {
  const failures = [];

  for (const { label, sql } of CREATE_TABLE_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (error) {
      failures.push(label);
      console.error(`Schema check failed for ${label}:`, error.message);
    }
  }

  // Aggregated rating columns used by the Event model / reviewController.
  // Older databases do not have them, which makes GET /api/reviews/event/:id
  // and POST /api/reviews fail with "Unknown column 'average_rating'".
  for (const [table, column, definition] of [
    ["events", "average_rating", "DECIMAL(3, 2) NOT NULL DEFAULT 0"],
    ["events", "total_reviews", "INT NOT NULL DEFAULT 0"],
  ]) {
    try {
      await ensureColumn(table, column, definition);
    } catch (error) {
      failures.push(`${table}.${column}`);
      console.error(
        `Schema check failed for ${table}.${column}:`,
        error.message,
      );
    }
  }

  // Columns used by the organizer KYC model that may be missing on older
  // databases.
  const kycColumns = [
    ["organizer_kyc", "aadhar_format", "VARCHAR(20) NULL"],
    ["organizer_kyc", "pan_format", "VARCHAR(20) NULL"],
    ["organizer_kyc", "verification_video_format", "VARCHAR(20) NULL"],
    ["organizer_kyc", "verification_method", "VARCHAR(30) NOT NULL DEFAULT 'application'"],
    ["organizer_kyc", "business_name", "VARCHAR(150) NULL"],
    ["organizer_kyc", "organizer_type", "VARCHAR(30) NULL"],
    ["organizer_kyc", "terms_accepted_at", "DATETIME NULL"],
  ];

  for (const [table, column, definition] of kycColumns) {
    try {
      await ensureColumn(table, column, definition);
    } catch (error) {
      failures.push(`${table}.${column}`);
      console.error(
        `Schema check failed for ${table}.${column}:`,
        error.message,
      );
    }
  }

  // New applications do not collect documents. Make legacy document columns
  // nullable so approved applications can be stored without sensitive files.
  for (const column of [
    "aadhar_document",
    "pan_document",
    "verification_video",
  ]) {
    try {
      await sequelize.query(
        `ALTER TABLE \`organizer_kyc\` MODIFY COLUMN \`${column}\` VARCHAR(255) NULL`,
      );
    } catch (error) {
      failures.push(`organizer_kyc.${column}.nullable`);
      console.error(
        `Schema check failed for organizer_kyc.${column}.nullable:`,
        error.message,
      );
    }
  }

  // Durable idempotency for withdrawal creation requests.
  try {
    await ensureColumn("withdrawals", "idempotency_key", "VARCHAR(128) NULL");
    await ensureUniqueIndex("withdrawals", "withdrawals_organizer_idempotency_unique", [
      "organizer_id",
      "idempotency_key",
    ]);
  } catch (error) {
    failures.push("withdrawals.idempotency_key");
    console.error(
      "Schema check failed for withdrawals.idempotency_key:",
      error.message,
    );
  }

  // Columns required by the Notification model. Older databases may still
  // have the legacy (title/body/meta) notifications table.
  const notificationColumns = [
    ["type", "VARCHAR(50) NOT NULL DEFAULT 'GENERAL'"],
    ["title", "VARCHAR(255) NULL"],
    ["message", "TEXT NULL"],
    ["reference_type", "VARCHAR(50) NULL"],
    ["reference_id", "BIGINT NULL"],
    ["is_read", "TINYINT(1) NOT NULL DEFAULT 0"],
    ["created_at", "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP"],
    [
      "updated_at",
      "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP",
    ],
  ];

  for (const [column, definition] of notificationColumns) {
    try {
      await ensureColumn("notifications", column, definition);
    } catch (error) {
      failures.push(`notifications.${column}`);
      console.error(
        `Schema check failed for notifications.${column}:`,
        error.message,
      );
    }
  }

  try {
    const [notificationSourceColumns] = await sequelize.query(
      `SELECT COLUMN_NAME AS name
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'notifications'
          AND COLUMN_NAME IN ('body', 'message')`,
    );
    const names = (notificationSourceColumns || []).map((row) => row.name);

    if (names.includes("body")) {
      await sequelize.query(
        "UPDATE `notifications` SET `message` = COALESCE(NULLIF(`message`, ''), NULLIF(`body`, ''), 'Notification') WHERE `message` IS NULL OR `message` = ''",
      );
    } else {
      await sequelize.query(
        "UPDATE `notifications` SET `message` = 'Notification' WHERE `message` IS NULL OR `message` = ''",
      );
    }

    await sequelize.query(
      "UPDATE `notifications` SET `title` = 'Notification' WHERE `title` IS NULL OR `title` = ''",
    );
    await sequelize.query(
      "UPDATE `notifications` SET `type` = 'GENERAL' WHERE `type` IS NULL OR `type` = ''",
    );
    await sequelize.query(
      "ALTER TABLE `notifications` MODIFY COLUMN `message` TEXT NOT NULL, MODIFY COLUMN `title` VARCHAR(255) NOT NULL",
    );
  } catch (error) {
    failures.push("notifications.backfill");
    console.error("Schema check failed for notifications backfill:", error.message);
  }

  // Allow the "completed" lifecycle state on older event tables.
  try {
    const [columns] = await sequelize.query(
      `SELECT COLUMN_TYPE AS column_type
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'events'
          AND COLUMN_NAME = 'status'`,
    );
    const columnType = String(columns?.[0]?.column_type || "");
    if (columnType && !columnType.includes("completed")) {
      await sequelize.query(
        "ALTER TABLE `events` MODIFY COLUMN `status` ENUM('draft','published','cancelled','completed') NOT NULL DEFAULT 'published'",
      );
    }
  } catch (error) {
    failures.push("events.status");
    console.error("Schema check failed for events.status:", error.message);
  }

  if (failures.length > 0) {
    console.error(
      `Schema bootstrap completed with failures: ${failures.join(", ")}`,
    );
  } else {
    console.log("✅ Database schema is ready");
  }
}

module.exports = ensureSchema;
