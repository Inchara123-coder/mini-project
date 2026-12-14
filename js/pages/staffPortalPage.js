/* ==========================================================================
   MedShield AI — Shared-record Healthcare Staff Portal
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.StaffPortal = {
  search: '',
  statusFilter: 'all',

  render: function (container) {
    const user = window.App.Auth.getCurrentUser();
    const UI = window.App.UI;
    if (!user || user.role !== 'Healthcare Staff') {
      container.innerHTML = '<div class="alert alert-danger">Healthcare Staff authorization is required.</div>';
      return;
    }

    const patients = window.App.Store.state.patients || [];
    const readings = window.App.Store.state.healthReadings || [];
    const alerts = (window.App.Store.state.alerts || []).filter(function (alert) {
      return alert.type === 'Health Alert';
    });
    const openAlerts = alerts.filter(function (alert) { return alert.status !== 'Resolved'; });
    const recentReadings = readings.slice(0, 6);

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">' +
        '<div>' +
          '<h2 class="h4 fw-bold mb-1">Welcome, ' + UI.escapeHtml(user.fullName) + '</h2>' +
          '<p class="text-muted small mb-0">Shared patient records and clinical submissions, synchronized with the hospital record.</p>' +
        '</div>' +
        '<div class="d-flex flex-wrap gap-2">' +
          '<button type="button" class="btn btn-medical" id="staff-add-patient"><i class="fa-solid fa-user-plus me-2"></i>Add New Patient Record</button>' +
          '<button type="button" class="btn btn-outline-primary" id="staff-add-reading"><i class="fa-solid fa-heart-pulse me-2"></i>Record Patient Monitoring</button>' +
        '</div>' +
      '</div>' +

      '<div class="ui-card mb-4">' +
        '<div class="ui-card-body d-flex flex-wrap align-items-center gap-3">' +
          '<span class="avatar-circle" style="width:54px;height:54px;font-size:1.1rem;">' + UI.getInitials(user.fullName) + '</span>' +
          '<div class="flex-grow-1">' +
            '<div class="fw-bold">' + UI.escapeHtml(user.fullName) + '</div>' +
            '<div class="small text-muted">' + UI.escapeHtml(user.email) + '</div>' +
          '</div>' +
          '<div class="small"><span class="text-muted">Staff ID</span><div><code>' + UI.escapeHtml(user.userId) + '</code></div></div>' +
          '<div class="small"><span class="text-muted">Department</span><div class="fw-semibold">' + UI.escapeHtml(user.department || 'Hospital Operations') + '</div></div>' +
          '<div class="small"><span class="text-muted">Account</span><div>' + UI.statusPill(user.status || 'Active') + '</div></div>' +
          '<button type="button" class="btn btn-sm btn-outline-secondary" id="staff-security-settings"><i class="fa-solid fa-shield-halved me-1"></i>Account Security</button>' +
        '</div>' +
      '</div>' +

      '<div class="row g-3 mb-4">' +
        this.kpiCard('Shared Patient Records', patients.length, 'Active hospital patient records', 'fa-solid fa-hospital-user', 'tone-primary') +
        this.kpiCard('Saved Monitoring Records', readings.length, 'Persisted patient readings', 'fa-solid fa-heart-pulse', 'tone-secondary') +
        this.kpiCard('Open Health Alerts', openAlerts.length, 'Clinical alerts requiring review', 'fa-solid fa-triangle-exclamation', 'tone-warning') +
      '</div>' +

      '<div class="ui-card mb-4">' +
        '<div class="ui-card-header">' +
          '<div><h3 class="ui-card-title mb-1">Shared Patient Records</h3><div class="small text-muted">All active patient records are shared with authorized Doctors and Healthcare Staff.</div></div>' +
          '<div class="d-flex flex-wrap gap-2">' +
            '<input type="search" class="form-control form-control-sm" id="staff-patient-search" style="width:230px" placeholder="Search ID, name, or ward" value="' + UI.escapeHtml(this.search) + '" />' +
            '<select class="form-select form-select-sm" id="staff-status-filter" style="width:160px">' +
              '<option value="all">All Health Statuses</option>' +
              ['Normal', 'Warning', 'Critical'].map((status) =>
                '<option value="' + status + '" ' + (this.statusFilter === status ? 'selected' : '') + '>' + status + '</option>'
              ).join('') +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="table-responsive" id="staff-patient-table"></div>' +
      '</div>' +

      '<div class="row g-3">' +
        '<div class="col-12 col-xl-7">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title mb-0">Recent Patient Monitoring Submissions</h3><button type="button" class="btn btn-sm btn-link" id="staff-view-analysis">Health Analysis</button></div>' +
            '<div class="table-responsive" id="staff-reading-table"></div>' +
          '</div>' +
        '</div>' +
        '<div class="col-12 col-xl-5">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title mb-0">Health Alerts &amp; Notifications</h3><button type="button" class="btn btn-sm btn-link" id="staff-view-alerts">View all</button></div>' +
            '<div class="ui-card-body" id="staff-alert-list"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    this.renderPatients(patients);
    this.renderReadings(recentReadings);
    this.renderAlerts(alerts.slice(0, 5));
    this.bindEvents(container);
  },

  kpiCard: function (label, value, description, icon, tone) {
    const UI = window.App.UI;
    return '<div class="col-12 col-md-4"><div class="kpi-card h-100">' +
      '<span class="kpi-icon-box ' + tone + ' mb-3"><i class="fa-solid ' + icon + '"></i></span>' +
      '<div class="kpi-value">' + UI.escapeHtml(value) + '</div>' +
      '<div class="kpi-label">' + UI.escapeHtml(label) + '</div>' +
      '<div class="kpi-desc">' + UI.escapeHtml(description) + '</div>' +
      '</div></div>';
  },

  renderPatients: function (patients) {
    const wrap = document.getElementById('staff-patient-table');
    if (!wrap) return;
    const UI = window.App.UI;
    const query = this.search.trim().toLowerCase();
    const filtered = patients.filter((patient) => {
      const matchesStatus = this.statusFilter === 'all' || patient.status === this.statusFilter;
      const matchesQuery = !query ||
        [patient.id, patient.name, patient.ward].some((value) => String(value || '').toLowerCase().includes(query));
      return matchesStatus && matchesQuery;
    });
    if (!filtered.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-hospital-user"></i><div>No patient records match these filters.</div></div>';
      return;
    }

    wrap.innerHTML =
      '<table class="table table-clean table-hover align-middle mb-0">' +
        '<thead><tr><th>Patient ID</th><th>Patient</th><th>Health Status</th><th>Last Monitored</th><th>Actions</th></tr></thead>' +
        '<tbody>' + filtered.map((patient) =>
          '<tr>' +
            '<td><code>' + UI.escapeHtml(patient.id) + '</code></td>' +
            '<td><div class="fw-semibold">' + UI.escapeHtml(patient.name) + '</div><div class="small text-muted">' + UI.escapeHtml(patient.ward || 'Ward not specified') + '</div></td>' +
            '<td>' + UI.statusPill(patient.status) + '</td>' +
            '<td class="small text-nowrap">' + UI.escapeHtml(patient.lastMonitored || 'No monitoring yet') + '</td>' +
            '<td><div class="btn-group btn-group-sm">' +
              '<button type="button" class="btn btn-outline-primary staff-view-patient" data-id="' + UI.escapeHtml(patient.id) + '" title="Medical history"><i class="fa-solid fa-file-medical"></i></button>' +
              '<button type="button" class="btn btn-outline-secondary staff-edit-patient" data-id="' + UI.escapeHtml(patient.id) + '" title="Update patient information"><i class="fa-solid fa-pen"></i></button>' +
            '</div></td>' +
          '</tr>'
        ).join('') + '</tbody>' +
      '</table>';

    wrap.querySelectorAll('.staff-view-patient').forEach((button) => {
      button.addEventListener('click', () => window.App.Router.navigate('patient-details', { id: button.dataset.id }));
    });
    wrap.querySelectorAll('.staff-edit-patient').forEach((button) => {
      button.addEventListener('click', () => {
        const patient = window.App.Store.getPatientById(button.dataset.id);
        if (patient) window.App.Pages.Patients.openPatientFormModal(patient);
      });
    });
  },

  renderReadings: function (readings) {
    const wrap = document.getElementById('staff-reading-table');
    if (!wrap) return;
    const UI = window.App.UI;
    if (!readings.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-heart-pulse"></i><div>No monitoring submissions yet.</div></div>';
      return;
    }
    wrap.innerHTML =
      '<table class="table table-clean table-sm align-middle mb-0">' +
        '<thead><tr><th>Submission</th><th>Patient</th><th>Recorded</th><th>Status</th></tr></thead>' +
        '<tbody>' + readings.map((reading) =>
          '<tr><td><code>' + UI.escapeHtml(reading.id) + '</code></td>' +
            '<td>' + UI.escapeHtml(reading.patientId + ' — ' + reading.patientName) + '</td>' +
            '<td class="small text-nowrap">' + UI.escapeHtml(reading.timestamp) + '</td>' +
            '<td>' + UI.statusPill(reading.status) + '</td></tr>'
        ).join('') + '</tbody>' +
      '</table>';
  },

  renderAlerts: function (alerts) {
    const wrap = document.getElementById('staff-alert-list');
    if (!wrap) return;
    const UI = window.App.UI;
    if (!alerts.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-bell-slash"></i><div>No health alerts for shared patient records.</div></div>';
      return;
    }
    wrap.innerHTML = alerts.map((alert) =>
      '<button type="button" class="staff-alert-detail w-100 text-start p-3 rounded border mb-2 bg-body-tertiary" data-id="' + UI.escapeHtml(alert.id) + '">' +
        '<div class="d-flex justify-content-between gap-2 mb-1"><span class="fw-semibold small">' + UI.escapeHtml(alert.sourceLabel || alert.source) + '</span>' +
          '<span>' + UI.statusPill(alert.severity) + '</span></div>' +
        '<div class="small">' + UI.escapeHtml(alert.parameter) + ' · ' + UI.escapeHtml(alert.status) + '</div>' +
        '<div class="small text-muted text-truncate">' + UI.escapeHtml(alert.description) + '</div>' +
      '</button>'
    ).join('');
    wrap.querySelectorAll('.staff-alert-detail').forEach((button) => {
      button.addEventListener('click', () => UI.openAlertDetailModal(button.dataset.id, () => window.App.Router.refreshCurrentPage()));
    });
  },

  bindEvents: function (container) {
    const search = document.getElementById('staff-patient-search');
    const status = document.getElementById('staff-status-filter');
    search.addEventListener('input', () => {
      this.search = search.value;
      this.renderPatients(window.App.Store.state.patients || []);
    });
    status.addEventListener('change', () => {
      this.statusFilter = status.value;
      this.renderPatients(window.App.Store.state.patients || []);
    });
    container.querySelector('#staff-add-patient').addEventListener('click', () => window.App.Pages.Patients.openPatientFormModal(null));
    container.querySelector('#staff-add-reading').addEventListener('click', () => window.App.Router.navigate('health-analysis'));
    container.querySelector('#staff-view-analysis').addEventListener('click', () => window.App.Router.navigate('health-analysis'));
    container.querySelector('#staff-view-alerts').addEventListener('click', () => window.App.Router.navigate('alerts'));
    container.querySelector('#staff-security-settings').addEventListener('click', () => window.App.Router.navigate('settings'));
  }
};
