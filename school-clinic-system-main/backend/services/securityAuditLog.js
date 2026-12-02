async function writeSecurityAudit(connection, {
    actorUserId,
    action,
    targetType,
    targetId,
    metadata = null,
}) {
    await connection.query(`
        INSERT INTO security_audit_log
            (actor_user_id, action, target_type, target_id, metadata)
        VALUES (?, ?, ?, ?, ?)
    `, [
        actorUserId,
        action,
        targetType,
        targetId,
        metadata === null ? null : JSON.stringify(metadata),
    ]);
}

module.exports = { writeSecurityAudit };
