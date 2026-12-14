/* ==========================================================================
   MedShield AI — Deterministic clinical threshold screening
   ========================================================================== */

(function (root) {
  const thresholds = root && root.App && root.App.Config
    ? root.App.Config.clinicalThresholds
    : require('../config/clinicalThresholds');

  const fields = [
    { key: 'heartRate', label: thresholds.heartRate.label },
    { key: 'temperature', label: thresholds.temperature.label },
    { key: 'spo2', label: thresholds.spo2.label },
    { key: 'systolicBP', label: thresholds.systolicBP.label },
    { key: 'diastolicBP', label: thresholds.diastolicBP.label },
    { key: 'respiratoryRate', label: thresholds.respiratoryRate.label }
  ];

  function getAction(key, value, unit, direction) {
    if (key === 'heartRate') {
      return 'Recheck the pulse (' + value + ' ' + unit + '), review symptoms, and arrange clinical assessment.';
    }
    if (key === 'temperature') {
      return 'Repeat the temperature measurement (' + value + ' ' + unit + ') and arrange clinical assessment to evaluate possible causes.';
    }
    if (key === 'spo2') {
      return direction === 'low'
        ? 'Arrange immediate clinical assessment, verify sensor placement, and request oxygenation assessment by qualified staff.'
        : 'Confirm the measurement and review it with qualified clinical staff.';
    }
    if (key === 'systolicBP' || key === 'diastolicBP') {
      return 'Repeat the blood-pressure measurement using an appropriate cuff and positioning, then arrange clinical assessment.';
    }
    return 'Repeat the respiratory-rate measurement, assess breathing effort, and arrange clinical review.';
  }

  function evaluateReading(reading) {
    const source = reading && typeof reading === 'object' ? reading : {};
    const parsed = {};
    const checks = [];
    const findings = [];
    const incompleteReadings = [];
    const severityRank = { Critical: 2, Warning: 1, Normal: 0 };

    fields.forEach(function (field) {
      const rule = thresholds[field.key];
      const rawValue = source[field.key];
      if (rawValue === null || rawValue === undefined ||
          (typeof rawValue === 'string' && rawValue.trim() === '')) {
        parsed[field.key] = { state: 'missing', value: null, reason: 'Missing value; this vital sign cannot be assessed.' };
        return;
      }

      const value = Number(rawValue);
      if (!Number.isFinite(value) || value < rule.validMin || value > rule.validMax) {
        parsed[field.key] = {
          state: 'invalid',
          value: Number.isFinite(value) ? value : null,
          reason: 'Invalid or out-of-range reading; this vital sign cannot be clinically screened.'
        };
        return;
      }
      parsed[field.key] = { state: 'valid', value: value };
    });

    if (parsed.systolicBP.state === 'valid' && parsed.diastolicBP.state === 'valid' &&
        parsed.systolicBP.value <= parsed.diastolicBP.value) {
      parsed.systolicBP = {
        state: 'invalid',
        value: parsed.systolicBP.value,
        reason: 'Invalid blood-pressure pair; systolic pressure must be greater than diastolic pressure.'
      };
      parsed.diastolicBP = {
        state: 'invalid',
        value: parsed.diastolicBP.value,
        reason: 'Invalid blood-pressure pair; systolic pressure must be greater than diastolic pressure.'
      };
    }

    fields.forEach(function (field, index) {
      const rule = thresholds[field.key];
      const valueState = parsed[field.key];
      const normalRange = rule.normalMin + '–' + rule.normalMax + ' ' + rule.unit;
      if (valueState.state !== 'valid') {
        const level = valueState.state === 'missing' ? 'Incomplete' : 'Invalid';
        incompleteReadings.push({ key: field.key, label: field.label, reason: valueState.reason });
        checks.push({
          key: field.key,
          label: field.label,
          value: valueState.value,
          unit: rule.unit,
          normalRange: normalRange,
          level: level,
          note: valueState.reason
        });
        return;
      }

      const value = valueState.value;
      let level = 'Normal';
      let note = 'Within project-configured screening interval (' + normalRange + ').';
      let direction = '';
      if (value < rule.criticalLow) {
        level = 'Critical';
        direction = 'low';
        note = 'Below the configured critical screening threshold (< ' + rule.criticalLow + ' ' + rule.unit + ').';
      } else if (value > rule.criticalHigh) {
        level = 'Critical';
        direction = 'high';
        note = 'Above the configured critical screening threshold (> ' + rule.criticalHigh + ' ' + rule.unit + ').';
      } else if (value < rule.normalMin) {
        level = 'Warning';
        direction = 'low';
        note = 'Below the configured screening interval (' + normalRange + ').';
      } else if (value > rule.normalMax) {
        level = 'Warning';
        direction = 'high';
        note = 'Above the configured screening interval (' + normalRange + ').';
      }

      checks.push({
        key: field.key,
        label: field.label,
        value: value,
        unit: rule.unit,
        normalRange: normalRange,
        level: level,
        note: note
      });
      if (level !== 'Normal') {
        findings.push({
          key: field.key,
          label: field.label,
          value: value,
          unit: rule.unit,
          level: level,
          reason: note,
          recommendation: getAction(field.key, value, rule.unit, direction),
          order: index
        });
      }
    });

    const prioritizedFindings = findings.slice().sort(function (a, b) {
      return severityRank[b.level] - severityRank[a.level] || a.order - b.order;
    }).map(function (finding) {
      const { order, ...visibleFinding } = finding;
      return visibleFinding;
    });
    const hasCritical = findings.some(function (finding) { return finding.level === 'Critical'; });
    const hasWarning = findings.some(function (finding) { return finding.level === 'Warning'; });
    const status = hasCritical || findings.length >= 3
      ? 'Critical'
      : (hasWarning ? 'Warning' : (incompleteReadings.length ? 'Incomplete' : 'Normal'));
    const riskCategory = status === 'Critical'
      ? 'High / Critical Clinical Risk' + (incompleteReadings.length ? ' (incomplete data)' : '')
      : status === 'Warning'
        ? 'Moderate Clinical Risk' + (incompleteReadings.length ? ' (incomplete data)' : '')
        : status === 'Incomplete'
          ? 'Insufficient Data — Risk Not Assessed'
          : 'Low Clinical Risk';

    let recommendation;
    if (prioritizedFindings.length) {
      recommendation = prioritizedFindings.map(function (finding) {
        const priority = finding.level === 'Critical' ? 'PRIORITY — ' : '';
        return priority + finding.label + ' ' + finding.value + ' ' + finding.unit + ': ' + finding.recommendation;
      }).join(' ');
    } else if (incompleteReadings.length) {
      recommendation = 'A complete recommendation cannot be generated because one or more readings are missing or invalid. Do not interpret unavailable values as normal.';
    } else {
      recommendation = 'No significant abnormalities detected in the recorded readings. Continue routine monitoring according to the clinician’s plan.';
    }
    if (incompleteReadings.length && prioritizedFindings.length) {
      recommendation += ' Incomplete readings: ' + incompleteReadings.map(function (item) { return item.label; }).join(', ') +
        ' cannot be assessed and must not be treated as normal.';
    }

    const anomalies = findings.map(function (finding) {
      const deviation = finding.level === 'Critical' ? 'Critically ' : '';
      const direction = finding.value < thresholds[finding.key].normalMin ? 'Low' : 'Elevated';
      return finding.label + ' ' + deviation + direction + ' (' + finding.value + ' ' + finding.unit + ')';
    });
    const timestamp = source.timestamp || source.recorded_at || source.recordedAt ||
      source.created_at || source.createdAt || '';

    return {
      status: status,
      overall_risk_level: status,
      riskCategory: riskCategory,
      risk_category: riskCategory,
      anomalies: anomalies,
      checks: checks,
      findings: prioritizedFindings,
      incompleteReadings: incompleteReadings,
      recommendation: recommendation,
      recommended_action: recommendation,
      timestamp: timestamp,
      mlPrediction: null,
      disclaimer: 'Rule-based threshold screening is decision support only, not a diagnosis or substitute for clinician judgment.'
    };
  }

  function getLatestReadingForPatient(readings, patientId) {
    if (!Array.isArray(readings) || !patientId) return null;
    return readings
      .filter(function (reading) { return String(reading.patientId || '') === String(patientId); })
      .sort(function (a, b) {
        const timeA = Date.parse(a.timestamp || a.recorded_at || a.created_at || '') || 0;
        const timeB = Date.parse(b.timestamp || b.recorded_at || b.created_at || '') || 0;
        return timeB - timeA;
      })[0] || null;
  }

  const engine = {
    evaluateReading: evaluateReading,
    getLatestReadingForPatient: getLatestReadingForPatient
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
  if (root) {
    root.App = root.App || {};
    root.App.HealthEngine = engine;
  }
})(typeof window !== 'undefined' ? window : null);
