/* ==========================================================================
   MedShield AI — Overview Dashboard Page (Page 4)
   6 KPI Summary Cards, 5 Chart.js Charts, Recent Activities, Filterable Alerts
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Dashboard = {
  alertFilter: 'all',

  render: function (container) {
    const state = window.App.Store.state;
    const metrics = window.App.Store.getSummaryMetrics();
    const UI = window.App.UI;
    const canClinical = window.App.Auth.canAccessRoute('patients');
    const canSecurity = window.App.Auth.canAccessRoute('security-logs');

    const riskTone = metrics.overallRiskLevel === 'High'
      ? 'tone-danger'
      : (metrics.overallRiskLevel === 'Moderate' ? 'tone-warning' : 'tone-success');

    const kpiCards = [];
    if (canClinical) {
      kpiCards.push(
        { label: 'Total Registered Patients', value: metrics.totalPatients, desc: 'Active hospital telemetry profiles', icon: 'fa-solid fa-hospital-user', tone: 'tone-primary', status: 'Monitored' },
        { label: 'Total Health Readings', value: metrics.totalReadings, desc: 'Vital signs records screened', icon: 'fa-solid fa-heart-pulse', tone: 'tone-secondary', status: 'Live Sync' },
        { label: 'Health Alerts', value: metrics.activeHealthAlerts, desc: 'Open / acknowledged clinical flags', icon: 'fa-solid fa-triangle-exclamation', tone: 'tone-warning', status: metrics.activeHealthAlerts > 0 ? 'Attention' : 'Clear' }
      );
    }
    if (canSecurity) {
      kpiCards.push(
        { label: 'Security Alerts', value: metrics.activeSecurityAlerts, desc: 'Unresolved cyber risk alerts', icon: 'fa-solid fa-shield-virus', tone: 'tone-danger', status: metrics.activeSecurityAlerts > 0 ? 'Active' : 'Clear' },
        { label: 'Suspicious Activities', value: metrics.suspiciousActivities, desc: 'Flagged authentication & API events', icon: 'fa-solid fa-user-secret', tone: 'tone-warning', status: 'Tracked' },
        { label: 'Overall Security Risk Level', value: metrics.overallRiskLevel, desc: 'Aggregated SOC risk posture', icon: 'fa-solid fa-gauge-high', tone: riskTone, status: metrics.overallRiskLevel + ' Risk' }
      );
    }

    let kpiHtml = '';
    kpiCards.forEach(function (c) {
      kpiHtml +=
        '<div class="col-12 col-sm-6 col-xl-4 col-xxl-2">' +
          '<div class="kpi-card">' +
            '<div class="d-flex justify-content-between align-items-start gap-2 mb-3">' +
              '<span class="kpi-icon-box ' + c.tone + '"><i class="' + c.icon + '"></i></span>' +
              UI.statusPill(c.status) +
            '</div>' +
            '<div>' +
              '<div class="kpi-value mb-1">' + UI.escapeHtml(c.value) + '</div>' +
              '<div class="kpi-label">' + UI.escapeHtml(c.label) + '</div>' +
              '<div class="kpi-desc mt-1">' + UI.escapeHtml(c.desc) + '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
    });

    // Recent Activities Rows
    const recentActivities = state.userActivities.slice(0, 8);
    let actRows = '';
    recentActivities.forEach(function (act) {
      actRows +=
        '<tr>' +
          '<td><code>' + UI.escapeHtml(act.id) + '</code></td>' +
          '<td class="fw-semibold">' + UI.escapeHtml(act.actor) + '</td>' +
          '<td>' + UI.escapeHtml(act.activityType) + '</td>' +
          '<td class="text-muted text-nowrap">' + UI.escapeHtml(act.timestamp) + '</td>' +
          '<td>' + UI.statusPill(act.status) + '</td>' +
          '<td>' +
            '<button type="button" class="btn btn-sm btn-outline-primary act-view-btn" data-page="' + UI.escapeHtml(act.targetPage) + '" data-id="' + UI.escapeHtml(act.targetId) + '">' +
              '<i class="fa-solid fa-arrow-up-right-from-square me-1"></i>View' +
            '</button>' +
          '</td>' +
        '</tr>';
    });

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">Healthcare Quality &amp; Cybersecurity Command Center</h2>' +
          '<p class="text-muted small mb-0">Unified overview of patient vital-sign screening and system cybersecurity posture.</p>' +
        '</div>' +
        '<div class="d-flex flex-wrap gap-2">' +
          (canClinical ? '<button type="button" class="btn btn-sm btn-medical" id="dash-add-reading"><i class="fa-solid fa-plus me-1"></i>Log Health Reading</button>' : '') +
          (canSecurity ? '<button type="button" class="btn btn-sm btn-outline-primary" id="dash-sec-analysis"><i class="fa-solid fa-shield-halved me-1"></i>Analyze Security CSV</button>' : '') +
        '</div>' +
      '</div>' +

      '<div class="row g-3 mb-4">' + kpiHtml + '</div>' +

      // Row 1 of Charts: 3 charts
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-5">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-heart-pulse text-primary me-2"></i>Patient Health Monitoring</h3><span class="badge bg-primary-subtle text-primary-emphasis">Recent Readings</span></div>' +
            '<div class="ui-card-body"><div class="chart-box"><canvas id="chart-dash-health"></canvas></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="col-12 col-md-6 col-lg-3">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title">Health Alert Distribution</h3></div>' +
            '<div class="ui-card-body"><div class="chart-box"><canvas id="chart-dash-health-dist"></canvas></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="col-12 col-md-6 col-lg-4">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-shield-halved text-info me-2"></i>Security Activity Monitoring</h3></div>' +
            '<div class="ui-card-body"><div class="chart-box"><canvas id="chart-dash-sec-line"></canvas></div></div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Row 2 of Charts: 2 charts
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title">Normal vs Suspicious Activities</h3></div>' +
            '<div class="ui-card-body"><div class="chart-box"><canvas id="chart-dash-normal-suspicious"></canvas></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title">Weekly Alert Trends</h3></div>' +
            '<div class="ui-card-body"><div class="chart-box"><canvas id="chart-dash-weekly-alerts"></canvas></div></div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Bottom Section: Recent Activities + Recent Alerts
      '<div class="row g-3">' +
        '<div class="col-12 col-xl-7">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title">Recent Activities</h3>' +
              '<button type="button" class="btn btn-sm btn-link text-decoration-none p-0" id="dash-goto-logs">View Security Logs &rarr;</button>' +
            '</div>' +
            '<div class="table-responsive">' +
              '<table class="table table-clean table-hover align-middle">' +
                '<thead><tr><th>Activity ID</th><th>User / Patient</th><th>Activity Type</th><th>Date &amp; Time</th><th>Status</th><th>Action</th></tr></thead>' +
                '<tbody>' + actRows + '</tbody>' +
              '</table>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="col-12 col-xl-5">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header">' +
              '<h3 class="ui-card-title">Recent Alerts</h3>' +
              '<button type="button" class="btn btn-sm btn-link text-decoration-none p-0" id="dash-goto-alerts">Manage All &rarr;</button>' +
            '</div>' +
            '<div class="p-3 border-bottom d-flex flex-wrap gap-1" id="dash-alert-filters">' +
              this.renderFilterChips() +
            '</div>' +
            '<div id="dash-alerts-list" class="p-3" style="max-height:420px;overflow-y:auto;"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    this.renderCharts();
    this.renderAlertsList();
    this.bindEvents(container);
  },

  renderFilterChips: function () {
    const filters = [
      { id: 'all', label: 'All alerts' },
      { id: 'health', label: 'Health alerts' },
      { id: 'security', label: 'Security alerts' },
      { id: 'critical', label: 'Critical' },
      { id: 'warning', label: 'Warning' },
      { id: 'resolved', label: 'Resolved' }
    ];
    const active = this.alertFilter;
    return filters.map(function (f) {
      return '<button type="button" class="btn btn-sm ' + (active === f.id ? 'btn-primary-navy' : 'btn-outline-secondary') + '" data-alert-filter="' + f.id + '">' + f.label + '</button>';
    }).join('');
  },

  renderAlertsList: function () {
    const listEl = document.getElementById('dash-alerts-list');
    if (!listEl) return;
    const UI = window.App.UI;
    const filter = this.alertFilter;

    const canClinical = window.App.Auth.canAccessRoute('patients');
    const canSecurity = window.App.Auth.canAccessRoute('security-logs');
    const filtered = window.App.Store.state.alerts.filter(function (a) {
      if (!canClinical && a.type === 'Health Alert') return false;
      if (!canSecurity && a.type === 'Security Alert') return false;
      if (filter === 'health') return a.type === 'Health Alert';
      if (filter === 'security') return a.type === 'Security Alert';
      if (filter === 'critical') return a.severity === 'Critical';
      if (filter === 'warning') return a.severity === 'Warning';
      if (filter === 'resolved') return a.status === 'Resolved';
      return true;
    }).slice(0, 8);

    if (!filtered.length) {
      listEl.innerHTML = '<div class="empty-state py-4"><i class="fa-solid fa-bell-slash"></i><div>No alerts match this filter.</div></div>';
      return;
    }

    listEl.innerHTML = filtered.map(function (a) {
      return '<div class="p-3 rounded border mb-2 bg-body-tertiary">' +
        '<div class="d-flex justify-content-between align-items-center gap-2 mb-1">' +
          '<div class="d-flex align-items-center gap-2">' +
            '<span class="badge ' + (a.type === 'Health Alert' ? 'bg-primary' : 'bg-dark') + '">' + UI.escapeHtml(a.type) + '</span>' +
            '<code class="small">' + UI.escapeHtml(a.id) + '</code>' +
          '</div>' +
          '<div class="d-flex gap-1">' + UI.statusPill(a.severity) + UI.statusPill(a.status) + '</div>' +
        '</div>' +
        '<div class="fw-semibold small">' + UI.escapeHtml(a.sourceLabel) + ' &mdash; ' + UI.escapeHtml(a.parameter) + '</div>' +
        '<div class="text-muted small text-truncate mb-2">' + UI.escapeHtml(a.description) + '</div>' +
        '<div class="d-flex justify-content-between align-items-center">' +
          '<span class="text-muted" style="font-size:0.75rem;"><i class="fa-regular fa-clock me-1"></i>' + UI.escapeHtml(a.timestamp) + '</span>' +
          '<button type="button" class="btn btn-sm btn-outline-primary dash-alert-detail-btn" data-id="' + UI.escapeHtml(a.id) + '">Details</button>' +
        '</div>' +
      '</div>';
    }).join('');

    listEl.querySelectorAll('.dash-alert-detail-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        UI.openAlertDetailModal(btn.getAttribute('data-id'), () => {
          window.App.Router.refreshCurrentPage();
        });
      });
    });
  },

  renderCharts: function () {
    const state = window.App.Store.state;
    const Charts = window.App.Charts;
    const p = Charts.getThemeColors();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const dayKeys = [];
    for (let offset = 6; offset >= 0; offset--) {
      const day = new Date(today);
      day.setUTCDate(day.getUTCDate() - offset);
      dayKeys.push(day.toISOString().slice(0, 10));
    }
    const alertCounts = function (type) {
      return dayKeys.map(function (day) {
        return state.alerts.filter(function (alert) {
          return alert.type === type && String(alert.timestamp).slice(0, 10) === day;
        }).length;
      });
    };

    // 1. Patient Health Monitoring (Line chart of latest 10 readings)
    const latestReadings = state.healthReadings.slice(0, 10).reverse();
    Charts.render('chart-dash-health', {
      type: 'line',
      data: {
        labels: latestReadings.map(function (r) { return r.patientId; }),
        datasets: [
          {
            label: 'Heart Rate (BPM)',
            data: latestReadings.map(function (r) { return r.heartRate; }),
            borderColor: p.danger,
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            tension: 0.35,
            fill: false
          },
          {
            label: 'SpO2 (%)',
            data: latestReadings.map(function (r) { return r.spo2; }),
            borderColor: p.medicalBlue,
            backgroundColor: 'rgba(40, 120, 199, 0.12)',
            tension: 0.35,
            fill: true
          }
        ]
      }
    });

    // 2. Health Alert Distribution (Doughnut)
    const normalReadings = state.healthReadings.filter(function (r) { return r.status === 'Normal'; }).length;
    const warningReadings = state.healthReadings.filter(function (r) { return r.status === 'Warning'; }).length;
    const criticalReadings = state.healthReadings.filter(function (r) { return r.status === 'Critical'; }).length;
    Charts.render('chart-dash-health-dist', {
      type: 'doughnut',
      data: {
        labels: ['Normal', 'Warning', 'Critical'],
        datasets: [{
          data: [normalReadings, warningReadings, criticalReadings],
          backgroundColor: [p.success, p.warning, p.danger],
          borderWidth: 0
        }]
      },
      options: { cutout: '64%' }
    });

    // 3. Security Activity Monitoring (Line)
    const secSlice = state.securityEvents.slice(0, 10).reverse();
    Charts.render('chart-dash-sec-line', {
      type: 'line',
      data: {
        labels: secSlice.map(function (e) { return e.timestamp.slice(11); }),
        datasets: [{
          label: 'Request Frequency (req/min)',
          data: secSlice.map(function (e) { return e.requestFrequency; }),
          borderColor: p.navy,
          backgroundColor: 'rgba(20, 45, 78, 0.14)',
          tension: 0.3,
          fill: true
        }]
      }
    });

    // 4. Normal vs Suspicious Activities (Bar)
    const normalSec = state.securityEvents.filter(function (e) { return e.activityStatus === 'Normal'; }).length;
    const suspiciousSec = state.securityEvents.filter(function (e) { return e.activityStatus === 'Suspicious'; }).length;
    Charts.render('chart-dash-normal-suspicious', {
      type: 'bar',
      data: {
        labels: ['Normal Activities', 'Suspicious Activities', 'Health Normal', 'Health Flagged'],
        datasets: [{
          label: 'Event Count',
          data: [normalSec, suspiciousSec, normalReadings, warningReadings + criticalReadings],
          backgroundColor: [p.success, p.danger, p.medicalBlue, p.warning],
          borderRadius: 8
        }]
      },
      options: { plugins: { legend: { display: false } } }
    });

    // 5. Weekly Alert Trends (Area/Line)
    Charts.render('chart-dash-weekly-alerts', {
      type: 'line',
      data: {
        labels: dayKeys,
        datasets: [
          {
            label: 'Health Alerts',
            data: alertCounts('Health Alert'),
            borderColor: p.medicalBlue,
            backgroundColor: 'rgba(40, 120, 199, 0.16)',
            tension: 0.35,
            fill: true
          },
          {
            label: 'Security Alerts',
            data: alertCounts('Security Alert'),
            borderColor: p.warning,
            backgroundColor: 'rgba(234, 88, 12, 0.14)',
            tension: 0.35,
            fill: true
          }
        ]
      }
    });
  },

  bindEvents: function (container) {
    const self = this;

    const addBtn = document.getElementById('dash-add-reading');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        window.App.Router.navigate('health-analysis');
      });
    }
    const secBtn = document.getElementById('dash-sec-analysis');
    if (secBtn) {
      secBtn.addEventListener('click', function () {
        window.App.Router.navigate('security-analysis');
      });
    }
    const logsBtn = document.getElementById('dash-goto-logs');
    if (logsBtn) {
      logsBtn.addEventListener('click', function () {
        window.App.Router.navigate('security-logs');
      });
    }
    const alertsBtn = document.getElementById('dash-goto-alerts');
    if (alertsBtn) {
      alertsBtn.addEventListener('click', function () {
        window.App.Router.navigate('alerts');
      });
    }

    container.querySelectorAll('.act-view-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const page = btn.getAttribute('data-page') || 'dashboard';
        const id = btn.getAttribute('data-id');
        if (page === 'patient-details' && id) {
          window.App.Router.navigate('patient-details', { id: id });
        } else {
          window.App.Router.navigate(page);
        }
      });
    });

    const filterWrap = document.getElementById('dash-alert-filters');
    filterWrap.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-alert-filter]');
      if (!btn) return;
      self.alertFilter = btn.getAttribute('data-alert-filter');
      filterWrap.innerHTML = self.renderFilterChips();
      self.renderAlertsList();
    });
  }
};
