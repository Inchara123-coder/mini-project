/* ==========================================================================
   MedShield AI — Database-backed application data store
   ========================================================================== */

window.App = window.App || {};

window.App.Store = {
  state: null,
  prefs: null,
  listeners: [],

  emptyState: function () {
    return {
      patients: [],
      healthReadings: [],
      securityEvents: [],
      alerts: [],
      users: [],
      userActivities: [],
      dashboardMetrics: null,
      mlEvaluation: null
    };
  },

  init: function () {
    this.prefs = window.App.Storage.loadPrefs();
    this.state = this.emptyState();
    this.applyTheme(this.prefs.theme);
    this.applySidebarPref(this.prefs.sidebarCollapsed);
  },

  subscribe: function (fn) {
    this.listeners.push(fn);
  },

  notify: function () {
    this.listeners.forEach(function (fn) {
      try { fn(); } catch (e) { console.error(e); }
    });
  },

  mapPatient: function (row) {
    return {
      id: row.patient_code,
      name: row.patient_name,
      age: Number(row.age),
      gender: row.gender,
      ward: row.ward || 'General Ward',
      physician: row.attending_physician || 'Assigned Clinician',
      contactRef: row.contact_number || '',
      status: row.health_status || 'Normal',
      lastMonitored: row.last_monitored_at || row.updated_at || row.created_at || ''
    };
  },

  mapReading: function (row) {
    let anomalies = row.anomalies;
    if (!Array.isArray(anomalies)) {
      try { anomalies = JSON.parse(row.anomalies_json || '[]'); } catch (_) { anomalies = []; }
    }
    const status = row.overall_risk_level || 'Normal';
    return {
      id: row.reading_code,
      patientId: row.patient_code,
      patientName: row.patient_name,
      age: Number(row.age),
      gender: row.gender,
      heartRate: Number(row.heart_rate),
      temperature: Number(row.body_temperature),
      spo2: Number(row.spo2_level),
      systolicBP: Number(row.systolic_bp),
      diastolicBP: Number(row.diastolic_bp),
      respiratoryRate: Number(row.respiratory_rate),
      status: status,
      riskCategory: status === 'Critical' ? 'High / Critical Clinical Risk' : status === 'Warning' ? 'Moderate Clinical Risk' : 'Low Clinical Risk',
      anomalies: anomalies,
      recommendation: row.recommended_action || '',
      timestamp: row.recorded_at || row.created_at || ''
    };
  },

  mapAlert: function (row) {
    return {
      id: row.alert_code,
      type: row.alert_type,
      category: row.severity === 'Critical' ? 'Critical Alert' : row.severity,
      source: row.patient_code || row.source_code || row.event_code || '',
      sourceLabel: row.patient_name || row.source_label || row.actor_identifier || '',
      parameter: row.parameter || '',
      recordedValue: row.recorded_value || '',
      description: row.description || '',
      severity: row.severity || 'Informational',
      timestamp: row.created_at || '',
      status: row.alert_status || 'Open',
      read: Boolean(row.is_read),
      recommendation: row.recommendation || '',
      resolutionNote: row.resolution_notes || ''
    };
  },

  mapSecurityEvent: function (row) {
    return {
      id: row.event_code,
      userId: row.actor_identifier,
      ipAddress: row.ip_address,
      eventType: row.event_type,
      timestamp: row.login_timestamp || row.created_at || '',
      failedAttempts: Number(row.failed_attempts || 0),
      accessType: row.access_type || '',
      requestFrequency: Number(row.request_frequency || 0),
      activityStatus: row.activity_status || 'Normal',
      riskLevel: row.risk_level || 'Low Risk',
      status: row.review_status || (row.activity_status === 'Suspicious' ? 'Review Pending' : 'Verified'),
      description: row.activity_description || '',
      detectedBehaviour: row.activity_description || '',
      riskScore: row.risk_level === 'Critical Risk' ? 95 : row.risk_level === 'High Risk' ? 75 : row.risk_level === 'Medium Risk' ? 45 : 10
    };
  },

  loadFromApi: async function () {
    const role = window.App.Auth.getCurrentUser() && window.App.Auth.getCurrentUser().role;
    if (!role) {
      this.clear();
      return;
    }
    const canClinical = ['Administrator', 'Doctor', 'Healthcare Staff'].includes(role);
    const canSecurity = ['Administrator', 'Security Personnel', 'Auditor'].includes(role);
    const canAlerts = ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel'].includes(role);
    const isAdmin = role === 'Administrator';
    const requests = [
      window.App.ApiClient.request('/dashboard/overview/'),
      canAlerts ? window.App.ApiClient.request('/alerts/') : Promise.resolve({ data: { results: [] } }),
      canClinical ? window.App.ApiClient.request('/patients/') : Promise.resolve({ data: { results: [] } }),
      canClinical ? window.App.ApiClient.request('/health/readings/') : Promise.resolve({ data: { results: [] } }),
      canSecurity ? window.App.ApiClient.request('/security/events/') : Promise.resolve({ data: { results: [] } }),
      isAdmin ? window.App.ApiClient.request('/users/') : Promise.resolve({ data: { results: [] } })
    ];
    const [dashboard, alerts, patients, readings, events, users] = await Promise.all(requests);
    const metrics = dashboard.data || {};
    this.state = {
      patients: (patients.data.results || []).map(this.mapPatient.bind(this)),
      healthReadings: (readings.data.results || []).map(this.mapReading.bind(this)),
      securityEvents: (events.data.results || []).map(this.mapSecurityEvent.bind(this)),
      alerts: (alerts.data.results || []).map(this.mapAlert.bind(this)),
      users: users.data.results || [],
      userActivities: metrics.recent_activities || [],
      dashboardMetrics: metrics,
      mlEvaluation: null
    };
    this.notify();
  },

  clear: function () {
    this.state = this.emptyState();
    this.notify();
  },

  getSummaryMetrics: function () {
    const metrics = this.state.dashboardMetrics || {};
    return {
      totalPatients: metrics.total_registered_patients === null ? 0 : Number(metrics.total_registered_patients || 0),
      totalReadings: metrics.total_health_readings === null ? 0 : Number(metrics.total_health_readings || 0),
      activeHealthAlerts: metrics.health_alerts === null ? 0 : Number(metrics.health_alerts || 0),
      activeSecurityAlerts: Number(metrics.security_alerts || 0),
      suspiciousActivities: Number(metrics.suspicious_activities || 0),
      overallRiskLevel: metrics.overall_security_risk || 'Low',
      unreadAlerts: Number(metrics.unread_alerts || 0)
    };
  },

  getPatientById: function (patientId) {
    return this.state.patients.find(function (patient) { return patient.id === patientId; }) || null;
  },

  addPatient: async function (patient) {
    const response = await window.App.ApiClient.request('/patients/', {
      method: 'POST',
      body: {
        patient_code: patient.id,
        patient_name: patient.name,
        age: Number(patient.age),
        gender: patient.gender,
        ward: patient.ward,
        attending_physician: patient.physician,
        contact_number: patient.contactRef || ''
      }
    });
    await this.loadFromApi();
    return this.mapPatient(response.data);
  },

  updatePatient: async function (patientId, updates) {
    const response = await window.App.ApiClient.request('/patients/' + encodeURIComponent(patientId) + '/', {
      method: 'PATCH',
      body: {
        patient_name: updates.name,
        age: updates.age,
        gender: updates.gender,
        health_status: updates.status,
        ward: updates.ward,
        attending_physician: updates.physician,
        contact_number: updates.contactRef
      }
    });
    await this.loadFromApi();
    return this.mapPatient(response.data);
  },

  deletePatient: async function (patientId) {
    const response = await window.App.ApiClient.request('/patients/' + encodeURIComponent(patientId) + '/', {
      method: 'DELETE'
    });
    await this.loadFromApi();
    return response.data;
  },

  addHealthReading: async function (input) {
    const response = await window.App.ApiClient.request('/health/readings/', {
      method: 'POST',
      body: {
        patient_code: input.patientId,
        heart_rate: Number(input.heartRate),
        body_temperature: Number(input.temperature),
        spo2_level: Number(input.spo2),
        systolic_bp: Number(input.systolicBP),
        diastolic_bp: Number(input.diastolicBP),
        respiratory_rate: Number(input.respiratoryRate)
      }
    });
    await this.loadFromApi();
    const reading = this.mapReading(response.data.reading);
    const analysis = window.App.HealthEngine.evaluateReading(reading);
    analysis.status = response.data.analysis.overall_risk_level;
    analysis.riskCategory = response.data.analysis.risk_category;
    analysis.anomalies = response.data.analysis.anomalies;
    analysis.recommendation = response.data.analysis.recommended_action;
    return { reading: reading, analysis: analysis };
  },

  ingestSecurityAnalysis: async function (events) {
    const response = await window.App.ApiClient.request('/security/events/analyze/', {
      method: 'POST',
      body: {
        events: events.map(function (event) {
          return {
            userId: event.userId,
            ipAddress: event.ipAddress,
            timestamp: event.timestamp,
            failedAttempts: event.failedAttempts,
            accessType: event.accessType,
            requestFrequency: event.requestFrequency
          };
        })
      }
    });
    await this.loadFromApi();
    const results = response.data.results || [];
    return {
      added: response.data.count,
      flagged: results.filter(function (event) { return event.activity_status === 'Suspicious'; }).length,
      results: results.map(this.mapSecurityEvent.bind(this))
    };
  },

  updateSecurityEventStatus: async function (eventId, status, note) {
    await window.App.ApiClient.request('/security/events/' + encodeURIComponent(eventId) + '/review/', {
      method: 'PATCH',
      body: { status: status, note: note || '' }
    });
    await this.loadFromApi();
  },

  markAlertRead: async function (alertId) {
    await window.App.ApiClient.request('/alerts/' + encodeURIComponent(alertId) + '/', {
      method: 'PATCH',
      body: { is_read: true }
    });
    await this.loadFromApi();
  },

  markAllAlertsRead: async function () {
    await window.App.ApiClient.request('/alerts/mark-all-read/', { method: 'POST', body: {} });
    await this.loadFromApi();
  },

  updateAlertStatus: async function (alertId, newStatus, note) {
    await window.App.ApiClient.request('/alerts/' + encodeURIComponent(alertId) + '/', {
      method: 'PATCH',
      body: { status: newStatus, is_read: true, note: note || '' }
    });
    await this.loadFromApi();
  },

  applyTheme: function (theme) {
    const mode = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', mode);
    this.prefs.theme = mode;
    window.App.Storage.savePrefs(this.prefs);
  },

  toggleTheme: function () {
    this.applyTheme(this.prefs.theme === 'dark' ? 'light' : 'dark');
  },

  applySidebarPref: function (collapsed) {
    this.prefs.sidebarCollapsed = Boolean(collapsed);
    document.body.classList.toggle('sidebar-collapsed', this.prefs.sidebarCollapsed);
    window.App.Storage.savePrefs(this.prefs);
  },

  updatePrefs: function (partial) {
    this.prefs = Object.assign({}, this.prefs, partial);
    window.App.Storage.savePrefs(this.prefs);
  }
};
