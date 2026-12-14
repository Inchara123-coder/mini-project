/* ==========================================================================
   MedShield AI — Database-backed reports and exports
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Reports = {
  startDate: '',
  endDate: '',
  patientCode: '',
  reportType: 'combined',

  render: function (container) {
    const state = window.App.Store.state;
    const UI = window.App.UI;
    const canClinical = ['Administrator', 'Doctor', 'Healthcare Staff'].includes(window.App.Auth.getCurrentUser().role);
    const canSecurity = ['Administrator', 'Security Personnel'].includes(window.App.Auth.getCurrentUser().role);
    if (!canClinical && canSecurity) this.reportType = 'security';

    const inDateRange = function (timestamp) {
      const date = String(timestamp || '').slice(0, 10);
      if (this.startDate && date < this.startDate) return false;
      if (this.endDate && date > this.endDate) return false;
      return true;
    }.bind(this);
    const patients = state.patients.filter((patient) =>
      (!this.patientCode || patient.id === this.patientCode) && inDateRange(patient.lastMonitored || '')
    );
    const readings = state.healthReadings.filter((reading) =>
      (!this.patientCode || reading.patientId === this.patientCode) && inDateRange(reading.timestamp)
    );
    const alerts = state.alerts.filter((alert) =>
      (!this.patientCode || alert.type !== 'Health Alert' || alert.source === this.patientCode) && inDateRange(alert.timestamp)
    );
    const securityEvents = state.securityEvents.filter((event) => inDateRange(event.timestamp));
    const healthAlerts = alerts.filter((alert) => alert.type === 'Health Alert');
    const securityAlerts = alerts.filter((alert) => alert.type === 'Security Alert');
    const showHealth = canClinical && this.reportType !== 'security';
    const showSecurity = canSecurity && this.reportType !== 'health';
    const statusCounts = ['Normal', 'Warning', 'Critical'].map((status) =>
      readings.filter((reading) => reading.status === status).length
    );
    const patientOptions = state.patients.map((patient) =>
      '<option value="' + UI.escapeHtml(patient.id) + '" ' + (this.patientCode === patient.id ? 'selected' : '') + '>' +
      UI.escapeHtml(patient.id + ' — ' + patient.name) + '</option>'
    ).join('');

    container.innerHTML =
      '<div class="ui-card mb-4 no-print">' +
        '<div class="ui-card-body">' +
          '<div class="row g-3 align-items-end">' +
            '<div class="col-6 col-md-2"><label class="form-label small fw-semibold" for="rep-start">Start Date</label><input type="date" id="rep-start" class="form-control form-control-sm" value="' + UI.escapeHtml(this.startDate) + '" /></div>' +
            '<div class="col-6 col-md-2"><label class="form-label small fw-semibold" for="rep-end">End Date</label><input type="date" id="rep-end" class="form-control form-control-sm" value="' + UI.escapeHtml(this.endDate) + '" /></div>' +
            (canClinical
              ? '<div class="col-12 col-md-3"><label class="form-label small fw-semibold" for="rep-patient">Patient</label><select id="rep-patient" class="form-select form-select-sm"><option value="">All Patients</option>' + patientOptions + '</select></div>'
              : '') +
            '<div class="col-12 col-md-2"><label class="form-label small fw-semibold" for="rep-type">Report Type</label><select id="rep-type" class="form-select form-select-sm">' +
              (canClinical ? '<option value="combined" ' + (this.reportType === 'combined' ? 'selected' : '') + '>Combined</option><option value="health" ' + (this.reportType === 'health' ? 'selected' : '') + '>Health</option>' : '') +
              (canSecurity ? '<option value="security" ' + (this.reportType === 'security' ? 'selected' : '') + '>Security</option>' : '') +
            '</select></div>' +
            '<div class="col-12 col-md d-flex flex-wrap gap-2">' +
              '<button type="button" class="btn btn-sm btn-medical flex-grow-1" id="rep-generate-btn">Apply Filters</button>' +
              '<button type="button" class="btn btn-sm btn-outline-primary" id="rep-export-csv-btn" title="Download database report as CSV">CSV</button>' +
              '<button type="button" class="btn btn-sm btn-outline-success" id="rep-export-xlsx-btn" title="Download database report as Excel">Excel</button>' +
              '<button type="button" class="btn btn-sm btn-outline-secondary" id="rep-print-btn" title="Print report">Print</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      (showHealth
        ? '<div class="ui-card mb-4"><div class="ui-card-header"><h3 class="ui-card-title">Patient Monitoring Report</h3><span class="badge bg-primary-subtle text-primary-emphasis">' + readings.length + ' saved readings</span></div>' +
          '<div class="ui-card-body"><div class="row g-3 mb-4">' +
            this.statBox('Patients', patients.length, 'tone-primary') +
            this.statBox('Saved Readings', readings.length, 'tone-secondary') +
            this.statBox('Abnormal Readings', readings.filter((reading) => reading.status !== 'Normal').length, 'tone-warning') +
            this.statBox('Health Alerts', healthAlerts.length, 'tone-danger') +
          '</div><div class="row g-3"><div class="col-12 col-lg-5"><div class="chart-box-sm"><canvas id="chart-rep-health"></canvas></div></div>' +
            '<div class="col-12 col-lg-7"><h4 class="h6 fw-bold">Saved Health Analyses</h4><div class="table-responsive" style="max-height:300px;overflow:auto;"><table class="table table-clean table-sm"><thead><tr><th>Reading</th><th>Patient</th><th>Recorded</th><th>Status</th><th>Vitals</th><th>Analysis</th></tr></thead><tbody>' +
              (readings.length ? readings.map((reading) =>
                '<tr><td><code>' + UI.escapeHtml(reading.id) + '</code></td><td>' + UI.escapeHtml(reading.patientId + ' — ' + reading.patientName) + '</td><td>' + UI.escapeHtml(reading.timestamp) + '</td><td>' + UI.statusPill(reading.status) + '</td><td>HR ' + UI.escapeHtml(reading.heartRate) + ', SpO2 ' + UI.escapeHtml(reading.spo2) + '%, BP ' + UI.escapeHtml(reading.systolicBP + '/' + reading.diastolicBP) + '</td><td>' + UI.escapeHtml(reading.anomalies.join('; ') || 'No threshold deviations') + '</td></tr>'
              ).join('') : '<tr><td colspan="6" class="text-center text-muted">No saved readings match these filters.</td></tr>') +
            '</tbody></table></div></div></div></div></div>'
        : '') +
      (showSecurity
        ? '<div class="ui-card mb-4"><div class="ui-card-header"><h3 class="ui-card-title">Security Monitoring Report</h3><span class="badge bg-dark">' + securityEvents.length + ' saved events</span></div>' +
          '<div class="ui-card-body"><div class="row g-3 mb-4">' +
            this.statBox('Security Events', securityEvents.length, 'tone-primary') +
            this.statBox('Suspicious Activities', securityEvents.filter((event) => event.activityStatus === 'Suspicious').length, 'tone-danger') +
            this.statBox('Failed Events', securityEvents.filter((event) => event.failedAttempts > 0).length, 'tone-warning') +
            this.statBox('Security Alerts', securityAlerts.length, 'tone-info') +
          '</div><div class="row g-3"><div class="col-12 col-lg-5"><div class="chart-box-sm"><canvas id="chart-rep-security"></canvas></div></div>' +
            '<div class="col-12 col-lg-7"><div class="table-responsive" style="max-height:300px;overflow:auto;"><table class="table table-clean table-sm"><thead><tr><th>Event</th><th>Actor</th><th>Timestamp</th><th>Type</th><th>Risk</th><th>Review</th></tr></thead><tbody>' +
              (securityEvents.length ? securityEvents.map((event) =>
                '<tr><td><code>' + UI.escapeHtml(event.id) + '</code></td><td>' + UI.escapeHtml(event.userId) + '</td><td>' + UI.escapeHtml(event.timestamp) + '</td><td>' + UI.escapeHtml(event.eventType) + '</td><td>' + UI.statusPill(event.riskLevel) + '</td><td>' + UI.escapeHtml(event.status) + '</td></tr>'
              ).join('') : '<tr><td colspan="6" class="text-center text-muted">No saved security events match these filters.</td></tr>') +
            '</tbody></table></div></div></div></div></div>'
        : '');

    const charts = window.App.Charts;
    const colors = charts.getThemeColors();
    if (showHealth) {
      charts.render('chart-rep-health', {
        type: 'bar',
        data: {
          labels: ['Normal', 'Warning', 'Critical'],
          datasets: [{ label: 'Saved Readings', data: statusCounts, backgroundColor: [colors.success, colors.warning, colors.danger], borderRadius: 8 }]
        },
        options: { plugins: { legend: { display: false } } }
      });
    }
    if (showSecurity) {
      const riskLevels = ['Low Risk', 'Medium Risk', 'High Risk', 'Critical Risk'];
      charts.render('chart-rep-security', {
        type: 'doughnut',
        data: {
          labels: riskLevels,
          datasets: [{
            data: riskLevels.map((risk) => securityEvents.filter((event) => event.riskLevel === risk).length),
            backgroundColor: [colors.success, colors.cyan, colors.warning, colors.danger],
            borderWidth: 0
          }]
        },
        options: { cutout: '60%' }
      });
    }

    const self = this;
    document.getElementById('rep-generate-btn').addEventListener('click', function () {
      self.startDate = document.getElementById('rep-start').value;
      self.endDate = document.getElementById('rep-end').value;
      self.reportType = document.getElementById('rep-type').value;
      const patientSelect = document.getElementById('rep-patient');
      self.patientCode = patientSelect ? patientSelect.value : '';
      window.App.Router.refreshCurrentPage();
    });
    document.getElementById('rep-export-csv-btn').addEventListener('click', function () {
      self.exportReport('csv');
    });
    document.getElementById('rep-export-xlsx-btn').addEventListener('click', function () {
      self.exportReport('xlsx');
    });
    document.getElementById('rep-print-btn').addEventListener('click', function () { window.print(); });
  },

  exportReport: async function (format) {
    const UI = window.App.UI;
    const params = new URLSearchParams({
      format: format,
      report_type: this.reportType
    });
    if (this.startDate) params.set('start_date', this.startDate);
    if (this.endDate) params.set('end_date', this.endDate);
    if (this.patientCode) params.set('patient_code', this.patientCode);
    try {
      const reauthenticated = await window.App.Auth.ensureRecentReauthentication();
      if (!reauthenticated) throw new Error('Fresh reauthentication is required before exporting records.');
      const response = await fetch(window.App.ApiClient.getBaseUrl() + '/reports/export/?' + params.toString(), {
        method: 'GET',
        credentials: 'include'
      });
      if (!response.ok) {
        const body = await response.json().catch(function () { return {}; });
        throw new Error(body.message || 'Report export failed.');
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error('The selected filters returned no export data.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'medshield_report.' + format;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      UI.showToast(format === 'csv' ? 'Database report CSV downloaded.' : 'Database report Excel workbook downloaded.', 'success');
    } catch (error) {
      UI.showToast(error.message || 'Report export failed.', 'error');
    }
  },

  statBox: function (label, value, tone) {
    return '<div class="col-6 col-md-3"><div class="p-3 rounded border h-100">' +
      '<div class="small text-muted mb-1">' + window.App.UI.escapeHtml(label) + '</div>' +
      '<div class="fs-5 fw-bold ' + tone + ' d-inline-block px-2 py-1 rounded">' + window.App.UI.escapeHtml(value) + '</div>' +
      '</div></div>';
  }
};
