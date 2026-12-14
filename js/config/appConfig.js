/* ==========================================================================
   MedShield AI — Application Configuration, RBAC Route Policy & API Endpoints
   ========================================================================== */

window.App = window.App || {};

window.App.Config = {
  projectTitle: 'AI-Based Model for Maintaining Good Healthcare Quality Against Cybersecurity Risks',
  shortName: 'MedShield AI',
  subtitle: 'Healthcare Quality & Cyber Risk Monitor',
  version: '2.0.0-restricted',

  // Backend REST API Configuration
  api: {
    mode: 'node-rest', // 'node-rest' (same-origin /api) | 'django-rest' (http://127.0.0.1:8000/api)
    baseUrl: '/api',
    djangoUrl: 'http://127.0.0.1:8000/api',
    timeoutMs: 10000,
    endpoints: {
      csrf: '/auth/csrf/',
      register: '/auth/register/',
      invitationValidate: '/auth/invitation/',
      invitationSendOtp: '/auth/invitation/send-otp/',
      invitationAccept: '/auth/invitation/accept/',
      login: '/auth/login/',
      verifyOtp: '/auth/verify-otp/',
      resendOtp: '/auth/resend-otp/',
      logout: '/auth/logout/',
      refresh: '/auth/refresh/',
      forgotPassword: '/auth/forgot-password/',
      resetPassword: '/auth/reset-password/',
      changePassword: '/auth/change-password/',
      profile: '/auth/profile/',
      profileUpdate: '/auth/profile/update/',
      sessions: '/auth/sessions/',
      patients: '/patients/',
      healthReadings: '/health/readings/',
      securityEvents: '/security/events/',
      securityMonitoring: '/admin/security-monitoring/',
      securityAnalyzeCsv: '/security/analyse-csv/',
      alerts: '/alerts/',
      dashboard: '/dashboard/overview/',
      reports: '/reports/',
      auditLogs: '/audit-logs/',
      users: '/users/',
      settings: '/core/settings/'
    }
  },

  // Security & Authentication Policy Settings
  authConfig: {
    otpExpirySeconds: 120,
    maxFailedAttempts: 5,
    lockoutSeconds: 900,
    otpMaxAttempts: 3,
    roleRedirects: {
      'Administrator': 'dashboard',
      'Doctor': 'health-analysis',
      'Healthcare Staff': 'staff-portal',
      'Security Personnel': 'security-analysis',
      'Auditor': 'security-logs'
    }
  },

  // Clinical Screening Reference Thresholds
  clinicalThresholds: window.App.ClinicalThresholds,

  // Role-Scoped Navigation Menu Items
  navItems: [
    { id: 'dashboard', label: 'Overview Dashboard', icon: 'fa-solid fa-gauge-high', section: 'Core Monitoring', roles: ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'] },
    { id: 'staff-portal', label: 'Healthcare Staff Portal', icon: 'fa-solid fa-user-nurse', section: 'Core Monitoring', roles: ['Healthcare Staff'] },
    { id: 'health-analysis', label: 'Health Analysis', icon: 'fa-solid fa-heart-pulse', section: 'Healthcare Module', roles: ['Administrator', 'Doctor', 'Healthcare Staff'] },
    { id: 'patients', label: 'Patient Records', icon: 'fa-solid fa-hospital-user', section: 'Healthcare Module', roles: ['Administrator', 'Doctor', 'Healthcare Staff'] },
    { id: 'security-analysis', label: 'Security Analysis', icon: 'fa-solid fa-shield-halved', section: 'Cybersecurity Module', roles: ['Administrator', 'Security Personnel'] },
    { id: 'security-monitoring', label: 'Security Monitoring', icon: 'fa-solid fa-shield-heart', section: 'Cybersecurity Module', roles: ['Administrator'] },
    { id: 'security-logs', label: 'Security Logs', icon: 'fa-solid fa-clipboard-list', section: 'Cybersecurity Module', roles: ['Administrator', 'Security Personnel', 'Auditor'] },
    { id: 'alerts', label: 'Alerts and Notifications', icon: 'fa-solid fa-bell', section: 'Operations', badgeKey: 'unreadAlerts', roles: ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel'] },
    { id: 'reports', label: 'Reports and Analytics', icon: 'fa-solid fa-chart-line', section: 'Operations', roles: ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel'] },
    { id: 'users', label: 'User Management', icon: 'fa-solid fa-users-gear', section: 'Administration', roles: ['Administrator'] },
    { id: 'staff-management', label: 'Healthcare Staff Management', icon: 'fa-solid fa-user-nurse', section: 'Administration', roles: ['Administrator'] },
    { id: 'settings', label: 'Profile & Settings', icon: 'fa-solid fa-sliders', section: 'Administration', roles: ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'] },
    { id: 'logout', label: 'Logout', icon: 'fa-solid fa-right-from-bracket', section: 'Account', isAction: true, roles: ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'] }
  ]
};
