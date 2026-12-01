import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'

// Pages
import LoginPage from './pages/LoginPage'
import AdminLoginPage from './pages/AdminLoginPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import RegisterPage from './pages/RegisterPage'
import HomePage from './pages/HomePage'
import AdminHomePage from './pages/AdminHomePage'
import AdminUsersPage from './pages/AdminUsersPage'
import AdminScenariosPage from './pages/AdminScenariosPage'
import AdminCallsPage from './pages/AdminCallsPage'
import AdminRecordingsPage from './pages/AdminRecordingsPage'
import AdminCallHistoryPage from './pages/AdminCallHistoryPage'
import AdminChatsPage from './pages/AdminChatsPage'
import CallSessionPage from './pages/CallSessionPage'
import ChatSessionPage from './pages/ChatSessionPage'
import ProfilePage from './pages/ProfilePage'

// Si está logueado y va al login, redirigir a su home
function RedirectIfAuth({ children }) {
  const { session, profile, loading } = useAuth()

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-spinner"></div>
        <p>Cargando...</p>
      </div>
    )
  }

  if (session && profile) {
    return profile.role === 'admin'
      ? <Navigate to="/admin" replace />
      : <Navigate to="/home" replace />
  }

  return children
}

function AppRoutes() {
  return (
    <Routes>
      {/* Raíz redirige al login */}
      <Route path="/" element={<Navigate to="/login" replace />} />

      {/* Login participante */}
      <Route path="/login" element={
        <RedirectIfAuth>
          <LoginPage />
        </RedirectIfAuth>
      } />

      {/* Login admin */}
      <Route path="/admin/login" element={
        <RedirectIfAuth>
          <AdminLoginPage />
        </RedirectIfAuth>
      } />

      {/* Registro participante */}
      <Route path="/register" element={
        <RedirectIfAuth>
          <RegisterPage />
        </RedirectIfAuth>
      } />

      {/* Recuperación de contraseña */}
      <Route path="/forgot-password" element={
        <RedirectIfAuth>
          <ForgotPasswordPage />
        </RedirectIfAuth>
      } />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      {/* Home participante (protegido) */}
      <Route path="/home" element={
        <ProtectedRoute requiredRole="participant">
          <HomePage />
        </ProtectedRoute>
      } />

      {/* Perfil participante (protegido) */}
      <Route path="/profile" element={
        <ProtectedRoute>
          <ProfilePage />
        </ProtectedRoute>
      } />

      {/* Home admin (protegido) */}
      <Route path="/admin" element={
        <ProtectedRoute requiredRole="admin">
          <AdminHomePage />
        </ProtectedRoute>
      } />

      {/* Gestión de usuarios admin (protegido) */}
      <Route path="/admin/users" element={
        <ProtectedRoute requiredRole="admin">
          <AdminUsersPage />
        </ProtectedRoute>
      } />

      {/* Escenarios de llamadas (protegido) */}
      <Route path="/admin/scenarios" element={
        <ProtectedRoute requiredRole="admin">
          <AdminScenariosPage />
        </ProtectedRoute>
      } />

      {/* Gestión de llamadas admin (protegido) — HUL06, HUL07 */}
      <Route path="/admin/calls" element={
        <ProtectedRoute requiredRole="admin">
          <AdminCallsPage />
        </ProtectedRoute>
      } />

      {/* Gestión de chats admin (protegido) — HUC04, HUC05, HUC06 */}
      <Route path="/admin/chats" element={
        <ProtectedRoute requiredRole="admin">
          <AdminChatsPage />
        </ProtectedRoute>
      } />

      {/* Sesión de chat activa (admin o participante) — HUC05, HUC06 */}
      <Route path="/chat/:id" element={
        <ProtectedRoute>
          <ChatSessionPage />
        </ProtectedRoute>
      } />

      {/* Historial de llamadas admin (protegido) */}
      <Route path="/admin/call-history" element={
        <ProtectedRoute requiredRole="admin">
          <AdminCallHistoryPage />
        </ProtectedRoute>
      } />

      {/* Grabaciones y transcripciones admin (protegido) — HUL08, HUL09 */}
      <Route path="/admin/recordings" element={
        <ProtectedRoute requiredRole="admin">
          <AdminRecordingsPage />
        </ProtectedRoute>
      } />

      {/* Sesión de llamada activa (admin o participante) — HUL06, HUL07, HUL08, HUL09 */}
      <Route path="/llamada/:id" element={
        <ProtectedRoute>
          <CallSessionPage />
        </ProtectedRoute>
      } />

      {/* Catch-all → login */}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}