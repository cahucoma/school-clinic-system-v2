import { IconMoon, IconSun } from '@tabler/icons-react';
import { useTheme } from '../context/useTheme';

export default function ThemeToggle({ compact = false }) {
    const { theme, toggleTheme } = useTheme();
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    const Icon = theme === 'light' ? IconMoon : IconSun;

    return (
        <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${nextTheme} mode`}
            aria-pressed={theme === 'dark'}
            title={`Switch to ${nextTheme} mode`}
            className={`theme-toggle ${compact ? 'theme-toggle--compact' : 'theme-toggle--floating'} inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 shadow-sm hover:border-blue-300 hover:text-blue-700`}
        >
            <Icon size={18} aria-hidden="true" />
            {!compact && <span>{nextTheme === 'dark' ? 'Dark mode' : 'Light mode'}</span>}
        </button>
    );
}
