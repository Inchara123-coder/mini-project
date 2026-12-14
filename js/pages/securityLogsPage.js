/* ==========================================================================
   MedShield AI — Security Logs Module (Page 9)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.SecurityLogs = {
  search: '',
  riskFilter: 'all',
  eventTypeFilter: 'all',
  startDate: '',
  endDate: '',
  page: 1,
  pageSize: 8,

  render: function (container) {
    const UI = window.App.UI;
    const eventTypes = [
      'Successful Login',
      'Failed Login',
      'Multiple Failed Login Attempts',
      'Unusual Login Time',
      'Unauthorized Access Attempt',
      'Unusual Access Frequency'
    ];

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">Security Event Audit Logs</h2>' +
          '<p class="text-muted small mb-0">Security events retrieved from the persistent database.</p>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline-primary" id="logs-export-csv"><i class="fa-solid fa-file-export me-1"></i>Export CSV</button>' +
      '</div>' +

      '<div class="ui-card">' +
        '<div class="ui-card-header">' +
          '<div class="row g-2 w-100">' +
            '<div class="col-12 col-md-4">' +
              '<input type="search" id="logs-search" class="form-control form-control-sm" placeholder="Search Log ID, User ID, IP, description..." value="' + UI.escapeHtml(this.search) + '" />' +
            '</div>' +
            '<div class="col-6 col-md-2">' +
              '<input type="date" id="logs-start-date" class="form-control form-control-sm" aria-label="Start date" value="' + UI.escapeHtml(this.startDate) + '" />' +
            '</div>' +
            '<div class="col-6 col-md-2">' +
              '<input type="date" id="logs-end-date" class="form-control form-control-sm" aria-label="End date" value="' + UI.escapeHtml(this.endDate) + '" />' +
            '</div>' +
            '<div class="col-6 col-md-3">' +
              '<select id="logs-risk-filter" class="form-select form-select-sm">' +
                '<option value="all">All Risk Levels</option>' +
                '<option value="Low Risk" ' + (this.riskFilter === 'Low Risk' ? 'selected' : '') + '>Low Risk</option>' +
                '<option value="Medium Risk" ' + (this.riskFilter === 'Medium Risk' ? 'selected' : '') + '>Medium Risk</option>' +
                '<option value="High Risk" ' + (this.riskFilter === 'High Risk' ? 'selected' : '') + '>High Risk</option>' +
                '<option value="Critical Risk" ' + (this.riskFilter === 'Critical Risk' ? 'selected' : '') + '>Critical Risk</option>' +
              '</select>' +
            '</div>' +
            '<div class="col-12 col-md-3">' +
              '<select id="logs-type-filter" class="form-select form-select-sm">' +
                '<option value="all">All Event Types</option>' +
                eventTypes.map(function (t) {
                  return '<option value="' + t + '" ' + (window.App.Pages.SecurityLogs.eventTypeFilter === t ? 'selected' : '') + '>' + t + '</option>';
                }).join('') +
              '</select>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="ui-card-body pt-0" id="logs-table-wrap"></div>' +
      '</div>';

    this.renderTable();

    const self = this;
    document.getElementById('logs-search').addEventListener('input', function (e) {
      self.search = e.target.value;
      self.page = 1;
      self.renderTable();
    });
    document.getElementById('logs-start-date').addEventListener('change', function (e) {
      self.startDate = e.target.value;
      self.page = 1;
      self.renderTable();
    });
    document.getElementById('logs-end-date').addEventListener('change', function (e) {
      self.endDate = e.target.value;
      self.page = 1;
      self.renderTable();
    });
    document.getElementById('logs-risk-filter').addEventListener('change', function (e) {
      self.riskFilter = e.target.value;
      self.page = 1;
      self.renderTable();
    });
    document.getElementById('logs-type-filter').addEventListener('change', function (e) {
      self.eventTypeFilter = e.target.value;
      self.page = 1;
      self.renderTable();
    });
    document.getElementById('logs-export-csv').addEventListener('click', function () {
      const list = self.getFilteredLogs();
      window.App.SecurityEngine.downloadCsv(
        'medshield_security_logs.csv',
        ['Log ID', 'User ID', 'IP Address', 'Event Type', 'Timestamp', 'Description', 'Risk Level', 'Status'],
        list.map(function (e) {
          return [e.id, e.userId, e.ipAddress, e.eventType, e.timestamp, e.description, e.riskLevel, e.status];
        })
      );
      UI.showToast('Exported ' + list.length + ' security log rows to CSV.', 'success');
    });
  },

  getFilteredLogs: function () {
    const q = this.search.toLowerCase();
    const rf = this.riskFilter;
    const tf = this.eventTypeFilter;
    const startDate = this.startDate;
    const endDate = this.endDate;

    return window.App.Store.state.securityEvents.filter(function (e) {
      if (rf !== 'all' && e.riskLevel !== rf) return false;
      if (tf !== 'all' && e.eventType !== tf) return false;
      const eventDate = String(e.timestamp).slice(0, 10);
      if (startDate && eventDate < startDate) return false;
      if (endDate && eventDate > endDate) return false;
      if (q && !(e.id.toLowerCase().includes(q) || e.userId.toLowerCase().includes(q) || e.ipAddress.toLowerCase().includes(q) || e.description.toLowerCase().includes(q) || e.eventType.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  },

  renderTable: function () {
    const wrap = document.getElementById('logs-table-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    const list = this.getFilteredLogs();

    if (!list.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-clipboard-list"></i><div>No security logs match your filter criteria.</div></div>';
      return;
    }

    const pager = UI.renderPagination(list.length, this.page, this.pageSize);
    this.page = pager.safePage;
    const start = (pager.safePage - 1) * this.pageSize;
    const slice = list.slice(start, start + this.pageSize);

    const rows = slice.map(function (e) {
      return '<tr>' +
        '<td><code>' + UI.escapeHtml(e.id) + '</code></td>' +
        '<td class="fw-semibold">' + UI.escapeHtml(e.userId) + '</td>' +
        '<td><code>' + UI.escapeHtml(e.ipAddress) + '</code></td>' +
        '<td>' + UI.escapeHtml(e.eventType) + '</td>' +
        '<td class="text-nowrap text-muted">' + UI.escapeHtml(e.timestamp) + '</td>' +
        '<td class="small" style="max-width:260px;">' + UI.escapeHtml(e.description) + '</td>' +
        '<td>' + UI.statusPill(e.riskLevel) + '</td>' +
        '<td>' + UI.statusPill(e.status) + '</td>' +
        '<td><button type="button" class="btn btn-sm btn-outline-primary log-detail-btn" data-id="' + UI.escapeHtml(e.id) + '">View</button></td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>Log ID</th><th>User ID</th><th>IP Address</th><th>Event Type</th><th>Date &amp; Time</th><th>Activity Description</th><th>Risk Level</th><th>Status</th><th>View Details</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>' +
      pager.html;

    const self = this;
    wrap.querySelectorAll('[data-page]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.page = Number(btn.getAttribute('data-page'));
        self.renderTable();
      });
    });

    wrap.querySelectorAll('.log-detail-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-id');
        const log = window.App.Store.state.securityEvents.find(function (item) { return item.id === id; });
        if (!log) return;
        UI.showModal({
          title: 'Security Log Details — ' + log.id,
          size: 'lg',
          bodyHtml:
            '<div class="row g-3 mb-3">' +
              '<div class="col-sm-6"><div class="small text-muted">User Account</div><div class="fw-semibold">' + UI.escapeHtml(log.userId) + '</div></div>' +
              '<div class="col-sm-6"><div class="small text-muted">Source IP Address</div><div><code>' + UI.escapeHtml(log.ipAddress) + '</code></div></div>' +
              '<div class="col-sm-6"><div class="small text-muted">Event Type</div><div class="fw-semibold">' + UI.escapeHtml(log.eventType) + '</div></div>' +
              '<div class="col-sm-6"><div class="small text-muted">Timestamp</div><div class="fw-semibold">' + UI.escapeHtml(log.timestamp) + '</div></div>' +
              '<div class="col-sm-4"><div class="small text-muted">Access Target</div><div class="fw-semibold">' + UI.escapeHtml(log.accessType) + '</div></div>' +
              '<div class="col-sm-4"><div class="small text-muted">Failed Attempts</div><div class="fw-semibold">' + UI.escapeHtml(log.failedAttempts) + '</div></div>' +
              '<div class="col-sm-4"><div class="small text-muted">Request Rate</div><div class="fw-semibold">' + UI.escapeHtml(log.requestFrequency) + ' req/min</div></div>' +
            '</div>' +
            '<div class="p-3 rounded bg-light border mb-3">' +
              '<div class="small text-muted fw-semibold mb-1">Activity Description</div>' +
              '<div>' + UI.escapeHtml(log.description) + '</div>' +
            '</div>' +
            '<div class="d-flex gap-2">' + UI.statusPill(log.riskLevel) + UI.statusPill(log.activityStatus) + UI.statusPill(log.status) + '</div>',
          footerHtml:
            (log.status !== 'Resolved' && log.status !== 'Verified'
              ? '<button type="button" class="btn btn-success btn-sm" id="log-mark-resolved">Mark Reviewed / Resolved</button>'
              : '') +
            '<button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>',
          onMount: function (modalEl, bsModal) {
            const btnRes = modalEl.querySelector('#log-mark-resolved');
            if (btnRes) {
              btnRes.addEventListener('click', async function () {
                try {
                  await window.App.Store.updateSecurityEventStatus(log.id, 'Resolved', 'Reviewed from Security Logs.');
                  bsModal.hide();
                  UI.showToast('Log ' + log.id + ' marked as Resolved.', 'success');
                  window.App.Router.refreshCurrentPage();
                } catch (error) {
                  UI.showToast(error.message || 'Unable to save security event review.', 'error');
                }
              });
            }
          }
        });
      });
    });
  }
};
