import axios from 'axios';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
    withCredentials: true,
});

api.interceptors.request.use(
    (config) => {
        const method = (config.method || 'get').toLowerCase();
        if (!['get', 'head', 'options'].includes(method)) {
            const csrfCookie = document.cookie.match(/(?:^|; )(?:__Host-clinic_csrf|clinic_csrf)=([^;]*)/);
            if (csrfCookie) {
                config.headers['X-CSRF-Token'] = decodeURIComponent(csrfCookie[1]);
            }
        }
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

api.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401) {
            localStorage.removeItem('token');
            localStorage.removeItem('role');
            localStorage.removeItem('userId');
            window.dispatchEvent(new Event('clinic:auth-expired'));
        }
        return Promise.reject(error);
    }
);

export default api;
