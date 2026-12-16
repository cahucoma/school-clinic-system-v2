import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './context/auth';
import ThemeProvider from './context/ThemeContext';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const StaffDashboard = lazy(() => import('./pages/StaffDashboard'));
const MedicalRecords = lazy(() => import('./pages/MedicalRecords'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AppointmentSchedule = lazy(() => import('./pages/AppointmentSchedule'));
const AccountManagement = lazy(() => import('./pages/AccountManagement'));
const StaffManagement = lazy(() => import('./pages/StaffManagement'));
const AdminReports = lazy(() => import('./pages/AdminReports'));
const AdminLayout = lazy(() => import('./components/AdminLayout'));
const PortalLayout = lazy(() => import('./components/PortalLayout'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));

const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (allowedRoles && !allowedRoles.includes(user.role)) {
      return <Navigate to={user.role === 'admin' ? "/admin-dashboard" : user.role === 'staff' ? "/staff-dashboard" : "/dashboard"} replace />;
  }
  return children;
};

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Router>
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-500" role="status">Loading page...</div>}>
            <Routes>
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute allowedRoles={['student']}>
                    <PortalLayout><Dashboard /></PortalLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/staff-dashboard"
                element={
                  <ProtectedRoute allowedRoles={['staff']}>
                    <PortalLayout><StaffDashboard /></PortalLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/staff/records"
                element={
                  <ProtectedRoute allowedRoles={['staff']}>
                    <PortalLayout><MedicalRecords /></PortalLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin-dashboard"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminLayout><AdminDashboard /></AdminLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/appointments"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminLayout><AppointmentSchedule /></AdminLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/reports"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminLayout><AdminReports /></AdminLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/accounts"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminLayout><AccountManagement /></AdminLayout>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/staff"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminLayout><StaffManagement /></AdminLayout>
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </Router>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
