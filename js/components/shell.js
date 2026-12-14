/* ==========================================================================
   MedShield AI — Application Shell (Collapsible Sidebar + Top Navbar)
   ========================================================================== */

window.App = window.App || {};

window.App.Shell = {
  render: function (activeRouteId, pageTitle) {
    this.renderSidebar(activeRouteId);
    this.renderTopbar(pageTitle);
    this.bindEvents();
  },

  renderSidebar: function (activeRouteId) {
    const sidebarEl = document.getElementById('app-sidebar');
    if (!sidebarEl) return;

    const metrics = window.App.Store.getSummaryMetrics();
    const user = window.App.Auth.getCurrentUser();
    const userRole = user ? user.role : '';
    const navItems = window.App.Config.navItems.filter(function (item) {
      return !item.roles || !userRole || item.roles.includes(userRole);
    });
    let lastSection = '';
    let navHtml = '';

    // Keep Patient Records highlighted when inspecting Patient Details
    const effectiveActive = activeRouteId === 'patient-details' ? 'patients' : activeRouteId;

    navItems.forEach(function (item) {
      if (item.section !== lastSection) {
        navHtml += '<div class="sidebar-section-label">' + item.section + '</div>';
        lastSection = item.section;
      }

      const isActive = effectiveActive === item.id;
      const badgeHtml = item.badgeKey === 'unreadAlerts' && metrics.unreadAlerts > 0
        ? '<span class="sidebar-link-badge">' + metrics.unreadAlerts + '</span>'
        : '';

      navHtml +=
        '<button type="button" class="sidebar-link ' + (isActive ? 'active' : '') + '" data-nav-id="' + item.id + '" title="' + item.label + '">' +
          '<i class="' + item.icon + '"></i>' +
          '<span class="sidebar-link-text">' + item.label + '</span>' +
          badgeHtml +
        '</button>';
    });

    sidebarEl.innerHTML =
      '<div class="sidebar-brand">' +
        '<a href="#dashboard" class="sidebar-logo">' +
          '<span class="sidebar-logo-icon"><i class="fa-solid fa-shield-heart"></i></span>' +
          '<span class="sidebar-logo-text">' +
            '<span class="sidebar-logo-title">MedShield AI</span>' +
            '<span class="sidebar-logo-sub">Health &amp; Cyber SOC</span>' +
          '</span>' +
        '</a>' +
        '<button type="button" id="sidebar-collapse-btn" class="btn btn-sm text-white-50 border-0 p-1" title="Collapse sidebar" aria-label="Collapse sidebar">' +
          '<i class="fa-solid fa-angles-left"></i>' +
        '</button>' +
      '</div>' +
      '<nav class="sidebar-nav">' + navHtml + '</nav>' +
      '<div class="sidebar-footer">' +
        '<div class="d-flex align-items-center justify-content-between px-2">' +
          '<span class="sidebar-link-text small text-white-50"><i class="fa-solid fa-shield-halved me-1"></i>' + (window.App.ApiClient.getMode() === 'django-rest' ? 'Django + MySQL' : 'SQLite Secure API') + '</span>' +
          '<button type="button" id="sidebar-expand-btn" class="btn btn-sm text-white-50 border-0 p-1 d-none" title="Expand sidebar" aria-label="Expand sidebar">' +
            '<i class="fa-solid fa-angles-right"></i>' +
          '</button>' +
        '</div>' +
      '</div>';

    // Show expand button when collapsed
    if (document.body.classList.contains('sidebar-collapsed')) {
      const expandBtn = sidebarEl.querySelector('#sidebar-expand-btn');
      if (expandBtn) expandBtn.classList.remove('d-none');
    }
  },

  renderTopbar: function (pageTitle) {
    const topbarEl = document.getElementById('app-topbar');
    if (!topbarEl) return;

    const user = window.App.Auth.getCurrentUser() || {
      fullName: 'Guest Operator',
      role: 'Administrator',
      avatarColor: '#142D4E'
    };
    const initials = window.App.UI.getInitials(user.fullName);
    const canClinical = window.App.Auth.canAccessRoute('patients');
    const canSecurity = window.App.Auth.canAccessRoute('security-logs');
    const alerts = (window.App.Store.state.alerts || []).filter(function (a) {
      if (!canClinical && a.type === 'Health Alert') return false;
      if (!canSecurity && a.type === 'Security Alert') return false;
      return true;
    });
    const unreadAlerts = alerts.filter(function (a) { return !a.read; });
    const recentNotifs = alerts.slice(0, 5);
    const isDark = window.App.Store.prefs.theme === 'dark';

    let notifItemsHtml = '';
    if (!recentNotifs.length) {
      notifItemsHtml = '<div class="p-3 text-center text-muted small">No alerts available.</div>';
    } else {
      recentNotifs.forEach(function (a) {
        notifItemsHtml +=
          '<div class="notif-item ' + (!a.read ? 'unread' : '') + '" data-notif-id="' + a.id + '">' +
            '<div class="d-flex justify-content-between align-items-center mb-1">' +
              '<span class="badge ' + (a.severity === 'Critical' ? 'bg-danger' : (a.severity === 'Warning' ? 'bg-warning text-dark' : 'bg-info')) + '">' +
                window.App.UI.escapeHtml(a.type) +
              '</span>' +
              '<span class="text-muted" style="font-size:0.72rem;">' + window.App.UI.escapeHtml(a.timestamp) + '</span>' +
            '</div>' +
            '<div class="small fw-semibold text-truncate">' + window.App.UI.escapeHtml(a.sourceLabel) + '</div>' +
            '<div class="small text-muted text-truncate">' + window.App.UI.escapeHtml(a.description) + '</div>' +
          '</div>';
      });
    }

    topbarEl.innerHTML =
      '<div class="topbar-left">' +
        '<button type="button" id="mobile-menu-btn" class="icon-btn d-lg-none" aria-label="Open menu">' +
          '<i class="fa-solid fa-bars"></i>' +
        '</button>' +
        '<button type="button" id="desktop-sidebar-toggle" class="icon-btn d-none d-lg-inline-flex" title="Toggle sidebar" aria-label="Toggle sidebar">' +
          '<i class="fa-solid fa-bars-staggered"></i>' +
        '</button>' +
        '<div class="d-flex align-items-center gap-2 min-w-0">' +
          '<span class="d-lg-none sidebar-logo-icon" style="width:32px;height:32px;font-size:0.85rem;"><i class="fa-solid fa-shield-heart"></i></span>' +
          '<h1 class="topbar-page-title">' + window.App.UI.escapeHtml(pageTitle) + '</h1>' +
        '</div>' +
      '</div>' +

      '<div class="topbar-search">' +
        '<i class="fa-solid fa-magnifying-glass search-icon"></i>' +
        '<input type="search" id="global-search-input" class="form-control" placeholder="Search patients, alerts, or logs..." autocomplete="off" />' +
        '<div id="global-search-results" class="topbar-search-results d-none"></div>' +
      '</div>' +

      '<div class="topbar-right">' +
        '<button type="button" id="topbar-theme-btn" class="icon-btn" title="Toggle Light/Dark Theme" aria-label="Toggle theme">' +
          '<i class="fa-solid ' + (isDark ? 'fa-sun text-warning' : 'fa-moon') + '"></i>' +
        '</button>' +

        '<div class="dropdown">' +
          '<button type="button" class="icon-btn" id="notif-bell-btn" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Notifications">' +
            '<i class="fa-solid fa-bell"></i>' +
            (unreadAlerts.length > 0
              ? '<span class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger" style="font-size:0.65rem;">' + unreadAlerts.length + '</span>'
              : '') +
          '</button>' +
          '<div class="dropdown-menu dropdown-menu-end notif-dropdown p-0 overflow-hidden shadow-lg">' +
            '<div class="d-flex justify-content-between align-items-center px-3 py-2 border-bottom">' +
              '<span class="fw-bold small">Notifications (' + unreadAlerts.length + ' unread)</span>' +
              '<button type="button" class="btn btn-link btn-sm p-0 text-decoration-none" id="notif-mark-all-btn">Mark all read</button>' +
            '</div>' +
            '<div style="max-height:290px;overflow-y:auto;">' + notifItemsHtml + '</div>' +
            '<div class="p-2 text-center border-top">' +
              '<button type="button" class="btn btn-sm btn-outline-primary w-100" id="notif-view-all-btn">View All Alerts</button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="dropdown">' +
          '<button type="button" class="btn border-0 p-1 d-flex align-items-center gap-2" data-bs-toggle="dropdown" aria-expanded="false">' +
            '<span class="avatar-circle" style="background:' + window.App.UI.escapeHtml(user.avatarColor || '#142D4E') + ';">' + initials + '</span>' +
            '<span class="d-none d-md-flex flex-column text-start lh-sm">' +
              '<span class="fw-semibold small" style="color:var(--text-primary);">' + window.App.UI.escapeHtml(user.fullName) + '</span>' +
              '<span class="text-muted" style="font-size:0.72rem;">' + window.App.UI.escapeHtml(user.role) + '</span>' +
            '</span>' +
            '<i class="fa-solid fa-chevron-down text-muted small d-none d-md-inline"></i>' +
          '</button>' +
          '<ul class="dropdown-menu dropdown-menu-end shadow">' +
            '<li class="px-3 py-2 border-bottom">' +
              '<div class="fw-semibold small">' + window.App.UI.escapeHtml(user.fullName) + '</div>' +
              '<div class="text-muted" style="font-size:0.75rem;">' + window.App.UI.escapeHtml(user.role) + ' &bull; ' + window.App.UI.escapeHtml(user.email) + '</div>' +
            '</li>' +
            '<li><button class="dropdown-item" type="button" id="profile-go-settings"><i class="fa-solid fa-user-gear me-2 text-muted"></i>Profile &amp; Settings</button></li>' +
            '<li><button class="dropdown-item" type="button" id="profile-go-alerts"><i class="fa-solid fa-bell me-2 text-muted"></i>Alerts Center</button></li>' +
            '<li><hr class="dropdown-divider"></li>' +
            '<li><button class="dropdown-item text-danger" type="button" id="profile-logout-btn"><i class="fa-solid fa-right-from-bracket me-2"></i>Logout</button></li>' +
          '</ul>' +
        '</div>' +
      '</div>';
  },

  bindEvents: function () {
    const self = this;

    // Sidebar Navigation Clicks
    document.querySelectorAll('#app-sidebar [data-nav-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const navId = btn.getAttribute('data-nav-id');
        document.body.classList.remove('sidebar-mobile-open');
        if (navId === 'logout') {
          self.promptLogout();
        } else {
          window.App.Router.navigate(navId);
        }
      });
    });

    // Desktop Collapse / Expand
    const toggleCollapse = function () {
      const next = !document.body.classList.contains('sidebar-collapsed');
      window.App.Store.applySidebarPref(next);
      const expandBtn = document.getElementById('sidebar-expand-btn');
      if (expandBtn) expandBtn.classList.toggle('d-none', !next);
    };

    const collapseBtn = document.getElementById('sidebar-collapse-btn');
    const expandBtn = document.getElementById('sidebar-expand-btn');
    const desktopToggle = document.getElementById('desktop-sidebar-toggle');
    if (collapseBtn) collapseBtn.addEventListener('click', toggleCollapse);
    if (expandBtn) expandBtn.addEventListener('click', toggleCollapse);
    if (desktopToggle) desktopToggle.addEventListener('click', toggleCollapse);

    // Mobile Drawer
    const mobileBtn = document.getElementById('mobile-menu-btn');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (mobileBtn) {
      mobileBtn.addEventListener('click', function () {
        document.body.classList.toggle('sidebar-mobile-open');
      });
    }
    if (backdrop) {
      backdrop.addEventListener('click', function () {
        document.body.classList.remove('sidebar-mobile-open');
      });
    }

    // Theme Toggle
    const themeBtn = document.getElementById('topbar-theme-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        window.App.Store.toggleTheme();
        window.App.Router.refreshCurrentPage();
      });
    }

    // Notifications Dropdown Actions
    const markAllBtn = document.getElementById('notif-mark-all-btn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async function (e) {
        e.stopPropagation();
        try {
          await window.App.Store.markAllAlertsRead();
          window.App.UI.showToast('All visible alerts marked as read.', 'info');
          window.App.Router.refreshCurrentPage();
        } catch (error) {
          window.App.UI.showToast(error.message || 'Unable to update alerts.', 'error');
        }
      });
    }

    const viewAllBtn = document.getElementById('notif-view-all-btn');
    if (viewAllBtn) {
      viewAllBtn.addEventListener('click', function () {
        window.App.Router.navigate('alerts');
      });
    }

    document.querySelectorAll('.notif-item[data-notif-id]').forEach(function (el) {
      el.addEventListener('click', function () {
        const id = el.getAttribute('data-notif-id');
        window.App.UI.openAlertDetailModal(id, function () {
          window.App.Router.refreshCurrentPage();
        });
      });
    });

    // Profile Dropdown Actions
    const goSettings = document.getElementById('profile-go-settings');
    if (goSettings) goSettings.addEventListener('click', function () { window.App.Router.navigate('settings'); });

    const goAlerts = document.getElementById('profile-go-alerts');
    if (goAlerts) goAlerts.addEventListener('click', function () { window.App.Router.navigate('alerts'); });

    const logoutBtn = document.getElementById('profile-logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', function () { self.promptLogout(); });

    // Global Search
    this.bindGlobalSearch();
  },

  bindGlobalSearch: function () {
    const input = document.getElementById('global-search-input');
    const resultsBox = document.getElementById('global-search-results');
    if (!input || !resultsBox) return;

    input.addEventListener('input', function () {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) {
        resultsBox.classList.add('d-none');
        return;
      }

      const state = window.App.Store.state;
      const canClinical = window.App.Auth.canAccessRoute('patients');
      const canSecurity = window.App.Auth.canAccessRoute('security-logs');
      const patientHits = canClinical ? state.patients.filter(function (p) {
        return p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
      }).slice(0, 3) : [];

      const alertHits = state.alerts.filter(function (a) {
        if (!canClinical && a.type === 'Health Alert') return false;
        if (!canSecurity && a.type === 'Security Alert') return false;
        return a.id.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.source.toLowerCase().includes(q);
      }).slice(0, 3);

      const logHits = canSecurity ? state.securityEvents.filter(function (e) {
        return e.id.toLowerCase().includes(q) || e.userId.toLowerCase().includes(q) || e.ipAddress.toLowerCase().includes(q) || e.eventType.toLowerCase().includes(q);
      }).slice(0, 3) : [];

      let html = '';
      patientHits.forEach(function (p) {
        html += '<button type="button" class="dropdown-item py-2 border-bottom text-start" data-search-route="patient-details" data-search-id="' + p.id + '">' +
          '<div class="small fw-semibold"><i class="fa-solid fa-hospital-user text-primary me-2"></i>' + window.App.UI.escapeHtml(p.name) + '</div>' +
          '<div class="text-muted" style="font-size:0.74rem;">' + window.App.UI.escapeHtml(p.id) + ' &bull; ' + window.App.UI.escapeHtml(p.status) + '</div>' +
        '</button>';
      });
      alertHits.forEach(function (a) {
        html += '<button type="button" class="dropdown-item py-2 border-bottom text-start" data-search-route="alerts" data-search-alert="' + a.id + '">' +
          '<div class="small fw-semibold"><i class="fa-solid fa-bell text-danger me-2"></i>' + window.App.UI.escapeHtml(a.id + ' — ' + a.parameter) + '</div>' +
          '<div class="text-muted text-truncate" style="font-size:0.74rem;">' + window.App.UI.escapeHtml(a.description) + '</div>' +
        '</button>';
      });
      logHits.forEach(function (l) {
        html += '<button type="button" class="dropdown-item py-2 border-bottom text-start" data-search-route="security-logs">' +
          '<div class="small fw-semibold"><i class="fa-solid fa-shield-halved text-warning me-2"></i>' + window.App.UI.escapeHtml(l.id + ' — ' + l.eventType) + '</div>' +
          '<div class="text-muted" style="font-size:0.74rem;">' + window.App.UI.escapeHtml(l.userId + ' | ' + l.ipAddress) + '</div>' +
        '</button>';
      });

      if (!html) {
        html = '<div class="p-3 text-center text-muted small">No matching patients, alerts, or logs found.</div>';
      }

      resultsBox.innerHTML = html;
      resultsBox.classList.remove('d-none');

      resultsBox.querySelectorAll('[data-search-route]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const route = btn.getAttribute('data-search-route');
          const id = btn.getAttribute('data-search-id');
          const alertId = btn.getAttribute('data-search-alert');
          resultsBox.classList.add('d-none');
          input.value = '';
          if (alertId) {
            window.App.Router.navigate('alerts');
            window.App.UI.openAlertDetailModal(alertId, function () { window.App.Router.refreshCurrentPage(); });
          } else if (id) {
            window.App.Router.navigate(route, { id: id });
          } else {
            window.App.Router.navigate(route);
          }
        });
      });
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest('.topbar-search')) {
        resultsBox.classList.add('d-none');
      }
    });
  },

  promptLogout: function () {
    window.App.UI.confirmDialog({
      title: 'Confirm Logout',
      message: 'Are you sure you want to end your current MedShield AI session?',
      btnClass: 'btn-primary-navy',
      confirmText: 'Logout',
      onConfirm: async function () {
        await window.App.Auth.logout();
        window.App.UI.showToast('You have been signed out safely.', 'info');
        window.App.Router.navigate('login');
      }
    });
  }
};
