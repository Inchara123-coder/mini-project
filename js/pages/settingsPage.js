/* ==========================================================================
   MedShield AI — Profile & System Settings Page (API-Backed Sessions & Auth)
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Settings = {
  sessions: [],

  render: async function (container) {
    const UI = window.App.UI;
    const user = window.App.Auth.getCurrentUser() || {};
    const prefs = window.App.Store.prefs;
    const isAdmin = window.App.Auth.isAdmin();
    const avatarChoices = ['#142D4E', '#2878C7', '#16A34A', '#EA580C', '#7C3AED'];

    container.innerHTML =
      '<div class="row g-3">' +
        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card h-100">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-user-pen text-primary me-2"></i>Authenticated User Profile</h3></div>' +
            '<div class="ui-card-body">' +
              '<div class="d-flex align-items-center gap-3 mb-4">' +
                '<span class="avatar-circle" id="set-avatar-preview" style="width:54px;height:54px;font-size:1.1rem;background:' + UI.escapeHtml(user.avatarColor || '#142D4E') + ';">' + UI.getInitials(user.fullName) + '</span>' +
                '<div>' +
                  '<div class="fw-bold">' + UI.escapeHtml(user.fullName) + '</div>' +
                  '<div class="small text-muted">' + UI.escapeHtml(user.role) + ' &bull; <code>' + UI.escapeHtml(user.userId || '') + '</code></div>' +
                  '<div class="d-flex gap-2 mt-2">' +
                    avatarChoices.map(function (col) {
                      return '<button type="button" class="btn btn-sm rounded-circle p-0 avatar-color-pick" data-color="' + col + '" style="width:22px;height:22px;background:' + col + ';border:2px solid ' + (user.avatarColor === col ? '#38BDF8' : 'transparent') + ';" title="Select avatar color"></button>';
                    }).join('') +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<form id="set-profile-form">' +
                '<div class="mb-2">' +
                  '<label class="form-label small fw-semibold" for="set-fullname">Full Name</label>' +
                  '<input type="text" class="form-control form-control-sm" id="set-fullname" value="' + UI.escapeHtml(user.fullName || '') + '" required />' +
                '</div>' +
                '<div class="mb-2">' +
                  '<label class="form-label small fw-semibold" for="set-dept">Department</label>' +
                  '<input type="text" class="form-control form-control-sm" id="set-dept" value="' + UI.escapeHtml(user.department || '') + '" />' +
                '</div>' +
                '<div class="mb-3">' +
                  '<label class="form-label small fw-semibold" for="set-email">Registered Email (Admin-Managed)</label>' +
                  '<input type="email" class="form-control form-control-sm" id="set-email" value="' + UI.escapeHtml(user.email || '') + '" disabled />' +
                '</div>' +
                '<button type="submit" class="btn btn-sm btn-medical"><i class="fa-solid fa-floppy-disk me-1"></i>Save Profile</button>' +
              '</form>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="col-12 col-lg-6">' +
          '<div class="ui-card mb-3">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-palette text-primary me-2"></i>Appearance Settings</h3></div>' +
            '<div class="ui-card-body">' +
              '<div class="d-flex gap-3">' +
                '<button type="button" class="btn flex-fill ' + (prefs.theme === 'light' ? 'btn-primary-navy' : 'btn-outline-secondary') + '" id="set-theme-light"><i class="fa-solid fa-sun me-2"></i>Light Mode</button>' +
                '<button type="button" class="btn flex-fill ' + (prefs.theme === 'dark' ? 'btn-primary-navy' : 'btn-outline-secondary') + '" id="set-theme-dark"><i class="fa-solid fa-moon me-2"></i>Dark Mode</button>' +
              '</div>' +
            '</div>' +
          '</div>' +

          '<div class="ui-card">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-server text-primary me-2"></i>Backend API Target</h3></div>' +
            '<div class="ui-card-body">' +
              '<label class="form-label small fw-semibold" for="set-api-mode">Active API Backend</label>' +
              '<select id="set-api-mode" class="form-select form-select-sm mb-2">' +
                '<option value="node-rest" ' + (window.App.ApiClient.getMode() !== 'django-rest' ? 'selected' : '') + '>Node.js SQLite Backend (http://localhost:4173/api)</option>' +
                '<option value="django-rest" ' + (window.App.ApiClient.getMode() === 'django-rest' ? 'selected' : '') + '>Python Django REST + MySQL (http://127.0.0.1:8000/api)</option>' +
              '</select>' +
              '<div class="input-group input-group-sm">' +
                '<input type="text" id="set-api-url" class="form-control" value="' + UI.escapeHtml(window.App.ApiClient.getBaseUrl()) + '" />' +
                '<button type="button" class="btn btn-outline-primary" id="set-test-api-btn">Test Connection</button>' +
              '</div>' +
              '<div id="set-api-status" class="form-text small mt-1">HTTP-only cookies + CSRF enforcement active.</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="col-12">' +
          '<div class="ui-card">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-shield-halved text-primary me-2"></i>Password Security &amp; Active Sessions</h3></div>' +
            '<div class="ui-card-body">' +
              '<div class="row g-2 mb-3 small">' +
                '<div class="col-sm-4"><div class="p-2 rounded border"><div class="text-muted">Role Clearance</div><div class="fw-semibold">' + UI.escapeHtml(user.role) + '</div></div></div>' +
                '<div class="col-sm-4"><div class="p-2 rounded border"><div class="text-muted">Account Status</div><div>' + UI.statusPill(user.status || 'Active') + '</div></div></div>' +
                '<div class="col-sm-4"><div class="p-2 rounded border"><div class="text-muted">Authentication</div><div class="fw-semibold">Password + Email OTP (HTTP-Only Cookie)</div></div></div>' +
              '</div>' +

              '<h4 class="h6 fw-bold mb-2">Change Password</h4>' +
              '<form id="set-password-form" class="row g-2 mb-4" novalidate>' +
                '<div class="col-sm-4"><input type="password" id="set-pass-curr" class="form-control form-control-sm" placeholder="Current password" required /></div>' +
                '<div class="col-sm-4"><input type="password" id="set-pass-new" class="form-control form-control-sm" placeholder="New strong password (8+ chars)" required /></div>' +
                '<div class="col-sm-4 d-flex gap-2">' +
                  '<input type="password" id="set-pass-conf" class="form-control form-control-sm" placeholder="Confirm password" required />' +
                  '<button type="submit" class="btn btn-sm btn-primary-navy text-nowrap">Update</button>' +
                '</div>' +
              '</form>' +

              '<h4 class="h6 fw-bold mb-2">Your Login Sessions</h4>' +
              '<div id="set-sessions-wrap" class="table-responsive"><div class="text-muted small">Loading session log...</div></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="col-12">' +
          '<div class="ui-card">' +
            '<div class="ui-card-header"><h3 class="ui-card-title"><i class="fa-solid fa-fingerprint text-primary me-2"></i>Additional Authentication &amp; Session Controls</h3></div>' +
            '<div class="ui-card-body">' +
              '<div id="set-mfa-status" class="small text-muted mb-3">Loading MFA status...</div>' +
              '<div class="d-flex flex-wrap gap-2">' +
                '<button type="button" class="btn btn-sm btn-outline-primary" id="set-totp-enable-btn">Set up authenticator</button>' +
                '<button type="button" class="btn btn-sm btn-outline-danger d-none" id="set-totp-disable-btn">Disable authenticator</button>' +
                '<button type="button" class="btn btn-sm btn-outline-primary" id="set-passkey-add-btn">Add passkey</button>' +
                '<button type="button" class="btn btn-sm btn-outline-secondary" id="set-reauth-btn">Reauthenticate</button>' +
                '<button type="button" class="btn btn-sm btn-outline-danger" id="set-logout-all-btn">Log out all devices</button>' +
              '</div>' +
              '<div id="set-totp-setup" class="d-none mt-3 p-3 border rounded">' +
                '<p class="small mb-1">Add this key to Google or Microsoft Authenticator. Keep it private.</p>' +
                '<code id="set-totp-secret" class="d-block user-select-all mb-2"></code>' +
                '<label for="set-totp-verify-code" class="form-label small fw-semibold">Enter the 6-digit authenticator code</label>' +
                '<div class="input-group input-group-sm"><input id="set-totp-verify-code" inputmode="numeric" maxlength="6" class="form-control" />' +
                '<button type="button" class="btn btn-primary-navy" id="set-totp-verify-btn">Verify and enable</button></div>' +
              '</div>' +
              '<div id="set-passkeys-list" class="small mt-3"></div>' +
              '<p class="text-muted small mt-3 mb-0">Email OTP remains required. Enrolled TOTP or passkeys are required as an additional login factor. Sensitive actions require fresh reauthentication.</p>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    this.bindEvents();
    this.loadSessions();
    this.loadMfaStatus();

    if (isAdmin) {
      // Keep clean separation; admin controls are in User Management
    }
  },

  loadSessions: async function () {
    const wrap = document.getElementById('set-sessions-wrap');
    if (!wrap) return;
    const UI = window.App.UI;
    try {
      const res = await window.App.ApiClient.request('/auth/sessions/');
      const rows = Array.isArray(res.data) ? res.data : ((res.data && res.data.results) || []);
      if (!rows.length) {
        wrap.innerHTML = '<div class="text-muted small">No session history recorded yet.</div>';
        return;
      }
      wrap.innerHTML =
        '<table class="table table-clean table-sm">' +
          '<thead><tr><th>Status</th><th>Method</th><th>IP Address</th><th>Login Time</th><th>Expires / Closed</th></tr></thead>' +
          '<tbody>' + rows.map(function (s) {
            return '<tr>' +
              '<td>' + UI.statusPill(s.session_status) + '</td>' +
              '<td>' + UI.escapeHtml(s.auth_method) + '</td>' +
              '<td><code>' + UI.escapeHtml(s.ip_address || '-') + '</code></td>' +
              '<td class="small">' + UI.escapeHtml(String(s.login_time || '').replace('T', ' ').slice(0, 19)) + '</td>' +
              '<td class="small">' + UI.escapeHtml(String(s.logout_time || s.expires_at || '').replace('T', ' ').slice(0, 19)) + '</td>' +
            '</tr>';
          }).join('') + '</tbody>' +
        '</table>';
    } catch (err) {
      wrap.innerHTML = '<div class="text-danger small">' + UI.escapeHtml(err.message) + '</div>';
    }
  },

  loadMfaStatus: async function () {
    const status = document.getElementById('set-mfa-status');
    const passkeys = document.getElementById('set-passkeys-list');
    if (!status || !passkeys) return;
    try {
      const data = await window.App.Auth.getMfaStatus();
      status.textContent = 'TOTP authenticator: ' + (data.totp_enabled ? 'enabled' : 'not enabled') +
        ' · Passkeys: ' + (data.passkeys || []).length;
      document.getElementById('set-totp-enable-btn').classList.toggle('d-none', Boolean(data.totp_enabled));
      document.getElementById('set-totp-disable-btn').classList.toggle('d-none', !data.totp_enabled);
      passkeys.innerHTML = (data.passkeys || []).map(function (item) {
        return '<div class="d-flex align-items-center gap-2 mt-2"><span>Passkey added ' +
          window.App.UI.escapeHtml(String(item.created_at || '').slice(0, 10)) + '</span>' +
          '<button type="button" class="btn btn-sm btn-outline-danger set-passkey-remove" data-passkey-id="' +
          window.App.UI.escapeHtml(item.id) + '">Remove</button></div>';
      }).join('');
      passkeys.querySelectorAll('.set-passkey-remove').forEach((button) => {
        button.addEventListener('click', async () => {
          const password = window.prompt('Confirm your password to remove this passkey.');
          if (!password) return;
          const totp = data.totp_enabled ? window.prompt('Enter your current authenticator code.') : '';
          const reauth = await window.App.Auth.reauthenticate(password, totp);
          if (!reauth.ok) return window.App.UI.showToast(reauth.message, 'error');
          try {
            await window.App.ApiClient.request('/auth/passkeys/' + encodeURIComponent(button.dataset.passkeyId) + '/', { method: 'DELETE' });
            window.App.UI.showToast('Passkey removed.', 'success');
            this.loadMfaStatus();
          } catch (err) {
            window.App.UI.showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      status.textContent = err.message || 'MFA status could not be loaded.';
    }
  },

  bindEvents: function () {
    const UI = window.App.UI;
    document.querySelectorAll('.avatar-color-pick').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        try {
          await window.App.Auth.updateCurrentProfile({ avatar_color: btn.getAttribute('data-color') });
          UI.showToast('Profile theme updated.', 'success');
          window.App.Router.refreshCurrentPage();
        } catch (err) {
          UI.showToast(err.message, 'error');
        }
      });
    });

    document.getElementById('set-profile-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await window.App.Auth.updateCurrentProfile({
          full_name: document.getElementById('set-fullname').value.trim(),
          department: document.getElementById('set-dept').value.trim()
        });
        UI.showToast('Profile updated successfully.', 'success');
        window.App.Router.refreshCurrentPage();
      } catch (err) {
        UI.showToast(err.message || 'Update failed.', 'error');
      }
    });

    document.getElementById('set-theme-light').addEventListener('click', function () {
      window.App.Store.applyTheme('light');
      window.App.Router.refreshCurrentPage();
    });
    document.getElementById('set-theme-dark').addEventListener('click', function () {
      window.App.Store.applyTheme('dark');
      window.App.Router.refreshCurrentPage();
    });

    document.getElementById('set-password-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const curr = document.getElementById('set-pass-curr').value;
      const p1 = document.getElementById('set-pass-new').value;
      const p2 = document.getElementById('set-pass-conf').value;
      try {
        const res = await window.App.ApiClient.request('/auth/change-password/', {
          method: 'POST',
          body: { current_password: curr, new_password: p1, confirm_password: p2 }
        });
        UI.showToast(res.message || 'Password updated.', 'success');
        e.target.reset();
      } catch (err) {
        UI.showToast(err.message || 'Password update failed.', 'error');
      }
    });

    document.getElementById('set-reauth-btn').addEventListener('click', async function () {
      const password = window.prompt('Enter your current password to reauthenticate.');
      if (!password) return;
      const mfaStatus = await window.App.Auth.getMfaStatus();
      const totp = mfaStatus.totp_enabled ? window.prompt('Enter your current authenticator code.') : '';
      const result = await window.App.Auth.reauthenticate(password, totp);
      UI.showToast(result.message || (result.ok ? 'Reauthentication successful.' : 'Reauthentication failed.'), result.ok ? 'success' : 'error');
    });

    document.getElementById('set-totp-enable-btn').addEventListener('click', async function () {
      const password = window.prompt('Confirm your current password to set up an authenticator.');
      if (!password) return;
      try {
        const status = await window.App.Auth.getMfaStatus();
        const totp = status.totp_enabled ? window.prompt('Enter your current authenticator code.') : '';
        const setup = await window.App.Auth.setupTotp(password, totp);
        document.getElementById('set-totp-secret').textContent = setup.secret;
        document.getElementById('set-totp-setup').classList.remove('d-none');
        UI.showToast('Add the displayed key to your authenticator, then verify a code.', 'info');
      } catch (err) {
        UI.showToast(err.message || 'Authenticator setup failed.', 'error');
      }
    });

    document.getElementById('set-totp-verify-btn').addEventListener('click', async function () {
      try {
        const response = await window.App.Auth.verifyTotpSetup(document.getElementById('set-totp-verify-code').value.trim());
        document.getElementById('set-totp-setup').classList.add('d-none');
        UI.showToast(response.message || 'Authenticator enabled.', 'success');
        thisPage.loadMfaStatus();
      } catch (err) {
        UI.showToast(err.message || 'Authenticator verification failed.', 'error');
      }
    });

    document.getElementById('set-totp-disable-btn').addEventListener('click', async function () {
      const password = window.prompt('Confirm your current password to disable the authenticator.');
      if (!password) return;
      const totp = window.prompt('Enter your current authenticator code.');
      if (!totp) return;
      try {
        const response = await window.App.Auth.disableTotp(password, totp);
        UI.showToast(response.message || 'Authenticator disabled.', 'success');
        thisPage.loadMfaStatus();
      } catch (err) {
        UI.showToast(err.message || 'Authenticator disable failed.', 'error');
      }
    });

    document.getElementById('set-passkey-add-btn').addEventListener('click', async function () {
      const password = window.prompt('Confirm your current password to add a passkey.');
      if (!password) return;
      const status = await window.App.Auth.getMfaStatus();
      const totp = status.totp_enabled ? window.prompt('Enter your current authenticator code.') : '';
      const result = await window.App.Auth.registerPasskey(password, totp);
      UI.showToast(result.message, result.ok ? 'success' : 'error');
      if (result.ok) thisPage.loadMfaStatus();
    });

    const thisPage = this;
    document.getElementById('set-logout-all-btn').addEventListener('click', async function () {
      if (!window.confirm('Revoke every active MedShield session on all devices?')) return;
      try {
        await window.App.Auth.logoutAllDevices();
        UI.showToast('All sessions were revoked.', 'success');
        window.App.Router.navigate('login');
      } catch (err) {
        UI.showToast(err.message || 'Unable to revoke sessions.', 'error');
      }
    });

    const modeSelect = document.getElementById('set-api-mode');
    const urlInput = document.getElementById('set-api-url');
    modeSelect.addEventListener('change', function () {
      window.App.ApiClient.setConfig(modeSelect.value);
      urlInput.value = window.App.ApiClient.getBaseUrl();
      UI.showToast('Switched API mode to ' + modeSelect.value, 'info');
    });
    document.getElementById('set-test-api-btn').addEventListener('click', async function () {
      const st = document.getElementById('set-api-status');
      const res = await window.App.ApiClient.testConnection(urlInput.value.trim());
      st.textContent = res.ok ? ('Backend reachable (HTTP ' + res.status + ').') : ('Unreachable: ' + (res.error || res.status));
    });
  }
};
