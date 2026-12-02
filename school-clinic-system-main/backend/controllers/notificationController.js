const pool = require('../config/db');

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

function parsePositiveInteger(value) {
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

exports.getNotifications = async (req, res) => {
    const limit = req.query.limit === undefined
        ? DEFAULT_PAGE_SIZE
        : parsePositiveInteger(req.query.limit);
    const beforeId = req.query.beforeId === undefined
        ? null
        : parsePositiveInteger(req.query.beforeId);
    if (!limit || limit > MAX_PAGE_SIZE || (req.query.beforeId !== undefined && !beforeId)) {
        return res.status(400).json({ message: 'Enter a valid notification history cursor and page size.' });
    }

    try {
        const [rows, unreadRows] = await Promise.all([
            pool.query(`
                SELECT notification_id, appointment_id, type, message, is_read, created_at, read_at
                FROM notifications
                WHERE user_id = ? ${beforeId ? 'AND notification_id < ?' : ''}
                ORDER BY notification_id DESC
                LIMIT ?
            `, beforeId
                ? [req.user.userId, beforeId, limit + 1]
                : [req.user.userId, limit + 1]),
            pool.query(
                'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = FALSE',
                [req.user.userId]
            ),
        ]);
        const notifications = rows[0];
        const hasMore = notifications.length > limit;
        const page = hasMore ? notifications.slice(0, limit) : notifications;
        res.setHeader('Cache-Control', 'no-store');
        return res.json({
            notifications: page,
            unreadCount: Number(unreadRows[0][0].unread_count),
            nextBeforeId: hasMore ? page[page.length - 1].notification_id : null,
        });
    } catch (error) {
        console.error('Error fetching notifications:', error);
        return res.status(500).json({ message: 'Unable to fetch notifications.' });
    }
};

exports.markAsRead = async (req, res) => {
    const notificationId = parsePositiveInteger(req.params.id);
    if (!notificationId) {
        return res.status(400).json({ message: 'A valid notification id is required.' });
    }

    try {
        const [result] = await pool.query(`
            UPDATE notifications
            SET is_read = TRUE, read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
            WHERE notification_id = ? AND user_id = ?
        `, [notificationId, req.user.userId]);
        if (result.affectedRows === 0) {
            const [ownedNotifications] = await pool.query(
                'SELECT notification_id FROM notifications WHERE notification_id = ? AND user_id = ? LIMIT 1',
                [notificationId, req.user.userId]
            );
            if (ownedNotifications.length === 0) {
                return res.status(404).json({ message: 'Notification not found.' });
            }
        }
        return res.json({ message: 'Notification marked as read.' });
    } catch (error) {
        console.error('Error updating notification:', error);
        return res.status(500).json({ message: 'Unable to update this notification.' });
    }
};

exports.markAllAsRead = async (req, res) => {
    try {
        await pool.query(`
            UPDATE notifications
            SET is_read = TRUE, read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
            WHERE user_id = ? AND is_read = FALSE
        `, [req.user.userId]);
        return res.json({ message: 'All notifications marked as read.', unreadCount: 0 });
    } catch (error) {
        console.error('Error marking notifications as read:', error);
        return res.status(500).json({ message: 'Unable to mark notifications as read.' });
    }
};
