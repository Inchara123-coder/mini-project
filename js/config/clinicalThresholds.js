(function (root, thresholds) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = thresholds;
  }
  if (root) {
    root.App = root.App || {};
    root.App.ClinicalThresholds = thresholds;
  }
})(typeof window !== 'undefined' ? window : null, {
  heartRate: {
    label: 'Heart Rate',
    unit: 'BPM',
    normalMin: 60,
    normalMax: 100,
    criticalLow: 45,
    criticalHigh: 130,
    validMin: 20,
    validMax: 250
  },
  temperature: {
    label: 'Body Temperature',
    unit: '°C',
    normalMin: 36.1,
    normalMax: 37.5,
    criticalLow: 35,
    criticalHigh: 39.2,
    validMin: 30,
    validMax: 45
  },
  spo2: {
    label: 'Blood Oxygen (SpO2)',
    unit: '%',
    normalMin: 95,
    normalMax: 100,
    criticalLow: 90,
    criticalHigh: 101,
    validMin: 40,
    validMax: 100
  },
  systolicBP: {
    label: 'Systolic Blood Pressure',
    unit: 'mmHg',
    normalMin: 90,
    normalMax: 130,
    criticalLow: 80,
    criticalHigh: 160,
    validMin: 50,
    validMax: 280
  },
  diastolicBP: {
    label: 'Diastolic Blood Pressure',
    unit: 'mmHg',
    normalMin: 60,
    normalMax: 85,
    criticalLow: 50,
    criticalHigh: 105,
    validMin: 30,
    validMax: 180
  },
  respiratoryRate: {
    label: 'Respiratory Rate',
    unit: '/min',
    normalMin: 12,
    normalMax: 20,
    criticalLow: 8,
    criticalHigh: 28,
    validMin: 4,
    validMax: 70
  }
});
