import React, { useState, useEffect } from 'react';
import api from '../utils/api';
import { AuthContext } from './auth';

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let isActive = true;
        localStorage.removeItem('token');
        localStorage.removeItem('role');
        localStorage.removeItem('userId');
        const handleExpiredSession = () => setUser(null);
        window.addEventListener('clinic:auth-expired', handleExpiredSession);
        api.get('/auth/csrf')
            .then(() => api.get('/auth/me'))
            .then(({ data }) => {
                if (isActive) setUser(data);
            })
            .catch((error) => {
                if (error.response?.status !== 401) {
                    console.error('Unable to verify the current clinic session.');
                }
            })
            .finally(() => {
                if (isActive) setLoading(false);
            });
        return () => {
            isActive = false;
            window.removeEventListener('clinic:auth-expired', handleExpiredSession);
        };
    }, []);

    const login = async (email, password) => {
        await api.get('/auth/csrf');
        const response = await api.post('/auth/login', { email, password });
        const { role, userId } = response.data;
        setUser({ role, userId });
        return response.data;
    };

    const register = async (userData) => {
        await api.get('/auth/csrf');
        const response = await api.post('/auth/register', userData);
        return response.data;
    };

    const logout = async () => {
        await api.post('/auth/logout');
        setUser(null);
    };

    return (
        <AuthContext.Provider value={{ user, login, register, logout, loading }}>
            {children}
        </AuthContext.Provider>
    );
};
