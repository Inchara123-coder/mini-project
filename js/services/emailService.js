/* MedShield AI — Read-only status for backend-managed email delivery */

window.App = window.App || {};

window.App.EmailService = {
  checkServerSmtpStatus: async function () {
    try {
      const response = await fetch('/api/email/status', { cache: 'no-store' });
      if (!response.ok) return { configured: false };
      return await response.json();
    } catch (err) {
      return { configured: false };
    }
  }
};
