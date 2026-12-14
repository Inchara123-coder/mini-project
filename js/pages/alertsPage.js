/* ==========================================================================
   MedShield AI — Alerts & Notifications Center (Page 10)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Alerts = {
  categoryFilter: 'all',
  severityFilter: 'all',
  statusFilter: 'all',
  search: '',

  render: function (container) {
    const alerts = window.App.Store.state.alerts;
    const UI = window.App.UI;

    const total = alerts.length;
    const unread = alerts.filter(function (a) { return !a.read; }).length;
    const critical = alerts.filter(function (a) { return a.severity === 'Critical' && a.status !== 'Resolved'; }).length;
    const open = alerts.filter(function (a) { return a.status === 'Open'; }).length;
    const resolved = alerts.filter(function (a) { return a.status === 'Resolved'; }).length;

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">Centralized Alerts &amp; Notifications</h2>' +
          '<p class="text-muted small mb-0">Unified clinical health alerts and cybersecurity risk notifications.</p>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline-primary" id="alerts-mark-all-read"><i class="fa-solid fa-check-double me-1"></i>Mark All as Read</button>' +
      '</div>' +

      '<div class="row g-3 mb-4">' +
        this.badgeStat('Total Alerts', total, 'tone-primary', 'fa-bell') +
        this.badgeStat('Unread Notifications', unread, 'tone-secondary', 'fa-envelope') +
        this.badgeStat('Active Critical', critical, 'tone-danger', 'fa-circle-exclamation') +
        this.badgeStat('Open Queue', open, 'tone-warning', 'fa-hourglass-half') +
        this.badgeStat('Resolved', resolved, 'tone-success', 'fa-circle-check') +
      '</div>' +

      '<div class="ui-card">' +
        '<div class="ui-card-header">' +
          '<div class="row g-2 w-100">' +
            '<div class="col-12 col-md-4">' +
              '<input type="search" id="alerts-search" class="form-control form-control-sm" placeholder="Search alert ID, source, description..." value="' + UI.escapeHtml(this.search) + '" />' +
            '</div>' +
            '<div class="col-4 col-md-3">' +
              '<select id="alerts-category" class="form-select form-select-sm">' +
                '<option value="all">All Categories</option>' +
                '<option value="Health Alert" ' + (this.categoryFilter === 'Health Alert' ? 'selected' : '') + '>Health Alert</option>' +
                '<option value="Security Alert" ' + (this.categoryFilter === 'Security Alert' ? 'selected' : '') + '>Security Alert</option>' +
                '<option value="Critical Alert" ' + (this.categoryFilter === 'Critical Alert' ? 'selected' : '') + '>Critical Alert</option>' +
                '<option value="Warning" ' + (this.categoryFilter === 'Warning' ? 'selected' : '') + '>Warning</option>' +
                '<option value="Informational" ' + (this.categoryFilter === 'Informational' ? 'selected' : '') + '>Informational</option>' +
              '</select>' +
            '</div>' +
            '<div class="col-4 col-md-2">' +
              '<select id="alerts-severity" class="form-select form-select-sm">' +
                '<option value="all">All Severities</option>' +
                '<option value="Critical" ' + (this.severityFilter === 'Critical' ? 'selected' : '') + '>Critical</option>' +
                '<option value="Warning" ' + (this.severityFilter === 'Warning' ? 'selected' : '') + '>Warning</option>' +
                '<option value="Informational" ' + (this.severityFilter === 'Informational' ? 'selected' : '') + '>Informational</option>' +
              '</select>' +
            '</div>' +
            '<div class="col-4 col-md-3">' +
              '<select id="alerts-status" class="form-select form-select-sm">' +
                '<option value="all">All Statuses</option>' +
                '<option value="Open" ' + (this.statusFilter === 'Open' ? 'selected' : '') + '>Open</option>' +
                '<option value="Acknowledged" ' + (this.statusFilter === 'Acknowledged' ? 'selected' : '') + '>Acknowledged</option>' +
                '<option value="Resolved" ' + (this.statusFilter === 'Resolved' ? 'selected' : '') + '>Resolved</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="alerts-table-wrap"></div>' +
      '</div>';

    this.renderTable();
    this.bindEvents();
  },

  badgeStat: function (label, val, tone, icon) {
    return '<div class="col-6 col-md-4 col-xl">' +
      '<div class="kpi-card py-3">' +
        '<div class="d-flex align-items-center gap-3">' +
          '<span class="kpi-icon-box ' + tone + '" style="width:40px;height:40px;"><i class="fa-solid ' + icon + '"></i></span>' +
          '<div><div class="kpi-value fs-4">' + val + '</div><div class="kpi-label">' + label + '</div></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  },

  renderTable: function () {
    const wrap = document.getElementById('alerts-table-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    const q = this.search.toLowerCase();
    const cat = this.categoryFilter;
    const sev = this.severityFilter;
    const st = this.statusFilter;

    const filtered = window.App.Store.state.alerts.filter(function (a) {
      if (cat !== 'all' && a.type !== cat && a.category !== cat) return false;
      if (sev !== 'all' && a.severity !== sev) return false;
      if (st !== 'all' && a.status !== st) return false;
      if (q && !(a.id.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.sourceLabel.toLowerCase().includes(q) || a.source.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });

    if (!filtered.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-bell-slash"></i><div>No alerts match your selected filters.</div></div>';
      return;
    }

    const rows = filtered.map(function (a) {
      return '<tr class="' + (!a.read ? 'fw-semibold' : '') + '">' +
        '<td>' +
          (!a.read ? '<span class="badge bg-primary rounded-pill me-1" title="Unread">New</span>' : '') +
          '<code>' + UI.escapeHtml(a.id) + '</code>' +
        '</td>' +
        '<td><span class="badge ' + (a.type === 'Health Alert' ? 'bg-primary-subtle text-primary-emphasis' : 'bg-dark text-white') + '">' + UI.escapeHtml(a.type) + '</span></td>' +
        '<td style="max-width:270px;">' + UI.escapeHtml(a.description) + '</td>' +
        '<td><div>' + UI.escapeHtml(a.sourceLabel) + '</div><div class="small text-muted">' + UI.escapeHtml(a.source) + '</div></td>' +
        '<td>' + UI.statusPill(a.severity) + '</td>' +
        '<td class="text-nowrap text-muted">' + UI.escapeHtml(a.timestamp) + '</td>' +
        '<td>' + UI.statusPill(a.status) + '</td>' +
        '<td class="text-nowrap">' +
          '<div class="btn-group btn-group-sm">' +
            '<button type="button" class="btn btn-outline-primary al-view-btn" data-id="' + UI.escapeHtml(a.id) + '" title="View Alert Details"><i class="fa-solid fa-eye"></i></button>' +
            (a.status === 'Open' ? '<button type="button" class="btn btn-outline-warning al-ack-btn" data-id="' + UI.escapeHtml(a.id) + '" title="Acknowledge"><i class="fa-solid fa-check"></i></button>' : '') +
            (a.status !== 'Resolved' ? '<button type="button" class="btn btn-outline-success al-res-btn" data-id="' + UI.escapeHtml(a.id) + '" title="Resolve"><i class="fa-solid fa-check-double"></i></button>' : '') +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>Alert ID</th><th>Category</th><th>Description</th><th>Source</th><th>Severity</th><th>Date &amp; Time</th><th>Status</th><th>Action</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';

    wrap.querySelectorAll('.al-view-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        UI.openAlertDetailModal(btn.getAttribute('data-id'), function () {
          window.App.Router.refreshCurrentPage();
        });
      });
    });

    wrap.querySelectorAll('.al-ack-btn').forEach(function (btn) {
    btn.addEventListener('click', async function () {
        const id = btn.getAttribute('data-id');
      try {
        await window.App.Store.updateAlertStatus(id, 'Acknowledged');
        UI.showToast('Alert ' + id + ' acknowledged.', 'warning');
        window.App.Router.refreshCurrentPage();
      } catch (error) {
        UI.showToast(error.message || 'Unable to update alert.', 'error');
      }
      });
    });

    wrap.querySelectorAll('.al-res-btn').forEach(function (btn) {
    btn.addEventListener('click', async function () {
        const id = btn.getAttribute('data-id');
      try {
        await window.App.Store.updateAlertStatus(id, 'Resolved', 'Resolved from Alerts Center.');
        UI.showToast('Alert ' + id + ' resolved.', 'success');
        window.App.Router.refreshCurrentPage();
      } catch (error) {
        UI.showToast(error.message || 'Unable to update alert.', 'error');
      }
      });
    });
  },

  bindEvents: function () {
    const self = this;
    document.getElementById('alerts-mark-all-read').addEventListener('click', async function () {
      try {
        await window.App.Store.markAllAlertsRead();
        window.App.UI.showToast('All visible alerts marked as read.', 'info');
        window.App.Router.refreshCurrentPage();
      } catch (error) {
        window.App.UI.showToast(error.message || 'Unable to update alerts.', 'error');
      }
    });
    document.getElementById('alerts-search').addEventListener('input', function (e) {
      self.search = e.target.value;
      self.renderTable();
    });
    document.getElementById('alerts-category').addEventListener('change', function (e) {
      self.categoryFilter = e.target.value;
      self.renderTable();
    });
    document.getElementById('alerts-severity').addEventListener('change', function (e) {
      self.severityFilter = e.target.value;
      self.renderTable();
    });
    document.getElementById('alerts-status').addEventListener('change', function (e) {
      self.statusFilter = e.target.value;
      self.renderTable();
    });
  }
};
