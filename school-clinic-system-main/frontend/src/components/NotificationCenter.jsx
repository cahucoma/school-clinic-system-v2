import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { IconBell, IconCheck } from '@tabler/icons-react';
import api from '../utils/api';
import { useAuth } from '../context/auth';

const notificationTitles = {
    appointment_requested: 'Appointment request',
    appointment_approved: 'Appointment approved',
    appointment_rejected: 'Appointment declined',
    appointment_reschedule_requested: 'Reschedule request',
    appointment_rescheduled: 'Appointment rescheduled',
    appointment_reschedule_rejected: 'Reschedule request declined',
    appointment_cancelled: 'Appointment cancelled',
    appointment_completed: 'Appointment completed',
    appointment_reminder: 'Appointment reminder',
};

function getNotificationTitle(type) {
    return notificationTitles[type] || 'Clinic notification';
}

function formatNotificationDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function NotificationCenter() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [nextBeforeId, setNextBeforeId] = useState(null);
    const [isOpen, setIsOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [initialLoading, setInitialLoading] = useState(true);
    const [error, setError] = useState('');
    const hasLoadedOlder = useRef(false);
    const triggerRef = useRef(null);
    const panelRef = useRef(null);
    const [panelPosition, setPanelPosition] = useState(null);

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
        } finally {
            setInitialLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!user?.userId) return undefined;
        loadLatest();
        const interval = setInterval(loadLatest, user.role === 'admin' ? 5000 : 30000);
        return () => clearInterval(interval);
    }, [loadLatest, user?.role, user?.userId]);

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

    const openAppointmentNotification = async (notification) => {
        if (!['admin', 'student'].includes(user?.role) || !notification.appointment_id) return;
        const isRead = notification.is_read === true || Number(notification.is_read) === 1;
        if (!isRead) await markAsRead(notification.notification_id);
        setIsOpen(false);
        const destination = user.role === 'admin' ? '/admin/appointments' : '/dashboard';
        navigate(`${destination}?appointmentId=${encodeURIComponent(notification.appointment_id)}`);
    };

    useLayoutEffect(() => {
        if (!isOpen) {
            setPanelPosition(null);
            return undefined;
        }

        const updatePosition = () => {
            const trigger = triggerRef.current;
            if (!trigger) return;

            const bounds = trigger.getBoundingClientRect();
            const viewportWidth = window.innerWidth;
            const viewportHeight = window.innerHeight;
            const isMobile = viewportWidth < 768;
            const margin = 12;
            const leftEdge = isMobile ? margin : 272;
            const width = Math.max(0, Math.min(448, viewportWidth - leftEdge - margin));
            let left = isMobile ? bounds.right - width : leftEdge;
            left = Math.max(margin, Math.min(left, viewportWidth - width - margin));

            let top;
            let maxHeight;
            if (isMobile) {
                top = bounds.bottom + 8;
                const availableHeight = Math.min(560, viewportHeight - margin * 2);
                if (top + availableHeight > viewportHeight - margin) {
                    top = Math.max(margin, viewportHeight - availableHeight - margin);
                }
                maxHeight = Math.max(120, Math.min(560, viewportHeight - top - margin));
            } else {
                maxHeight = Math.max(120, Math.min(560, viewportHeight - margin * 2));
                top = Math.max(
                    margin,
                    Math.min(bounds.bottom - maxHeight, viewportHeight - maxHeight - margin)
                );
            }

            setPanelPosition({ top, left, width, maxHeight });
        };

        updatePosition();
        window.addEventListener('resize', updatePosition);
        return () => {
            window.removeEventListener('resize', updatePosition);
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return undefined;

        const closeOnOutsideClick = (event) => {
            if (triggerRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return;
            setIsOpen(false);
        };
        const closeOnEscape = (event) => {
            if (event.key === 'Escape') setIsOpen(false);
        };

        document.addEventListener('pointerdown', closeOnOutsideClick);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('pointerdown', closeOnOutsideClick);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [isOpen]);

    return (
        <div className="relative">
            <button
                ref={triggerRef}
                type="button"
                onClick={() => {
                    setIsOpen((current) => !current);
                    if (!isOpen) loadLatest();
                }}
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                aria-expanded={isOpen}
                aria-haspopup="dialog"
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-blue-50 hover:text-blue-600"
            >
                <IconBell size={22} />
                {unreadCount > 0 && (
                    <span className="absolute right-0 top-0 min-w-5 rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-5 text-white">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {isOpen && panelPosition && createPortal(
                <section
                    ref={panelRef}
                    aria-label="Notification history"
                    role="dialog"
                    className="fixed z-[60] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
                    style={panelPosition}
                >
                    <header className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                        <div>
                            <h2 className="text-base font-semibold text-slate-800">Notifications</h2>
                            <p className="text-xs text-slate-500">{unreadCount} unread</p>
                        </div>
                        <button
                            type="button"
                            onClick={markAllAsRead}
                            disabled={unreadCount === 0}
                            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 self-start rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400 sm:self-auto"
                        >
                            <IconCheck size={16} aria-hidden="true" />
                            Mark all as read
                        </button>
                    </header>
                    {error && <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                        {initialLoading && notifications.length === 0 ? (
                            <p role="status" className="p-8 text-center text-sm text-slate-500">Loading notifications...</p>
                        ) : notifications.length === 0 && error ? (
                            <div className="p-8 text-center">
                                <button
                                    type="button"
                                    onClick={loadLatest}
                                    className="rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                                >
                                    Try again
                                </button>
                            </div>
                        ) : notifications.length === 0 ? (
                            <p className="p-8 text-center text-sm text-slate-500">No notifications yet.</p>
                        ) : notifications.map((notification) => {
                            const isRead = notification.is_read === true || Number(notification.is_read) === 1;
                            const canOpenAppointment = Boolean(notification.appointment_id)
                                && ['admin', 'student'].includes(user?.role);
                            return (
                                <article
                                    key={notification.notification_id}
                                    className={`border-b border-slate-100 px-4 py-4 sm:px-5 ${isRead ? 'bg-white' : 'bg-blue-50/60'}`}
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        {canOpenAppointment ? (
                                            <button
                                                type="button"
                                                onClick={() => openAppointmentNotification(notification)}
                                                className="min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                            >
                                                <h3 className="break-words text-sm font-semibold leading-5 text-slate-800">
                                                    {getNotificationTitle(notification.type)}
                                                </h3>
                                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
                                                    {notification.message}
                                                </p>
                                                <time
                                                    className="mt-2 block text-xs text-slate-500"
                                                    dateTime={notification.created_at}
                                                >
                                                    {formatNotificationDate(notification.created_at)}
                                                </time>
                                            </button>
                                        ) : (
                                            <div className="min-w-0 flex-1">
                                                <h3 className="break-words text-sm font-semibold leading-5 text-slate-800">
                                                    {getNotificationTitle(notification.type)}
                                                </h3>
                                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
                                                    {notification.message}
                                                </p>
                                                <time
                                                    className="mt-2 block text-xs text-slate-500"
                                                    dateTime={notification.created_at}
                                                >
                                                    {formatNotificationDate(notification.created_at)}
                                                </time>
                                            </div>
                                        )}
                                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                                            isRead ? 'bg-slate-100 text-slate-600' : 'bg-blue-100 text-blue-800'
                                        }`}>
                                            {isRead ? 'Read' : 'Unread'}
                                        </span>
                                    </div>
                                    {canOpenAppointment && (
                                        <button
                                            type="button"
                                            onClick={() => openAppointmentNotification(notification)}
                                            className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                                        >
                                            View appointment
                                        </button>
                                    )}
                                    {!isRead && (
                                        <button
                                            type="button"
                                            onClick={() => markAsRead(notification.notification_id)}
                                            className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-blue-700 hover:bg-blue-100/70 hover:text-blue-900"
                                        >
                                            <IconCheck size={16} aria-hidden="true" /> Mark as read
                                        </button>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                    {nextBeforeId && (
                        <button
                            type="button"
                            onClick={loadOlder}
                            disabled={loading}
                            className="min-h-12 shrink-0 border-t border-slate-100 p-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:text-slate-400"
                        >
                            {loading ? 'Loading...' : 'Load older notifications'}
                        </button>
                    )}
                </section>,
                document.body
            )}
        </div>
    );
}
