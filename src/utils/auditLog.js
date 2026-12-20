/**
 * Structured security audit log.
 * Writes one JSON line to stdout so Railway/host log drains can index it,
 * without ever including passwords, tokens, secrets or document contents.
 */
function auditLog({
  actorId = null,
  actorRole = null,
  action,
  targetType = null,
  targetId = null,
  outcome = 'success',
  requestId = null,
  details = null,
} = {}) {
  try {
    const record = {
      audit: true,
      timestamp: new Date().toISOString(),
      actor_id: actorId ?? null,
      actor_role: actorRole || null,
      action: action || 'unknown',
      target_type: targetType || null,
      target_id: targetId ?? null,
      outcome: outcome || 'success',
    };

    if (requestId) {
      record.request_id = String(requestId).slice(0, 100);
    }

    if (details && typeof details === 'object' && !Array.isArray(details)) {
      record.details = details;
    }

    console.log(JSON.stringify(record));

    // Best-effort persistent copy. Logging must never block or fail a request.
    try {
      const { sequelize } = require("../config/models");
      const targetId =
        record.target_id === null || record.target_id === undefined
          ? null
          : String(record.target_id).slice(0, 100);
      const details =
        record.details && typeof record.details === "object"
          ? JSON.stringify(record.details).slice(0, 4000)
          : null;

      sequelize
        .query(
          `INSERT INTO audit_logs
             (actor_id, actor_role, action, target_type, target_id, outcome, request_id, details)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          {
            replacements: [
              record.actor_id,
              record.actor_role,
              record.action,
              record.target_type,
              targetId,
              record.outcome,
              record.request_id || null,
              details,
            ],
          },
        )
        .catch(() => {});
    } catch (persistError) {
      // Ignore: stdout audit record above is the fallback.
    }
  } catch (error) {
    // Audit logging must never break the request path.
  }
}

module.exports = auditLog;
