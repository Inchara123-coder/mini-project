/* ==========================================================================
   MedShield AI — Server-Enforced Authentication & RBAC Session Service
   Zero mock authentication. Zero hardcoded credentials. Uses HTTP-only session
   cookies + CSRF tokens verified on every backend request.
   ========================================================================== */

window.App = window.App || {};

window.App.Auth = {
  pendingChallenge: null,
  pendingFactor: null,
  pendingReset: null,
  currentUser: null,

  init: async function () {
    await window.App.ApiClient.ensureCsrf();
    try {
      const res = await window.App.ApiClient.request('/auth/profile/', {
        method: 'GET',
        skipAuthRedirect: true
      });
      if (res && res.data) {
        this.currentUser = this.normalizeUser(res.data);
      }
    } catch (_) {
      this.currentUser = null;
    }
  },

  normalizeUser: function (u) {
    if (!u) return null;
    return {
      id: u.id,
      userId: u.user_code,
      username: u.username,
      email: u.email,
      fullName: u.full_name,
      role: u.role,
      department: u.department,
      status: u.account_status || u.status,
      avatarColor: u.avatar_color || u.profile_picture || '#142D4E',
      roleRedirect: u.role_redirect || this.getRoleLandingRoute(u.role),
      lastLogin: u.last_login
    };
  },

  isAuthenticated: function () {
    return Boolean(this.currentUser);
  },

  hasPendingOtp: function () {
    return Boolean(this.pendingChallenge);
  },

  getCurrentUser: function () {
    return this.currentUser;
  },

  isAdmin: function () {
    return Boolean(this.currentUser && this.currentUser.role === 'Administrator');
  },

  getRoleLandingRoute: function (role) {
    const map = (window.App.Config && window.App.Config.authConfig && window.App.Config.authConfig.roleRedirects) || {};
    return map[role] || 'dashboard';
  },

  getOtpExpiryTimestamp: function (data) {
    const expiresAt = Date.parse(data && data.expires_at);
    const serverTime = Date.parse(data && data.server_time);
    if (Number.isFinite(expiresAt) && Number.isFinite(serverTime)) {
      return Date.now() + expiresAt - serverTime;
    }
    const configuredSeconds = window.App.Config && window.App.Config.authConfig
      ? Number(window.App.Config.authConfig.otpExpirySeconds)
      : 120;
    const expiresInSeconds = Number(data && data.expires_in_seconds) || configuredSeconds || 120;
    return Date.now() + expiresInSeconds * 1000;
  },

  canAccessRoute: function (routeId) {
    if (!this.currentUser) return false;
    const role = this.currentUser.role;
    if (role === 'Administrator') return true;
    if (routeId === 'patient-details') {
      return ['Doctor', 'Healthcare Staff'].includes(role);
    }
    const nav = (window.App.Config.navItems || []).find(function (n) { return n.id === routeId; });
    if (!nav || !Array.isArray(nav.roles)) return false;
    return nav.roles.includes(role);
  },

  evaluatePasswordStrength: function (password) {
    const p = String(password || '');
    const checks = {
      length: p.length >= 8,
      upper: /[A-Z]/.test(p),
      lower: /[a-z]/.test(p),
      digit: /[0-9]/.test(p),
      special: /[^A-Za-z0-9]/.test(p)
    };
    const score = Object.values(checks).filter(Boolean).length;
    let label = 'Very Weak';
    let color = '#DC2626';
    if (score === 2) { label = 'Weak'; color = '#EA580C'; }
    else if (score === 3) { label = 'Fair'; color = '#D97706'; }
    else if (score === 4) { label = 'Strong'; color = '#2878C7'; }
    else if (score === 5) { label = 'Very Strong'; color = '#16A34A'; }

    return { score: score, percent: score * 20, label: label, color: color, checks: checks };
  },

  loginStepOne: async function (email, password) {
    const emailClean = String(email || '').trim().toLowerCase();
    const passClean = String(password || '');
    if (!emailClean || !passClean) {
      return { ok: false, message: 'Please enter both email address and password.' };
    }

    try {
      const res = await window.App.ApiClient.request('/auth/login/', {
        method: 'POST',
        body: { email: emailClean, identifier: emailClean, password: passClean },
        skipAuthRedirect: true
      });
      const d = res.data || {};
      this.pendingChallenge = {
        challengeId: d.challenge_id,
        maskedEmail: d.email_hint || this.maskEmail(emailClean),
        expiresAt: this.getOtpExpiryTimestamp(d)
      };
      return {
        ok: true,
        requiresOtp: true,
        maskedEmail: this.pendingChallenge.maskedEmail,
        message: res.message
      };
    } catch (err) {
      return {
        ok: false,
        status: err.status,
        locked: err.status === 423,
        message: err.message || 'Authentication failed.'
      };
    }
  },

  resendOtp: async function () {
    if (!this.pendingChallenge) return { ok: false, message: 'No active OTP challenge.' };
    try {
      const res = await window.App.ApiClient.request('/auth/resend-otp/', {
        method: 'POST',
        body: { challenge_id: this.pendingChallenge.challengeId },
        skipAuthRedirect: true
      });
      const d = res.data || {};
      this.pendingChallenge.challengeId = d.challenge_id || this.pendingChallenge.challengeId;
      this.pendingChallenge.expiresAt = this.getOtpExpiryTimestamp(d);
      return { ok: true, message: res.message || 'A new 6-digit OTP has been sent to your email.' };
    } catch (err) {
      return { ok: false, message: err.message || 'Failed to resend OTP.' };
    }
  },

  verifyMfaChallenge: async function (otpCode) {
    if (!this.pendingChallenge) {
      return { ok: false, expiredSession: true, message: 'Verification challenge expired. Please sign in again.' };
    }
    try {
      const res = await window.App.ApiClient.request('/auth/verify-otp/', {
        method: 'POST',
        body: { challenge_id: this.pendingChallenge.challengeId, otp: String(otpCode || '').trim() },
        skipAuthRedirect: true
      });
      const d = res.data || {};
      if (d.requires_mfa) {
        this.pendingFactor = {
          challengeId: d.challenge_id,
          factors: d.factors || [],
          passkeyOptions: d.passkey_options || null,
          expiresAt: Date.now() + (d.expires_in_seconds || 300) * 1000
        };
        return { ok: true, requiresFactor: true, factors: this.pendingFactor.factors };
      }
      this.pendingChallenge = null;
      this.pendingFactor = null;
      this.currentUser = this.normalizeUser(d.user);
      const landing = d.role_redirect || this.getRoleLandingRoute(this.currentUser && this.currentUser.role);
      return { ok: true, user: this.currentUser, roleRedirect: landing };
    } catch (err) {
      return {
        ok: false,
        message: err.message || 'Invalid or expired OTP code.'
      };
    }
  },

  completeAdditionalFactor: async function (payload) {
    if (!this.pendingFactor) return { ok: false, message: 'Additional authentication challenge expired.' };
    try {
      const res = await window.App.ApiClient.request('/auth/mfa/login/verify/', {
        method: 'POST',
        body: Object.assign({ challenge_id: this.pendingFactor.challengeId }, payload || {}),
        skipAuthRedirect: true
      });
      const d = res.data || {};
      this.pendingChallenge = null;
      this.pendingFactor = null;
      this.currentUser = this.normalizeUser(d.user);
      return {
        ok: true,
        user: this.currentUser,
        roleRedirect: d.role_redirect || this.getRoleLandingRoute(this.currentUser && this.currentUser.role)
      };
    } catch (err) {
      return { ok: false, message: err.message || 'Additional authentication failed.' };
    }
  },

  verifyPasskeyLogin: async function () {
    if (!this.pendingFactor || !this.pendingFactor.passkeyOptions) {
      return { ok: false, message: 'No passkey challenge is available.' };
    }
    if (!window.isSecureContext) {
      return { ok: false, message: 'Passkeys require HTTPS or localhost. Open MedShield using the same secure site address where your passkey was registered.' };
    }
    if (!navigator.credentials || !navigator.credentials.get) {
      return { ok: false, message: 'This browser does not support passkey authentication.' };
    }
    try {
      const options = Object.assign({}, this.pendingFactor.passkeyOptions, {
        challenge: this.decodeBase64Url(this.pendingFactor.passkeyOptions.challenge),
        allowCredentials: (this.pendingFactor.passkeyOptions.allowCredentials || []).map(function (item) {
          return Object.assign({}, item, { id: this.decodeBase64Url(item.id) });
        }, this)
      });
      const credential = await navigator.credentials.get({ publicKey: options });
      const response = {
        id: credential.id,
        rawId: this.encodeBase64Url(credential.rawId),
        type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment || undefined,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          authenticatorData: this.encodeBase64Url(credential.response.authenticatorData),
          clientDataJSON: this.encodeBase64Url(credential.response.clientDataJSON),
          signature: this.encodeBase64Url(credential.response.signature),
          userHandle: credential.response.userHandle ? this.encodeBase64Url(credential.response.userHandle) : null
        }
      };
      return this.completeAdditionalFactor({ passkey_response: response });
    } catch (err) {
      if (err.name === 'NotAllowedError') {
        return {
          ok: false,
          message: 'No passkey was completed. Choose Windows Hello or “this device” to use a PC passkey. If your passkey is on your phone, scan the QR code and approve it there. Retry if the prompt times out.'
        };
      }
      if (err.name === 'SecurityError') {
        return {
          ok: false,
          message: 'This site address does not match the passkey. Open MedShield using the same address where it was registered (for example, localhost or 127.0.0.1).'
        };
      }
      if (err.name === 'AbortError') {
        return { ok: false, message: 'The passkey request was interrupted. Please try again.' };
      }
      return { ok: false, message: err.message || 'Passkey authentication failed.' };
    }
  },

  reauthenticate: async function (password, totp) {
    try {
      const res = await window.App.ApiClient.request('/auth/reauth/', {
        method: 'POST',
        body: { password: String(password || ''), totp: String(totp || '') }
      });
      return { ok: true, message: res.message };
    } catch (err) {
      return { ok: false, message: err.message || 'Reauthentication failed.' };
    }
  },

  promptAndReauthenticate: async function () {
    if (typeof window.prompt !== 'function') return false;
    const password = window.prompt('Reauthentication is required. Enter your current password.');
    if (!password) return false;
    let mfaStatus;
    try {
      mfaStatus = await this.getMfaStatus();
    } catch (_) {
      return false;
    }
    const totp = mfaStatus.totp_enabled ? window.prompt('Enter your current authenticator code.') : '';
    if (mfaStatus.totp_enabled && !totp) return false;
    const result = await this.reauthenticate(password, totp);
    if (!result.ok && window.App.UI) window.App.UI.showToast(result.message, 'error');
    return result.ok;
  },

  ensureRecentReauthentication: async function () {
    try {
      const result = await window.App.ApiClient.request('/auth/reauth/status/');
      if (!result.data || !result.data.required) return true;
      return this.promptAndReauthenticate();
    } catch (err) {
      return false;
    }
  },

  getMfaStatus: async function () {
    const res = await window.App.ApiClient.request('/auth/mfa/status/');
    return res.data || { totp_enabled: false, passkey_count: 0 };
  },

  setupTotp: async function (password, totp) {
    const res = await window.App.ApiClient.request('/auth/mfa/totp/setup/', {
      method: 'POST',
      body: { password: String(password || ''), totp: String(totp || '') }
    });
    return res.data;
  },

  verifyTotpSetup: async function (totp) {
    return window.App.ApiClient.request('/auth/mfa/totp/verify/', {
      method: 'POST',
      body: { totp: String(totp || '') }
    });
  },

  disableTotp: async function (password, totp) {
    return window.App.ApiClient.request('/auth/mfa/totp/disable/', {
      method: 'POST',
      body: { password: String(password || ''), totp: String(totp || '') }
    });
  },

  registerPasskey: async function (password, totp) {
    if (!window.isSecureContext) {
      return { ok: false, message: 'Passkeys require HTTPS or localhost. Open MedShield using its secure site address.' };
    }
    if (!navigator.credentials || !navigator.credentials.create) {
      return { ok: false, message: 'This browser does not support passkey registration.' };
    }
    try {
      const reauth = await this.reauthenticate(password, totp);
      if (!reauth.ok) return reauth;
      const optionsRes = await window.App.ApiClient.request('/auth/passkeys/register/options/', { method: 'POST', body: {} });
      const data = optionsRes.data;
      const publicKey = Object.assign({}, data.options, {
        challenge: this.decodeBase64Url(data.options.challenge),
        user: Object.assign({}, data.options.user, { id: this.decodeBase64Url(data.options.user.id) }),
        excludeCredentials: (data.options.excludeCredentials || []).map(function (item) {
          return Object.assign({}, item, { id: this.decodeBase64Url(item.id) });
        }, this)
      });
      const credential = await navigator.credentials.create({ publicKey: publicKey });
      const response = {
        id: credential.id,
        rawId: this.encodeBase64Url(credential.rawId),
        type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment || undefined,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          attestationObject: this.encodeBase64Url(credential.response.attestationObject),
          clientDataJSON: this.encodeBase64Url(credential.response.clientDataJSON),
          transports: credential.response.getTransports ? credential.response.getTransports() : []
        }
      };
      await window.App.ApiClient.request('/auth/passkeys/register/verify/', {
        method: 'POST',
        body: { challenge_id: data.challenge_id, response: response }
      });
      return { ok: true, message: 'Passkey registered successfully.' };
    } catch (err) {
      if (err.name === 'NotAllowedError') {
        return {
          ok: false,
          message: 'Passkey setup was cancelled or timed out. Try again and choose Windows Hello or this device to create a passkey on this PC.'
        };
      }
      if (err.name === 'SecurityError') {
        return {
          ok: false,
          message: 'This site address is not allowed for passkeys. Use the same address consistently, such as localhost instead of 127.0.0.1.'
        };
      }
      return { ok: false, message: err.message || 'Passkey registration failed.' };
    }
  },

  logoutAllDevices: async function () {
    const res = await window.App.ApiClient.request('/auth/logout-all/', { method: 'POST', body: {} });
    this.currentUser = null;
    this.pendingChallenge = null;
    this.pendingFactor = null;
    return res;
  },

  decodeBase64Url: function (value) {
    const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(text + '='.repeat((4 - text.length % 4) % 4));
    return Uint8Array.from(binary, function (char) { return char.charCodeAt(0); });
  },

  encodeBase64Url: function (buffer) {
    let binary = '';
    new Uint8Array(buffer).forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  },

  validateInvitation: async function (token) {
    try {
      const res = await window.App.ApiClient.request('/auth/invitation/?token=' + encodeURIComponent(token || ''), {
        method: 'GET',
        skipAuthRedirect: true
      });
      return { ok: true, invitation: res.data };
    } catch (err) {
      return { ok: false, message: err.message || 'Invalid or expired invitation link.' };
    }
  },

  sendInvitationOtp: async function (token, email) {
    try {
      const res = await window.App.ApiClient.request('/auth/invitation/send-otp/', {
        method: 'POST',
        body: { token: token, email: email },
        skipAuthRedirect: true
      });
      return { ok: true, data: res.data, message: res.message };
    } catch (err) {
      return { ok: false, message: err.message || 'Failed to send verification OTP email.' };
    }
  },

  acceptInvitation: async function (payload) {
    try {
      const res = await window.App.ApiClient.request('/auth/invitation/accept/', {
        method: 'POST',
        body: {
          token: payload.token,
          email: payload.email,
          challenge_id: payload.challengeId,
          otp: payload.otp,
          password: payload.password,
          confirm_password: payload.confirmPassword
        },
        skipAuthRedirect: true
      });
      return { ok: true, message: res.message, user: res.data && res.data.user };
    } catch (err) {
      return { ok: false, message: err.message || 'Account activation failed.' };
    }
  },

  requestPasswordReset: async function (email) {
    const emailClean = String(email || '').trim().toLowerCase();
    try {
      const res = await window.App.ApiClient.request('/auth/forgot-password/', {
        method: 'POST',
        body: { email: emailClean },
        skipAuthRedirect: true
      });
      const d = res.data || {};
      this.pendingReset = {
        email: emailClean,
        challengeId: d.challenge_id || ''
      };
      return { ok: true, message: res.message, challengeId: d.challenge_id || '' };
    } catch (err) {
      return { ok: false, message: err.message || 'Failed to initiate password reset.' };
    }
  },

  confirmPasswordReset: async function (challengeId, otpCode, newPassword, confirmPassword) {
    try {
      const res = await window.App.ApiClient.request('/auth/reset-password/', {
        method: 'POST',
        body: {
          challenge_id: challengeId || (this.pendingReset && this.pendingReset.challengeId) || '',
          otp: String(otpCode || '').trim(),
          new_password: newPassword,
          confirm_password: confirmPassword
        },
        skipAuthRedirect: true
      });
      this.pendingReset = null;
      return { ok: true, message: res.message };
    } catch (err) {
      return { ok: false, message: err.message || 'Password reset failed.' };
    }
  },

  updateCurrentProfile: async function (updates) {
    const res = await window.App.ApiClient.request('/auth/profile/update/', {
      method: 'PUT',
      body: updates
    });
    if (res && res.data) {
      this.currentUser = this.normalizeUser(res.data);
    }
    return this.currentUser;
  },

  logout: async function () {
    try {
      await window.App.ApiClient.request('/auth/logout/', { method: 'POST', skipAuthRedirect: true });
    } catch (_) {
      // Ignore network errors on logout cleanup
    }
    this.currentUser = null;
    this.pendingChallenge = null;
    this.pendingReset = null;
    window.App.Store.clear();
  },

  maskEmail: function (email) {
    const parts = String(email || '').split('@');
    if (parts.length !== 2) return String(email || '');
    const name = parts[0];
    return name.slice(0, 2) + '***@' + parts[1];
  }
};
