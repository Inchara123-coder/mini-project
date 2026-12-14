/* ==========================================================================
   MedShield AI — Reusable UI Components (Modals, Toasts, Badges, Pagination)
   ========================================================================== */

window.App = window.App || {};

window.App.UI = {
  escapeHtml: function (str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  getInitials: function (name) {
    const parts = String(name || 'U').replace(/Dr\.\s*/i, '').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  },

  statusPill: function (label) {
    const norm = String(label || '').toLowerCase();
    let cls = 'pill-neutral';
    if (/normal|low risk|verified|resolved|active|success/.test(norm)) cls = 'pill-normal';
    else if (/warning|medium|moderate|acknowledged|review|monitored|investigating/.test(norm)) cls = 'pill-warning';
    else if (/critical|high|open|suspicious|blocked|flagged|danger/.test(norm)) cls = 'pill-critical';
    else if (/info/.test(norm)) cls = 'pill-info';

    return '<span class="status-pill ' + cls + '"><span class="status-pill-dot"></span>' + this.escapeHtml(label) + '</span>';
  },

  showToast: function (message, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const tone = type === 'error' ? 'danger' : (type || 'success');
    const iconMap = {
      success: 'fa-circle-check',
      danger: 'fa-circle-exclamation',
      warning: 'fa-triangle-exclamation',
      info: 'fa-circle-info'
    };
    const icon = iconMap[tone] || iconMap.info;

    const toastEl = document.createElement('div');
    toastEl.className = 'toast align-items-center text-bg-' + tone + ' border-0 shadow';
    toastEl.setAttribute('role', 'alert');
    toastEl.innerHTML =
      '<div class="d-flex">' +
        '<div class="toast-body d-flex align-items-center gap-2">' +
          '<i class="fa-solid ' + icon + '"></i>' +
          '<span>' + this.escapeHtml(message) + '</span>' +
        '</div>' +
        '<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button>' +
      '</div>';

    container.appendChild(toastEl);
    const toast = new bootstrap.Toast(toastEl, { delay: 3600 });
    toastEl.addEventListener('hidden.bs.toast', function () {
      toastEl.remove();
    });
    toast.show();
  },

  showModal: function (opts) {
    const container = document.getElementById('modal-container');
    if (!container) return null;

    const modalId = 'app-dynamic-modal';
    const sizeClass = opts.size ? 'modal-' + opts.size : '';
    container.innerHTML =
      '<div class="modal fade" id="' + modalId + '" tabindex="-1" aria-hidden="true">' +
        '<div class="modal-dialog modal-dialog-centered ' + sizeClass + '">' +
          '<div class="modal-content">' +
            '<div class="modal-header">' +
              '<h5 class="modal-title font-heading fw-bold">' + this.escapeHtml(opts.title || 'Details') + '</h5>' +
              '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>' +
            '</div>' +
            '<div class="modal-body">' + (opts.bodyHtml || '') + '</div>' +
            (opts.footerHtml ? '<div class="modal-footer">' + opts.footerHtml + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>';

    const modalEl = document.getElementById(modalId);
    const bsModal = new bootstrap.Modal(modalEl);
    if (typeof opts.onMount === 'function') {
      opts.onMount(modalEl, bsModal);
    }
    bsModal.show();
    return bsModal;
  },

  confirmDialog: function (opts) {
    const self = this;
    this.showModal({
      title: opts.title || 'Confirm Action',
      bodyHtml: '<p class="mb-0">' + self.escapeHtml(opts.message || 'Are you sure you want to proceed?') + '</p>',
      footerHtml:
        '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>' +
        '<button type="button" class="btn ' + (opts.btnClass || 'btn-danger') + '" id="confirm-modal-ok">' +
          self.escapeHtml(opts.confirmText || 'Confirm') +
        '</button>',
      onMount: function (modalEl, bsModal) {
        modalEl.querySelector('#confirm-modal-ok').addEventListener('click', function () {
          bsModal.hide();
          if (typeof opts.onConfirm === 'function') opts.onConfirm();
        });
      }
    });
  },

  renderPagination: function (totalItems, currentPage, pageSize) {
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
    const endIdx = Math.min(totalItems, safePage * pageSize);

    let pagesHtml = '';
    for (let p = 1; p <= totalPages; p++) {
      pagesHtml +=
        '<li class="page-item ' + (p === safePage ? 'active' : '') + '">' +
          '<button class="page-link" type="button" data-page="' + p + '">' + p + '</button>' +
        '</li>';
    }

    return {
      safePage: safePage,
      html:
        '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3">' +
          '<span class="text-muted small">Showing ' + startIdx + '–' + endIdx + ' of ' + totalItems + ' records</span>' +
          '<nav aria-label="Table pagination">' +
            '<ul class="pagination pagination-sm mb-0">' +
              '<li class="page-item ' + (safePage <= 1 ? 'disabled' : '') + '">' +
                '<button class="page-link" type="button" data-page="' + (safePage - 1) + '">Prev</button>' +
              '</li>' +
              pagesHtml +
              '<li class="page-item ' + (safePage >= totalPages ? 'disabled' : '') + '">' +
                '<button class="page-link" type="button" data-page="' + (safePage + 1) + '">Next</button>' +
              '</li>' +
            '</ul>' +
          '</nav>' +
        '</div>'
    };
  },

  /**
   * Opens tailored Alert Detail Modal (separate clinical vs cybersecurity layouts)
   */
  openAlertDetailModal: function (alertId, onAfterUpdate) {
    const self = this;
    const alertObj = window.App.Store.state.alerts.find(function (a) { return a.id === alertId; });
    if (!alertObj) return;

    if (!alertObj.read) {
      window.App.Store.markAlertRead(alertId).catch(function (error) {
        self.showToast(error.message || 'Unable to mark alert as read.', 'error');
      });
    }

    const isHealth = alertObj.type === 'Health Alert';
    const bodyHtml =
      '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-2 border-bottom">' +
        '<div>' +
          '<span class="badge ' + (isHealth ? 'bg-primary' : 'bg-dark') + ' me-2">' + self.escapeHtml(alertObj.type) + '</span>' +
          '<strong>' + self.escapeHtml(alertObj.id) + '</strong>' +
        '</div>' +
        '<div class="d-flex gap-2">' + self.statusPill(alertObj.severity) + self.statusPill(alertObj.status) + '</div>' +
      '</div>' +
      (isHealth
        ? '<div class="prototype-banner mb-3"><i class="fa-solid fa-stethoscope me-2"></i><strong>Clinical Alert View:</strong> Generated from prototype vital-sign threshold screening rules.</div>'
        : '<div class="prototype-banner mb-3"><i class="fa-solid fa-shield-virus me-2"></i><strong>Cybersecurity Alert View:</strong> Flagged by simulated access-anomaly heuristics.</div>') +
      '<div class="row g-3 mb-3">' +
        '<div class="col-sm-6"><div class="small text-muted">' + (isHealth ? 'Patient Reference' : 'Source Event / User') + '</div><div class="fw-semibold">' + self.escapeHtml(alertObj.source) + ' — ' + self.escapeHtml(alertObj.sourceLabel) + '</div></div>' +
        '<div class="col-sm-6"><div class="small text-muted">Detected Timestamp</div><div class="fw-semibold">' + self.escapeHtml(alertObj.timestamp) + '</div></div>' +
        '<div class="col-sm-6"><div class="small text-muted">' + (isHealth ? 'Abnormal Parameter' : 'Threat Vector / Event') + '</div><div class="fw-semibold">' + self.escapeHtml(alertObj.parameter) + '</div></div>' +
        '<div class="col-sm-6"><div class="small text-muted">Observed Telemetry</div><div class="fw-semibold">' + self.escapeHtml(alertObj.recordedValue) + '</div></div>' +
      '</div>' +
      '<div class="p-3 rounded bg-light border mb-3">' +
        '<div class="small text-muted fw-semibold mb-1">Alert Description</div>' +
        '<div>' + self.escapeHtml(alertObj.description) + '</div>' +
      '</div>' +
      '<div class="p-3 rounded border border-primary-subtle mb-3">' +
        '<div class="small text-primary fw-semibold mb-1"><i class="fa-solid fa-list-check me-1"></i>Recommended Next Action</div>' +
        '<div>' + self.escapeHtml(alertObj.recommendation || 'Review record and document follow-up.') + '</div>' +
      '</div>' +
      (alertObj.resolutionNote
        ? '<div class="alert alert-success py-2 small mb-0"><strong>Resolution Note:</strong> ' + self.escapeHtml(alertObj.resolutionNote) + '</div>'
        : '<div class="mb-0"><label class="form-label small fw-semibold" for="alert-resolution-note">Operator Action Note (optional)</label><input type="text" class="form-control form-control-sm" id="alert-resolution-note" placeholder="Add review or resolution remarks..." /></div>');

    const footerHtml =
      (isHealth
        ? '<button type="button" class="btn btn-outline-primary btn-sm me-auto" id="alert-goto-source"><i class="fa-solid fa-hospital-user me-1"></i>Open Patient Details</button>'
        : '<button type="button" class="btn btn-outline-primary btn-sm me-auto" id="alert-goto-source"><i class="fa-solid fa-clipboard-list me-1"></i>Open Security Logs</button>') +
      (alertObj.status === 'Open'
        ? '<button type="button" class="btn btn-warning btn-sm text-white" id="alert-ack-btn">Acknowledge</button>'
        : '') +
      (alertObj.status !== 'Resolved'
        ? '<button type="button" class="btn btn-success btn-sm" id="alert-resolve-btn">Mark Resolved</button>'
        : '') +
      '<button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>';

    this.showModal({
      title: (isHealth ? 'Health Alert Details' : 'Cybersecurity Alert Details'),
      size: 'lg',
      bodyHtml: bodyHtml,
      footerHtml: footerHtml,
      onMount: function (modalEl, bsModal) {
        const gotoBtn = modalEl.querySelector('#alert-goto-source');
        if (gotoBtn) {
          gotoBtn.addEventListener('click', function () {
            bsModal.hide();
            if (isHealth) {
              window.App.Router.navigate('patient-details', { id: alertObj.source });
            } else {
              window.App.Router.navigate('security-logs');
            }
          });
        }

        const ackBtn = modalEl.querySelector('#alert-ack-btn');
        if (ackBtn) {
          ackBtn.addEventListener('click', async function () {
            const noteEl = modalEl.querySelector('#alert-resolution-note');
            try {
              await window.App.Store.updateAlertStatus(alertObj.id, 'Acknowledged', noteEl ? noteEl.value.trim() : '');
              bsModal.hide();
              self.showToast('Alert ' + alertObj.id + ' acknowledged.', 'warning');
              if (typeof onAfterUpdate === 'function') onAfterUpdate();
            } catch (error) {
              self.showToast(error.message || 'Unable to update alert.', 'error');
            }
          });
        }

        const resBtn = modalEl.querySelector('#alert-resolve-btn');
        if (resBtn) {
          resBtn.addEventListener('click', async function () {
            const noteEl = modalEl.querySelector('#alert-resolution-note');
            try {
              await window.App.Store.updateAlertStatus(alertObj.id, 'Resolved', noteEl ? noteEl.value.trim() : 'Verified and closed by operator.');
              bsModal.hide();
              self.showToast('Alert ' + alertObj.id + ' marked resolved.', 'success');
              if (typeof onAfterUpdate === 'function') onAfterUpdate();
            } catch (error) {
              self.showToast(error.message || 'Unable to update alert.', 'error');
            }
          });
        }
      }
    });
  }
};
