/* ==========================================================================
   MedShield AI — Security Analysis Module (Page 8)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.SecurityAnalysis = {
  uploadedRows: [],
  analyzedRows: [],
  committedToLogs: false,

  render: function (container) {
    const state = window.App.Store.state;
    const metrics = window.App.Store.getSummaryMetrics();
    const UI = window.App.UI;

    const totalLogins = state.securityEvents.length;
    const successLogins = state.securityEvents.filter(function (e) { return e.eventType === 'Successful Login'; }).length;
    const failedLogins = state.securityEvents.filter(function (e) { return e.failedAttempts > 0 || /Failed/i.test(e.eventType); }).length;
    const suspiciousCount = state.securityEvents.filter(function (e) { return e.activityStatus === 'Suspicious'; }).length;
    const highRiskCount = state.securityEvents.filter(function (e) { return e.riskLevel === 'High Risk' || e.riskLevel === 'Critical Risk'; }).length;

    container.innerHTML =
      '<div class="prototype-banner mb-4">' +
        '<i class="fa-solid fa-shield-halved me-2"></i>' +
        '<strong>Rule-based security analysis:</strong> Uploaded event values are checked against explicit failed-login, request-rate, off-hours, and sensitive-resource indicators.' +
      '</div>' +

      // Security Overview (6 Cards)
      '<div class="row g-3 mb-4">' +
        this.kpiCol('Total Login / Access Events', totalLogins, 'Recorded telemetry events', 'fa-solid fa-right-to-bracket', 'tone-primary', 'Tracked') +
        this.kpiCol('Successful Logins', successLogins, 'Verified normal sessions', 'fa-solid fa-circle-check', 'tone-success', 'Normal') +
        this.kpiCol('Failed Login Events', failedLogins, 'Events with auth failures', 'fa-solid fa-circle-xmark', 'tone-warning', 'Monitored') +
        this.kpiCol('Suspicious Activities', suspiciousCount, 'Anomalies flagged by rules', 'fa-solid fa-user-secret', 'tone-danger', 'Suspicious') +
        this.kpiCol('High / Critical Risk Events', highRiskCount, 'Priority SOC investigations', 'fa-solid fa-skull-crossbones', 'tone-danger', highRiskCount > 0 ? 'High Risk' : 'Low Risk') +
        this.kpiCol('Current Security Risk Level', metrics.overallRiskLevel, 'Aggregated system posture', 'fa-solid fa-gauge-high', metrics.overallRiskLevel === 'High' ? 'tone-danger' : 'tone-warning', metrics.overallRiskLevel) +
      '</div>' +

      // CSV Upload & Event Analysis Section
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-xl-5">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title"><i class="fa-solid fa-file-csv text-primary me-2"></i>Security Event Dataset Upload</h3>' +
              '' +
            '</div>' +
            '<div class="ui-card-body">' +
              '<div id="sec-dropzone" class="upload-dropzone mb-3">' +
                '<i class="fa-solid fa-cloud-arrow-up fs-2 text-primary mb-2"></i>' +
                '<div class="fw-semibold mb-1">Upload a Security Events CSV</div>' +
                '<div class="text-muted small mb-3">Required columns: Event ID, User ID, IP Address, Login Time, Failed Attempts, Access Type, Request Frequency</div>' +
                '<input type="file" id="sec-csv-input" accept=".csv,text/csv" class="d-none" />' +
                '<div class="d-flex justify-content-center flex-wrap gap-2">' +
                  '<button type="button" class="btn btn-sm btn-medical" id="sec-browse-btn"><i class="fa-solid fa-folder-open me-1"></i>Upload CSV File</button>' +
                '</div>' +
              '</div>' +

              '<div id="sec-upload-status" class="small text-muted mb-3"></div>' +

              '<div class="d-flex flex-wrap gap-2">' +
                '<button type="button" class="btn btn-primary-navy flex-grow-1 fw-semibold" id="sec-analyze-btn" ' + (this.uploadedRows.length ? '' : 'disabled') + '>' +
                  '<i class="fa-solid fa-magnifying-glass-chart me-2"></i>Analyse Events' +
                '</button>' +
                '<button type="button" class="btn btn-outline-danger" id="sec-clear-btn" ' + (this.uploadedRows.length || this.analyzedRows.length ? '' : 'disabled') + '>' +
                  '<i class="fa-solid fa-trash-can me-1"></i>Clear Data' +
                '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // Preview Table of Uploaded Records
        '<div class="col-12 col-xl-7">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title">Uploaded Event Preview (' + this.uploadedRows.length + ' records)</h3>' +
            '</div>' +
            '<div id="sec-preview-wrap" class="ui-card-body p-0"></div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Security Detection Results
      '<div class="ui-card mb-4">' +
        '<div class="ui-card-header">' +
          '<h3 class="ui-card-title"><i class="fa-solid fa-radar text-danger me-2"></i>Security Event Analysis</h3>' +
          (this.analyzedRows.length && !this.committedToLogs
            ? '<button type="button" class="btn btn-sm btn-success" id="sec-commit-logs-btn"><i class="fa-solid fa-database me-1"></i>Sync Results to Security Logs &amp; Alerts</button>'
            : (this.committedToLogs ? '<span class="badge bg-success-subtle text-success-emphasis"><i class="fa-solid fa-check me-1"></i>Synced to Security Logs &amp; Alerts</span>' : '')) +
        '</div>' +
        '<div id="sec-results-wrap" class="ui-card-body p-0"></div>' +
      '</div>' +

      // 5 Security Charts
      '<div class="row g-3">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">1. Login Attempts Over Time</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-sec-attempts"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">2. Failed vs Successful Logins</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-sec-fail-success"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-4">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">3. Normal vs Suspicious Activities</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-sec-norm-susp"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-4">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">4. Risk-Level Distribution</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-sec-risk-dist"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-4">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">5. Security Alerts Over Time</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-sec-alerts-time"></canvas></div></div></div>' +
        '</div>' +
      '</div>';

    this.renderPreviewTable();
    this.renderResultsTable();
    this.renderCharts();
    this.bindEvents();
  },

  kpiCol: function (label, val, desc, icon, tone, status) {
    return '<div class="col-12 col-sm-6 col-lg-4 col-xxl-2">' +
      '<div class="kpi-card">' +
        '<div class="d-flex justify-content-between align-items-start mb-2">' +
          '<span class="kpi-icon-box ' + tone + '"><i class="' + icon + '"></i></span>' +
          window.App.UI.statusPill(status) +
        '</div>' +
        '<div>' +
          '<div class="kpi-value">' + window.App.UI.escapeHtml(val) + '</div>' +
          '<div class="kpi-label">' + window.App.UI.escapeHtml(label) + '</div>' +
          '<div class="kpi-desc">' + window.App.UI.escapeHtml(desc) + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  },

  renderPreviewTable: function () {
    const wrap = document.getElementById('sec-preview-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    if (!this.uploadedRows.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-table"></i><div>Upload a security event CSV to preview its records.</div></div>';
      return;
    }

    const rows = this.uploadedRows.map(function (r) {
      return '<tr>' +
        '<td><code>' + UI.escapeHtml(r.id) + '</code></td>' +
        '<td>' + UI.escapeHtml(r.userId) + '</td>' +
        '<td><code>' + UI.escapeHtml(r.ipAddress) + '</code></td>' +
        '<td class="text-nowrap">' + UI.escapeHtml(r.timestamp) + '</td>' +
        '<td>' + UI.escapeHtml(r.failedAttempts) + '</td>' +
        '<td>' + UI.escapeHtml(r.accessType) + '</td>' +
        '<td>' + UI.escapeHtml(r.requestFrequency) + ' req/m</td>' +
        '<td>' + UI.statusPill(r.activityStatus) + '</td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive" style="max-height:290px;overflow-y:auto;">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>Event ID</th><th>User ID</th><th>IP Address</th><th>Login Time</th><th>Failed Logins</th><th>Access Type</th><th>Req Freq</th><th>Status</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';
  },

  renderResultsTable: function () {
    const wrap = document.getElementById('sec-results-wrap');
    if (!wrap) return;
    const UI = window.App.UI;

    if (!this.analyzedRows.length) {
      wrap.innerHTML = '<div class="empty-state py-4"><i class="fa-solid fa-shield-halved"></i><div>No analyzed batch yet. Click <strong>Analyse Events</strong> after loading a CSV dataset.</div></div>';
      return;
    }

    const normCount = this.analyzedRows.filter(function (r) { return r.activityStatus === 'Normal'; }).length;
    const suspCount = this.analyzedRows.filter(function (r) { return r.activityStatus === 'Suspicious'; }).length;

    const rows = this.analyzedRows.map(function (r) {
      return '<tr>' +
        '<td><code>' + UI.escapeHtml(r.id) + '</code></td>' +
        '<td><strong>' + UI.escapeHtml(r.userId) + '</strong><div class="small text-muted">' + UI.escapeHtml(r.ipAddress) + ' &bull; ' + UI.escapeHtml(r.accessType) + '</div></td>' +
        '<td>' + UI.statusPill(r.activityStatus) + '</td>' +
        '<td>' + UI.statusPill(r.riskLevel) + '</td>' +
        '<td>' + UI.escapeHtml(r.detectedBehaviour) + '</td>' +
        '<td class="text-nowrap text-muted">' + UI.escapeHtml(r.timestamp) + '</td>' +
        '<td><span class="badge bg-primary-subtle text-primary-emphasis">' + (r.riskScore || 0) + '% rule score</span></td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="p-3 border-bottom d-flex flex-wrap gap-3 align-items-center bg-body-tertiary">' +
        '<span class="small fw-semibold">Batch Summary:</span>' +
        '<span class="status-pill pill-normal">Normal Activities: ' + normCount + '</span>' +
        '<span class="status-pill pill-critical">Suspicious Activities: ' + suspCount + '</span>' +
      '</div>' +
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>Event ID</th><th>User Information</th><th>Classification</th><th>Risk Level</th><th>Rule Indicators</th><th>Event Timestamp</th><th>Rule Score</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';
  },

  renderCharts: function () {
    const events = window.App.Store.state.securityEvents;
    const Charts = window.App.Charts;
    const p = Charts.getThemeColors();
    const recent = events.slice(0, 10).reverse();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const dayKeys = [];
    for (let offset = 6; offset >= 0; offset--) {
      const day = new Date(today);
      day.setUTCDate(day.getUTCDate() - offset);
      dayKeys.push(day.toISOString().slice(0, 10));
    }

    // 1. Login attempts over time
    Charts.render('chart-sec-attempts', {
      type: 'line',
      data: {
        labels: recent.map(function (e) { return e.timestamp.slice(5); }),
        datasets: [
          { label: 'Request Frequency', data: recent.map(function (e) { return e.requestFrequency; }), borderColor: p.medicalBlue, tension: 0.3, fill: true, backgroundColor: 'rgba(40,120,199,0.12)' },
          { label: 'Failed Attempts', data: recent.map(function (e) { return e.failedAttempts; }), borderColor: p.danger, tension: 0.3 }
        ]
      }
    });

    // 2. Failed vs successful logins
    const succCount = events.filter(function (e) { return e.eventType === 'Successful Login'; }).length;
    const failCount = events.length - succCount;
    Charts.render('chart-sec-fail-success', {
      type: 'bar',
      data: {
        labels: ['Successful Logins', 'Failed / Anomalous Events'],
        datasets: [{ label: 'Events', data: [succCount, failCount], backgroundColor: [p.success, p.danger], borderRadius: 8 }]
      },
      options: { plugins: { legend: { display: false } } }
    });

    // 3. Normal vs suspicious activities
    const normSec = events.filter(function (e) { return e.activityStatus === 'Normal'; }).length;
    const suspSec = events.filter(function (e) { return e.activityStatus === 'Suspicious'; }).length;
    Charts.render('chart-sec-norm-susp', {
      type: 'doughnut',
      data: {
        labels: ['Normal', 'Suspicious'],
        datasets: [{ data: [normSec, suspSec], backgroundColor: [p.success, p.danger], borderWidth: 0 }]
      },
      options: { cutout: '62%' }
    });

    // 4. Risk-level distribution
    const low = events.filter(function (e) { return e.riskLevel === 'Low Risk'; }).length;
    const med = events.filter(function (e) { return e.riskLevel === 'Medium Risk'; }).length;
    const high = events.filter(function (e) { return e.riskLevel === 'High Risk'; }).length;
    const crit = events.filter(function (e) { return e.riskLevel === 'Critical Risk'; }).length;
    Charts.render('chart-sec-risk-dist', {
      type: 'doughnut',
      data: {
        labels: ['Low Risk', 'Medium Risk', 'High Risk', 'Critical Risk'],
        datasets: [{ data: [low, med, high, crit], backgroundColor: [p.success, p.cyan, p.warning, p.danger], borderWidth: 0 }]
      },
      options: { cutout: '58%' }
    });

    // 5. Security alerts over time
    const secAlerts = window.App.Store.state.alerts.filter(function (a) { return a.type === 'Security Alert'; });
    Charts.render('chart-sec-alerts-time', {
      type: 'line',
      data: {
        labels: dayKeys,
        datasets: [{
          label: 'Security Alerts',
          data: dayKeys.map(function (day) {
            return secAlerts.filter(function (alert) {
              return String(alert.timestamp).slice(0, 10) === day;
            }).length;
          }),
          borderColor: p.warning,
          backgroundColor: 'rgba(234,88,12,0.14)',
          tension: 0.35,
          fill: true
        }]
      }
    });
  },

  loadCsvText: function (csvText, sourceLabel) {
    try {
      this.uploadedRows = window.App.SecurityEngine.parseCsv(csvText);
      this.analyzedRows = [];
      this.committedToLogs = false;
      window.App.UI.showToast('Loaded ' + this.uploadedRows.length + ' records from ' + sourceLabel + '.', 'info');
      window.App.Router.refreshCurrentPage();
    } catch (err) {
      window.App.UI.showToast(err.message || 'Failed to parse CSV file.', 'error');
    }
  },

  bindEvents: function () {
    const self = this;
    const fileInput = document.getElementById('sec-csv-input');
    const dropzone = document.getElementById('sec-dropzone');

    document.getElementById('sec-browse-btn').addEventListener('click', function () {
      fileInput.click();
    });

    fileInput.addEventListener('change', function () {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (ev) {
        self.loadCsvText(ev.target.result, file.name);
      };
      reader.readAsText(file);
    });

    dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragleave', function () {
      dropzone.classList.remove('drag-over');
    });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (ev) {
        self.loadCsvText(ev.target.result, file.name);
      };
      reader.readAsText(file);
    });

    document.getElementById('sec-analyze-btn').addEventListener('click', function () {
      if (!self.uploadedRows.length) return;
      const btn = document.getElementById('sec-analyze-btn');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Analyzing...';

      setTimeout(function () {
        self.analyzedRows = window.App.SecurityEngine.analyzeEvents(self.uploadedRows);
        self.committedToLogs = false;
        const susp = self.analyzedRows.filter(function (r) { return r.activityStatus === 'Suspicious'; }).length;
        window.App.UI.showToast('Analysis complete: ' + susp + ' suspicious event(s) detected.', susp > 0 ? 'warning' : 'success');
        window.App.Router.refreshCurrentPage();
      }, 350);
    });

    document.getElementById('sec-clear-btn').addEventListener('click', function () {
      self.uploadedRows = [];
      self.analyzedRows = [];
      self.committedToLogs = false;
      window.App.UI.showToast('Cleared uploaded CSV workspace.', 'info');
      window.App.Router.refreshCurrentPage();
    });

    const commitBtn = document.getElementById('sec-commit-logs-btn');
    if (commitBtn) {
      commitBtn.addEventListener('click', function () {
        const commit = async function () {
          try {
            const result = await window.App.Store.ingestSecurityAnalysis(self.analyzedRows);
            self.analyzedRows = result.results;
            self.committedToLogs = true;
            window.App.UI.showToast('Saved ' + result.added + ' events to the database (' + result.flagged + ' suspicious).', 'success');
            window.App.Router.refreshCurrentPage();
          } catch (error) {
            window.App.UI.showToast(error.message || 'Unable to save security events.', 'error');
          }
        };
        commit();
      });
    }
  }
};
