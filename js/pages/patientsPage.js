/* ==========================================================================
   MedShield AI — Patient Records (Page 6) & Patient Details (Page 7)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Patients = {
  search: '',
  statusFilter: 'all',
  sortField: 'lastMonitored',
  sortDir: 'desc',
  page: 1,
  pageSize: 6,

  renderList: function (container) {
    const UI = window.App.UI;

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">Patient Records</h2>' +
          '<p class="text-muted small mb-0">Manage patient profiles stored in the clinical database.</p>' +
        '</div>' +
        '<button type="button" class="btn btn-medical" id="btn-add-patient"><i class="fa-solid fa-user-plus me-2"></i>Add Patient</button>' +
      '</div>' +

      '<div class="ui-card">' +
        '<div class="ui-card-header">' +
          '<div class="d-flex flex-wrap gap-2 w-100 justify-content-between align-items-center">' +
            '<div class="d-flex flex-wrap gap-2">' +
              '<input type="search" id="pat-search-input" class="form-control form-control-sm" style="width:240px;" placeholder="Search by ID, name, or ward..." value="' + UI.escapeHtml(this.search) + '" />' +
              '<select id="pat-status-filter" class="form-select form-select-sm" style="width:160px;">' +
                '<option value="all">All Health Statuses</option>' +
                '<option value="Normal" ' + (this.statusFilter === 'Normal' ? 'selected' : '') + '>Normal</option>' +
                '<option value="Warning" ' + (this.statusFilter === 'Warning' ? 'selected' : '') + '>Warning</option>' +
                '<option value="Critical" ' + (this.statusFilter === 'Critical' ? 'selected' : '') + '>Critical</option>' +
              '</select>' +
            '</div>' +
            '<span class="text-muted small">Click column headers to sort</span>' +
          '</div>' +
        '</div>' +
        '<div class="ui-card-body pt-0" id="pat-table-wrap"></div>' +
      '</div>';

    this.renderTable();

    const self = this;
    document.getElementById('pat-search-input').addEventListener('input', function (e) {
      self.search = e.target.value;
      self.page = 1;
      self.renderTable();
    });

    document.getElementById('pat-status-filter').addEventListener('change', function (e) {
      self.statusFilter = e.target.value;
      self.page = 1;
      self.renderTable();
    });

    document.getElementById('btn-add-patient').addEventListener('click', function () {
      self.openPatientFormModal(null);
    });
  },

  renderTable: function () {
    const wrap = document.getElementById('pat-table-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    const isAdmin = window.App.Auth.isAdmin();
    const q = this.search.toLowerCase();
    const st = this.statusFilter;

    let filtered = window.App.Store.state.patients.filter(function (p) {
      if (st !== 'all' && p.status !== st) return false;
      if (q && !(p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || (p.ward || '').toLowerCase().includes(q))) return false;
      return true;
    });

    const field = this.sortField;
    const dir = this.sortDir === 'asc' ? 1 : -1;
    filtered = filtered.slice().sort(function (a, b) {
      const av = a[field] || '';
      const bv = b[field] || '';
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });

    if (!filtered.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-hospital-user"></i><div>No matching patient records found.</div></div>';
      return;
    }

    const pager = UI.renderPagination(filtered.length, this.page, this.pageSize);
    this.page = pager.safePage;
    const start = (pager.safePage - 1) * this.pageSize;
    const slice = filtered.slice(start, start + this.pageSize);

    const rowsHtml = slice.map(function (p) {
      return '<tr>' +
        '<td><code>' + UI.escapeHtml(p.id) + '</code></td>' +
        '<td><div class="fw-semibold">' + UI.escapeHtml(p.name) + '</div><div class="small text-muted">' + UI.escapeHtml(p.ward || 'General Ward') + '</div></td>' +
        '<td>' + UI.escapeHtml(p.age) + '</td>' +
        '<td>' + UI.escapeHtml(p.gender) + '</td>' +
        '<td>' + UI.statusPill(p.status) + '</td>' +
        '<td class="text-muted text-nowrap">' + UI.escapeHtml(p.lastMonitored) + '</td>' +
        '<td>' +
          '<div class="btn-group btn-group-sm">' +
            '<button type="button" class="btn btn-outline-primary pat-view-btn" data-id="' + UI.escapeHtml(p.id) + '" title="View Patient Details"><i class="fa-solid fa-eye"></i></button>' +
            '<button type="button" class="btn btn-outline-secondary pat-edit-btn" data-id="' + UI.escapeHtml(p.id) + '" title="Edit Patient"><i class="fa-solid fa-pen"></i></button>' +
            '<button type="button" class="btn btn-outline-danger pat-del-btn" data-id="' + UI.escapeHtml(p.id) + '" title="Archive Patient Record"><i class="fa-solid fa-box-archive"></i></button>' +
            (isAdmin ? '<button type="button" class="btn btn-outline-info pat-assign-btn" data-id="' + UI.escapeHtml(p.id) + '" title="Manage Patient Access"><i class="fa-solid fa-user-shield"></i></button>' : '') +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr>' +
            '<th class="sortable" data-sort="id">Patient ID</th>' +
            '<th class="sortable" data-sort="name">Patient Name</th>' +
            '<th class="sortable" data-sort="age">Age</th>' +
            '<th class="sortable" data-sort="gender">Gender</th>' +
            '<th class="sortable" data-sort="status">Latest Health Status</th>' +
            '<th class="sortable" data-sort="lastMonitored">Last Monitored</th>' +
            '<th>Actions</th>' +
          '</tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>' +
      pager.html;

    const self = this;
    wrap.querySelectorAll('th.sortable').forEach(function (th) {
      th.addEventListener('click', function () {
        const f = th.getAttribute('data-sort');
        if (self.sortField === f) {
          self.sortDir = self.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          self.sortField = f;
          self.sortDir = 'asc';
        }
        self.renderTable();
      });
    });

    wrap.querySelectorAll('[data-page]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.page = Number(btn.getAttribute('data-page'));
        self.renderTable();
      });
    });

    wrap.querySelectorAll('.pat-view-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.App.Router.navigate('patient-details', { id: btn.getAttribute('data-id') });
      });
    });

    wrap.querySelectorAll('.pat-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const p = window.App.Store.getPatientById(btn.getAttribute('data-id'));
        if (p) self.openPatientFormModal(p);
      });
    });

    wrap.querySelectorAll('.pat-del-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-id');
        UI.confirmDialog({
          title: 'Archive Patient Record',
          message: 'Archive patient ' + id + '? The patient will be removed from active lists while saved readings and alerts are retained.',
          btnClass: 'btn-danger',
          confirmText: 'Archive Patient',
          onConfirm: async function () {
            try {
              await window.App.Store.deletePatient(id);
              UI.showToast('Patient ' + id + ' archived.', 'info');
              window.App.Router.refreshCurrentPage();
            } catch (error) {
              UI.showToast(error.message || 'Unable to archive patient.', 'error');
            }
          }
        });
      });
    });

    wrap.querySelectorAll('.pat-assign-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.openAssignmentModal(btn.getAttribute('data-id'));
      });
    });
  },

  openAssignmentModal: async function (patientCode) {
    const UI = window.App.UI;
    try {
      const response = await window.App.ApiClient.request(
        '/patients/assignable-users/?patient_code=' + encodeURIComponent(patientCode)
      );
      const users = response.data || [];
      UI.showModal({
        title: 'Assign Access — ' + patientCode,
        bodyHtml: users.length
          ? '<p class="small text-muted">Only selected active Doctors and Healthcare Staff can access this patient.</p>' +
            '<div class="d-flex flex-column gap-2">' + users.map(function (user) {
              return '<label class="form-check border rounded p-2 ps-5">' +
                '<input class="form-check-input pat-assignee" type="checkbox" value="' + UI.escapeHtml(user.id) + '" ' +
                (user.is_assigned ? 'checked' : '') + ' />' +
                '<span class="form-check-label fw-semibold">' + UI.escapeHtml(user.full_name) +
                '</span><span class="small text-muted ms-2">' + UI.escapeHtml(user.role_name) + '</span>' +
                '</label>';
            }).join('') + '</div>'
          : '<div class="empty-state">No active Doctors or Healthcare Staff are available to assign.</div>',
        footerHtml: '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>' +
          '<button type="button" class="btn btn-primary-navy" id="pat-assignment-save">Save Assignments</button>',
        onMount: function (modalEl, bsModal) {
          modalEl.querySelector('#pat-assignment-save').addEventListener('click', async function () {
            const userIds = Array.from(modalEl.querySelectorAll('.pat-assignee:checked'))
              .map(function (input) { return Number(input.value); });
            try {
              await window.App.ApiClient.request('/patients/' + encodeURIComponent(patientCode) + '/assignments/', {
                method: 'PUT',
                body: { user_ids: userIds }
              });
              UI.showToast('Patient access assignments updated.', 'success');
              bsModal.hide();
            } catch (err) {
              UI.showToast(err.message || 'Unable to update patient access.', 'error');
            }
          });
        }
      });
    } catch (err) {
      UI.showToast(err.message || 'Unable to load patient access assignments.', 'error');
    }
  },

  openPatientFormModal: function (existing) {
    const UI = window.App.UI;
    const isEdit = Boolean(existing);
    const bodyHtml =
      '<form id="patient-modal-form" novalidate>' +
        '<div class="row g-3">' +
          '<div class="col-sm-4">' +
            '<label class="form-label small fw-semibold" for="pm-id">Patient ID</label>' +
            '<input type="text" class="form-control form-control-sm" id="pm-id" value="' + UI.escapeHtml(isEdit ? existing.id : ('PAT-' + (1001 + window.App.Store.state.patients.length))) + '" ' + (isEdit ? 'readonly' : 'required') + ' />' +
          '</div>' +
          '<div class="col-sm-8">' +
            '<label class="form-label small fw-semibold" for="pm-name">Patient Name *</label>' +
            '<input type="text" class="form-control form-control-sm" id="pm-name" value="' + UI.escapeHtml(isEdit ? existing.name : '') + '" placeholder="Patient name" required />' +
          '</div>' +
          '<div class="col-sm-4">' +
            '<label class="form-label small fw-semibold" for="pm-age">Age *</label>' +
            '<input type="number" class="form-control form-control-sm" id="pm-age" min="1" max="120" value="' + UI.escapeHtml(isEdit ? existing.age : '') + '" required />' +
          '</div>' +
          '<div class="col-sm-4">' +
            '<label class="form-label small fw-semibold" for="pm-gender">Gender</label>' +
            '<select class="form-select form-select-sm" id="pm-gender">' +
              '<option value="Male" ' + (isEdit && existing.gender === 'Male' ? 'selected' : '') + '>Male</option>' +
              '<option value="Female" ' + (isEdit && existing.gender === 'Female' ? 'selected' : '') + '>Female</option>' +
              '<option value="Other" ' + (isEdit && existing.gender === 'Other' ? 'selected' : '') + '>Other</option>' +
            '</select>' +
          '</div>' +
          '<div class="col-sm-4">' +
            '<label class="form-label small fw-semibold" for="pm-status">Health Status</label>' +
            '<select class="form-select form-select-sm" id="pm-status">' +
              '<option value="Normal" ' + (isEdit && existing.status === 'Normal' ? 'selected' : '') + '>Normal</option>' +
              '<option value="Warning" ' + (isEdit && existing.status === 'Warning' ? 'selected' : '') + '>Warning</option>' +
              '<option value="Critical" ' + (isEdit && existing.status === 'Critical' ? 'selected' : '') + '>Critical</option>' +
            '</select>' +
          '</div>' +
          '<div class="col-sm-6">' +
            '<label class="form-label small fw-semibold" for="pm-ward">Ward / Unit</label>' +
            '<input type="text" class="form-control form-control-sm" id="pm-ward" value="' + UI.escapeHtml(isEdit ? existing.ward : '') + '" placeholder="Ward or unit" />' +
          '</div>' +
          '<div class="col-sm-6">' +
            '<label class="form-label small fw-semibold" for="pm-doc">Attending Physician</label>' +
            '<input type="text" class="form-control form-control-sm" id="pm-doc" value="' + UI.escapeHtml(isEdit ? existing.physician : '') + '" placeholder="Attending clinician" />' +
          '</div>' +
          '<div class="col-12">' +
            '<label class="form-label small fw-semibold" for="pm-contact">Contact Number</label>' +
            '<input type="tel" class="form-control form-control-sm" id="pm-contact" maxlength="32" value="' + UI.escapeHtml(isEdit ? existing.contactRef : '') + '" placeholder="Optional patient contact number" />' +
          '</div>' +
        '</div>' +
        '<div id="pm-err" class="alert alert-danger py-2 small mt-3 d-none"></div>' +
      '</form>';

    UI.showModal({
      title: isEdit ? ('Edit Patient ' + existing.id) : 'Add Patient',
      size: 'lg',
      bodyHtml: bodyHtml,
      footerHtml:
        '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>' +
        '<button type="button" class="btn btn-medical" id="pm-save-btn">' + (isEdit ? 'Save Changes' : 'Create Patient') + '</button>',
      onMount: function (modalEl, bsModal) {
        modalEl.querySelector('#pm-save-btn').addEventListener('click', async function () {
          const id = modalEl.querySelector('#pm-id').value.trim();
          const name = modalEl.querySelector('#pm-name').value.trim();
          const age = Number(modalEl.querySelector('#pm-age').value);
          const gender = modalEl.querySelector('#pm-gender').value;
          const status = modalEl.querySelector('#pm-status').value;
          const ward = modalEl.querySelector('#pm-ward').value.trim();
          const physician = modalEl.querySelector('#pm-doc').value.trim();
          const contactRef = modalEl.querySelector('#pm-contact').value.trim();
          const err = modalEl.querySelector('#pm-err');

          if (!id || !name || !age || age < 1 || age > 120) {
            err.textContent = 'Please provide a valid Patient ID, Name, and Age (1-120).';
            err.classList.remove('d-none');
            return;
          }

          try {
            if (isEdit) {
              await window.App.Store.updatePatient(id, { name: name, age: age, gender: gender, status: status, ward: ward, physician: physician, contactRef: contactRef });
              UI.showToast('Updated patient ' + id + '.', 'success');
            } else {
              if (window.App.Store.getPatientById(id)) {
                err.textContent = 'Patient ID "' + id + '" already exists.';
                err.classList.remove('d-none');
                return;
              }
              await window.App.Store.addPatient({ id: id, name: name, age: age, gender: gender, status: status, ward: ward, physician: physician, contactRef: contactRef });
              UI.showToast('Added patient ' + id + '.', 'success');
            }
          } catch (error) {
            err.textContent = error.message || 'Unable to save patient record.';
            err.classList.remove('d-none');
            return;
          }
          bsModal.hide();
          window.App.Router.refreshCurrentPage();
        });
      }
    });
  },

  // 7. Patient Details Page
  renderDetails: function (container, params) {
    const state = window.App.Store.state;
    const UI = window.App.UI;
    const requestedId = params && params.id;
    const patient = requestedId
      ? window.App.Store.getPatientById(requestedId)
      : state.patients[0];

    if (!patient) {
      container.innerHTML = '<div class="empty-state"><i class="fa-solid fa-hospital-user"></i><div>No active patient record found.</div></div>';
      return;
    }

    const readings = state.healthReadings.filter(function (r) { return r.patientId === patient.id; });
    const latest = readings[0] || null;
    const patAlerts = state.alerts.filter(function (a) { return a.type === 'Health Alert' && a.source === patient.id; });
    const currentUser = window.App.Auth.getCurrentUser();
    const canUploadMedicalReport = Boolean(currentUser && currentUser.role === 'Healthcare Staff');
    const localToday = new Date();
    const reportDateDefault = localToday.getFullYear() + '-' +
      String(localToday.getMonth() + 1).padStart(2, '0') + '-' +
      String(localToday.getDate()).padStart(2, '0');

    const patientSelector = state.patients.map(function (p) {
      return '<option value="' + UI.escapeHtml(p.id) + '" ' + (p.id === patient.id ? 'selected' : '') + '>' + UI.escapeHtml(p.id + ' — ' + p.name) + '</option>';
    }).join('');

    const vitalsGrid = latest
      ? '<div class="row g-2">' +
          this.vitalTile('Heart Rate', latest.heartRate + ' BPM', 'fa-heart-pulse', 'tone-danger') +
          this.vitalTile('Body Temp', latest.temperature + ' °C', 'fa-temperature-half', 'tone-warning') +
          this.vitalTile('SpO2', latest.spo2 + ' %', 'fa-lungs', 'tone-secondary') +
          this.vitalTile('Blood Pressure', latest.systolicBP + '/' + latest.diastolicBP + ' mmHg', 'fa-droplet', 'tone-primary') +
          this.vitalTile('Resp. Rate', latest.respiratoryRate + ' /min', 'fa-wind', 'tone-info') +
          this.vitalTile('Screening Status', latest.status, 'fa-clipboard-check', latest.status === 'Normal' ? 'tone-success' : 'tone-warning') +
        '</div>'
      : '<div class="text-muted small py-3">No vital-sign readings logged yet for this patient.</div>';

    const prevRows = readings.length
      ? readings.map(function (r) {
          return '<tr>' +
            '<td><code>' + UI.escapeHtml(r.id) + '</code></td>' +
            '<td class="text-nowrap">' + UI.escapeHtml(r.timestamp) + '</td>' +
            '<td>' + r.heartRate + ' BPM</td>' +
            '<td>' + r.temperature + ' °C</td>' +
            '<td>' + r.spo2 + '%</td>' +
            '<td>' + r.systolicBP + '/' + r.diastolicBP + '</td>' +
            '<td>' + r.respiratoryRate + '/min</td>' +
            '<td>' + UI.statusPill(r.status) + '</td>' +
          '</tr>';
        }).join('')
      : '<tr><td colspan="8" class="text-center text-muted py-3">No previous readings recorded.</td></tr>';

    const alertsHtml = patAlerts.length
      ? patAlerts.map(function (a) {
          return '<div class="p-2 rounded border mb-2">' +
            '<div class="d-flex justify-content-between align-items-center mb-1">' +
              '<span class="fw-semibold small">' + UI.escapeHtml(a.parameter) + '</span>' +
              '<div class="d-flex gap-1">' + UI.statusPill(a.severity) + UI.statusPill(a.status) + '</div>' +
            '</div>' +
            '<div class="small text-muted">' + UI.escapeHtml(a.description) + '</div>' +
            '<div class="d-flex justify-content-between align-items-center mt-1">' +
              '<span class="text-muted" style="font-size:0.74rem;">' + UI.escapeHtml(a.timestamp) + '</span>' +
              '<button type="button" class="btn btn-sm btn-link p-0 pd-alert-btn" data-id="' + UI.escapeHtml(a.id) + '">Inspect</button>' +
            '</div>' +
          '</div>';
        }).join('')
      : '<div class="text-muted small">No previous health alerts for this patient.</div>';

    // Monitoring history timeline built from readings + alerts
    const historyEvents = readings.map(function (r) {
      return { time: r.timestamp, title: 'Vital Signs Screening (' + r.id + ')', detail: 'HR ' + r.heartRate + ' BPM, SpO2 ' + r.spo2 + '%, BP ' + r.systolicBP + '/' + r.diastolicBP + ' (' + r.status + ')' };
    }).concat(patAlerts.map(function (a) {
      return { time: a.timestamp, title: 'Health Alert ' + a.id + ' [' + a.status + ']', detail: a.description };
    })).sort(function (a, b) { return String(b.time).localeCompare(String(a.time)); });

    const timelineHtml = historyEvents.length
      ? '<ul class="timeline-list">' + historyEvents.map(function (ev) {
          return '<li class="timeline-item"><span class="timeline-dot"></span><div class="small fw-semibold">' + UI.escapeHtml(ev.title) + '</div><div class="text-muted" style="font-size:0.76rem;">' + UI.escapeHtml(ev.time) + '</div><div class="small text-muted mt-1">' + UI.escapeHtml(ev.detail) + '</div></li>';
        }).join('') + '</ul>'
      : '<div class="text-muted small">No monitoring history events.</div>';

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div class="d-flex align-items-center gap-2">' +
          '<button type="button" class="btn btn-sm btn-outline-secondary" id="pd-back-btn"><i class="fa-solid fa-arrow-left me-1"></i>Back to Patient Records</button>' +
          '<select id="pd-switch-select" class="form-select form-select-sm" style="width:260px;">' + patientSelector + '</select>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-medical" id="pd-log-reading-btn"><i class="fa-solid fa-heart-pulse me-1"></i>Add Reading in Health Analysis</button>' +
      '</div>' +

      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-5">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title">Patient Information</h3>' + UI.statusPill(patient.status) + '</div>' +
            '<div class="ui-card-body">' +
              '<div class="d-flex align-items-center gap-3 mb-3">' +
                '<span class="avatar-circle" style="width:52px;height:52px;font-size:1.05rem;">' + UI.getInitials(patient.name) + '</span>' +
                '<div>' +
                  '<h4 class="h6 fw-bold mb-0">' + UI.escapeHtml(patient.name) + '</h4>' +
                  '<div class="small text-muted">ID: <code>' + UI.escapeHtml(patient.id) + '</code> &bull; ' + UI.escapeHtml(patient.age) + ' yrs, ' + UI.escapeHtml(patient.gender) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="row g-2 small">' +
                '<div class="col-6"><span class="text-muted">Ward / Unit:</span><div class="fw-semibold">' + UI.escapeHtml(patient.ward || 'General') + '</div></div>' +
                '<div class="col-6"><span class="text-muted">Physician:</span><div class="fw-semibold">' + UI.escapeHtml(patient.physician || 'Assigned MD') + '</div></div>' +
                '<div class="col-6"><span class="text-muted">Contact:</span><div class="fw-semibold">' + UI.escapeHtml(patient.contactRef || 'Not recorded') + '</div></div>' +
                '<div class="col-6"><span class="text-muted">Last Monitored:</span><div class="fw-semibold">' + UI.escapeHtml(patient.lastMonitored) + '</div></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="col-12 col-lg-7">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title">Latest Health Readings</h3><span class="small text-muted">' + (latest ? UI.escapeHtml(latest.timestamp) : 'N/A') + '</span></div>' +
            '<div class="ui-card-body">' + vitalsGrid + '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Charts Row
      '<div class="row g-3 mb-4">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Patient Heart Rate &amp; SpO2 History</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-pd-vitals"></canvas></div></div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Blood Pressure &amp; Temperature History</h3></div><div class="ui-card-body"><div class="chart-box-sm"><canvas id="chart-pd-bp"></canvas></div></div></div>' +
        '</div>' +
      '</div>' +

      // Previous Readings Table
      '<div class="ui-card mb-4">' +
        '<div class="ui-card-header"><h3 class="ui-card-title">Previous Health Readings (' + readings.length + ')</h3></div>' +
        '<div class="table-responsive">' +
          '<table class="table table-clean table-hover align-middle">' +
            '<thead><tr><th>Reading ID</th><th>Timestamp</th><th>Heart Rate</th><th>Temp</th><th>SpO2</th><th>BP</th><th>Resp. Rate</th><th>Status</th></tr></thead>' +
            '<tbody>' + prevRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>' +

      '<div class="ui-card mb-4">' +
        '<div class="ui-card-header"><div><h3 class="ui-card-title mb-1">Medical Reports</h3><div class="small text-muted">Secure patient-linked PDF records</div></div></div>' +
        '<div class="ui-card-body">' +
          (canUploadMedicalReport
            ? '<form id="pd-medical-report-form" class="border rounded p-3 mb-4">' +
                '<h4 class="h6 fw-semibold mb-3"><i class="fa-solid fa-file-arrow-up me-2 text-primary"></i>Upload Medical Report</h4>' +
                '<div class="row g-3">' +
                  '<div class="col-12 col-md-6"><label class="form-label small" for="pd-report-title">Report title</label><input class="form-control" id="pd-report-title" name="title" maxlength="160" required /></div>' +
                  '<div class="col-12 col-md-6"><label class="form-label small" for="pd-report-category">Category</label><select class="form-select" id="pd-report-category" name="category" required><option value="Lab Results">Lab Results</option><option value="Imaging">Imaging</option><option value="Discharge Summary">Discharge Summary</option><option value="Clinical Notes">Clinical Notes</option><option value="Other">Other</option></select></div>' +
                  '<div class="col-12 col-md-6"><label class="form-label small" for="pd-report-date">Report date</label><input class="form-control" type="date" id="pd-report-date" name="report_date" value="' + reportDateDefault + '" required /></div>' +
                  '<div class="col-12 col-md-6"><label class="form-label small" for="pd-report-file">PDF file (max 10 MB)</label><input class="form-control" type="file" id="pd-report-file" name="file" accept=".pdf,application/pdf" required /></div>' +
                  '<div class="col-12"><label class="form-label small" for="pd-report-description">Description <span class="text-muted">(optional)</span></label><textarea class="form-control" id="pd-report-description" name="description" rows="2" maxlength="1000"></textarea></div>' +
                  '<div class="col-12 d-flex flex-wrap align-items-center gap-3"><button class="btn btn-sm btn-medical" id="pd-report-upload-button" type="submit"><i class="fa-solid fa-cloud-arrow-up me-1"></i>Upload PDF</button><div class="flex-grow-1" id="pd-report-progress-wrap" hidden><div class="small text-muted mb-1" id="pd-report-progress-label">Uploading 0%</div><progress class="w-100" id="pd-report-progress" max="100" value="0"></progress></div></div>' +
                  '<div class="col-12"><div class="small" id="pd-report-message" role="status" aria-live="polite"></div></div>' +
                '</div>' +
              '</form>'
            : '') +
          '<div id="pd-medical-report-list" aria-live="polite"><div class="text-muted small">Loading medical reports…</div></div>' +
        '</div>' +
      '</div>' +

      // Previous Alerts + Monitoring History Timeline
      '<div class="row g-3">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Previous Alerts</h3></div><div class="ui-card-body">' + alertsHtml + '</div></div>' +
        '</div>' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100"><div class="ui-card-header"><h3 class="ui-card-title">Monitoring History</h3></div><div class="ui-card-body">' + timelineHtml + '</div></div>' +
        '</div>' +
      '</div>';

    // Render charts
    const Charts = window.App.Charts;
    const p = Charts.getThemeColors();
    const chronological = readings.slice().reverse();
    const chartLabels = chronological.length ? chronological.map(function (r) { return r.timestamp.slice(5); }) : ['No Readings'];

    Charts.render('chart-pd-vitals', {
      type: 'line',
      data: {
        labels: chartLabels,
        datasets: [
          { label: 'Heart Rate (BPM)', data: chronological.map(function (r) { return r.heartRate; }), borderColor: p.danger, tension: 0.3 },
          { label: 'SpO2 (%)', data: chronological.map(function (r) { return r.spo2; }), borderColor: p.medicalBlue, tension: 0.3 }
        ]
      }
    });

    Charts.render('chart-pd-bp', {
      type: 'line',
      data: {
        labels: chartLabels,
        datasets: [
          { label: 'Systolic BP', data: chronological.map(function (r) { return r.systolicBP; }), borderColor: p.navy, tension: 0.3 },
          { label: 'Diastolic BP', data: chronological.map(function (r) { return r.diastolicBP; }), borderColor: p.cyan, tension: 0.3 }
        ]
      }
    });

    document.getElementById('pd-back-btn').addEventListener('click', function () {
      window.App.Router.navigate('patients');
    });
    document.getElementById('pd-switch-select').addEventListener('change', function (e) {
      window.App.Router.navigate('patient-details', { id: e.target.value });
    });
    document.getElementById('pd-log-reading-btn').addEventListener('click', function () {
      window.App.Router.navigate('health-analysis');
    });
    const reportList = document.getElementById('pd-medical-report-list');
    const reportEndpoint = '/patients/' + encodeURIComponent(patient.id) + '/reports/';
    const renderMedicalReports = function (reports) {
      if (!reports.length) {
        reportList.innerHTML = '<div class="empty-state"><i class="fa-solid fa-file-pdf"></i><div>No medical reports have been uploaded for this patient.</div></div>';
        return;
      }
      reportList.innerHTML = '<div class="list-group list-group-flush">' + reports.map(function (report) {
        const viewUrl = window.App.ApiClient.getBaseUrl() + '/medical-reports/' + encodeURIComponent(report.id) + '/view/';
        const downloadUrl = window.App.ApiClient.getBaseUrl() + '/medical-reports/' + encodeURIComponent(report.id) + '/download/';
        const sizeMb = (Number(report.file_size_bytes || 0) / (1024 * 1024)).toFixed(2);
        return '<div class="list-group-item px-0 py-3"><div class="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3">' +
          '<div class="d-flex align-items-start gap-3 min-w-0"><span class="kpi-icon-box tone-danger flex-shrink-0"><i class="fa-solid fa-file-pdf"></i></span><div class="min-w-0">' +
            '<div class="fw-semibold text-break">' + UI.escapeHtml(report.title) + '</div>' +
            '<div class="small text-muted">' + UI.escapeHtml(report.category) + ' · ' + UI.escapeHtml(report.report_date) + '</div>' +
            '<div class="small text-muted">Uploaded by ' + UI.escapeHtml(report.uploaded_by_name) + ' (' + UI.escapeHtml(report.uploaded_by_role) + ') · ' + UI.escapeHtml(report.uploaded_at) + ' · ' + UI.escapeHtml(sizeMb) + ' MB</div>' +
            (report.description ? '<div class="small mt-1">' + UI.escapeHtml(report.description) + '</div>' : '') +
          '</div></div><div class="d-flex gap-2 flex-shrink-0">' +
            '<a class="btn btn-sm btn-outline-primary" href="' + UI.escapeHtml(viewUrl) + '" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-eye me-1"></i>Open</a>' +
            '<a class="btn btn-sm btn-outline-secondary" href="' + UI.escapeHtml(downloadUrl) + '"><i class="fa-solid fa-download me-1"></i>Download</a>' +
          '</div></div></div>';
      }).join('') + '</div>';
    };
    const loadMedicalReports = async function () {
      try {
        const response = await window.App.ApiClient.request(reportEndpoint);
        renderMedicalReports(response.data.results || []);
      } catch (error) {
        reportList.innerHTML = '<div class="alert alert-danger small mb-0" role="alert">' + UI.escapeHtml(error.message || 'Unable to load medical reports.') + '</div>';
      }
    };
    loadMedicalReports();

    const reportForm = document.getElementById('pd-medical-report-form');
    if (reportForm) {
      reportForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        const fileInput = document.getElementById('pd-report-file');
        const file = fileInput.files && fileInput.files[0];
        const message = document.getElementById('pd-report-message');
        const uploadButton = document.getElementById('pd-report-upload-button');
        const progressWrap = document.getElementById('pd-report-progress-wrap');
        const progress = document.getElementById('pd-report-progress');
        const progressLabel = document.getElementById('pd-report-progress-label');
        message.className = 'small';
        message.textContent = '';
        if (!file) {
          message.classList.add('text-danger');
          message.textContent = 'Choose a PDF file to upload.';
          return;
        }
        if (!/\.pdf$/i.test(file.name)) {
          message.classList.add('text-danger');
          message.textContent = 'Only PDF files are allowed.';
          return;
        }

        const metadata = {
          title: document.getElementById('pd-report-title').value.trim(),
          category: document.getElementById('pd-report-category').value,
          report_date: document.getElementById('pd-report-date').value,
          description: document.getElementById('pd-report-description').value.trim(),
        };
        uploadButton.disabled = true;
        progressWrap.hidden = false;
        progress.value = 0;
        progressLabel.textContent = 'Uploading 0%';
        try {
          await window.App.ApiClient.uploadFile(reportEndpoint, file, metadata, function (percent) {
            progress.value = percent;
            progressLabel.textContent = 'Uploading ' + percent + '%';
          });
          message.classList.add('text-success');
          message.textContent = 'Medical report uploaded successfully.';
          reportForm.reset();
          document.getElementById('pd-report-date').value = reportDateDefault;
          await loadMedicalReports();
        } catch (error) {
          message.classList.add('text-danger');
          message.textContent = error.message || 'Unable to upload the medical report.';
        } finally {
          uploadButton.disabled = false;
          progressWrap.hidden = true;
        }
      });
    }

    container.querySelectorAll('.pd-alert-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        UI.openAlertDetailModal(btn.getAttribute('data-id'), function () {
          window.App.Router.refreshCurrentPage();
        });
      });
    });
  },

  vitalTile: function (label, val, icon, tone) {
    return '<div class="col-6 col-sm-4">' +
      '<div class="p-2 rounded border h-100 d-flex align-items-center gap-2">' +
        '<span class="kpi-icon-box ' + tone + '" style="width:36px;height:36px;font-size:0.9rem;"><i class="fa-solid ' + icon + '"></i></span>' +
        '<div>' +
          '<div class="text-muted" style="font-size:0.72rem;">' + window.App.UI.escapeHtml(label) + '</div>' +
          '<div class="fw-bold small">' + window.App.UI.escapeHtml(val) + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
};
