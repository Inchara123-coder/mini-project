/* ==========================================================================
   MedShield AI — Chart.js Lifecycle & Theme-Aware Wrapper
   ========================================================================== */

window.App = window.App || {};

window.App.Charts = {
  instances: {},

  getThemeColors: function () {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      text: isDark ? '#CBD5E1' : '#475569',
      grid: isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.22)',
      navy: '#142D4E',
      medicalBlue: '#2878C7',
      cyan: '#0EA5E9',
      success: '#16A34A',
      warning: '#EA580C',
      danger: '#DC2626',
      purple: '#7C3AED'
    };
  },

  destroyAll: function () {
    const keys = Object.keys(this.instances);
    const self = this;
    keys.forEach(function (id) {
      if (self.instances[id]) {
        self.instances[id].destroy();
        delete self.instances[id];
      }
    });
  },

  render: function (canvasId, config) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return null;

    if (this.instances[canvasId]) {
      this.instances[canvasId].destroy();
    }

    const palette = this.getThemeColors();
    const defaultOptions = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: {
            color: palette.text,
            usePointStyle: true,
            boxWidth: 8,
            font: { family: "'Inter', sans-serif", size: 12 }
          }
        }
      },
      scales: config.type === 'doughnut' || config.type === 'pie' ? undefined : {
        x: {
          grid: { color: palette.grid },
          ticks: { color: palette.text, font: { size: 11 } }
        },
        y: {
          grid: { color: palette.grid },
          ticks: { color: palette.text, font: { size: 11 } }
        }
      }
    };

    const mergedOptions = Object.assign({}, defaultOptions, config.options || {});
    if (mergedOptions.plugins && defaultOptions.plugins) {
      mergedOptions.plugins = Object.assign({}, defaultOptions.plugins, (config.options && config.options.plugins) || {});
    }

    const chart = new Chart(canvas.getContext('2d'), {
      type: config.type,
      data: config.data,
      options: mergedOptions
    });
    this.instances[canvasId] = chart;
    return chart;
  }
};
