import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';

import { AuthProvider, useAuth } from './context/AuthContext';
import ProtectedRoute from './components/common/ProtectedRoute';
import AppShell from './components/layout/AppShell';

const lazyWithRetry = (componentImport) =>
  React.lazy(async () => {
    const reloadKey = 'tt_chunk_reload_at';
    try {
      return await componentImport();
    } catch (error) {
      const msg = `${error?.name || ''} ${error?.message || ''}`;
      const isChunkError = /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk .* failed/i.test(msg);
      const lastReload = Number(sessionStorage.getItem(reloadKey) || 0);
      if (isChunkError && Date.now() - lastReload > 10000) {
        sessionStorage.setItem(reloadKey, Date.now().toString());
        window.location.reload();
        return new Promise(() => {});
      }
      throw error;
    }
  });

// --- Admin Pages ---
const AdminDashboard = lazyWithRetry(() => import('./pages/admin/Dashboard'));
const AdminDepartments = lazyWithRetry(() => import('./pages/admin/Departments'));
const AdminBuildings = lazyWithRetry(() => import('./pages/admin/Buildings'));
const AdminSessions = lazyWithRetry(() => import('./pages/admin/Sessions'));
const AdminTimeSlots = lazyWithRetry(() => import('./pages/admin/TimeSlots'));
const AdminRooms = lazyWithRetry(() => import('./pages/admin/Rooms'));
const AdminSmartRoomAllocator = lazyWithRetry(() => import('./pages/admin/SmartRoomAllocator'));
const AdminTeachers = lazyWithRetry(() => import('./pages/admin/Teachers'));
const AdminSubjects = lazyWithRetry(() => import('./pages/admin/Subjects'));
const AdminClasses = lazyWithRetry(() => import('./pages/admin/Classes'));
const AdminAllocations = lazyWithRetry(() => import('./pages/admin/Allocations'));
const AdminTimetableManager = lazyWithRetry(() => import('./pages/admin/TimetableManager'));
const AdminTimetableReports = lazyWithRetry(() => import('./pages/admin/TimetableReports'));
const AdminDailyTimetable = lazyWithRetry(() => import('./pages/admin/DailyTimetable'));
const AdminTimetableAnalysis = lazyWithRetry(() => import('./pages/admin/TimetableAnalysis'));
const UserManagement = lazyWithRetry(() => import('./pages/admin/UserManagement'));
const AdminLeaveApprovals = lazyWithRetry(() => import('./pages/admin/LeaveApprovals'));
const AdminReplacementManager = lazyWithRetry(() => import('./pages/admin/ReplacementManager'));
const Settings = lazyWithRetry(() => import('./pages/admin/Settings'));
const AuditLogs = lazyWithRetry(() => import('./pages/admin/AuditLogs'));
const InternalTests = lazyWithRetry(() => import('./pages/admin/InternalTests'));
const LibraryAllotments = lazyWithRetry(() => import('./pages/admin/LibraryAllotments'));
const Holidays = lazyWithRetry(() => import('./pages/admin/Holidays'));
const HodDeanOffices = lazyWithRetry(() => import('./pages/admin/HodDeanOffices'));
const UploadedFiles = lazyWithRetry(() => import('./pages/admin/UploadedFiles'));

// --- Department Admin Pages ---
const DeptDashboard = lazyWithRetry(() => import('./pages/department/Dashboard'));
const DeptTeachers = lazyWithRetry(() => import('./pages/department/Teachers'));
const DeptSubjects = lazyWithRetry(() => import('./pages/department/Subjects'));
const DeptClasses = lazyWithRetry(() => import('./pages/department/Classes'));
const DeptRooms = lazyWithRetry(() => import('./pages/department/Rooms'));
const DeptSmartRoomAllocator = lazyWithRetry(() => import('./pages/department/SmartRoomAllocator'));
const DeptAllocations = lazyWithRetry(() => import('./pages/department/Allocations'));
const DeptTimetableManager = lazyWithRetry(() => import('./pages/department/TimetableManager'));
const DeptTimetableReports = lazyWithRetry(() => import('./pages/department/TimetableReports'));
const DeptDailyTimetable = lazyWithRetry(() => import('./pages/department/DailyTimetable'));
const DeptTimetableAnalysis = lazyWithRetry(() => import('./pages/department/TimetableAnalysis'));
const DeptLeaveApprovals = lazyWithRetry(() => import('./pages/department/LeaveApprovals'));
const DeptReplacementManager = lazyWithRetry(() => import('./pages/department/ReplacementManager'));
const DeptTimeSlots = lazyWithRetry(() => import('./pages/department/TimeSlots'));
const DeptSettings = lazyWithRetry(() => import('./pages/department/Settings'));

