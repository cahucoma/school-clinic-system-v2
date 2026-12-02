import { useCallback, useEffect, useRef, useState } from 'react';
import { IconBell, IconCheck } from '@tabler/icons-react';
import api from '../utils/api';
import { useAuth } from '../context/auth';

export default function NotificationCenter() {
    const { user } = useAuth();
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [nextBeforeId, setNextBeforeId] = useState(null);
    const [isOpen, setIsOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const hasLoadedOlder = useRef(false);

    const loadLatest = useCallback(async () => {
        try {
            const response = await api.get('/notifications/me');
            setNotifications((current) => {
                const byId = new Map(current.map((notification) => [notification.notification_id, notification]));
                response.data.notifications.forEach((notification) => byId.set(notification.notification_id, notification));
                return [...byId.values()].sort((first, second) => second.notification_id - first.notification_id);
            });
            setUnreadCount(response.data.unreadCount);
            if (!hasLoadedOlder.current) setNextBeforeId(response.data.nextBeforeId);
            setError('');
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to load notifications.');
        }
    }, []);

    useEffect(() => {
        if (!user?.userId) return undefined;
        loadLatest();
        const interval = setInterval(loadLatest, 30000);
        return () => clearInterval(interval);
    }, [loadLatest, user?.userId]);

    const loadOlder = async () => {
        if (!nextBeforeId) return;
        setLoading(true);
        setError('');
        try {
            const response = await api.get('/notifications/me', {
                params: { beforeId: nextBeforeId },
            });
            hasLoadedOlder.current = true;
            setNotifications((current) => {
                const byId = new Map(current.map((notification) => [notification.notification_id, notification]));
                response.data.notifications.forEach((notification) => byId.set(notification.notification_id, notification));
                return [...byId.values()].sort((first, second) => second.notification_id - first.notification_id);
            });
            setUnreadCount(response.data.unreadCount);
            setNextBeforeId(response.data.nextBeforeId);
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to load older notifications.');
        } finally {
            setLoading(false);
        }
    };

    const markAsRead = async (notificationId) => {
        try {
            await api.put(`/notifications/${notificationId}/read`);
            setNotifications((current) => current.map((notification) =>
                notification.notification_id === notificationId
                    ? { ...notification, is_read: 1 }
                    : notification
            ));
            setUnreadCount((current) => Math.max(0, current - 1));
            setError('');
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to mark this notification as read.');
        }
    };

    const markAllAsRead = async () => {
        try {
            await api.post('/notifications/me/read-all');
            setNotifications((current) => current.map((notification) => ({ ...notification, is_read: 1 })));
            setUnreadCount(0);
            setError('');
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to mark notifications as read.');
        }
    };

    return (
        <div className="relative">
            <button
                type="button"
                onClick={() => {
                    setIsOpen((current) => !current);
                    if (!isOpen) loadLatest();
                }}
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                aria-expanded={isOpen}
                className="relative rounded-full p-2 text-slate-500 transition-colors hover:bg-blue-50 hover:text-blue-600"
            >
                <IconBell size={20} />
                {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-5 text-white">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {isOpen && (
                <section
                    aria-label="Notification history"
                    className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
                >
                    <header className="flex items-center justify-between border-b border-slate-100 p-4">
                        <div>
                            <h2 className="font-semibold text-slate-800">Notifications</h2>
                            <p className="text-xs text-slate-500">{unreadCount} unread</p>
                        </div>
                        <button
                            type="button"
                            onClick={markAllAsRead}
                            disabled={unreadCount === 0}
                            className="text-xs font-semibold text-blue-700 hover:text-blue-900 disabled:text-slate-400"
                        >
                            Mark all read
                        </button>
                    </header>
                    {error && <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</p>}
                    <div className="max-h-96 overflow-y-auto">
                        {notifications.length === 0 ? (
                            <p className="p-6 text-center text-sm text-slate-500">No notifications yet.</p>
                        ) : notifications.map((notification) => {
                            const isRead = notification.is_read === true || Number(notification.is_read) === 1;
                            return (
                                <article key={notification.notification_id} className={`border-b border-slate-100 p-4 ${isRead ? 'bg-white' : 'bg-blue-50/60'}`}>
                                    <div className="flex items-start gap-3">
                                        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${isRead ? 'bg-slate-200' : 'bg-blue-600'}`} />
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm leading-relaxed text-slate-700">{notification.message}</p>
                                            <p className="mt-1 text-xs text-slate-500">
                                                {new Date(notification.created_at).toLocaleString()}
                                            </p>
                                            {!isRead && (
                                                <button
                                                    type="button"
                                                    onClick={() => markAsRead(notification.notification_id)}
                                                    className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
                                                >
                                                    <IconCheck size={14} /> Mark as read
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                    {nextBeforeId && (
                        <button
                            type="button"
                            onClick={loadOlder}
                            disabled={loading}
                            className="w-full p-3 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:text-slate-400"
                        >
                            {loading ? 'Loading...' : 'Load older notifications'}
                        </button>
                    )}
                </section>
            )}
        </div>
    );
}
