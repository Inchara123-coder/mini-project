/* ==========================================================================
   MedShield AI — Storage Service
   Stores non-sensitive UI preferences only.
   NEVER stores credentials, user accounts, OTPs, or session tokens.
   ========================================================================== */

window.App = window.App || {};

window.App.Storage = {
  KEYS: {
    UI_PREFS: 'medshield_ui_prefs_v1'
  },

  getDefaultPrefs: function () {
    return {
      theme: 'light',
      sidebarCollapsed: false,
      twoFactorEnabled: true,
      notifications: {
        healthAlerts: true,
        securityAlerts: true,
        criticalBanner: true
      }
    };
  },

  loadPrefs: function () {
    try {
      const raw = localStorage.getItem(this.KEYS.UI_PREFS);
      if (!raw) return this.getDefaultPrefs();
      const parsed = JSON.parse(raw);
      return Object.assign({}, this.getDefaultPrefs(), parsed, {
        notifications: Object.assign({}, this.getDefaultPrefs().notifications, parsed.notifications || {})
      });
    } catch (e) {
      return this.getDefaultPrefs();
    }
  },

  savePrefs: function (prefs) {
    try {
      localStorage.setItem(this.KEYS.UI_PREFS, JSON.stringify(prefs));
    } catch (e) {
      // Ignore
    }
  }
};