// --- Faculty Pages ---
const FacultyDashboard = lazyWithRetry(() => import('./pages/faculty/FacultyDashboard'));
const MyTimetable = lazyWithRetry(() => import('./pages/faculty/MyTimetable'));
const LeaveApplication = lazyWithRetry(() => import('./pages/faculty/LeaveApplication'));

// --- Auth ---
const Login = lazyWithRetry(() => import('./pages/auth/Login'));

// --- Shared Pages ---
const Messages = lazyWithRetry(() => import('./pages/shared/Messages'));
import PortalWorking from './pages/shared/PortalWorking';

const DashboardRedirect = () => {
    const { user } = useAuth();
    if (!user) return <Navigate to="/login" replace />;
    if (user.role === 'SUPER_ADMIN') return <Navigate to="/admin/dashboard" replace />;
    if (user.role === 'DEPARTMENT_ADMIN') return <Navigate to="/department/dashboard" replace />;
    if (user.role === 'FACULTY') return <Navigate to="/faculty/dashboard" replace />;
    return <Navigate to="/login" replace />;
};

function App() {
  return (
    <AuthProvider>
      <Router>
        <ToastContainer position="top-right" autoClose={3000} theme="colored" />
        <React.Suspense fallback={<div className="vh-100 d-flex justify-content-center align-items-center"><div className="spinner-border text-primary" role="status"></div></div>}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/working" element={<PortalWorking />} />
            <Route path="/maintenance" element={<PortalWorking />} />
            
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShell />}>
                
                <Route path="/dashboard" element={<DashboardRedirect />} />
                
                {/* SUPER_ADMIN Only */}
                <Route element={<ProtectedRoute allowedRoles={['SUPER_ADMIN']} />}>
                  <Route path="/admin/dashboard" element={<AdminDashboard />} />
                  <Route path="/admin/departments" element={<AdminDepartments />} />
                  <Route path="/admin/buildings" element={<AdminBuildings />} />
                  <Route path="/admin/sessions" element={<AdminSessions />} />
                  <Route path="/admin/timeslots" element={<AdminTimeSlots />} />
                  <Route path="/admin/rooms" element={<AdminRooms />} />
                  <Route path="/admin/room-allocator" element={<AdminSmartRoomAllocator />} />
                  <Route path="/admin/teachers" element={<AdminTeachers />} />
                  <Route path="/admin/subjects" element={<AdminSubjects />} />
                  <Route path="/admin/classes" element={<AdminClasses />} />
                  <Route path="/admin/allocations" element={<AdminAllocations />} />
                  <Route path="/admin/timetable" element={<AdminTimetableManager />} />
                  <Route path="/admin/timetable/reports" element={<AdminTimetableReports />} />
                  <Route path="/admin/timetable/daily" element={<AdminDailyTimetable />} />
                  <Route path="/admin/timetable/analysis" element={<AdminTimetableAnalysis />} />
                  <Route path="/admin/leaves" element={<AdminLeaveApprovals />} />
                  <Route path="/admin/replacements" element={<AdminReplacementManager />} />
                  <Route path="/admin/internal-tests" element={<InternalTests />} />
                  <Route path="/admin/library-allotments" element={<LibraryAllotments />} />
                  <Route path="/admin/holidays" element={<Holidays />} />
                  <Route path="/admin/hod-dean-offices" element={<HodDeanOffices />} />
                  
                  <Route path="/admin/users" element={<UserManagement />} />
                  <Route path="/admin/settings" element={<Settings />} />
                  <Route path="/admin/audit" element={<AuditLogs />} />
                  <Route path="/admin/uploaded-files" element={<UploadedFiles />} />
                  <Route path="/admin/messages" element={<Messages />} />
                </Route>

                {/* DEPARTMENT_ADMIN Only */}
                {/* DEPARTMENT_ADMIN & FACULTY with Permissions */}
                <Route path="/department/dashboard" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><DeptDashboard /></ProtectedRoute>} />
                <Route path="/department/teachers" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><DeptTeachers /></ProtectedRoute>} />
                
                <Route path="/department/subjects" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_subjects']}><DeptSubjects /></ProtectedRoute>} />
                <Route path="/department/classes" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_classes']}><DeptClasses /></ProtectedRoute>} />
                <Route path="/department/rooms" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_rooms']}><DeptRooms /></ProtectedRoute>} />
                <Route path="/department/timeslots" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><DeptTimeSlots /></ProtectedRoute>} />
                
                <Route path="/department/room-allocator" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_room_allocator']}><DeptSmartRoomAllocator /></ProtectedRoute>} />
                <Route path="/department/allocations" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_allocations']}><DeptAllocations /></ProtectedRoute>} />
                <Route path="/department/timetable" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_timetable']}><DeptTimetableManager /></ProtectedRoute>} />
                <Route path="/department/timetable/reports" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_reports']}><DeptTimetableReports /></ProtectedRoute>} />
                <Route path="/department/timetable/daily" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_daily_timetable']}><DeptDailyTimetable /></ProtectedRoute>} />
                <Route path="/department/timetable/analysis" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_reports']}><DeptTimetableAnalysis /></ProtectedRoute>} />
                
                <Route path="/department/leaves" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_leaves']}><DeptLeaveApprovals /></ProtectedRoute>} />
                <Route path="/department/replacements" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><DeptReplacementManager /></ProtectedRoute>} />
                
                <Route path="/department/internal-tests" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']} allowedPermissions={['manage_internal_tests']}><InternalTests /></ProtectedRoute>} />
                <Route path="/department/library-allotments" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><LibraryAllotments /></ProtectedRoute>} />
                <Route path="/department/holidays" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><Holidays /></ProtectedRoute>} />
                <Route path="/department/users" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><UserManagement /></ProtectedRoute>} />
                <Route path="/department/settings" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><DeptSettings /></ProtectedRoute>} />
                <Route path="/department/messages" element={<ProtectedRoute allowedRoles={['DEPARTMENT_ADMIN']}><Messages /></ProtectedRoute>} />
                
                {/* FACULTY Only */}
                <Route element={<ProtectedRoute allowedRoles={['FACULTY']} />}>
                  <Route path="/faculty/dashboard" element={<FacultyDashboard />} />
                  <Route path="/faculty/timetable" element={<MyTimetable />} />
                  <Route path="/faculty/leaves" element={<LeaveApplication />} />
                  <Route path="/faculty/messages" element={<Messages />} />
                  
                  {/* Delegated Routes */}
                  <Route path="/faculty/subjects" element={<ProtectedRoute allowedPermissions={['manage_subjects']}><DeptSubjects /></ProtectedRoute>} />
                  <Route path="/faculty/classes" element={<ProtectedRoute allowedPermissions={['manage_classes']}><DeptClasses /></ProtectedRoute>} />
                  <Route path="/faculty/rooms" element={<ProtectedRoute allowedPermissions={['manage_rooms']}><DeptRooms /></ProtectedRoute>} />
                  <Route path="/faculty/manage-leaves" element={<ProtectedRoute allowedPermissions={['manage_leaves']}><DeptLeaveApprovals /></ProtectedRoute>} />
                  <Route path="/faculty/internal-tests" element={<ProtectedRoute allowedPermissions={['manage_internal_tests']}><InternalTests /></ProtectedRoute>} />
                  <Route path="/faculty/timetable-manager" element={<ProtectedRoute allowedPermissions={['manage_timetable']}><DeptTimetableManager /></ProtectedRoute>} />
                  <Route path="/faculty/allocations" element={<ProtectedRoute allowedPermissions={['manage_allocations']}><DeptAllocations /></ProtectedRoute>} />
                  <Route path="/faculty/room-allocator" element={<ProtectedRoute allowedPermissions={['manage_room_allocator']}><DeptSmartRoomAllocator /></ProtectedRoute>} />
                  <Route path="/faculty/timetable/reports" element={<ProtectedRoute allowedPermissions={['manage_reports']}><DeptTimetableReports /></ProtectedRoute>} />
                  <Route path="/faculty/timetable/analysis" element={<ProtectedRoute allowedPermissions={['manage_reports']}><DeptTimetableAnalysis /></ProtectedRoute>} />
                  <Route path="/faculty/timetable/daily" element={<ProtectedRoute allowedPermissions={['manage_daily_timetable']}><DeptDailyTimetable /></ProtectedRoute>} />
                  <Route path="/faculty/settings" element={<ProtectedRoute allowedPermissions={['manage_settings']}><DeptSettings /></ProtectedRoute>} />
                </Route>

              </Route>
            </Route>
            
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </React.Suspense>
      </Router>
    </AuthProvider>
  );
}

export default App;

