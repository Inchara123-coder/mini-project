/* ==========================================================================
   MedShield AI — Administrator Security Monitoring Dashboard
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.SecurityMonitoring = {
  fromDate: '',
  toDate: '',
  activityFilter: 'all',
  requestId: 0,

  render: function (container) {
    this.requestId += 1;
    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">Security Monitoring</h2>' +
          '<p class="text-muted small mb-0">Stored authentication, patient-access, medical-report, and alert activity. Login totals come from authentication audit entries; suspicious MFA failures are shown separately.</p>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline-primary" id="security-monitoring-refresh"><i class="fa-solid fa-rotate me-1"></i>Refresh</button>' +
      '</div>' +
      '<div class="ui-card mb-4">' +
        '<div class="ui-card-body">' +
          '<div class="row g-2 align-items-end">' +
            '<div class="col-6 col-md-3"><label class="form-label small" for="security-monitoring-from">From</label><input id="security-monitoring-from" class="form-control form-control-sm" type="date" value="' + window.App.UI.escapeHtml(this.fromDate) + '"></div>' +
            '<div class="col-6 col-md-3"><label class="form-label small" for="security-monitoring-to">To</label><input id="security-monitoring-to" class="form-control form-control-sm" type="date" value="' + window.App.UI.escapeHtml(this.toDate) + '"></div>' +
            '<div class="col-12 col-md-4"><label class="form-label small" for="security-monitoring-activity">Activity filter</label><select id="security-monitoring-activity" class="form-select form-select-sm">' +
              '<option value="all">All activity</option>' +
              '<option value="login"' + (this.activityFilter === 'login' ? ' selected' : '') + '>Login activity</option>' +
              '<option value="patient"' + (this.activityFilter === 'patient' ? ' selected' : '') + '>Patient record access</option>' +
              '<option value="medical-report"' + (this.activityFilter === 'medical-report' ? ' selected' : '') + '>Medical reports</option>' +
              '<option value="alert"' + (this.activityFilter === 'alert' ? ' selected' : '') + '>Security alerts</option>' +
            '</select></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="security-monitoring-error" class="alert alert-danger d-none" role="alert"></div>' +
      '<div id="security-monitoring-content">' +
        '<div class="empty-state"><div class="spinner-border text-primary" role="status" aria-label="Loading security monitoring data"></div><div>Loading saved security records…</div></div>' +
      '</div>';

    document.getElementById('security-monitoring-from').addEventListener('change', (event) => {
      this.fromDate = event.target.value;
      this.loadData(container);
    });
    document.getElementById('security-monitoring-to').addEventListener('change', (event) => {
      this.toDate = event.target.value;
      this.loadData(container);
    });
    document.getElementById('security-monitoring-activity').addEventListener('change', (event) => {
      this.activityFilter = event.target.value;
      this.loadData(container);
    });
    document.getElementById('security-monitoring-refresh').addEventListener('click', () => this.loadData(container));
    this.loadData(container);
  },

  loadData: async function (container) {
    const requestId = ++this.requestId;
    const errorEl = document.getElementById('security-monitoring-error');
    const content = document.getElementById('security-monitoring-content');
    if (!content || !errorEl) return;
    errorEl.classList.add('d-none');
    content.innerHTML = '<div class="empty-state"><div class="spinner-border text-primary" role="status" aria-label="Loading security monitoring data"></div><div>Loading saved security records…</div></div>';

    const params = new URLSearchParams();
    if (this.fromDate) params.set('from', this.fromDate);
    if (this.toDate) params.set('to', this.toDate);
    params.set('activity', this.activityFilter);
    const endpoint = window.App.Config.api.endpoints.securityMonitoring;
    try {
      const response = await window.App.ApiClient.request(endpoint + '?' + params.toString());
      if (requestId !== this.requestId || !document.getElementById('security-monitoring-content')) return;
      this.renderData(response.data || {}, content);
    } catch (error) {
      if (requestId !== this.requestId || !document.getElementById('security-monitoring-content')) return;
      errorEl.textContent = error.message || 'Unable to load security monitoring data.';
      errorEl.classList.remove('d-none');
      content.innerHTML = '';
    }
  },

  renderData: function (data, content) {
    const UI = window.App.UI;
    const summary = data.summary || {};
    const patientRows = Array.isArray(data.patient_access) ? data.patient_access : [];
    const reportRows = Array.isArray(data.medical_report_activity) ? data.medical_report_activity : [];
    const alerts = Array.isArray(data.recent_alerts) ? data.recent_alerts : [];
    const activities = Array.isArray(data.activities) ? data.activities : [];
    const suspiciousLogins = Array.isArray(data.suspicious_logins) ? data.suspicious_logins : [];
    const metricCards = [
      { key: 'total_login_attempts', label: 'Recorded Login Attempts', icon: 'fa-right-to-bracket', tone: 'tone-primary' },
      { key: 'failed_login_attempts', label: 'Failed Login Attempts', icon: 'fa-user-lock', tone: 'tone-danger' },
      { key: 'suspicious_login_activities', label: 'Suspicious Login Activity', icon: 'fa-user-secret', tone: 'tone-warning' },
      { key: 'patient_record_accesses', label: 'Patient Record Accesses', icon: 'fa-hospital-user', tone: 'tone-secondary' },
      { key: 'medical_report_actions', label: 'Medical Report Actions', icon: 'fa-file-medical', tone: 'tone-primary' },
      { key: 'security_alerts', label: 'Security Alerts', icon: 'fa-shield-halved', tone: 'tone-danger' }
    ];
    const cards = metricCards.map(function (metric) {
      return '<div class="col-12 col-sm-6 col-xl-4">' +
        '<div class="kpi-card h-100">' +
          '<div class="d-flex justify-content-between align-items-start gap-2 mb-3"><span class="kpi-icon-box ' + metric.tone + '"><i class="fa-solid ' + metric.icon + '"></i></span></div>' +
          '<div class="kpi-value mb-1">' + UI.escapeHtml(summary[metric.key] || 0) + '</div>' +
          '<div class="kpi-label">' + UI.escapeHtml(metric.label) + '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    content.innerHTML =
      '<div class="row g-3 mb-4">' + cards + '</div>' +
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-6"><div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Login Attempts</h3></div><div class="ui-card-body"><div class="chart-box"><canvas id="security-monitoring-login-chart" role="img" aria-label="Successful and failed login attempt totals"></canvas></div></div></div></div>' +
        '<div class="col-12 col-lg-6"><div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Security Activity Overview</h3></div><div class="ui-card-body"><div class="chart-box"><canvas id="security-monitoring-activity-chart" role="img" aria-label="Counts of suspicious logins, patient accesses, medical report actions, and security alerts"></canvas></div></div></div></div>' +
      '</div>' +
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-xl-6"><div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Suspicious Login Activities</h3></div><div id="security-monitoring-suspicious" class="table-responsive"></div></div></div>' +
        '<div class="col-12 col-xl-6"><div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Recent Security Alerts</h3></div><div id="security-monitoring-alerts" class="table-responsive"></div></div></div>' +
      '</div>' +
      '<div class="row g-3 mb-4">' +
        '<div class="col-12"><div class="ui-card"><div class="ui-card-header"><h3 class="ui-card-title">Patient Record Access History</h3></div><div id="security-monitoring-patient-access" class="table-responsive"></div></div></div>' +
      '</div>' +
      '<div class="row g-3 mb-4">' +
        '<div class="col-12"><div class="ui-card"><div class="ui-card-header"><h3 class="ui-card-title">Medical Report Upload, View &amp; Download Activity</h3></div><div id="security-monitoring-reports" class="table-responsive"></div></div></div>' +
      '</div>' +
      '<div class="row g-3">' +
        '<div class="col-12"><div class="ui-card"><div class="ui-card-header"><h3 class="ui-card-title">Recent Activity</h3><span class="small text-muted">The activity filter applies to this table.</span></div><div id="security-monitoring-activity-table" class="table-responsive"></div></div></div>' +
      '</div>';

    this.renderTable('security-monitoring-suspicious', suspiciousLogins, [
      ['actor', 'User / Source'], ['ip_address', 'IP Address'], ['action', 'Event'], ['timestamp', 'Date & Time'], ['severity', 'Risk']
    ], 'No suspicious login activity in this date range.');
    this.renderTable('security-monitoring-alerts', alerts, [
      ['actor', 'Source'], ['record_id', 'Event'], ['severity', 'Severity'], ['timestamp', 'Date & Time'], ['status', 'Status']
    ], 'No stored security alerts in this date range.');
    this.renderTable('security-monitoring-patient-access', patientRows, [
      ['actor', 'User'], ['action', 'Activity'], ['record_id', 'Patient / Record'], ['timestamp', 'Date & Time'], ['status', 'Result']
    ], 'No patient-record access activity in this date range.');
    this.renderTable('security-monitoring-reports', reportRows, [
      ['actor', 'User'], ['action', 'Activity'], ['record_id', 'Patient / Report'], ['timestamp', 'Date & Time'], ['status', 'Result']
    ], 'No medical-report activity in this date range.');
    this.renderTable('security-monitoring-activity-table', activities, [
      ['actor', 'User / Source'], ['category', 'Category'], ['action', 'Activity'], ['record_id', 'Record'], ['timestamp', 'Date & Time'], ['status', 'Status']
    ], 'No activity matches the selected filters.');
    this.renderCharts(summary);
  },

  renderTable: function (elementId, rows, columns, emptyMessage) {
    const element = document.getElementById(elementId);
    if (!element) return;
    const UI = window.App.UI;
    if (!rows.length) {
      element.innerHTML = '<div class="empty-state py-4"><i class="fa-solid fa-clipboard-list"></i><div>' + UI.escapeHtml(emptyMessage) + '</div></div>';
      return;
    }
    const header = columns.map(function (column) {
      return '<th>' + UI.escapeHtml(column[1]) + '</th>';
    }).join('');
    const body = rows.map(function (row) {
      const cells = columns.map(function (column) {
        const value = row[column[0]];
        if (column[0] === 'status' || column[0] === 'severity') {
          return '<td>' + UI.statusPill(value || 'Unknown') + '</td>';
        }
        return '<td class="small">' + UI.escapeHtml(value === null || value === undefined ? '' : value) + '</td>';
      }).join('');
      return '<tr>' + cells + '</tr>';
    }).join('');
    element.innerHTML =
      '<table class="table table-clean table-hover table-sm align-middle mb-0"><thead><tr>' + header + '</tr></thead><tbody>' + body + '</tbody></table>';
  },

  renderCharts: function (summary) {
    const palette = window.App.Charts.getThemeColors();
    const total = Number(summary.total_login_attempts) || 0;
    const failed = Number(summary.failed_login_attempts) || 0;
    window.App.Charts.render('security-monitoring-login-chart', {
      type: 'bar',
      data: {
        labels: ['Total attempts', 'Failed attempts'],
        datasets: [{
          label: 'Authentication audit entries',
          data: [total, failed],
          backgroundColor: [palette.success, palette.danger],
          borderRadius: 5
        }]
      },
      options: { plugins: { legend: { display: false } } }
    });
    window.App.Charts.render('security-monitoring-activity-chart', {
      type: 'doughnut',
      data: {
        labels: ['Suspicious logins', 'Patient access', 'Medical report actions', 'Security alerts'],
        datasets: [{
          data: [
            Number(summary.suspicious_login_activities) || 0,
            Number(summary.patient_record_accesses) || 0,
            Number(summary.medical_report_actions) || 0,
            Number(summary.security_alerts) || 0
          ],
          backgroundColor: [palette.warning, palette.medicalBlue, palette.cyan, palette.danger],
          borderWidth: 0
        }]
      }
    });
  }
};
