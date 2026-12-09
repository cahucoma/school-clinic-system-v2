import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { IconStethoscope, IconEye, IconEyeOff } from '@tabler/icons-react';
import ThemeToggle from '../components/ThemeToggle';

const Login = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const { login } = useAuth();
    const navigate = useNavigate();

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSubmitting(true);
        try {
            const result = await login(email, password);
            if (result.role === 'admin') {
                navigate('/admin-dashboard', { replace: true });
            } else if (result.role === 'staff') {
                navigate('/staff-dashboard', { replace: true });
            } else {
                navigate('/dashboard', { replace: true });
            }
        } catch (err) {
            const responseMessage = err.response?.data?.message;
            setError(responseMessage || (!err.response
                ? 'Cannot reach the clinic API. Check that the backend is running and VITE_API_URL/CORS_ORIGINS are configured correctly.'
                : 'Login failed. Please try again.'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="auth-page min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
            <ThemeToggle />
            <div className="auth-card w-full max-w-md bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
                <div className="flex flex-col items-center mb-8">
                    <div className="auth-brand-icon p-3 rounded-2xl mb-4">
                        <IconStethoscope size={32} stroke={1.5} />
                    </div>
                    <h2 className="text-2xl font-semibold text-slate-800">Welcome Back</h2>
                    <p className="text-sm text-slate-500">Sign in to your clinic account</p>
                </div>

                {error && <div className="mb-4 p-3 bg-red-50 text-red-600 text-sm rounded-xl">{error}</div>}

                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                        <input 
                            type="email" 
                            required
                            autoComplete="email"
                            className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
                        <div className="relative">
                            <input 
                                type={showPassword ? "text" : "password"} 
                                required
                                autoComplete="current-password"
                                className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none flex items-center justify-center"
                            >
                                {showPassword ? <IconEyeOff size={20} /> : <IconEye size={20} />}
                            </button>
                        </div>
                    </div>
                    <button type="submit" disabled={submitting} className="mt-2 w-full bg-blue-600 text-white py-2.5 rounded-xl font-semibold hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-60">
                        {submitting ? 'Signing in...' : 'Sign In'}
                    </button>
                </form>

                <p className="mt-6 text-center text-sm text-slate-500">
                    Don't have an account? <Link to="/register" className="text-blue-600 font-semibold hover:underline">Register here</Link>
                </p>
            </div>
        </div>
    );
};

export default Login;
