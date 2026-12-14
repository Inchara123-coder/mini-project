/* ==========================================================================
   MedShield AI — Restricted Authentication Pages
   1. Sign In (#login) — Email + Password (No public signup, zero hardcoded passwords)
   2. Restricted Registration Guard (#register) — Always displays restriction message
   3. Invitation Activation (#accept-invitation) — Token + Real Email OTP + Password Setup
   4. Email OTP Verification (#otp) — Single-use OTP -> Role Redirect
   5. Identity Recovery (#forgot-password) — Email OTP Password Reset
   ========================================================================== */

window.App = window.App || {};
window.App.Pages = window.App.Pages || {};

window.App.Pages.Auth = {
  otpTimerHandle: null,

  clearTimers: function () {
    if (this.otpTimerHandle) {
      clearInterval(this.otpTimerHandle);
      this.otpTimerHandle = null;
    }
  },

  startOtpCountdown: function (countdownEl, expiresAt, expiredEl, controls) {
    this.clearTimers();
    (controls || []).forEach(function (control) {
      if (control) control.disabled = false;
    });

    const update = () => {
      if (!countdownEl) {
        this.clearTimers();
        return;
      }
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      countdownEl.textContent =
        String(Math.floor(remaining / 60)).padStart(2, '0') + ':' +
        String(remaining % 60).padStart(2, '0');
      countdownEl.classList.toggle('text-danger', remaining <= 30);
      if (remaining === 0) {
        if (expiredEl) expiredEl.classList.remove('d-none');
        (controls || []).forEach(function (control) {
          if (control) control.disabled = true;
        });
        this.clearTimers();
      } else if (expiredEl) {
        expiredEl.classList.add('d-none');
      }
    };

    update();
    this.otpTimerHandle = setInterval(update, 1000);
  },

  renderStepper: function (activeStep) {
    const steps = [
      { num: 1, label: 'Credentials' },
      { num: 2, label: 'Email OTP' },
      { num: 3, label: 'Role Access' }
    ];
    return '<div class="auth-stepper">' +
      steps.map(function (st, idx) {
        const cls = st.num < activeStep ? 'completed' : (st.num === activeStep ? 'active' : '');
        const icon = st.num < activeStep ? '<i class="fa-solid fa-check"></i>' : st.num;
        return '<div class="auth-step ' + cls + '">' +
          '<span class="auth-step-num">' + icon + '</span>' +
          '<span class="d-none d-sm-inline">' + st.label + '</span>' +
        '</div>' +
        (idx < steps.length - 1 ? '<div class="auth-step-divider"></div>' : '');
      }).join('') +
    '</div>';
  },

  renderBrandPanel: function (options) {
    const ecgPoints = '0,24 35,24 44,24 50,18 56,24 66,24 71,29 78,4 85,39 91,24 102,24 110,16 119,24 155,24 164,24 170,18 176,24 186,24 191,29 198,4 205,39 211,24 222,24 230,16 239,24 275,24 284,24 290,18 296,24 306,24 311,29 318,4 325,39 331,24 342,24 350,16 360,24 400,24';
    const loginPanel = Boolean(options && options.showClinicalVisual);
    const panelContent = loginPanel
      ? `<div class="auth-login-hero">
          <h2 class="auth-login-tagline">
            <span>Healing with</span> <em>Intelligence,</em><br />
            <span>Protecting with</span> <em>Innovation.</em>
          </h2>
          <p class="auth-login-subtitle">Smarter Healthcare <span>•</span> Stronger Security <span>•</span> Healthier Tomorrow</p>
        </div>
        <div class="auth-heart-visual">
          <span class="auth-heart-orbit auth-heart-orbit-cyan" aria-hidden="true"></span>
          <span class="auth-heart-orbit auth-heart-orbit-violet" aria-hidden="true"></span>
          <img class="auth-heart-image" src="css/images/medshield-heart-platform.png" alt="Glowing anatomical heart above a holographic platform with medical interface elements" />
          <svg viewBox="0 0 600 420" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <defs>
              <radialGradient id="heart-body" cx="38%" cy="28%" r="78%">
                <stop offset="0" stop-color="#ffb5c5" />
                <stop offset=".27" stop-color="#f04470" />
                <stop offset=".62" stop-color="#a91245" />
                <stop offset="1" stop-color="#360d39" />
              </radialGradient>
              <linearGradient id="heart-vessel-red" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#ffd4dc" />
                <stop offset=".35" stop-color="#ff4e70" />
                <stop offset="1" stop-color="#9d174d" />
              </linearGradient>
              <linearGradient id="heart-vessel-blue" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#b8f5ff" />
                <stop offset=".42" stop-color="#22d3ee" />
                <stop offset="1" stop-color="#2454c6" />
              </linearGradient>
              <linearGradient id="heart-platform" x1="0" y1="0" x2="0" y2="1">
                <stop stop-color="#36e6ff" stop-opacity=".85" />
                <stop offset=".35" stop-color="#1769b8" stop-opacity=".72" />
                <stop offset="1" stop-color="#071832" stop-opacity=".96" />
              </linearGradient>
              <filter id="heart-glow" x="-60%" y="-50%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="9" result="blur" />
                <feColorMatrix in="blur" type="matrix" values="0 0 0 0 0.08 0 0 0 0 0.72 0 0 0 0 1 0 0 0 .72 0" result="cyan-glow" />
                <feMerge><feMergeNode in="cyan-glow" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
              <filter id="myocardium-glow" x="-50%" y="-45%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="12" result="blur" />
                <feColorMatrix in="blur" type="matrix" values="0 0 0 0 1 0 0 0 0 0.08 0 0 0 0 0.32 0 0 0 .65 0" result="red-glow" />
                <feMerge><feMergeNode in="red-glow" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g class="heart-platform">
              <ellipse cx="300" cy="359" rx="191" ry="27" fill="#041529" opacity=".8" />
              <path d="M119 342 Q300 390 481 342 L466 365 Q300 407 134 365Z" fill="url(#heart-platform)" stroke="#4beaff" stroke-opacity=".75" />
              <ellipse cx="300" cy="342" rx="181" ry="29" fill="#0b2444" stroke="#52f2ff" stroke-width="3" filter="url(#heart-glow)" />
              <ellipse cx="300" cy="338" rx="143" ry="19" fill="none" stroke="#38bdf8" stroke-opacity=".72" stroke-width="2" />
              <ellipse cx="300" cy="338" rx="103" ry="12" fill="none" stroke="#bafaff" stroke-opacity=".62" stroke-width="2" />
              <path d="M170 352 Q300 379 430 352" fill="none" stroke="#d7fbff" stroke-opacity=".65" stroke-width="2" />
              <g class="heart-platform-ticks" stroke="#70f5ff" stroke-width="3" opacity=".8">
                <path d="M183 345v8M211 350v8M239 354v8M267 356v8M295 357v8M323 356v8M351 354v8M379 350v8M407 345v8" />
              </g>
            </g>
            <g class="heart-orbit heart-orbit-one" filter="url(#heart-glow)">
              <ellipse cx="300" cy="219" rx="182" ry="43" fill="none" stroke="#28e9ff" stroke-width="3" opacity=".9" />
              <path d="M121 221 Q173 265 221 261" fill="none" stroke="#c1fbff" stroke-width="2" opacity=".8" />
            </g>
            <g class="heart-orbit heart-orbit-two">
              <ellipse cx="300" cy="220" rx="143" ry="57" transform="rotate(-19 300 220)" fill="none" stroke="#f556ff" stroke-width="3" opacity=".82" filter="url(#heart-glow)" />
              <path d="M415 174l10-4M181 270l-10 5" stroke="#ffb2ff" stroke-width="4" stroke-linecap="round" />
            </g>
            <g class="heart-orbit heart-orbit-three">
              <ellipse cx="300" cy="220" rx="159" ry="34" transform="rotate(15 300 220)" fill="none" stroke="#36a9ff" stroke-width="2" opacity=".78" />
            </g>
            <g class="heart-float">
              <ellipse cx="300" cy="316" rx="76" ry="13" fill="#25dfff" opacity=".18" filter="url(#heart-glow)" />
              <g filter="url(#myocardium-glow)">
                <path d="M252 151 C238 128 240 102 254 87 C267 73 286 81 287 103 L287 130 C287 142 277 151 266 157Z" fill="url(#heart-vessel-red)" stroke="#ffb7c8" stroke-opacity=".72" stroke-width="3" />
                <path d="M281 130 C268 99 277 64 301 52 C325 40 347 55 345 77 C343 99 326 113 323 141 L318 164Z" fill="url(#heart-vessel-red)" stroke="#ffd0db" stroke-width="3" />
                <path d="M299 72 C294 42 310 25 333 26 C357 27 371 47 363 67 C357 84 342 91 336 111" fill="none" stroke="url(#heart-vessel-red)" stroke-width="18" stroke-linecap="round" />
                <path d="M320 142 C328 111 352 96 374 106 C392 115 390 135 373 149 L349 170" fill="none" stroke="url(#heart-vessel-blue)" stroke-width="21" stroke-linecap="round" />
                <path d="M279 141 C262 119 241 119 229 135 C218 151 229 170 249 179" fill="none" stroke="url(#heart-vessel-blue)" stroke-width="17" stroke-linecap="round" />
                <path d="M265 148 C237 145 211 164 211 196 C210 224 232 251 248 275 C263 299 278 319 294 326 C305 331 315 317 323 301 C338 273 362 242 373 214 C386 183 378 151 356 143 C337 136 322 149 311 161 C298 145 281 140 265 148Z" fill="url(#heart-body)" stroke="#ffadc2" stroke-opacity=".85" stroke-width="4" />
                <path d="M300 163 C288 194 282 227 286 257 C290 284 300 306 303 323" fill="none" stroke="#ff9bb6" stroke-opacity=".75" stroke-width="4" />
                <path d="M310 168 C327 191 342 215 354 233 C360 243 364 251 369 258" fill="none" stroke="#ff7197" stroke-width="4" stroke-linecap="round" />
                <path d="M296 175 C279 186 264 201 254 220 C246 235 244 249 242 261" fill="none" stroke="#ffb7c8" stroke-width="3" stroke-linecap="round" />
                <path d="M311 193 C299 210 296 230 299 246 M324 186 C339 197 346 211 351 225 M273 173 C263 181 257 190 254 200" fill="none" stroke="#f8d3dd" stroke-opacity=".86" stroke-width="2.5" stroke-linecap="round" />
                <path d="M249 156 C260 162 271 170 278 184 M353 153 C340 161 330 173 324 186" fill="none" stroke="#8ff5ff" stroke-opacity=".8" stroke-width="3" stroke-linecap="round" />
                <path d="M251 157 C242 171 240 188 243 203 M354 158 C365 171 367 188 362 202" fill="none" stroke="#fff1f4" stroke-opacity=".42" stroke-width="2" />
              </g>
              <path d="M338 34 C354 36 363 49 359 63" fill="none" stroke="#fff1f4" stroke-width="3" stroke-linecap="round" opacity=".8" />
            </g>
            <g class="heart-holograms" fill="none" stroke="#63efff" stroke-width="2" opacity=".65">
              <path d="M103 145h36l9-12 10 24 11-19 8 7h21" />
              <path d="M403 119h26l8-8 9 17 10-12h25" />
              <circle cx="127" cy="198" r="13" />
              <path d="M121 198h12M127 192v12" />
              <circle cx="465" cy="214" r="15" />
              <path d="M458 214h14M465 207v14" />
            </g>
          </svg>
        </div>`
      : '<h2 class="h4 fw-bold mb-2">' + window.App.Config.projectTitle + '</h2>' +
        '<p class="small text-white-50 mb-4">Private, invitation-controlled healthcare quality and cybersecurity risk governance platform.</p>' +
        '<div class="d-flex flex-column gap-3 small">' +
          '<div class="d-flex align-items-start gap-2">' +
            '<i class="fa-solid fa-user-lock mt-1 text-info"></i>' +
            '<span><strong>Administrator-Controlled Access:</strong> Public self-registration is disabled. Only invited &amp; verified hospital personnel can sign in.</span>' +
          '</div>' +
          '<div class="d-flex align-items-start gap-2">' +
            '<i class="fa-solid fa-envelope-circle-check mt-1 text-info"></i>' +
            '<span><strong>Mandatory Email OTP &amp; HTTP-Only Sessions:</strong> Single-use cryptographic OTP verification and role-based session enforcement.</span>' +
          '</div>' +
          '<div class="d-flex align-items-start gap-2">' +
            '<i class="fa-solid fa-shield-halved mt-1 text-info"></i>' +
            '<span><strong>Strict RBAC &amp; Audit Trail:</strong> Patient data, security events, and user management are strictly isolated by role and audited.</span>' +
          '</div>' +
        '</div>';
    return (
      '<div class="col-lg-5 auth-brand-panel' + (loginPanel ? ' auth-brand-panel-login' : '') + '">' +
        '<div>' +
          '<div class="d-flex align-items-center gap-3 mb-3">' +
            '<div class="heartbeat-emblem-wrap" aria-hidden="true">' +
              '<span class="heartbeat-ring"></span>' +
              '<span class="heartbeat-ring ring-delay"></span>' +
              '<span class="heartbeat-core"><i class="fa-solid fa-heart-pulse"></i></span>' +
            '</div>' +
            '<div>' +
              '<div class="fw-bold fs-4 lh-1">MedShield AI</div>' +
              '<div class="small text-white-50 mt-1">Healthcare Quality &amp; Cyber SOC</div>' +
            '</div>' +
          '</div>' +

          '<div class="ecg-monitor-box">' +
            '<div class="d-flex justify-content-between align-items-center mb-1" style="font-size:0.74rem;">' +
              '<span class="text-info fw-semibold"><i class="fa-solid fa-wave-square me-1"></i>LIVE TELEMETRY &amp; SOC PULSE</span>' +
              '<span class="d-inline-flex align-items-center gap-1 text-white"><span class="ecg-bpm-dot"></span><strong>72 BPM</strong></span>' +
            '</div>' +
            '<svg class="ecg-svg" viewBox="0 0 400 44" preserveAspectRatio="none" aria-hidden="true">' +
              '<polyline class="ecg-trace-bg" points="' + ecgPoints + '" />' +
              '<polyline class="ecg-trace-live" points="' + ecgPoints + '" />' +
            '</svg>' +
          '</div>' +

          panelContent +
        '</div>' +
        '<div class="pt-4 mt-4 border-top border-white border-opacity-10 small text-white-50">' +
          '<i class="fa-solid fa-lock me-1"></i>MedShield AI Private Gateway &bull; Restricted Access' +
        '</div>' +
      '</div>'
    );
  },

  // 1. Sign In (#login) — Restricted Access (No Public Signup Links)
  renderLogin: function (root, params) {
    this.clearTimers();
    const UI = window.App.UI;
    const prefillEmail = (params && params.email) ? params.email : '';

    root.innerHTML =
      '<div class="auth-wrapper auth-wrapper-login">' +
        '<div class="auth-bg-pattern"></div>' +
        '<div class="auth-container auth-container-login">' +
          '<div class="auth-card auth-card-login row g-0">' +
            this.renderBrandPanel({ showClinicalVisual: true }) +
            '<div class="col-lg-7 auth-form-panel auth-form-panel-login">' +
              '<div class="auth-login-card">' +
              this.renderStepper(1) +

              '<div class="mb-3">' +
                '<span class="badge bg-primary-subtle text-primary-emphasis mb-1">Private Healthcare Access &bull; Step 1 of 3</span>' +
                '<h3 class="fw-bold mb-1">Sign In to MedShield AI</h3>' +
                '<p class="text-muted small mb-0">Enter your authorized hospital email and password to receive a verification OTP.</p>' +
              '</div>' +

              '<div id="login-error-box" class="alert alert-danger py-2 small d-none" role="alert"></div>' +

              '<form id="login-form" novalidate>' +
                '<div class="mb-3">' +
                  '<label for="login-email" class="form-label fw-semibold small">Authorized Email Address</label>' +
                  '<div class="input-group input-group-sm">' +
                    '<span class="input-group-text"><i class="fa-solid fa-envelope"></i></span>' +
                    '<input type="email" class="form-control" id="login-email" value="' + UI.escapeHtml(prefillEmail) + '" placeholder="name@medshield.local" autocomplete="username" required />' +
                  '</div>' +
                '</div>' +

                '<div class="mb-3">' +
                  '<label for="login-password" class="form-label fw-semibold small">Password</label>' +
                  '<div class="input-group input-group-sm">' +
                    '<span class="input-group-text"><i class="fa-solid fa-lock"></i></span>' +
                    '<input type="password" class="form-control" id="login-password" placeholder="Enter your password" autocomplete="current-password" required />' +
                    '<button class="btn btn-outline-secondary" type="button" id="toggle-login-pass" aria-label="Show or hide password">' +
                      '<i class="fa-solid fa-eye"></i>' +
                    '</button>' +
                  '</div>' +
                '</div>' +

                '<div class="d-flex justify-content-between align-items-center mb-3 small">' +
                  '<span class="text-muted"><i class="fa-solid fa-shield-halved me-1"></i>Role is enforced by server</span>' +
                  '<a href="#forgot-password" class="fw-semibold">Forgot password?</a>' +
                '</div>' +

                '<button type="submit" id="login-submit-btn" class="btn btn-primary-navy w-100 py-2 fw-semibold">' +
                  '<i class="fa-solid fa-right-to-bracket me-2"></i>Verify Credentials &amp; Send Email OTP' +
                '</button>' +
              '</form>' +

              '<div class="mt-4 pt-3 border-top small text-muted">' +
                '<i class="fa-solid fa-user-shield me-1 text-primary"></i>' +
                'Access is restricted to pre-authorized administrators and invited hospital staff. Need access? Contact your system administrator.' +
              '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const passInput = document.getElementById('login-password');
    const toggleBtn = document.getElementById('toggle-login-pass');
    toggleBtn.addEventListener('click', function () {
      const isPass = passInput.type === 'password';
      passInput.type = isPass ? 'text' : 'password';
      toggleBtn.innerHTML = '<i class="fa-solid ' + (isPass ? 'fa-eye-slash' : 'fa-eye') + '"></i>';
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const emailVal = document.getElementById('login-email').value.trim();
      const passVal = passInput.value;
      const errBox = document.getElementById('login-error-box');
      const submitBtn = document.getElementById('login-submit-btn');

      errBox.classList.add('d-none');
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Verifying &amp; Sending OTP...';

      const res = await window.App.Auth.loginStepOne(emailVal, passVal);
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-2"></i>Verify Credentials &amp; Send Email OTP';

      if (!res.ok) {
        errBox.textContent = res.message;
        errBox.classList.remove('d-none');
        return;
      }

      UI.showToast('Verification OTP sent to ' + res.maskedEmail + '.', 'success');
      window.App.Router.navigate('otp');
    });
  },

  // 2. Public Registration Blocked View (#register)
  renderRegisterRestricted: async function (root) {
    this.clearTimers();
    let backendMsg = 'Registration is restricted. Contact your system administrator.';
    try {
      await window.App.ApiClient.request('/auth/register/', { method: 'GET', skipAuthRedirect: true });
    } catch (err) {
      if (err && err.message) backendMsg = err.message;
    }

    root.innerHTML =
      '<div class="auth-wrapper">' +
        '<div class="auth-bg-pattern"></div>' +
        '<div class="auth-container">' +
          '<div class="auth-card row g-0">' +
            this.renderBrandPanel() +
            '<div class="col-lg-7 auth-form-panel d-flex flex-column justify-content-center">' +
              '<div class="text-center py-4">' +
                '<div class="kpi-icon-box tone-danger mx-auto mb-3" style="width:64px;height:64px;font-size:1.6rem;">' +
                  '<i class="fa-solid fa-ban"></i>' +
                '</div>' +
                '<span class="badge bg-danger-subtle text-danger-emphasis mb-2">Restricted Access Policy</span>' +
                '<h3 class="fw-bold mb-2">Public Registration Disabled</h3>' +
                '<div class="alert alert-danger py-3 px-4 fw-semibold mb-4" role="alert">' +
                  window.App.UI.escapeHtml(backendMsg) +
                '</div>' +
                '<p class="text-muted small mb-4">' +
                  'Only authorized system administrators may invite doctors, healthcare staff, and security personnel using verified invitation links.' +
                '</p>' +
                '<a href="#login" class="btn btn-primary-navy px-4 py-2 fw-semibold">' +
                  '<i class="fa-solid fa-arrow-left me-2"></i>Return to Sign In' +
                '</a>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  },

  // 3. Invitation-Based Email Verification & Account Activation (#accept-invitation?token=...)
  renderAcceptInvitation: async function (root, params) {
    this.clearTimers();
    const UI = window.App.UI;
    const token = (params && params.token) ? String(params.token).trim() : '';

    root.innerHTML =
      '<div class="auth-wrapper">' +
        '<div class="auth-bg-pattern"></div>' +
        '<div class="auth-container">' +
          '<div class="auth-card row g-0">' +
            this.renderBrandPanel() +
            '<div class="col-lg-7 auth-form-panel" id="inv-accept-body">' +
              '<div class="text-center py-5 text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Validating invitation link...</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const bodyEl = document.getElementById('inv-accept-body');
    const check = await window.App.Auth.validateInvitation(token);

    if (!check.ok) {
      bodyEl.innerHTML =
        '<div class="text-center py-4">' +
          '<div class="kpi-icon-box tone-danger mx-auto mb-3" style="width:58px;height:58px;font-size:1.5rem;"><i class="fa-solid fa-link-slash"></i></div>' +
          '<h3 class="fw-bold mb-2">Invalid or Expired Invitation</h3>' +
          '<div class="alert alert-danger small mb-4">' + UI.escapeHtml(check.message) + '</div>' +
          '<a href="#login" class="btn btn-primary-navy px-4"><i class="fa-solid fa-arrow-left me-2"></i>Back to Sign In</a>' +
        '</div>';
      return;
    }

    const inv = check.invitation;
    let challengeId = '';
    let invitationOtpExpiresAt = null;

    bodyEl.innerHTML =
      '<div class="mb-3">' +
        '<span class="badge bg-success-subtle text-success-emphasis mb-1">Authorized Invitation &bull; Account Activation</span>' +
        '<h3 class="fw-bold mb-1">Verify Email &amp; Activate Account</h3>' +
        '<p class="text-muted small mb-0">Complete email OTP verification and create a strong password to activate your account.</p>' +
      '</div>' +

      '<div class="p-3 rounded bg-light border small mb-3">' +
        '<div class="row g-2">' +
          '<div class="col-sm-6"><span class="text-muted">Invited Name:</span><div class="fw-bold">' + UI.escapeHtml(inv.full_name) + '</div></div>' +
          '<div class="col-sm-6"><span class="text-muted">Assigned Role:</span><div><span class="badge bg-primary-subtle text-primary-emphasis">' + UI.escapeHtml(inv.role) + '</span></div></div>' +
          '<div class="col-sm-6"><span class="text-muted">Registered Email:</span><div class="fw-semibold">' + UI.escapeHtml(inv.email) + '</div></div>' +
          '<div class="col-sm-6"><span class="text-muted">Department:</span><div class="fw-semibold">' + UI.escapeHtml(inv.department) + '</div></div>' +
        '</div>' +
      '</div>' +

      '<div class="mb-3">' +
        '<label for="inv-email" class="form-label small fw-semibold">Email Address (must match the invitation) *</label>' +
        '<input type="email" class="form-control form-control-sm" id="inv-email" value="' + UI.escapeHtml(inv.email) + '" autocomplete="email" required />' +
      '</div>' +

      '<div id="inv-msg-box" class="alert d-none py-2 small"></div>' +

      '<div class="mb-3">' +
        '<button type="button" id="inv-send-otp-btn" class="btn btn-outline-primary w-100 fw-semibold">' +
          '<i class="fa-solid fa-paper-plane me-2"></i>Step 1: Send Verification OTP to Email' +
        '</button>' +
      '</div>' +

      '<form id="inv-activate-form" class="d-none" novalidate>' +
        '<div class="mb-2">' +
          '<label for="inv-otp" class="form-label small fw-semibold">6-Digit Email Verification OTP *</label>' +
          '<input type="text" inputmode="numeric" maxlength="6" class="form-control form-control-sm" id="inv-otp" placeholder="Enter 6-digit code from your email" required />' +
        '</div>' +
        '<div class="d-flex justify-content-between align-items-center mb-2 small">' +
          '<span class="text-muted">Expires in: <strong id="inv-otp-countdown" class="text-primary">02:00</strong></span>' +
        '</div>' +
        '<div id="inv-otp-expired" class="alert alert-warning py-2 small d-none" role="alert">OTP expired. Please request a new OTP.</div>' +
        '<div class="row g-2 mb-2">' +
          '<div class="col-sm-6">' +
            '<div class="d-flex justify-content-between"><label for="inv-pass" class="form-label small fw-semibold">Create Password *</label><span id="inv-strength-txt" class="small text-muted" style="font-size:0.72rem;"></span></div>' +
            '<input type="password" class="form-control form-control-sm" id="inv-pass" placeholder="8+ chars, upper, digit, symbol" autocomplete="new-password" required />' +
            '<div class="strength-meter"><div id="inv-strength-bar" class="strength-meter-fill" style="width:0%;"></div></div>' +
          '</div>' +
          '<div class="col-sm-6">' +
            '<label for="inv-confirm" class="form-label small fw-semibold">Confirm Password *</label>' +
            '<input type="password" class="form-control form-control-sm" id="inv-confirm" placeholder="Re-enter password" autocomplete="new-password" required />' +
          '</div>' +
        '</div>' +
        '<div class="small text-muted mb-3" style="font-size:0.74rem;">Requires: 8+ chars, uppercase, lowercase, digit, and special character.</div>' +
        '<button type="submit" id="inv-submit-btn" class="btn btn-medical w-100 py-2 fw-semibold">' +
          '<i class="fa-solid fa-user-check me-2"></i>Step 2: Verify OTP &amp; Activate Account' +
        '</button>' +
      '</form>';

    const msgBox = document.getElementById('inv-msg-box');
    const showMsg = function (txt, ok) {
      msgBox.className = 'alert py-2 small ' + (ok ? 'alert-success' : 'alert-danger');
      msgBox.textContent = txt;
      msgBox.classList.remove('d-none');
    };

    const sendOtpBtn = document.getElementById('inv-send-otp-btn');
    const formEl = document.getElementById('inv-activate-form');
    const emailEl = document.getElementById('inv-email');
    sendOtpBtn.addEventListener('click', async function () {
      if (!emailEl.checkValidity()) {
        emailEl.reportValidity();
        return;
      }
      sendOtpBtn.disabled = true;
      sendOtpBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Sending Verification OTP...';
      const res = await window.App.Auth.sendInvitationOtp(token, emailEl.value.trim());
      if (!res.ok) {
        sendOtpBtn.disabled = false;
        sendOtpBtn.innerHTML = challengeId
          ? '<i class="fa-solid fa-rotate me-2"></i>Resend Verification OTP'
          : '<i class="fa-solid fa-paper-plane me-2"></i>Step 1: Send Verification OTP to Email';
        showMsg(res.message, false);
        return;
      }
      challengeId = res.data.challenge_id;
      invitationOtpExpiresAt = window.App.Auth.getOtpExpiryTimestamp(res.data);
      emailEl.readOnly = true;
      sendOtpBtn.innerHTML = '<i class="fa-solid fa-rotate me-2"></i>Resend Verification OTP';
      sendOtpBtn.disabled = false;
      formEl.classList.remove('d-none');
      document.getElementById('inv-otp').value = '';
      window.App.Pages.Auth.startOtpCountdown(
        document.getElementById('inv-otp-countdown'),
        invitationOtpExpiresAt,
        document.getElementById('inv-otp-expired'),
        [document.getElementById('inv-otp'), document.getElementById('inv-submit-btn')]
      );
      showMsg('A 6-digit verification OTP has been sent to ' + res.data.email_hint + '. Check your inbox.', true);
    });

    const passEl = document.getElementById('inv-pass');
    passEl.addEventListener('input', function () {
      const s = window.App.Auth.evaluatePasswordStrength(passEl.value);
      document.getElementById('inv-strength-bar').style.width = (passEl.value ? s.percent : 0) + '%';
      document.getElementById('inv-strength-bar').style.backgroundColor = s.color;
      document.getElementById('inv-strength-txt').textContent = passEl.value ? s.label : '';
    });

    formEl.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!emailEl.checkValidity()) {
        emailEl.reportValidity();
        return;
      }
      const otp = document.getElementById('inv-otp').value.trim();
      const p1 = passEl.value;
      const p2 = document.getElementById('inv-confirm').value;
      if (p1 !== p2) return showMsg('Password confirmation does not match.', false);

      const submitBtn = document.getElementById('inv-submit-btn');
      submitBtn.disabled = true;
      const res = await window.App.Auth.acceptInvitation({
        token: token,
        email: emailEl.value.trim(),
        challengeId: challengeId,
        otp: otp,
        password: p1,
        confirmPassword: p2
      });
      submitBtn.disabled = false;

      if (!res.ok) return showMsg(res.message, false);
      UI.showToast('Account activated! Sign in with your email and new password.', 'success');
      window.App.Router.navigate('login', { email: inv.email });
    });
  },

  // 4. Login Email OTP Verification (#otp)
  renderOtp: function (root) {
    this.clearTimers();
    if (!window.App.Auth.hasPendingOtp()) {
      window.App.Router.navigate('login');
      return;
    }

    const ch = window.App.Auth.pendingChallenge;
    const UI = window.App.UI;

    let otpInputsHtml = '';
    for (let i = 0; i < 6; i++) {
      otpInputsHtml += '<input type="text" inputmode="numeric" maxlength="1" class="otp-input" data-otp-idx="' + i + '" aria-label="OTP digit ' + (i + 1) + '" />';
    }

    root.innerHTML =
      '<div class="auth-wrapper">' +
        '<div class="auth-bg-pattern"></div>' +
        '<div class="auth-container">' +
          '<div class="auth-card row g-0">' +
            this.renderBrandPanel() +
            '<div class="col-lg-7 auth-form-panel">' +
              this.renderStepper(2) +
              '<div class="mb-3 d-flex justify-content-between align-items-center">' +
                '<a href="#login" id="otp-back-link" class="small fw-semibold text-decoration-none"><i class="fa-solid fa-arrow-left me-1"></i>Back to Sign In</a>' +
                '<span class="badge bg-info-subtle text-info-emphasis">Challenge: ' + UI.escapeHtml(ch.challengeId) + '</span>' +
              '</div>' +

              '<div class="mb-3">' +
                '<h3 class="fw-bold mb-1">Email OTP Verification</h3>' +
                '<p class="text-muted small mb-0">Enter the single-use 6-digit verification code sent to <strong>' + UI.escapeHtml(ch.maskedEmail) + '</strong>.</p>' +
              '</div>' +

              '<div class="alert alert-success py-2 small mb-3">' +
                '<i class="fa-solid fa-envelope-circle-check me-2"></i>' +
                'OTP dispatched to your registered email inbox. It expires in 2 minutes and is single-use.' +
              '</div>' +

              '<div id="otp-error-box" class="alert alert-danger py-2 small d-none"></div>' +
              '<div id="otp-expired-message" class="alert alert-warning py-2 small d-none" role="alert">OTP expired. Please request a new OTP.</div>' +

              '<form id="otp-form" novalidate>' +
                '<div class="otp-group mb-3">' + otpInputsHtml + '</div>' +
                '<div class="d-flex justify-content-between align-items-center mb-4 small">' +
                  '<span class="text-muted">Expires in: <strong id="otp-countdown" class="text-primary">02:00</strong></span>' +
                  '<button type="button" class="btn btn-link btn-sm p-0 fw-semibold" id="resend-otp-btn">Resend OTP</button>' +
                '</div>' +

                '<button type="submit" id="otp-verify-btn" class="btn btn-primary-navy w-100 py-2 fw-semibold">' +
                  '<i class="fa-solid fa-shield-check me-2"></i>Verify OTP &amp; Establish Session' +
                '</button>' +
              '</form>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const inputs = Array.from(root.querySelectorAll('.otp-input'));
    if (inputs[0]) inputs[0].focus();

    inputs.forEach(function (inp, idx) {
      inp.addEventListener('input', function () {
        inp.value = inp.value.replace(/[^0-9]/g, '').slice(0, 1);
        if (inp.value && idx < inputs.length - 1) inputs[idx + 1].focus();
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !inp.value && idx > 0) inputs[idx - 1].focus();
      });
      inp.addEventListener('paste', function (e) {
        e.preventDefault();
        const pasted = (e.clipboardData || window.clipboardData).getData('text').replace(/[^0-9]/g, '').slice(0, 6);
        pasted.split('').forEach(function (c, pIdx) { if (inputs[pIdx]) inputs[pIdx].value = c; });
        const focusIdx = Math.min(5, pasted.length);
        if (inputs[focusIdx]) inputs[focusIdx].focus();
      });
    });

    const verifyButton = document.getElementById('otp-verify-btn');
    this.startOtpCountdown(
      document.getElementById('otp-countdown'),
      ch.expiresAt,
      document.getElementById('otp-expired-message'),
      inputs.concat([verifyButton])
    );

    document.getElementById('resend-otp-btn').addEventListener('click', async () => {
      const btn = document.getElementById('resend-otp-btn');
      btn.disabled = true;
      btn.textContent = 'Sending...';
      const res = await window.App.Auth.resendOtp();
      inputs.forEach(function (inp) { inp.value = ''; });
      UI.showToast(res.message, res.ok ? 'success' : 'warning');
      this.renderOtp(root);
    });

    document.getElementById('otp-back-link').addEventListener('click', function (e) {
      e.preventDefault();
      window.App.Auth.pendingChallenge = null;
      window.App.Router.navigate('login');
    });

    document.getElementById('otp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('otp-error-box');
      const entered = inputs.map(function (inp) { return inp.value; }).join('');
      if (entered.length !== 6) {
        errBox.textContent = 'Please enter all 6 digits of your OTP.';
        errBox.classList.remove('d-none');
        return;
      }

      const verifyBtn = document.getElementById('otp-verify-btn');
      verifyBtn.disabled = true;
      const res = await window.App.Auth.verifyMfaChallenge(entered);
      verifyBtn.disabled = false;

      if (!res.ok) {
        if (res.expiredSession) {
          this.clearTimers();
          UI.showToast(res.message, 'error');
          window.App.Router.navigate('login');
          return;
        }
        errBox.textContent = res.message;
        errBox.classList.remove('d-none');
        return;
      }

      if (res.requiresFactor) {
        this.clearTimers();
        this.renderAdditionalFactor(root, res.factors || []);
        return;
      }

      this.clearTimers();
      UI.showToast('Authenticated as ' + res.user.role + '.', 'success');
      window.App.Router.navigate(res.roleRedirect || 'dashboard');
    });
  },

  renderAdditionalFactor: function (root, factors) {
    const UI = window.App.UI;
    const hasTotp = factors.includes('totp');
    const hasPasskey = factors.includes('passkey');
    root.innerHTML =
      '<div class="auth-wrapper"><div class="auth-bg-pattern"></div><div class="auth-container">' +
        '<div class="auth-card row g-0">' + this.renderBrandPanel() +
          '<div class="col-lg-7 auth-form-panel">' +
            this.renderStepper(2) +
            '<div class="mb-3"><h3 class="fw-bold mb-1">Additional Authentication</h3>' +
              '<p class="text-muted small">Email verification succeeded. Complete your registered authenticator or passkey check.</p></div>' +
            '<div id="mfa-error-box" class="alert alert-danger py-2 small d-none"></div>' +
            (hasTotp
              ? '<form id="totp-login-form" class="mb-3"><label for="login-totp" class="form-label small fw-semibold">Authenticator code</label>' +
                '<div class="input-group"><input id="login-totp" class="form-control" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required />' +
                '<button class="btn btn-primary-navy" type="submit">Verify</button></div></form>' : '') +
            (hasPasskey
              ? '<button id="login-passkey-btn" class="btn btn-outline-primary w-100 mb-3"><i class="fa-solid fa-fingerprint me-2"></i>Continue with passkey</button>' : '') +
            '<div class="small text-muted">This challenge expires in <strong id="mfa-countdown">05:00</strong>.</div>' +
            '<a href="#login" id="mfa-cancel-link" class="d-inline-block small mt-3">Cancel and return to sign in</a>' +
          '</div>' +
        '</div>' +
      '</div></div>';

    const finish = (result) => {
      const errorBox = document.getElementById('mfa-error-box');
      if (!result.ok) {
        errorBox.textContent = result.message;
        errorBox.classList.remove('d-none');
        return;
      }
      this.clearTimers();
      UI.showToast('Authenticated as ' + result.user.role + '.', 'success');
      window.App.Router.navigate(result.roleRedirect || 'dashboard');
    };

    if (hasTotp) {
      document.getElementById('totp-login-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const code = document.getElementById('login-totp').value.trim();
        finish(await window.App.Auth.completeAdditionalFactor({ totp: code }));
      });
    }
    if (hasPasskey) {
      document.getElementById('login-passkey-btn').addEventListener('click', async (event) => {
        event.currentTarget.disabled = true;
        finish(await window.App.Auth.verifyPasskeyLogin());
        if (document.getElementById('login-passkey-btn')) {
          document.getElementById('login-passkey-btn').disabled = false;
        }
      });
    }
    document.getElementById('mfa-cancel-link').addEventListener('click', (event) => {
      event.preventDefault();
      window.App.Auth.pendingChallenge = null;
      window.App.Auth.pendingFactor = null;
      window.App.Router.navigate('login');
    });

    const countdown = document.getElementById('mfa-countdown');
    const update = () => {
      const factor = window.App.Auth.pendingFactor;
      if (!factor || !countdown) return this.clearTimers();
      const remaining = Math.max(0, Math.floor((factor.expiresAt - Date.now()) / 1000));
      countdown.textContent = String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0');
      if (!remaining) this.clearTimers();
    };
    update();
    this.otpTimerHandle = setInterval(update, 1000);
  },

  // 5. Forgot Password (#forgot-password)
  renderForgotPassword: function (root) {
    this.clearTimers();
    const pending = window.App.Auth.pendingReset;
    const UI = window.App.UI;

    root.innerHTML =
      '<div class="auth-wrapper">' +
        '<div class="auth-bg-pattern"></div>' +
        '<div class="auth-container">' +
          '<div class="auth-card row g-0">' +
            this.renderBrandPanel() +
            '<div class="col-lg-7 auth-form-panel">' +
              '<div class="mb-3">' +
                '<a href="#login" id="forgot-back-link" class="small fw-semibold text-decoration-none"><i class="fa-solid fa-arrow-left me-1"></i>Back to Sign In</a>' +
              '</div>' +
              '<div class="mb-3">' +
                '<span class="badge bg-warning-subtle text-warning-emphasis mb-2">Password Recovery</span>' +
                '<h3 class="fw-bold mb-1">Reset Authorized Account Password</h3>' +
                '<p class="text-muted small mb-0">Verify your active email using a 6-digit OTP to set a new strong password.</p>' +
              '</div>' +

              '<div id="forgot-msg-box" class="alert d-none py-2 small"></div>' +

              '<form id="forgot-step1-form" class="' + (pending ? 'd-none' : '') + '" novalidate>' +
                '<div class="mb-3">' +
                  '<label for="forgot-email" class="form-label fw-semibold small">Registered Email Address</label>' +
                  '<input type="email" class="form-control form-control-sm" id="forgot-email" placeholder="name@medshield.local" required />' +
                '</div>' +
                '<button type="submit" class="btn btn-primary-navy w-100 py-2 fw-semibold">' +
                  '<i class="fa-solid fa-paper-plane me-2"></i>Send Recovery OTP Email' +
                '</button>' +
              '</form>' +

              '<form id="forgot-step2-form" class="' + (pending ? '' : 'd-none') + '" novalidate>' +
                '<div class="mb-2">' +
                  '<label for="forgot-token" class="form-label fw-semibold small">6-Digit Email OTP</label>' +
                  '<input type="text" inputmode="numeric" maxlength="6" class="form-control form-control-sm" id="forgot-token" placeholder="Enter 6-digit code" required />' +
                '</div>' +
                '<div class="mb-2">' +
                  '<label for="forgot-new-pass" class="form-label fw-semibold small">New Strong Password</label>' +
                  '<input type="password" class="form-control form-control-sm" id="forgot-new-pass" placeholder="8+ chars, upper, digit, symbol" required />' +
                '</div>' +
                '<div class="mb-3">' +
                  '<label for="forgot-confirm-pass" class="form-label fw-semibold small">Confirm New Password</label>' +
                  '<input type="password" class="form-control form-control-sm" id="forgot-confirm-pass" placeholder="Confirm password" required />' +
                '</div>' +
                '<div class="d-flex gap-2">' +
                  '<button type="submit" class="btn btn-medical flex-grow-1 py-2 fw-semibold">Confirm Password Reset</button>' +
                  '<button type="button" class="btn btn-outline-secondary" id="forgot-restart-btn">Restart</button>' +
                '</div>' +
              '</form>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const msgBox = document.getElementById('forgot-msg-box');
    const showMsg = function (txt, ok) {
      msgBox.className = 'alert py-2 small ' + (ok ? 'alert-success' : 'alert-danger');
      msgBox.textContent = txt;
      msgBox.classList.remove('d-none');
    };

    document.getElementById('forgot-back-link').addEventListener('click', function () {
      window.App.Auth.pendingReset = null;
    });

    const step1 = document.getElementById('forgot-step1-form');
    if (step1) {
      step1.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('forgot-email').value.trim();
        const res = await window.App.Auth.requestPasswordReset(email);
        if (!res.ok) return showMsg(res.message, false);
        UI.showToast(res.message, 'info');
        this.renderForgotPassword(root);
      });
    }

    const restartBtn = document.getElementById('forgot-restart-btn');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        window.App.Auth.pendingReset = null;
        this.renderForgotPassword(root);
      });
    }

    const step2 = document.getElementById('forgot-step2-form');
    if (step2) {
      step2.addEventListener('submit', async function (e) {
        e.preventDefault();
        const otp = document.getElementById('forgot-token').value.trim();
        const p1 = document.getElementById('forgot-new-pass').value;
        const p2 = document.getElementById('forgot-confirm-pass').value;
        const res = await window.App.Auth.confirmPasswordReset('', otp, p1, p2);
        showMsg(res.message, res.ok);
        if (res.ok) UI.showToast('Password updated. You can now sign in.', 'success');
      });
    }
  }
};
