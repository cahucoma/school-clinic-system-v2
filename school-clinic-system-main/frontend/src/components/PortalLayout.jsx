import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
    IconCalendarEvent,
    IconChartBar,
    IconHome2,
    IconLogout,
    IconStethoscope,
    IconUsers,
} from '@tabler/icons-react';
import { useAuth } from '../context/auth';
import NotificationCenter from './NotificationCenter';
import ThemeToggle from './ThemeToggle';

const navigation = {
    admin: [
        { to: '/admin-dashboard', label: 'Dashboard', icon: IconHome2, end: true },
        { to: '/admin/appointments', label: 'Appointment schedule', icon: IconCalendarEvent },
        { to: '/admin/reports', label: 'Reports & analytics', icon: IconChartBar },
        { to: '/admin/accounts', label: 'User management', icon: IconUsers },
        { to: '/admin/staff', label: 'Staff & schedules', icon: IconStethoscope },
    ],
    staff: [
        { to: '/staff-dashboard', label: 'Appointments', icon: IconCalendarEvent, end: true },
        { to: '/staff/records', label: 'Patient records', icon: IconStethoscope },
    ],
    student: [
        { to: '/dashboard', label: 'My clinic', icon: IconHome2, end: true },
    ],
};

const roleLabels = {
    admin: 'Clinic administration',
    staff: 'Clinic staff portal',
    student: 'Student health portal',
};

function NavigationLinks({ links, compact = false }) {
    return links.map(({ to, label, icon: Icon, end }) => (
        <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => `portal-nav-link ${compact ? 'portal-nav-link--compact' : ''} ${
                isActive ? 'portal-nav-link--active' : ''
            }`}
        >
            <Icon size={19} aria-hidden="true" />
            <span>{label}</span>
        </NavLink>
    ));
}

export default function PortalLayout({ children }) {
    const { user, logout } = useAuth();
    const [logoutError, setLogoutError] = useState('');
    const role = user?.role || 'student';
    const links = navigation[role] || navigation.student;
    const handleLogout = async () => {
        setLogoutError('');
        try {
            await logout();
        } catch {
            setLogoutError('Unable to sign out securely. Check your connection and try again.');
        }
    };

    return (
        <div className="portal-shell min-h-screen md:pl-64">
            <aside className="portal-sidebar fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r px-5 py-6 md:flex">
                <NavLink to={links[0].to} className="portal-brand mb-8 flex items-center gap-3 px-2">
                    <span className="portal-brand-mark flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-lg font-bold text-white">
                        <IconStethoscope size={23} aria-hidden="true" />
                    </span>
                    <span>
                        <span className="block font-bold tracking-tight">CampusCare</span>
                        <span className="portal-caption block text-xs">{roleLabels[role]}</span>
                    </span>
                </NavLink>

                <nav aria-label="Main navigation" className="flex flex-col gap-1">
                    <NavigationLinks links={links} />
                </nav>

                <div className="mt-auto space-y-3">
                    <div className="portal-notification-row flex min-h-16 items-center justify-between rounded-xl border px-3 py-2.5 shadow-sm">
                        <span className="min-w-0">
                            <span className="block text-sm font-semibold">Notifications</span>
                            <span className="portal-caption block text-xs">Updates &amp; reminders</span>
                        </span>
                        <NotificationCenter key={user?.userId || 'anonymous'} />
                    </div>
                    <div className="portal-sidebar-actions flex items-center gap-2">
                        <ThemeToggle compact />
                        <button
                            type="button"
                            onClick={handleLogout}
                            className="portal-logout flex flex-1 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium"
                        >
                            <IconLogout size={18} aria-hidden="true" />
                            Sign out
                        </button>
                    </div>
                    {logoutError && <p className="text-xs text-red-600" role="alert">{logoutError}</p>}
                </div>
            </aside>

            <header className="portal-mobile-header sticky top-0 z-30 border-b px-4 py-3 md:hidden">
                <div className="mb-3 flex items-center justify-between gap-3">
                    <NavLink to={links[0].to} className="flex min-w-0 items-center gap-2 font-bold tracking-tight">
                        <span className="portal-brand-mark flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white">
                            <IconStethoscope size={19} aria-hidden="true" />
                        </span>
                        <span className="truncate">CampusCare</span>
                    </NavLink>
                    <div className="flex shrink-0 items-center gap-1">
                        <NotificationCenter key={user?.userId || 'anonymous'} />
                        <ThemeToggle compact />
                        <button
                            type="button"
                            onClick={handleLogout}
                            aria-label="Sign out"
                            className="portal-icon-button rounded-xl p-2"
                        >
                            <IconLogout size={19} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                {logoutError && <p className="px-4 pb-2 text-xs text-red-600" role="alert">{logoutError}</p>}
                <nav aria-label="Main navigation" className="portal-mobile-nav -mx-4 flex gap-1 overflow-x-auto px-4 pb-0.5">
                    <NavigationLinks links={links} compact />
                </nav>
            </header>

            <div className="portal-content">{children}</div>
        </div>
    );
}
