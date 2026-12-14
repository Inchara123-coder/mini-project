/* ==========================================================================
   MedShield AI — Application Bootstrapper, Role Guards & Hash Router
   ========================================================================== */

window.App = window.App || {};

window.App.Router = {
  currentRoute: 'login',
  currentParams: {},
  routeLoadId: 0,

  routes: {
    'login': { auth: false, title: 'Sign In', render: function (el, params) { window.App.Pages.Auth.renderLogin(el, params); } },
    'register': { auth: false, title: 'Restricted Registration', render: function (el) { window.App.Pages.Auth.renderRegisterRestricted(el); } },
    'accept-invitation': { auth: false, allowWhenAuthed: true, title: 'Accept Invitation', render: function (el, params) { window.App.Pages.Auth.renderAcceptInvitation(el, params); } },
    'otp': { auth: false, title: 'OTP Verification', render: function (el) { window.App.Pages.Auth.renderOtp(el); } },
    'forgot-password': { auth: false, title: 'Forgot Password', render: function (el) { window.App.Pages.Auth.renderForgotPassword(el); } },

    'dashboard': { auth: true, title: 'Overview Dashboard', render: function (el) { window.App.Pages.Dashboard.render(el); } },
    'staff-portal': { auth: true, title: 'Healthcare Staff Portal', render: function (el) { window.App.Pages.StaffPortal.render(el); } },
    'health-analysis': { auth: true, title: 'Health Analysis', render: function (el) { window.App.Pages.HealthAnalysis.render(el); } },
    'patients': { auth: true, title: 'Patient Records', render: function (el) { window.App.Pages.Patients.renderList(el); } },
    'patient-details': { auth: true, title: 'Patient Details', render: function (el, params) { window.App.Pages.Patients.renderDetails(el, params); } },
    'security-analysis': { auth: true, title: 'Security Analysis', render: function (el) { window.App.Pages.SecurityAnalysis.render(el); } },
    'security-monitoring': { auth: true, title: 'Security Monitoring', render: function (el) { window.App.Pages.SecurityMonitoring.render(el); } },
    'security-logs': { auth: true, title: 'Security Logs', render: function (el) { window.App.Pages.SecurityLogs.render(el); } },
    'alerts': { auth: true, title: 'Alerts and Notifications', render: function (el) { window.App.Pages.Alerts.render(el); } },
    'reports': { auth: true, title: 'Reports and Analytics', render: function (el) { window.App.Pages.Reports.render(el); } },
    'users': { auth: true, title: 'User Management', render: function (el) { window.App.Pages.Users.render(el); } },
    'staff-management': { auth: true, title: 'Healthcare Staff Management', render: function (el) { window.App.Pages.Users.render(el, { staffOnly: true }); } },
    'settings': { auth: true, title: 'Profile & Settings', render: function (el) { window.App.Pages.Settings.render(el); } }
  },

  parseHash: function () {
    const raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) {
      const defRoute = window.App.Auth.isAuthenticated()
        ? window.App.Auth.getRoleLandingRoute(window.App.Auth.getCurrentUser().role)
        : 'login';
      return { route: defRoute, params: {} };
    }

    const parts = raw.split('?');
    const route = parts[0] || 'login';
    const params = {};
    if (parts[1]) {
      new URLSearchParams(parts[1]).forEach(function (val, key) {
        params[key] = val;
      });
    }
    return { route: route, params: params };
  },

  navigate: function (route, params) {
    let targetHash = '#' + route;
    if (params && Object.keys(params).length) {
      targetHash += '?' + new URLSearchParams(params).toString();
    }
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    } else {
      this.handleRouteChange();
    }
  },

  refreshCurrentPage: function () {
    this.renderActiveRoute(this.currentRoute, this.currentParams);
  },

  handleRouteChange: async function () {
    const loadId = ++this.routeLoadId;
    const parsed = this.parseHash();
    let routeId = parsed.route;
    const def = this.routes[routeId];

    if (!def) {
      routeId = window.App.Auth.isAuthenticated()
        ? window.App.Auth.getRoleLandingRoute(window.App.Auth.getCurrentUser().role)
        : 'login';
      window.location.hash = '#' + routeId;
      return;
    }

    // Auth Guards
    if (def.auth && !window.App.Auth.isAuthenticated()) {
      window.location.hash = '#login';
      return;
    }

    if (!def.auth && !def.allowWhenAuthed && window.App.Auth.isAuthenticated()) {
      const landing = window.App.Auth.getRoleLandingRoute(window.App.Auth.getCurrentUser().role);
      window.location.hash = '#' + landing;
      return;
    }

    if (routeId === 'otp' && !window.App.Auth.hasPendingOtp()) {
      window.location.hash = '#login';
      return;
    }

    // Role-Based Route Guard
    if (def.auth && !window.App.Auth.canAccessRoute(routeId)) {
      if (window.App.UI) {
        window.App.UI.showToast('Access denied for your assigned role.', 'error');
      }
      const fallback = window.App.Auth.getRoleLandingRoute(window.App.Auth.getCurrentUser().role);
      if (routeId !== fallback) {
        window.location.hash = '#' + fallback;
        return;
      }
    }

    if (def.auth) {
      const pageContent = document.getElementById('page-content');
      if (pageContent) pageContent.innerHTML = '<div class="empty-state"><div class="spinner-border text-primary" role="status"></div><div>Loading saved records…</div></div>';
      try {
        await window.App.Store.loadFromApi();
      } catch (error) {
        if (loadId !== this.routeLoadId) return;
        if (window.App.UI) window.App.UI.showToast(error.message || 'Unable to load saved application data.', 'error');
        if (pageContent) {
          pageContent.innerHTML = '<div class="alert alert-danger" role="alert">Saved records could not be loaded. Retry this page or contact an administrator.</div>';
        }
        return;
      }
      if (loadId !== this.routeLoadId) return;
    }

    this.currentRoute = routeId;
    this.currentParams = parsed.params;
    this.renderActiveRoute(routeId, parsed.params);
  },

  renderActiveRoute: function (routeId, params) {
    const def = this.routes[routeId];
    const authRoot = document.getElementById('auth-root');
    const appRoot = document.getElementById('app-root');
    const pageContent = document.getElementById('page-content');

    window.App.Charts.destroyAll();

    if (!def.auth) {
      appRoot.classList.add('d-none');
      authRoot.classList.remove('d-none');
      def.render(authRoot, params);
    } else {
      authRoot.classList.add('d-none');
      appRoot.classList.remove('d-none');
      window.App.Shell.render(routeId, def.title);
      def.render(pageContent, params);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
};

document.addEventListener('DOMContentLoaded', async function () {
  window.App.Store.init();
  await window.App.Auth.init();

  window.addEventListener('hashchange', function () {
    window.App.Router.handleRouteChange();
  });

  window.App.Router.handleRouteChange();
});
