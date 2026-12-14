/* ==========================================================================
   MedShield AI — REST API Client (HTTP-Only Cookies + CSRF Protection)
   Works against same-origin Node SQLite server (/api) or Django REST API.
   ========================================================================== */

window.App = window.App || {};

window.App.ApiClient = {
  csrfTokenCache: '',

  isMockMode: function () {
    return false;
  },

  getMode: function () {
    return window.App.Config.api.mode || 'node-rest';
  },

  getBaseUrl: function () {
    if (this.getMode() === 'django-rest') {
      return (window.App.Config.api.djangoUrl || 'http://127.0.0.1:8000/api').replace(/\/+$/, '');
    }
    return (window.App.Config.api.baseUrl || '/api').replace(/\/+$/, '');
  },

  setConfig: function (mode, customUrl) {
    window.App.Config.api.mode = mode === 'django-rest' ? 'django-rest' : 'node-rest';
    if (customUrl) {
      const clean = customUrl.replace(/\/+$/, '');
      if (window.App.Config.api.mode === 'django-rest') {
        window.App.Config.api.djangoUrl = clean;
      } else {
        window.App.Config.api.baseUrl = clean;
      }
    }
  },

  readCookie: function (name) {
    if (typeof document === 'undefined' || !document.cookie) return '';
    const cookies = document.cookie.split(';');
    for (let i = 0; i < cookies.length; i++) {
      const idx = cookies[i].indexOf('=');
      if (idx === -1) continue;
      const k = cookies[i].slice(0, idx).trim();
      if (k === name) {
        return decodeURIComponent(cookies[i].slice(idx + 1).trim());
      }
    }
    return '';
  },

  getCsrfToken: function () {
    return this.readCookie('medshield_csrf') || this.readCookie('csrftoken') || this.csrfTokenCache || '';
  },

  ensureCsrf: async function () {
    const existing = this.getCsrfToken();
    if (existing) return existing;
    try {
      const res = await this.request('/auth/csrf/', { method: 'GET', skipAuthRedirect: true });
      if (res && res.data && res.data.csrf_token) {
        this.csrfTokenCache = res.data.csrf_token;
      }
    } catch (_) {
      // Ignore
    }
    return this.getCsrfToken();
  },

  testConnection: async function (baseUrl) {
    const clean = (baseUrl || this.getBaseUrl()).replace(/\/+$/, '');
    const probe = clean.includes(':8000') ? (clean + '/schema/') : (clean + '/auth/csrf/');
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 3500);
    try {
      const resp = await fetch(probe, { method: 'GET', credentials: 'include', signal: controller.signal });
      clearTimeout(timer);
      return { ok: resp.ok, status: resp.status };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, error: err.message || 'Backend unreachable' };
    }
  },

  uploadFile: async function (endpoint, file, metadata, onProgress) {
    if (!file || typeof file.name !== 'string' || typeof file.size !== 'number') {
      throw new Error('Choose a file to upload.');
    }
    if (!metadata || typeof metadata !== 'object') {
      throw new Error('Medical report details are required.');
    }

    let csrf = this.getCsrfToken();
    if (!csrf) csrf = await this.ensureCsrf();
    if (!csrf) throw new Error('Unable to establish CSRF protection for this upload.');

    const metadataBytes = new TextEncoder().encode(JSON.stringify(metadata));
    let metadataBinary = '';
    metadataBytes.forEach(function (byte) {
      metadataBinary += String.fromCharCode(byte);
    });
    const encodedMetadata = btoa(metadataBinary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    const apiClient = this;
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', apiClient.getBaseUrl() + endpoint, true);
      xhr.withCredentials = true;
      xhr.timeout = 120000;
      xhr.setRequestHeader('Content-Type', 'application/pdf');
      xhr.setRequestHeader('X-CSRFToken', csrf);
      xhr.setRequestHeader('X-Upload-Filename', encodeURIComponent(file.name));
      xhr.setRequestHeader('X-Report-Metadata', encodedMetadata);

      xhr.upload.addEventListener('progress', function (event) {
        if (event.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      });
      xhr.addEventListener('load', function () {
        let json = null;
        try { json = JSON.parse(xhr.responseText); } catch (_) { json = null; }
        if (xhr.status === 401 && window.App.Auth && window.App.Auth.currentUser) {
          window.App.Auth.currentUser = null;
          if (window.App.UI) window.App.UI.showToast((json && json.message) || 'Session expired. Please sign in again.', 'error');
          if (window.App.Router) window.App.Router.navigate('login');
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error((json && json.message) || ('Upload failed (' + xhr.status + ').')));
          return;
        }
        resolve(json || { success: true, data: {} });
      });
      xhr.addEventListener('error', function () {
        reject(new Error('Network error while uploading the medical report.'));
      });
      xhr.addEventListener('timeout', function () {
        reject(new Error('Medical report upload timed out. Please try again.'));
      });
      xhr.send(file);
    });
  },

  request: async function (endpoint, options) {
    const opts = options || {};
    const method = (opts.method || 'GET').toUpperCase();
    const url = this.getBaseUrl() + endpoint;
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrf = this.getCsrfToken();
      if (csrf) {
        headers['X-CSRFToken'] = csrf;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, window.App.Config.api.timeoutMs || 10000);

    try {
      const response = await fetch(url, {
        method: method,
        headers: headers,
        credentials: 'include',
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal
      });
      clearTimeout(timer);

      const json = await response.json().catch(function () { return null; });
      if (json && json.data && json.data.csrf_token) {
        this.csrfTokenCache = json.data.csrf_token;
      }

      if (response.status === 428 && !opts._reauthRetry && window.App.Auth &&
          typeof window.App.Auth.promptAndReauthenticate === 'function') {
        const reauthenticated = await window.App.Auth.promptAndReauthenticate();
        if (reauthenticated) {
          return this.request(endpoint, Object.assign({}, opts, { _reauthRetry: true }));
        }
      }

      if (response.status === 401 && !opts.skipAuthRedirect && window.App.Auth && window.App.Auth.currentUser) {
        window.App.Auth.currentUser = null;
        if (window.App.UI) {
          window.App.UI.showToast((json && json.message) || 'Session revoked or expired. Please sign in again.', 'error');
        }
        if (window.App.Router) {
          window.App.Router.navigate('login');
        }
      }

      if (!response.ok) {
        const errMsg = (json && (json.message || json.detail)) || ('Request failed (' + response.status + ')');
        const err = new Error(errMsg);
        err.status = response.status;
        err.errors = json && json.errors;
        throw err;
      }

      return json || { success: true, data: {} };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }
};
