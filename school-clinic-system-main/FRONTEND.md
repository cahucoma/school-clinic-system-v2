# Frontend Architecture & Guide 💻

The frontend of the School Clinic Appointment System is a modern, single-page application (SPA) built to be blazing fast and highly responsive.

## Technology Stack
- **Framework:** React.js
- **Build Tool:** Vite (for extremely fast Hot Module Replacement and optimized builds)
- **Styling:** Tailwind CSS (utility-first CSS framework for rapid UI development)
- **Routing:** React Router DOM (for seamless page navigation without reloading)
- **HTTP Client:** Axios (for making secure requests to our backend API)
- **Icons:** Tabler Icons React
- **Charting:** Recharts (used in the Admin Dashboard for analytics)

## Directory Structure
```text
frontend/
├── src/
│   ├── context/          # React Context providers (AuthContext.js)
│   ├── components/       # Shared UI, including ThemeToggle and admin navigation
│   ├── pages/            # Main view components (Dashboard, Login, StaffDashboard)
│   ├── utils/            # Helper functions (api.js with Axios interceptors)
│   ├── App.jsx           # Main application entry point and routing logic
│   ├── index.css         # Tailwind directives and global styles
│   └── main.jsx          # React DOM mounting
├── index.html            # Applies the saved color theme before the app renders
├── postcss.config.js     # PostCSS configuration for Tailwind
├── tailwind.config.js    # Tailwind theme customization
└── vite.config.js        # Vite bundler configuration
```

## Key Features & Logic

### 1. Authentication Flow (`AuthContext.jsx`)
We use React Context to globally manage the user's authentication state. 
- The backend sets the JWT in a Secure-in-production, HttpOnly, SameSite cookie; the JWT is not returned to JavaScript or stored in `localStorage`.
- On startup, `AuthContext` restores the current role and user ID through the authenticated `/auth/me` endpoint.
- Mutating API requests attach a CSRF header matching the CSRF cookie; the backend also checks the request origin.
- The `AuthContext` provides the current `user` object to any component that needs it.

### 2. Protected Routing (`App.jsx`)
We built a custom `<ProtectedRoute>` component that wraps around our sensitive routes.
- It checks if a `user` exists in context.
- It verifies that the user's `role` (student, staff, admin) matches the `allowedRoles` array for that specific route.
- If they do not have permission, it redirects them to the appropriate portal.

### 3. API Interceptor (`utils/api.js`)
Axios sends session cookies and adds the CSRF header on unsafe requests. The session cookie is HttpOnly, so browser JavaScript cannot read or attach the JWT directly.

### 4. Light and dark themes (`ThemeContext.jsx`, `index.css`)
The shared `ThemeProvider` applies the selected theme across all routes, and the global `ThemeToggle` is available on authentication and dashboard pages. Light mode is the first-visit default; the selected mode is saved in `localStorage` under `school-clinic-theme`. `index.html` restores the theme before React renders, while shared Tailwind color tokens and CSS variables provide consistent dark surfaces, text, borders, form controls, and chart tooltips.

## How to Run Locally
Run `npm install`, `npm run lint`, `npm run build`, and `npm run dev` from `frontend`. The client defaults to `http://localhost:5000/api`; set `VITE_API_URL` at build time for another API origin. Never put secrets in Vite environment variables because they are compiled into public assets. See the [installation guide](./INSTALLATION.md) and [environment reference](./ENVIRONMENT.md).
