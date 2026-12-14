/* ==========================================================================
   MedShield AI — Health Analysis Module (Page 5)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.HealthAnalysis = {
  lastResult: null,
  selectedPatientId: '',
  alertSearch: '',
  alertSeverity: 'all',
  alertStatus: 'all',

  render: function (container) {
    const state = window.App.Store.state;
    const UI = window.App.UI;

    const normalCount = state.healthReadings.filter(function (r) { return r.status === 'Normal'; }).length;
    const abnormalCount = state.healthReadings.filter(function (r) { return r.status !== 'Normal'; }).length;
    const pendingAlerts = state.alerts.filter(function (a) { return a.type === 'Health Alert' && a.status !== 'Resolved'; }).length;

    const selectedPatient = state.patients.find((patient) => patient.id === this.selectedPatientId) || state.patients[0] || null;
    this.selectedPatientId = selectedPatient ? selectedPatient.id : '';
    const patientOptions = state.patients.map((p) => {
      return '<option value="' + UI.escapeHtml(p.id) + '"' +
        (p.id === this.selectedPatientId ? ' selected' : '') + '>' +
        UI.escapeHtml(p.id + ' — ' + p.name) + '</option>';
    }).join('');
    const activeAnalysis = this.getAnalysisForPatient(this.selectedPatientId);

    container.innerHTML =
      '<div class="alert alert-info mb-4">' +
        '<i class="fa-solid fa-brain me-2"></i>' +
        '<strong>Clinical screening:</strong> Readings are checked against the project-configured thresholds in <code>clinicalThresholds.js</code>. This rule-based screening is decision support, not a diagnosis.' +
      '</div>' +

      // Health Analysis Overview (4 Cards)
      '<div class="row g-3 mb-4">' +
        this.kpiCol('Total Patients Monitored', state.patients.length, 'Active telemetry profiles', 'fa-solid fa-users', 'tone-primary', 'Active') +
        this.kpiCol('Normal Readings', normalCount, 'Within reference thresholds', 'fa-solid fa-circle-check', 'tone-success', 'Normal') +
        this.kpiCol('Abnormal Readings', abnormalCount, 'Flagged Warning or Critical', 'fa-solid fa-heart-circle-exclamation', 'tone-warning', 'Flagged') +
        this.kpiCol('Pending Health Alerts', pendingAlerts, 'Open or acknowledged clinical alerts', 'fa-solid fa-bell', 'tone-danger', pendingAlerts > 0 ? 'Pending' : 'Clear') +
      '</div>' +

      // Form + Analysis Result Row
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-xl-6">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title"><i class="fa-solid fa-file-medical text-primary me-2"></i>Add Patient Health Readings</h3>' +
              '' +
            '</div>' +
            '<div class="ui-card-body">' +
              '<form id="health-reading-form" novalidate>' +
                '<div class="row g-3">' +
                  '<div class="col-sm-6">' +
                    '<label class="form-label small fw-semibold" for="hr-patient-select">Select Patient ID</label>' +
                    '<select class="form-select form-select-sm" id="hr-patient-select">' +
                      '<option value="">Select a saved patient</option>' +
                      patientOptions +
                    '</select>' +
                  '</div>' +
                  '<div class="col-sm-6">' +
                    '<label class="form-label small fw-semibold" for="hr-patient-id">Patient ID *</label>' +
                    '<input type="text" class="form-control form-control-sm" id="hr-patient-id" placeholder="Select a saved patient" readonly required />' +
                  '</div>' +
                  '<div class="col-sm-6">' +
                    '<label class="form-label small fw-semibold" for="hr-patient-name">Patient Name / Sample ID *</label>' +
                    '<input type="text" class="form-control form-control-sm" id="hr-patient-name" placeholder="Select a saved patient" readonly required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-3">' +
                    '<label class="form-label small fw-semibold" for="hr-age">Age *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-age" min="1" max="120" required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-3">' +
                    '<label class="form-label small fw-semibold" for="hr-gender">Gender *</label>' +
                    '<select class="form-select form-select-sm" id="hr-gender" required>' +
                      '<option value="Male">Male</option>' +
                      '<option value="Female">Female</option>' +
                      '<option value="Other">Other</option>' +
                    '</select>' +
                  '</div>' +

                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-bpm">Heart Rate (BPM) *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-bpm" min="20" max="240" placeholder="60-100" required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-temp">Body Temp (°C) *</label>' +
                    '<input type="number" step="0.1" class="form-control form-control-sm" id="hr-temp" min="32" max="43" placeholder="36.1-37.5" required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-spo2">SpO2 (%) *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-spo2" min="50" max="100" placeholder="95-100" required />' +
                  '</div>' +

                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-sys">Systolic BP *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-sys" min="50" max="260" placeholder="90-130" required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-dia">Diastolic BP *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-dia" min="30" max="160" placeholder="60-85" required />' +
                  '</div>' +
                  '<div class="col-6 col-sm-4">' +
                    '<label class="form-label small fw-semibold" for="hr-resp">Resp. Rate (/min) *</label>' +
                    '<input type="number" class="form-control form-control-sm" id="hr-resp" min="5" max="60" placeholder="12-20" required />' +
                  '</div>' +
                '</div>' +
                '<div id="hr-form-error" class="alert alert-danger py-2 small mt-3 d-none"></div>' +
                '<div class="d-flex gap-2 mt-4">' +
                  '<button type="submit" class="btn btn-medical flex-grow-1 fw-semibold"><i class="fa-solid fa-stethoscope me-2"></i>Submit &amp; Analyze Reading</button>' +
                  '<button type="reset" class="btn btn-outline-secondary" id="hr-reset-btn">Reset</button>' +
                '</div>' +
              '</form>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // Patient Reading Analysis Panel
        '<div class="col-12 col-xl-6">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title"><i class="fa-solid fa-magnifying-glass-chart text-primary me-2"></i>Patient Reading Analysis</h3>' +
              '<span id="ha-analysis-status">' + (activeAnalysis ? UI.statusPill(activeAnalysis.analysis.status) : '') + '</span>' +
            '</div>' +
            '<div class="ui-card-body" id="health-analysis-result-box">' +
              this.renderAnalysisResult(activeAnalysis) +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // 5 Health Analysis Charts
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Heart Rate Trends (BPM)</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-ha-hr"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Blood Oxygen (SpO2) Trends (%)</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-ha-spo2"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-4">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Temperature Trends (°C)</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-ha-temp"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-5">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Blood Pressure Trends (mmHg)</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-ha-bp"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-3">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Health Alert Distribution</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-ha-dist"></canvas></div></div></div>' +
        '</div>' +
      '</div>' +

      // Health Alerts Table
      '<div class="ui-card">' +
        '<div class="ui-card-header">' +
          '<h3 class="ui-card-title"><i class="fa-solid fa-bell text-danger me-2"></i>Health Alerts</h3>' +
          '<div class="d-flex flex-wrap gap-2">' +
            '<input type="search" id="ha-alert-search" class="form-control form-control-sm" style="width:210px;" placeholder="Search patient ID or param..." value="' + UI.escapeHtml(this.alertSearch) + '" />' +
            '<select id="ha-alert-severity" class="form-select form-select-sm" style="width:140px;">' +
              '<option value="all">All Severities</option>' +
              '<option value="Critical" ' + (this.alertSeverity === 'Critical' ? 'selected' : '') + '>Critical</option>' +
              '<option value="Warning" ' + (this.alertSeverity === 'Warning' ? 'selected' : '') + '>Warning</option>' +
            '</select>' +
            '<select id="ha-alert-status" class="form-select form-select-sm" style="width:150px;">' +
              '<option value="all">All Statuses</option>' +
              '<option value="Open" ' + (this.alertStatus === 'Open' ? 'selected' : '') + '>Open</option>' +
              '<option value="Acknowledged" ' + (this.alertStatus === 'Acknowledged' ? 'selected' : '') + '>Acknowledged</option>' +
              '<option value="Resolved" ' + (this.alertStatus === 'Resolved' ? 'selected' : '') + '>Resolved</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div id="ha-alerts-table-wrap"></div>' +
      '</div>';

    this.renderCharts();
    this.renderHealthAlertsTable();
    this.bindEvents(container);
  },

  kpiCol: function (label, value, desc, icon, tone, status) {
    return '<div class="col-12 col-sm-6 col-lg-3">' +
      '<div class="kpi-card">' +
        '<div class="d-flex justify-content-between align-items-start mb-2">' +
          '<span class="kpi-icon-box ' + tone + '"><i class="' + icon + '"></i></span>' +
          window.App.UI.statusPill(status) +
        '</div>' +
        '<div>' +
          '<div class="kpi-value">' + window.App.UI.escapeHtml(value) + '</div>' +
          '<div class="kpi-label">' + window.App.UI.escapeHtml(label) + '</div>' +
          '<div class="kpi-desc">' + window.App.UI.escapeHtml(desc) + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  },

  getAnalysisForPatient: function (patientId) {
    if (!patientId) return null;
    if (this.lastResult && String(this.lastResult.reading.patientId) === String(patientId)) {
      return this.lastResult;
    }
    const latest = window.App.HealthEngine.getLatestReadingForPatient(
      window.App.Store.state.healthReadings,
      patientId
    );
    if (!latest) return null;
    return {
      reading: latest,
      analysis: window.App.HealthEngine.evaluateReading(latest),
      isInitialPreview: true
    };
  },

  renderSelectedPatientAnalysis: function (patientId) {
    const payload = this.getAnalysisForPatient(patientId);
    const resultBox = document.getElementById('health-analysis-result-box');
    const statusBox = document.getElementById('ha-analysis-status');
    if (resultBox) resultBox.innerHTML = this.renderAnalysisResult(payload);
    if (statusBox) statusBox.innerHTML = payload
      ? window.App.UI.statusPill(payload.analysis.status)
      : '';
  },

  renderAnalysisResult: function (payload) {
    const UI = window.App.UI;
    if (!payload) {
      return '<div class="empty-state"><i class="fa-solid fa-heart-pulse"></i><div>No readings are recorded for the selected patient. Submit a reading or select another patient.</div></div>';
    }
    const r = payload.reading;
    const a = payload.analysis;

    const checksHtml = a.checks.map(function (c) {
      return '<div class="col-6 col-md-4">' +
        '<div class="p-2 rounded border h-100">' +
          '<div class="d-flex justify-content-between align-items-center mb-1">' +
            '<span class="text-muted" style="font-size:0.74rem;">' + UI.escapeHtml(c.label) + '</span>' +
            UI.statusPill(c.level) +
          '</div>' +
          '<div class="fw-bold">' + UI.escapeHtml(c.value === null ? 'Not available' : c.value + ' ' + c.unit) + '</div>' +
          '<div class="text-muted" style="font-size:0.71rem;">' + UI.escapeHtml(c.note) + '</div>' +
          '<div class="text-muted" style="font-size:0.71rem;">Screening interval: ' + UI.escapeHtml(c.normalRange) + '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    const findings = Array.isArray(a.findings) ? a.findings : [];
    const incompleteReadings = Array.isArray(a.incompleteReadings) ? a.incompleteReadings : [];
    const anomaliesBox = findings.length
      ? '<ul class="mb-0 ps-3 small">' + findings.map(function (finding) {
          return '<li class="mb-2"><strong>' + UI.escapeHtml(finding.label + ': ' + finding.value + ' ' + finding.unit) + '</strong> ' +
            UI.statusPill(finding.level) +
            '<div><span class="fw-semibold">Why flagged:</span> ' + UI.escapeHtml(finding.reason) + '</div>' +
            '<div><span class="fw-semibold">Action:</span> ' + UI.escapeHtml(finding.recommendation) + '</div></li>';
        }).join('') + '</ul>'
      : incompleteReadings.length
        ? '<div class="small text-warning fw-semibold mb-2">Some readings are missing or invalid and are not considered normal.</div>' +
          '<ul class="mb-0 ps-3 small">' + incompleteReadings.map(function (item) {
            return '<li>' + UI.escapeHtml(item.label + ': ' + item.reason) + '</li>';
          }).join('') + '</ul>'
        : '<div class="small text-success fw-semibold"><i class="fa-solid fa-check me-1"></i>No significant abnormalities detected in the recorded readings.</div>';

    const mlProbHtml = a.mlPrediction && a.mlPrediction.probabilities
      ? '<div class="p-3 rounded border mb-3">' +
          '<div class="d-flex justify-content-between align-items-center mb-2">' +
            '<span class="small fw-bold"><i class="fa-solid fa-brain text-primary me-1"></i>ML Model Prediction: ' + UI.escapeHtml(a.mlPrediction.predictedStatus) + '</span>' +
            '<span class="badge bg-primary-subtle text-primary-emphasis">' + UI.escapeHtml(a.mlPrediction.confidence) + '% Confidence</span>' +
          '</div>' +
          '<div class="d-flex flex-wrap gap-2 small">' +
            '<span class="badge bg-success-subtle text-success-emphasis">Normal: ' + a.mlPrediction.probabilities.Normal + '%</span>' +
            '<span class="badge bg-warning-subtle text-warning-emphasis">Warning: ' + a.mlPrediction.probabilities.Warning + '%</span>' +
            '<span class="badge bg-danger-subtle text-danger-emphasis">Critical: ' + a.mlPrediction.probabilities.Critical + '%</span>' +
          '</div>' +
        '</div>'
      : '';

    return (
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-2 border-bottom">' +
        '<div>' +
          '<span class="badge bg-secondary-subtle text-secondary-emphasis me-2">' + (payload.isInitialPreview ? 'Latest Reading for Selected Patient' : 'New Submission Analyzed') + '</span>' +
          '<strong>' + UI.escapeHtml(r.patientId + ' — ' + r.patientName) + '</strong>' +
        '</div>' +
        '<span class="text-muted small"><span class="fw-semibold">Reading timestamp:</span> ' +
          UI.escapeHtml(r.timestamp || 'Unavailable') + '</span>' +
      '</div>' +
      '<div class="row g-2 mb-3">' + checksHtml + '</div>' +
      mlProbHtml +
      '<div class="p-3 rounded bg-light border mb-3">' +
        '<div class="d-flex justify-content-between align-items-center mb-1">' +
          '<span class="small fw-bold">Risk Category: ' + UI.escapeHtml(a.riskCategory) + '</span>' +
          UI.statusPill(a.status) +
        '</div>' +
        '<div class="small text-muted mb-1">Detected Unusual Values:</div>' +
        anomaliesBox +
      '</div>' +
      '<div class="p-3 rounded border border-primary-subtle">' +
        '<div class="small fw-bold text-primary mb-1"><i class="fa-solid fa-user-doctor me-1"></i>Recommended Next Action for Medical Review</div>' +
        '<div class="small mb-1">' + UI.escapeHtml(a.recommendation) + '</div>' +
        '<div class="text-muted" style="font-size:0.74rem;"><i class="fa-solid fa-circle-info me-1"></i>' + UI.escapeHtml(a.disclaimer) + '</div>' +
      '</div>'
    );
  },

  renderHealthAlertsTable: function () {
    const wrap = document.getElementById('ha-alerts-table-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    const q = this.alertSearch.toLowerCase();
    const sev = this.alertSeverity;
    const st = this.alertStatus;

    const list = window.App.Store.state.alerts.filter(function (a) {
      if (a.type !== 'Health Alert') return false;
      if (sev !== 'all' && a.severity !== sev) return false;
      if (st !== 'all' && a.status !== st) return false;
      if (q && !(a.source.toLowerCase().includes(q) || a.sourceLabel.toLowerCase().includes(q) || a.parameter.toLowerCase().includes(q))) return false;
      return true;
    });

    if (!list.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-circle-check"></i><div>No health alerts match your filters.</div></div>';
      return;
    }

    const rows = list.map(function (a) {
      return '<tr>' +
        '<td><a href="#patient-details?id=' + encodeURIComponent(a.source) + '" class="fw-semibold">' + UI.escapeHtml(a.source) + '</a><div class="small text-muted">' + UI.escapeHtml(a.sourceLabel) + '</div></td>' +
        '<td>' + UI.escapeHtml(a.parameter) + '</td>' +
        '<td><code>' + UI.escapeHtml(a.recordedValue) + '</code></td>' +
        '<td>' + UI.statusPill(a.severity) + '</td>' +
        '<td class="text-muted text-nowrap">' + UI.escapeHtml(a.timestamp) + '</td>' +
        '<td>' + UI.statusPill(a.status) + '</td>' +
        '<td><button type="button" class="btn btn-sm btn-outline-primary ha-view-alert-btn" data-id="' + UI.escapeHtml(a.id) + '">View Details</button></td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>Patient ID</th><th>Abnormal Parameter</th><th>Recorded Value</th><th>Severity</th><th>Date &amp; Time</th><th>Status</th><th>Action</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';

    wrap.querySelectorAll('.ha-view-alert-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        UI.openAlertDetailModal(btn.getAttribute('data-id'), function () {
          window.App.Router.refreshCurrentPage();
        });
      });
    });
  },

  renderCharts: function () {
    const readings = window.App.Store.state.healthReadings.slice(0, 12).reverse();
    const Charts = window.App.Charts;
    const p = Charts.getThemeColors();
    const labels = readings.map(function (r) { return r.patientId + ' (' + r.id + ')'; });

    Charts.render('chart-ha-hr', {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{ label: 'Heart Rate (BPM)', data: readings.map(function (r) { return r.heartRate; }), borderColor: p.danger, backgroundColor: 'rgba(220,38,38,0.1)', tension: 0.3, fill: true }]
      }
    });

    Charts.render('chart-ha-spo2', {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{ label: 'SpO2 (%)', data: readings.map(function (r) { return r.spo2; }), borderColor: p.medicalBlue, backgroundColor: 'rgba(40,120,199,0.12)', tension: 0.3, fill: true }]
      }
    });

    Charts.render('chart-ha-temp', {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{ label: 'Temp (°C)', data: readings.map(function (r) { return r.temperature; }), borderColor: p.warning, backgroundColor: 'rgba(234,88,12,0.12)', tension: 0.3, fill: true }]
      }
    });

    Charts.render('chart-ha-bp', {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          { label: 'Systolic (mmHg)', data: readings.map(function (r) { return r.systolicBP; }), borderColor: p.navy, tension: 0.3 },
          { label: 'Diastolic (mmHg)', data: readings.map(function (r) { return r.diastolicBP; }), borderColor: p.cyan, tension: 0.3 }
        ]
      }
    });

    const healthAlerts = window.App.Store.state.alerts.filter(function (a) { return a.type === 'Health Alert'; });
    const crit = healthAlerts.filter(function (a) { return a.severity === 'Critical'; }).length;
    const warn = healthAlerts.filter(function (a) { return a.severity === 'Warning'; }).length;
    const norm = window.App.Store.state.healthReadings.filter(function (r) { return r.status === 'Normal'; }).length;

    Charts.render('chart-ha-dist', {
      type: 'doughnut',
      data: {
        labels: ['Normal Readings', 'Warning Alerts', 'Critical Alerts'],
        datasets: [{ data: [norm, warn, crit], backgroundColor: [p.success, p.warning, p.danger], borderWidth: 0 }]
      },
      options: { cutout: '62%' }
    });
  },

  bindEvents: function () {
    const self = this;
    const selectEl = document.getElementById('hr-patient-select');
    const idEl = document.getElementById('hr-patient-id');
    const nameEl = document.getElementById('hr-patient-name');
    const ageEl = document.getElementById('hr-age');
    const genderEl = document.getElementById('hr-gender');

    selectEl.addEventListener('change', function () {
      const val = selectEl.value;
      self.selectedPatientId = val;
      const p = window.App.Store.getPatientById(val);
      if (p) {
        idEl.value = p.id;
        nameEl.value = p.name;
        ageEl.value = p.age;
        genderEl.value = p.gender;
      } else {
        idEl.value = '';
        nameEl.value = '';
        ageEl.value = '';
      }
      self.renderSelectedPatientAnalysis(val);
    });

    selectEl.value = this.selectedPatientId;
    selectEl.dispatchEvent(new Event('change'));

    document.getElementById('health-reading-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const errEl = document.getElementById('hr-form-error');
      const payload = {
        patientId: idEl.value.trim(),
        patientName: nameEl.value.trim(),
        age: Number(ageEl.value),
        gender: genderEl.value,
        heartRate: Number(document.getElementById('hr-bpm').value),
        temperature: Number(document.getElementById('hr-temp').value),
        spo2: Number(document.getElementById('hr-spo2').value),
        systolicBP: Number(document.getElementById('hr-sys').value),
        diastolicBP: Number(document.getElementById('hr-dia').value),
        respiratoryRate: Number(document.getElementById('hr-resp').value)
      };

      if (!payload.patientId || !payload.patientName) {
        errEl.textContent = 'Patient ID and Patient Name are required.';
        errEl.classList.remove('d-none');
        return;
      }
      if (!payload.age || payload.age < 1 || payload.age > 120) {
        errEl.textContent = 'Enter a valid age between 1 and 120.';
        errEl.classList.remove('d-none');
        return;
      }
      if ([payload.heartRate, payload.temperature, payload.spo2, payload.systolicBP, payload.diastolicBP, payload.respiratoryRate].some(function (n) { return Number.isNaN(n) || n <= 0; })) {
        errEl.textContent = 'All physiological vital sign fields must contain valid positive numbers.';
        errEl.classList.remove('d-none');
        return;
      }
      if (payload.spo2 > 100 || payload.spo2 < 40) {
        errEl.textContent = 'SpO2 must be between 40% and 100%.';
        errEl.classList.remove('d-none');
        return;
      }
      if (payload.diastolicBP >= payload.systolicBP) {
        errEl.textContent = 'Systolic BP must be greater than Diastolic BP.';
        errEl.classList.remove('d-none');
        return;
      }

      errEl.classList.add('d-none');
      self.selectedPatientId = payload.patientId;
      try {
        self.lastResult = await window.App.Store.addHealthReading(payload);
      } catch (error) {
        errEl.textContent = error.message || 'Unable to save and analyze this reading.';
        errEl.classList.remove('d-none');
        return;
      }
      window.App.UI.showToast(
        'Reading logged for ' + payload.patientId + ' — Status: ' + self.lastResult.analysis.status,
        self.lastResult.analysis.status === 'Normal' ? 'success' : (self.lastResult.analysis.status === 'Warning' ? 'warning' : 'danger')
      );
      window.App.Router.refreshCurrentPage();
    });

    document.getElementById('ha-alert-search').addEventListener('input', function (e) {
      self.alertSearch = e.target.value;
      self.renderHealthAlertsTable();
    });
    document.getElementById('ha-alert-severity').addEventListener('change', function (e) {
      self.alertSeverity = e.target.value;
      self.renderHealthAlertsTable();
    });
    document.getElementById('ha-alert-status').addEventListener('change', function (e) {
      self.alertStatus = e.target.value;
      self.renderHealthAlertsTable();
    });
  }
};
