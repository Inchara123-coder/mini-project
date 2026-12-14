/* ==========================================================================
   MedShield AI — Administrator User Management, Invitations & Audit History
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Users = {
  search: '',
  roleFilter: 'all',
  statusFilter: 'all',
  staffOnly: false,
  auditSearch: '',
  auditModule: 'all',
  users: [],
  audits: [],

  render: async function (container, options) {
    const UI = window.App.UI;
    const isAdmin = window.App.Auth.isAdmin();
    const wasStaffOnly = this.staffOnly;
    this.staffOnly = Boolean(options && options.staffOnly);
    if (this.staffOnly) this.roleFilter = 'Healthcare Staff';
    else if (wasStaffOnly) this.roleFilter = 'all';

    if (!isAdmin) {
      container.innerHTML =
        '<div class="alert alert-danger d-flex align-items-center gap-3 p-4">' +
          '<i class="fa-solid fa-lock fs-3"></i>' +
          '<div>' +
            '<h5 class="fw-bold mb-1">Administrator Authorization Required</h5>' +
            '<p class="mb-0 small">Access denied. User provisioning, role updates, invitations, and account deactivation are restricted to authorized Administrators.</p>' +
          '</div>' +
        '</div>';
      return;
    }

    container.innerHTML =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">' +
        '<div>' +
          '<h2 class="h5 fw-bold mb-1">' + (this.staffOnly ? 'Healthcare Staff Management' : 'Administrator User &amp; Invitation Governance') + '</h2>' +
          '<p class="text-muted small mb-0">' + (this.staffOnly
            ? 'Invite staff, manage active access, review assigned patients, and monitor staff activity.'
            : 'Invite authorized doctors, healthcare staff, and security personnel, manage roles, and audit activity.') + '</p>' +
        '</div>' +
        '<div class="d-flex gap-2">' +
          '<button type="button" class="btn btn-outline-primary btn-sm" id="usr-refresh-btn"><i class="fa-solid fa-arrows-rotate me-1"></i>Refresh</button>' +
          '<button type="button" class="btn btn-medical" id="usr-invite-btn"><i class="fa-solid fa-envelope-open-text me-2"></i>' + (this.staffOnly ? 'Invite Healthcare Staff' : 'Invite User') + '</button>' +
        '</div>' +
      '</div>' +

      '<div class="ui-card mb-4">' +
        '<div class="ui-card-header">' +
          '<div class="row g-2 w-100">' +
            '<div class="col-12 col-md-5">' +
              '<input type="search" id="usr-search" class="form-control form-control-sm" placeholder="Search ID, name, email, or department..." value="' + UI.escapeHtml(this.search) + '" />' +
            '</div>' +
            '<div class="col-6 col-md-4">' +
              '<select id="usr-role-filter" class="form-select form-select-sm" ' + (this.staffOnly ? 'disabled' : '') + '>' +
                (this.staffOnly
                  ? '<option value="Healthcare Staff" selected>Healthcare Staff</option>'
                  : '<option value="all">All Roles</option>' +
                    '<option value="Administrator" ' + (this.roleFilter === 'Administrator' ? 'selected' : '') + '>Administrator</option>' +
                    '<option value="Doctor" ' + (this.roleFilter === 'Doctor' ? 'selected' : '') + '>Doctor</option>' +
                    '<option value="Healthcare Staff" ' + (this.roleFilter === 'Healthcare Staff' ? 'selected' : '') + '>Healthcare Staff</option>' +
                    '<option value="Security Personnel" ' + (this.roleFilter === 'Security Personnel' ? 'selected' : '') + '>Security Personnel</option>' +
                    '<option value="Auditor" ' + (this.roleFilter === 'Auditor' ? 'selected' : '') + '>Auditor</option>') +
              '</select>' +
            '</div>' +
            '<div class="col-6 col-md-3">' +
              '<select id="usr-status-filter" class="form-select form-select-sm">' +
                '<option value="all">All Account Statuses</option>' +
                '<option value="Active" ' + (this.statusFilter === 'Active' ? 'selected' : '') + '>Active</option>' +
                '<option value="Pending" ' + (this.statusFilter === 'Pending' ? 'selected' : '') + '>Pending Verification</option>' +
                '<option value="Inactive" ' + (this.statusFilter === 'Inactive' ? 'selected' : '') + '>Deactivated</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="usr-table-wrap"><div class="p-4 text-center text-muted small"><span class="spinner-border spinner-border-sm me-2"></span>Loading authorized accounts...</div></div>' +
      '</div>' +

      '<div class="ui-card">' +
        '<div class="ui-card-header">' +
          '<h3 class="ui-card-title mb-0"><i class="fa-solid fa-clock-rotate-left text-primary me-2"></i>System Audit History</h3>' +
          '<div class="d-flex flex-wrap gap-2">' +
            '<select id="aud-mod-filter" class="form-select form-select-sm" style="width:190px;">' +
              '<option value="all">All Modules</option>' +
              '<option value="Authentication" ' + (this.auditModule === 'Authentication' ? 'selected' : '') + '>Authentication</option>' +
              '<option value="User Management" ' + (this.auditModule === 'User Management' ? 'selected' : '') + '>User Management</option>' +
              '<option value="RBAC" ' + (this.auditModule === 'RBAC' ? 'selected' : '') + '>RBAC</option>' +
              '<option value="Patient Management" ' + (this.auditModule === 'Patient Management' ? 'selected' : '') + '>Patient Management</option>' +
              '<option value="Health Monitoring" ' + (this.auditModule === 'Health Monitoring' ? 'selected' : '') + '>Health Monitoring</option>' +
            '</select>' +
            '<input type="search" id="aud-search" class="form-control form-control-sm" style="width:220px;" placeholder="Search audit history..." value="' + UI.escapeHtml(this.auditSearch) + '" />' +
          '</div>' +
        '</div>' +
        '<div id="usr-audit-wrap"><div class="p-4 text-center text-muted small"><span class="spinner-border spinner-border-sm me-2"></span>Loading audit trail...</div></div>' +
      '</div>';

    this.bindEvents();
    await Promise.all([this.fetchUsers(), this.fetchAudits()]);
  },

  fetchUsers: async function () {
    const wrap = document.getElementById('usr-table-wrap');
    try {
      const qs = new URLSearchParams();
      if (this.roleFilter !== 'all') qs.set('role', this.roleFilter);
      if (this.statusFilter !== 'all') qs.set('status', this.statusFilter);
      if (this.search.trim()) qs.set('search', this.search.trim());
      const res = await window.App.ApiClient.request('/users/?' + qs.toString());
      this.users = (res.data && res.data.results) || [];
      this.renderTable();
    } catch (err) {
      if (wrap) wrap.innerHTML = '<div class="alert alert-danger m-3 small">' + window.App.UI.escapeHtml(err.message) + '</div>';
    }
  },

  fetchAudits: async function () {
    const wrap = document.getElementById('usr-audit-wrap');
    try {
      const qs = new URLSearchParams();
      if (this.auditModule !== 'all') qs.set('module_name', this.auditModule);
      if (this.auditSearch.trim()) qs.set('search', this.auditSearch.trim());
      const res = await window.App.ApiClient.request('/audit-logs/?' + qs.toString());
      this.audits = (res.data && res.data.results) || [];
      this.renderAuditsTable();
    } catch (err) {
      if (wrap) wrap.innerHTML = '<div class="alert alert-danger m-3 small">' + window.App.UI.escapeHtml(err.message) + '</div>';
    }
  },

  invitationBadge: function (invStatus) {
    const map = {
      Accepted: 'bg-success-subtle text-success-emphasis',
      Pending: 'bg-warning-subtle text-warning-emphasis',
      Expired: 'bg-danger-subtle text-danger-emphasis',
      Revoked: 'bg-secondary-subtle text-secondary-emphasis',
      Provisioned: 'bg-info-subtle text-info-emphasis'
    };
    return '<span class="badge ' + (map[invStatus] || 'bg-light text-dark') + '">' + window.App.UI.escapeHtml(invStatus || 'None') + '</span>';
  },

  renderTable: function () {
    const wrap = document.getElementById('usr-table-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    const current = window.App.Auth.getCurrentUser();

    if (!this.users.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-users-slash"></i><div>No users match your search or filters.</div></div>';
      return;
    }

    const rows = this.users.map((u) => {
      const isSelf = current && current.userId === u.user_code;
      const isPending = u.account_status === 'Pending';
      const isActive = u.account_status === 'Active';

      return '<tr>' +
        '<td><code>' + UI.escapeHtml(u.user_code) + '</code></td>' +
        '<td><div class="d-flex align-items-center gap-2"><span class="avatar-circle" style="width:32px;height:32px;font-size:0.75rem;background:' + UI.escapeHtml(u.avatar_color || '#142D4E') + ';">' + UI.getInitials(u.full_name) + '</span><div><div class="fw-semibold">' + UI.escapeHtml(u.full_name) + (isSelf ? ' <span class="badge bg-info-subtle text-info-emphasis">You</span>' : '') + '</div><div class="small text-muted">' + UI.escapeHtml(u.department || '') + '</div></div></div></td>' +
        '<td>' + UI.escapeHtml(u.email) + '</td>' +
        '<td><span class="badge bg-primary-subtle text-primary-emphasis">' + UI.escapeHtml(u.role) + '</span></td>' +
        '<td>' + UI.statusPill(u.account_status) + '</td>' +
        '<td>' + this.invitationBadge(u.invitation_status) + '</td>' +
        '<td class="text-muted text-nowrap small">' + UI.escapeHtml(u.last_login ? String(u.last_login).replace('T', ' ').slice(0, 16) : 'Never') + '</td>' +
        (this.staffOnly
          ? '<td><button type="button" class="btn btn-sm btn-outline-primary usr-patients-btn" data-id="' + u.id + '"><i class="fa-solid fa-hospital-user me-1"></i>' + UI.escapeHtml(u.assigned_patient_count || 0) + ' assigned</button></td>'
          : '') +
        '<td class="text-nowrap">' +
          '<div class="btn-group btn-group-sm">' +
            '<button type="button" class="btn btn-outline-primary usr-activity-btn" data-id="' + u.id + '" title="View Account Activity"><i class="fa-solid fa-chart-line"></i></button>' +
            '<button type="button" class="btn btn-outline-secondary usr-edit-btn" data-id="' + u.id + '" title="Edit User / Change Role"><i class="fa-solid fa-pen"></i></button>' +
            (this.staffOnly
              ? '<button type="button" class="btn btn-outline-danger usr-revoke-sessions-btn" data-id="' + u.id + '" title="Reset Access: revoke all active sessions"><i class="fa-solid fa-key"></i></button>'
              : '') +
            (isPending
              ? '<button type="button" class="btn btn-outline-info usr-resend-btn" data-id="' + u.id + '" title="Resend Invitation Email"><i class="fa-solid fa-paper-plane"></i></button>'
              : '') +
            (!isPending
              ? '<button type="button" class="btn ' + (isActive ? 'btn-outline-warning' : 'btn-outline-success') + ' usr-toggle-btn" data-id="' + u.id + '" ' + (isSelf ? 'disabled' : '') + ' title="' + (isActive ? 'Deactivate Account' : 'Activate Account') + '"><i class="fa-solid ' + (isActive ? 'fa-user-slash' : 'fa-user-check') + '"></i></button>'
              : '<button type="button" class="btn btn-outline-danger usr-revoke-btn" data-id="' + u.id + '" title="Revoke Pending Account"><i class="fa-solid fa-ban"></i></button>') +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');

    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-hover align-middle">' +
          '<thead><tr><th>User ID</th><th>Personnel</th><th>Email</th><th>Role</th><th>Status</th><th>Invitation</th><th>Last Login</th>' +
            (this.staffOnly ? '<th>Patient Assignments</th>' : '') + '<th>Actions</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';

    const self = this;
    wrap.querySelectorAll('.usr-activity-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.openActivityModal(Number(btn.getAttribute('data-id')));
      });

      wrap.querySelectorAll('.usr-patients-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const user = self.users.find(function (item) { return item.id === Number(btn.getAttribute('data-id')); });
          if (user) self.openStaffAssignmentsModal(user);
        });
      });

      wrap.querySelectorAll('.usr-revoke-sessions-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const user = self.users.find(function (item) { return item.id === Number(btn.getAttribute('data-id')); });
          if (!user) return;
          UI.confirmDialog({
            title: 'Reset Staff Access',
            message: 'Revoke all active sessions for ' + user.full_name + '? Their current browsers will be signed out immediately.',
            btnClass: 'btn-danger',
            confirmText: 'Revoke Sessions',
            onConfirm: async function () {
              try {
                const response = await window.App.ApiClient.request('/users/' + user.id + '/revoke-sessions/', {
                  method: 'POST',
                  body: {},
                });
                UI.showToast(response.message || 'Staff sessions revoked.', 'success');
                await self.fetchAudits();
              } catch (error) {
                UI.showToast(error.message || 'Unable to revoke staff sessions.', 'error');
              }
            },
          });
        });
      });
    });

    wrap.querySelectorAll('.usr-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const u = self.users.find(function (item) { return item.id === Number(btn.getAttribute('data-id')); });
        if (u) self.openEditModal(u);
      });
    });

    wrap.querySelectorAll('.usr-resend-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const u = self.users.find(function (item) { return item.id === Number(btn.getAttribute('data-id')); });
        if (!u) return;
        UI.confirmDialog({
          title: 'Resend Invitation Email',
          message: 'Invalidate any previous invitation token and send a new single-use activation link to ' + u.email + '?',
          btnClass: 'btn-info',
          confirmText: 'Resend Invitation',
          onConfirm: async function () {
            try {
              const res = await window.App.ApiClient.request('/users/' + u.id + '/resend-invitation/', { method: 'POST', body: {} });
              UI.showToast(res.message || 'Invitation resent.', 'success');
              await Promise.all([self.fetchUsers(), self.fetchAudits()]);
            } catch (err) {
              UI.showToast(err.message || 'Failed to resend invitation.', 'error');
            }
          }
        });
      });
    });

    wrap.querySelectorAll('.usr-toggle-btn, .usr-revoke-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const u = self.users.find(function (item) { return item.id === Number(btn.getAttribute('data-id')); });
        if (!u) return;
        const isDeactivate = u.account_status !== 'Inactive';
        const nextStatus = isDeactivate ? 'Inactive' : 'Active';
        UI.confirmDialog({
          title: isDeactivate ? 'Deactivate Account & Revoke Sessions' : 'Activate Account',
          message: isDeactivate
            ? 'Deactivate ' + u.full_name + ' (' + u.role + ')? All active sessions will be revoked immediately, future logins will be blocked, and prior audit logs will remain preserved.'
            : 'Reactivate account for ' + u.full_name + ' (' + u.role + ')?',
          btnClass: isDeactivate ? 'btn-warning' : 'btn-success',
          confirmText: isDeactivate ? 'Deactivate Account' : 'Activate Account',
          onConfirm: async function () {
            try {
              const res = await window.App.ApiClient.request('/users/' + u.id + '/status/', {
                method: 'PATCH',
                body: { account_status: nextStatus }
              });
              UI.showToast(res.message || 'Account updated.', 'info');
              await Promise.all([self.fetchUsers(), self.fetchAudits()]);
            } catch (err) {
              UI.showToast(err.message || 'Status update failed.', 'error');
            }
          }
        });
      });
    });
  },

  renderAuditsTable: function () {
    const wrap = document.getElementById('usr-audit-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    if (!this.audits.length) {
      wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-clipboard"></i><div>No audit records match your filters.</div></div>';
      return;
    }
    const rows = this.audits.slice(0, 35).map(function (a) {
      return '<tr>' +
        '<td><code>' + UI.escapeHtml(a.log_id) + '</code></td>' +
        '<td class="fw-semibold">' + UI.escapeHtml(a.actor_identifier) + '</td>' +
        '<td>' + UI.escapeHtml(a.action) + '</td>' +
        '<td><span class="badge bg-light text-dark border">' + UI.escapeHtml(a.module_name) + '</span></td>' +
        '<td><code>' + UI.escapeHtml(a.record_id || '-') + '</code></td>' +
        '<td>' + UI.statusPill(a.status) + '</td>' +
        '<td class="text-muted text-nowrap small">' + UI.escapeHtml(String(a.timestamp || '').replace('T', ' ').slice(0, 19)) + '</td>' +
      '</tr>';
    }).join('');
    wrap.innerHTML =
      '<div class="table-responsive">' +
        '<table class="table table-clean table-sm align-middle">' +
          '<thead><tr><th>Audit ID</th><th>Actor</th><th>Action</th><th>Module</th><th>Target</th><th>Status</th><th>Timestamp</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>';
  },

  openInviteModal: function (defaultRole) {
    const UI = window.App.UI;
    const selectedRole = defaultRole || 'Doctor';
    UI.showModal({
      title: 'Invite Authorized Personnel',
      bodyHtml:
        '<form id="usr-invite-form" novalidate>' +
          '<p class="small text-muted">An encrypted single-use activation link will be sent to the user\'s email. They must verify their email via 6-digit OTP and set their own password before signing in.</p>' +
          '<div class="mb-3"><label class="form-label small fw-semibold" for="inv-name">Full Name *</label><input type="text" class="form-control form-control-sm" id="inv-name" placeholder="e.g. Dr. Priya Nair" required /></div>' +
          '<div class="mb-3"><label class="form-label small fw-semibold" for="inv-email">Official Email Address *</label><input type="email" class="form-control form-control-sm" id="inv-email" placeholder="doctor@hospital.org" required /></div>' +
          '<div class="row g-2 mb-2">' +
            '<div class="col-sm-6">' +
              '<label class="form-label small fw-semibold" for="inv-role">Authorized Role *</label>' +
              '<select class="form-select form-select-sm" id="inv-role">' +
                '<option value="Doctor" ' + (selectedRole === 'Doctor' ? 'selected' : '') + '>Doctor</option>' +
                '<option value="Healthcare Staff" ' + (selectedRole === 'Healthcare Staff' ? 'selected' : '') + '>Healthcare Staff</option>' +
                '<option value="Security Personnel">Security Personnel</option>' +
                '<option value="Auditor">Auditor (read-only metadata)</option>' +
              '</select>' +
            '</div>' +
            '<div class="col-sm-6">' +
              '<label class="form-label small fw-semibold" for="inv-dept">Department</label>' +
              '<input type="text" class="form-control form-control-sm" id="inv-dept" value="Hospital Operations" />' +
            '</div>' +
          '</div>' +
          '<div id="inv-modal-err" class="alert alert-danger py-2 small mt-2 d-none"></div>' +
        '</form>',
      footerHtml:
        '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>' +
        '<button type="button" class="btn btn-medical" id="inv-send-btn"><i class="fa-solid fa-paper-plane me-1"></i>Send Invitation Email</button>',
      onMount: (modalEl, bsModal) => {
        const sendBtn = modalEl.querySelector('#inv-send-btn');
        sendBtn.addEventListener('click', async () => {
          const errEl = modalEl.querySelector('#inv-modal-err');
          const payload = {
            full_name: modalEl.querySelector('#inv-name').value.trim(),
            email: modalEl.querySelector('#inv-email').value.trim(),
            role: modalEl.querySelector('#inv-role').value,
            department: modalEl.querySelector('#inv-dept').value.trim()
          };
          errEl.classList.add('d-none');
          sendBtn.disabled = true;
          sendBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Sending...';
          try {
            const res = await window.App.ApiClient.request('/users/', { method: 'POST', body: payload });
            UI.showToast(res.message || 'Invitation sent.', 'success');
            bsModal.hide();
            await Promise.all([this.fetchUsers(), this.fetchAudits()]);
          } catch (err) {
            errEl.textContent = err.message || 'Failed to invite user.';
            errEl.classList.remove('d-none');
          } finally {
            sendBtn.disabled = false;
            sendBtn.innerHTML = '<i class="fa-solid fa-paper-plane me-1"></i>Send Invitation Email';
          }
        });
      }
    });
  },

  openEditModal: function (existing) {
    const UI = window.App.UI;
    const roles = ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'];

    UI.showModal({
      title: 'Edit User & Role — ' + existing.user_code,
      bodyHtml:
        '<form id="usr-edit-form" novalidate>' +
          '<div class="mb-3"><label class="form-label small fw-semibold" for="ue-name">Full Name *</label><input type="text" class="form-control form-control-sm" id="ue-name" value="' + UI.escapeHtml(existing.full_name) + '" required /></div>' +
          '<div class="mb-3"><label class="form-label small fw-semibold">Registered Email (Locked)</label><input type="email" class="form-control form-control-sm" value="' + UI.escapeHtml(existing.email) + '" disabled /></div>' +
          '<div class="row g-2 mb-2">' +
            '<div class="col-6"><label class="form-label small fw-semibold" for="ue-role">Role Clearance</label><select class="form-select form-select-sm" id="ue-role">' +
              roles.map(function (r) { return '<option value="' + r + '" ' + (existing.role === r ? 'selected' : '') + '>' + r + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="col-6"><label class="form-label small fw-semibold" for="ue-dept">Department</label><input type="text" class="form-control form-control-sm" id="ue-dept" value="' + UI.escapeHtml(existing.department || '') + '" /></div>' +
          '</div>' +
          '<div id="ue-err" class="alert alert-danger py-2 small mt-2 d-none"></div>' +
        '</form>',
      footerHtml:
        '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>' +
        '<button type="button" class="btn btn-medical" id="ue-save-btn">Save Changes</button>',
      onMount: (modalEl, bsModal) => {
        const saveBtn = modalEl.querySelector('#ue-save-btn');
        saveBtn.addEventListener('click', async () => {
          const errEl = modalEl.querySelector('#ue-err');
          const nextRole = modalEl.querySelector('#ue-role').value;
          const payload = {
            full_name: modalEl.querySelector('#ue-name').value.trim(),
            role: nextRole,
            department: modalEl.querySelector('#ue-dept').value.trim()
          };
          const performSave = async () => {
            errEl.classList.add('d-none');
            saveBtn.disabled = true;
            try {
              const res = await window.App.ApiClient.request('/users/' + existing.id + '/', { method: 'PATCH', body: payload });
              UI.showToast(res.message || 'User updated.', 'success');
              bsModal.hide();
              await Promise.all([this.fetchUsers(), this.fetchAudits()]);
            } catch (err) {
              errEl.textContent = err.message || 'Update failed.';
              errEl.classList.remove('d-none');
            } finally {
              saveBtn.disabled = false;
            }
          };

          if (nextRole !== existing.role) {
            UI.confirmDialog({
              title: 'Authorize Role Change',
              message: 'Change role for ' + existing.full_name + ' from "' + existing.role + '" to "' + nextRole + '"? This action is recorded in the audit log.',
              btnClass: 'btn-primary',
              confirmText: 'Confirm Role Change',
              onConfirm: performSave
            });
          } else {
            await performSave();
          }
        });
      }
    });
  },

  openActivityModal: async function (userId) {
    const UI = window.App.UI;
    try {
      const res = await window.App.ApiClient.request('/users/' + userId + '/activity/');
      const d = res.data || {};
      const u = d.user || {};
      const sessions = d.sessions || [];
      const audits = d.audit_logs || [];

      UI.showModal({
        title: 'Account Activity & Audit History — ' + (u.user_code || ''),
        size: 'modal-lg',
        bodyHtml:
          '<div class="d-flex justify-content-between align-items-center mb-3 pb-2 border-bottom">' +
            '<div><div class="fw-bold">' + UI.escapeHtml(u.full_name) + '</div><div class="small text-muted">' + UI.escapeHtml(u.email) + ' &bull; ' + UI.escapeHtml(u.role) + '</div></div>' +
            UI.statusPill(u.account_status) +
          '</div>' +
          '<h6 class="fw-bold small text-uppercase text-muted">Recent Sessions</h6>' +
          '<div class="table-responsive mb-3" style="max-height:160px;overflow-y:auto;">' +
            '<table class="table table-sm table-clean">' +
              '<thead><tr><th>Status</th><th>Method</th><th>IP Address</th><th>Login Time</th></tr></thead>' +
              '<tbody>' + (sessions.length ? sessions.map(function (s) {
                return '<tr><td>' + UI.statusPill(s.session_status) + '</td><td>' + UI.escapeHtml(s.auth_method) + '</td><td><code>' + UI.escapeHtml(s.ip_address || '-') + '</code></td><td class="small">' + UI.escapeHtml(String(s.login_time || '').replace('T', ' ').slice(0, 19)) + '</td></tr>';
              }).join('') : '<tr><td colspan="4" class="text-muted text-center">No sessions recorded.</td></tr>') + '</tbody>' +
            '</table>' +
          '</div>' +
          '<h6 class="fw-bold small text-uppercase text-muted">Preserved Audit Trail (' + audits.length + ')</h6>' +
          '<div class="table-responsive" style="max-height:220px;overflow-y:auto;">' +
            '<table class="table table-sm table-clean">' +
              '<thead><tr><th>Audit ID</th><th>Action</th><th>Actor</th><th>Status</th><th>Timestamp</th></tr></thead>' +
              '<tbody>' + (audits.length ? audits.map(function (a) {
                return '<tr><td><code>' + UI.escapeHtml(a.log_id) + '</code></td><td>' + UI.escapeHtml(a.action) + '</td><td>' + UI.escapeHtml(a.actor_identifier) + '</td><td>' + UI.statusPill(a.status) + '</td><td class="small">' + UI.escapeHtml(String(a.timestamp || '').replace('T', ' ').slice(0, 19)) + '</td></tr>';
              }).join('') : '<tr><td colspan="5" class="text-muted text-center">No audit events yet.</td></tr>') + '</tbody>' +
            '</table>' +
          '</div>',
        footerHtml: '<button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>'
      });
    } catch (err) {
      UI.showToast(err.message || 'Could not load user activity.', 'error');
    }
  },

  openStaffAssignmentsModal: async function (staff) {
    const UI = window.App.UI;
    try {
      const response = await window.App.ApiClient.request('/users/' + staff.id + '/assigned-patients/');
      const assigned = response.data.results || [];
      const patientsByCode = new Map();
      (window.App.Store.state.patients || []).forEach((patient) => patientsByCode.set(patient.id, patient));
      assigned.forEach((patient) => patientsByCode.set(patient.patient_code, window.App.Store.mapPatient(patient)));
      const assignedCodes = new Set(assigned.map((patient) => patient.patient_code));
      const patients = Array.from(patientsByCode.values()).sort((a, b) => a.name.localeCompare(b.name));
      const inactive = staff.account_status !== 'Active';

      UI.showModal({
        title: 'Patient Assignments — ' + staff.user_code,
        size: 'modal-lg',
        bodyHtml:
          '<div class="d-flex justify-content-between align-items-center mb-3">' +
            '<div><div class="fw-semibold">' + UI.escapeHtml(staff.full_name) + '</div><div class="small text-muted">' + UI.escapeHtml(staff.email) + '</div></div>' +
            UI.statusPill(staff.account_status) +
          '</div>' +
          '<p class="small text-muted">Changes affect only this staff member. Other patient assignments remain unchanged.</p>' +
          (inactive ? '<div class="alert alert-warning small">Activate this account before changing patient assignments.</div>' : '') +
          (patients.length
            ? '<div class="border rounded p-2" style="max-height:360px;overflow:auto;">' +
              patients.map((patient) =>
                '<label class="form-check border-bottom py-2 ps-5">' +
                  '<input class="form-check-input staff-patient-assignment" type="checkbox" value="' + UI.escapeHtml(patient.id) + '" ' +
                    (assignedCodes.has(patient.id) ? 'checked' : '') + (inactive ? ' disabled' : '') + ' />' +
                  '<span class="form-check-label fw-semibold">' + UI.escapeHtml(patient.name) + '</span>' +
                  '<span class="small text-muted ms-2"><code>' + UI.escapeHtml(patient.id) + '</code> · ' + UI.escapeHtml(patient.status) + '</span>' +
                '</label>'
              ).join('') + '</div>'
            : '<div class="empty-state"><i class="fa-solid fa-hospital-user"></i><div>No active patient records are available.</div></div>'),
        footerHtml:
          '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button>' +
          '<button type="button" class="btn btn-primary-navy" id="staff-assignments-save"' + (inactive ? ' disabled' : '') + '>Save Assignments</button>',
        onMount: (modalEl, bsModal) => {
          modalEl.querySelector('#staff-assignments-save').addEventListener('click', async () => {
            const patientCodes = Array.from(modalEl.querySelectorAll('.staff-patient-assignment:checked'))
              .map((input) => input.value);
            try {
              const saved = await window.App.ApiClient.request('/users/' + staff.id + '/patient-assignments/', {
                method: 'PUT',
                body: { patient_codes: patientCodes },
              });
              UI.showToast(saved.message || 'Patient assignments updated.', 'success');
              bsModal.hide();
              await this.fetchUsers();
              await this.fetchAudits();
            } catch (error) {
              UI.showToast(error.message || 'Unable to update patient assignments.', 'error');
            }
          });
        },
      });
    } catch (error) {
      UI.showToast(error.message || 'Unable to load staff patient assignments.', 'error');
    }
  },

  bindEvents: function () {
    const self = this;
    document.getElementById('usr-search').addEventListener('input', function (e) {
      self.search = e.target.value;
      self.fetchUsers();
    });
    const roleFilter = document.getElementById('usr-role-filter');
    if (roleFilter && !this.staffOnly) roleFilter.addEventListener('change', function (e) {
      self.roleFilter = e.target.value;
      self.fetchUsers();
    });
    document.getElementById('usr-status-filter').addEventListener('change', function (e) {
      self.statusFilter = e.target.value;
      self.fetchUsers();
    });
    document.getElementById('aud-mod-filter').addEventListener('change', function (e) {
      self.auditModule = e.target.value;
      self.fetchAudits();
    });
    document.getElementById('aud-search').addEventListener('input', function (e) {
      self.auditSearch = e.target.value;
      self.fetchAudits();
    });
    document.getElementById('usr-invite-btn').addEventListener('click', function () {
      self.openInviteModal(self.staffOnly ? 'Healthcare Staff' : null);
    });
    document.getElementById('usr-refresh-btn').addEventListener('click', function () {
      self.fetchUsers();
      self.fetchAudits();
    });
  }
};
