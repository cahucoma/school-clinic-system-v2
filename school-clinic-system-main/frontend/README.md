# Frontend

The client uses React, Vite, Tailwind CSS, Axios, and React Router.

```powershell
npm install
npm run lint
npm run build
npm run dev
```

By default the API client targets `http://localhost:5000/api`. Set `VITE_API_URL` before building to use another API origin; Vite variables are public build-time values and must never contain secrets. Requests use session cookies and a CSRF header; configure the backend CORS origin to the exact frontend origin.

For end-to-end installation, see the repository [installation guide](../INSTALLATION.md). For UI checks and test limitations, see [QA-TEST-REPORT.md](../QA-TEST-REPORT.md).
