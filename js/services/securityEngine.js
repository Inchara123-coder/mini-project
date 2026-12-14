/* ==========================================================================
   MedShield AI — Rule-based analysis of uploaded security event records
   ========================================================================== */

window.App = window.App || {};

window.App.SecurityEngine = {
  /**
   * Parses CSV text into an array of normalized security event objects.
   */
  parseCsv: function (csvText) {
    const lines = String(csvText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map(function (l) { return l.trim(); })
      .filter(Boolean);

    if (lines.length < 2) {
      throw new Error('CSV must include a header row and at least one event record.');
    }

    const splitCsvRow = function (row) {
      const cells = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells;
    };

    const headers = splitCsvRow(lines[0]).map(function (h) {
      return h.toLowerCase().replace(/[^a-z0-9]/g, '');
    });

    const findCol = function (candidates, fallbackIdx) {
      for (let i = 0; i < candidates.length; i++) {
        const idx = headers.indexOf(candidates[i]);
        if (idx !== -1) return idx;
      }
      return fallbackIdx;
    };

    const idxEvent = findCol(['eventid', 'logid', 'id'], 0);
    const idxUser = findCol(['userid', 'user', 'account'], 1);
    const idxIp = findCol(['ipaddress', 'ip', 'sourceip'], 2);
    const idxTime = findCol(['logintime', 'timestamp', 'datetime', 'time'], 3);
    const idxFail = findCol(['failedloginattempts', 'failedattempts', 'failures'], 4);
    const idxAccess = findCol(['accesstype', 'resource', 'endpoint'], 5);
    const idxFreq = findCol(['requestfrequency', 'reqfreq', 'frequency'], 6);
    const records = [];
    for (let r = 1; r < lines.length; r++) {
      const cols = splitCsvRow(lines[r]);
      if (cols.length < 4) continue;
      const event = {
        id: cols[idxEvent] || '',
        userId: cols[idxUser] || '',
        ipAddress: cols[idxIp] || '',
        timestamp: cols[idxTime] || '',
        failedAttempts: Number(cols[idxFail]),
        accessType: cols[idxAccess] || '',
        requestFrequency: Number(cols[idxFreq])
      };
      if (!event.id || !event.userId || !event.ipAddress || !event.timestamp || !event.accessType ||
          !Number.isInteger(event.failedAttempts) || event.failedAttempts < 0 ||
          !Number.isFinite(event.requestFrequency) || event.requestFrequency < 0) {
        throw new Error('CSV event rows must contain an ID, user, IP address, timestamp, access type, failed attempts, and request frequency.');
      }
      records.push(event);
    }

    if (!records.length) {
      throw new Error('No valid security event rows found in CSV.');
    }

    return records;
  },

  /**
   * Classifies each uploaded event using explicit, reproducible indicators.
   */
  analyzeEvents: function (records) {
    return records.map(function (ev) {
      const fails = Number(ev.failedAttempts || 0);
      const freq = Number(ev.requestFrequency || 0);
      const timeStr = String(ev.timestamp || '');
      const hourMatch = timeStr.match(/\b(\d{2}):\d{2}/);
      const hour = hourMatch ? parseInt(hourMatch[1], 10) : 12;
      const isOffHours = hour >= 0 && hour <= 4;
      const isExternalIp = !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ev.ipAddress || '');
      const isSensitiveResource = /admin|ehr|export|role|ssh/i.test(ev.accessType || '');

      const behaviours = [];
      if (fails >= 5) behaviours.push('Multiple failed logins (' + fails + ')');
      else if (fails >= 2) behaviours.push('Repeated failed logins (' + fails + ')');

      if (freq >= 100) behaviours.push('Unusual high request frequency (' + freq + ' req/min)');
      else if (freq >= 50) behaviours.push('Elevated request rate (' + freq + ' req/min)');

      if (isOffHours) behaviours.push('Off-hours access (' + String(hour).padStart(2, '0') + ':xx)');
      if (isExternalIp && isSensitiveResource) behaviours.push('External IP targeting sensitive endpoint');
      else if (isExternalIp && fails > 0) behaviours.push('Failed auth from external IP');

      const riskLevel = fails >= 6 && isExternalIp && isSensitiveResource
        ? 'Critical Risk'
        : fails >= 6 || freq >= 100
          ? 'High Risk'
          : fails >= 2 || freq >= 50 || (isOffHours && isExternalIp)
            ? 'Medium Risk'
            : 'Low Risk';
      const activityStatus = riskLevel === 'Low Risk' ? 'Normal' : 'Suspicious';
      const riskScore = riskLevel === 'Critical Risk' ? 95
        : riskLevel === 'High Risk' ? 75
          : riskLevel === 'Medium Risk' ? 45 : 10;

      let eventType = fails > 0 ? 'Failed Login' : 'Successful Login';
      if (riskLevel === 'Critical Risk') {
        eventType = isSensitiveResource ? 'Unauthorized Access Attempt' : 'Multiple Failed Login Attempts';
      } else if (riskLevel === 'High Risk') {
        eventType = freq >= 100 ? 'Unusual Access Frequency' : 'Multiple Failed Login Attempts';
      } else if (riskLevel === 'Medium Risk') {
        eventType = isOffHours ? 'Unusual Login Time' : 'Failed Login';
      }

      return Object.assign({}, ev, {
        activityStatus: activityStatus,
        riskLevel: riskLevel,
        eventType: ev.eventType || eventType,
        detectedBehaviour: behaviours.length ? behaviours.join('; ') : 'Standard clinical access pattern',
        riskScore: riskScore,
        status: activityStatus === 'Suspicious' ? (riskLevel === 'Critical Risk' ? 'Flagged' : 'Review Pending') : 'Verified'
      });
    });
  },

  downloadCsv: function (filename, headers, rows) {
    const escapeCell = function (val) {
      const str = String(val === undefined || val === null ? '' : val);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };
    const csvLines = [headers.map(escapeCell).join(',')];
    rows.forEach(function (row) {
      csvLines.push(row.map(escapeCell).join(','));
    });

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
};
