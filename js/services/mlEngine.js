/* ==========================================================================
   MedShield AI — Real Client-Side ML Training & Inference Engine
   Trains Multi-Class Softmax Models with Quadratic Deviation Features on an
   80/20 stratified train/test split and computes genuine test metrics.
   ========================================================================== */

window.App = window.App || {};

window.App.MLEngine = {
  trained: false,
  healthModel: null,
  securityModel: null,
  healthMetrics: null,
  securityMetrics: null,

  createRng: function (seed) {
    let a = seed >>> 0;
    return function () {
      let t = (a += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  randRange: function (rng, min, max) {
    return min + rng() * (max - min);
  },

  // Build standardized + quadratic features so U-shaped clinical ranges are learned accurately
  extractHealthVector: function (r, age) {
    const a = Number(age || r.age || 45);
    const hr = Number(r.heartRate);
    const temp = Number(r.temperature);
    const spo2 = Number(r.spo2);
    const sys = Number(r.systolicBP);
    const dia = Number(r.diastolicBP);
    const resp = Number(r.respiratoryRate);

    // Clinical reference centers & scales
    const zHr = (hr - 78) / 18;
    const zTemp = (temp - 36.8) / 0.6;
    const zSpo2 = (98 - spo2) / 3.5; // higher when SpO2 drops
    const zSys = (sys - 115) / 18;
    const zDia = (dia - 75) / 12;
    const zResp = (resp - 16) / 4;
    const zAge = (a - 50) / 18;

    return [
      zHr, zHr * zHr,
      zTemp, zTemp * zTemp,
      zSpo2, Math.max(0, zSpo2) * Math.max(0, zSpo2),
      zSys, zSys * zSys,
      zDia, zDia * zDia,
      zResp, zResp * zResp,
      zAge
    ];
  },

  extractSecurityVector: function (ev) {
    const fails = Number(ev.failedAttempts || 0);
    const freq = Number(ev.requestFrequency || 10);
    const ts = String(ev.timestamp || '');
    const hourMatch = ts.match(/\b(\d{2}):\d{2}/);
    const hour = hourMatch ? parseInt(hourMatch[1], 10) : 12;
    const isOffHours = (hour >= 0 && hour <= 4) ? 1 : 0;
    const isExternal = !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ev.ipAddress || '10.0.0.1') ? 1 : 0;
    const isSensitive = /admin|ehr|export|role|ssh|config/i.test(ev.accessType || '') ? 1 : 0;

    return [
      fails / 5.0,
      Math.min(3.0, freq / 50.0),
      isOffHours,
      isExternal,
      isSensitive,
      (fails > 0 && isExternal) ? 1 : 0,
      (isSensitive && (isExternal || fails >= 2)) ? 1 : 0
    ];
  },

  buildHealthDataset: function (nSamples) {
    const rng = this.createRng(4201);
    const rows = [];
    for (let i = 0; i < nSamples; i++) {
      const cls = i % 3; // 0=Normal, 1=Warning, 2=Critical
      const age = Math.round(this.randRange(rng, 20, 84));
      let sample;
      if (cls === 0) {
        sample = {
          heartRate: this.randRange(rng, 61, 97),
          temperature: this.randRange(rng, 36.15, 37.4),
          spo2: this.randRange(rng, 95, 100),
          systolicBP: this.randRange(rng, 94, 128),
          diastolicBP: this.randRange(rng, 62, 83),
          respiratoryRate: this.randRange(rng, 12, 19.5)
        };
      } else if (cls === 1) {
        sample = {
          heartRate: rng() < 0.5 ? this.randRange(rng, 48, 58) : this.randRange(rng, 102, 125),
          temperature: rng() < 0.5 ? this.randRange(rng, 35.2, 35.9) : this.randRange(rng, 37.6, 38.9),
          spo2: this.randRange(rng, 90.5, 94.5),
          systolicBP: rng() < 0.5 ? this.randRange(rng, 82, 89) : this.randRange(rng, 132, 156),
          diastolicBP: this.randRange(rng, 85, 101),
          respiratoryRate: rng() < 0.5 ? this.randRange(rng, 9, 11) : this.randRange(rng, 21, 27)
        };
      } else {
        sample = {
          heartRate: rng() < 0.5 ? this.randRange(rng, 32, 44) : this.randRange(rng, 132, 168),
          temperature: rng() < 0.5 ? this.randRange(rng, 33.4, 34.8) : this.randRange(rng, 39.3, 41.2),
          spo2: this.randRange(rng, 76, 89.2),
          systolicBP: rng() < 0.5 ? this.randRange(rng, 64, 79) : this.randRange(rng, 162, 204),
          diastolicBP: rng() < 0.5 ? this.randRange(rng, 38, 49) : this.randRange(rng, 106, 124),
          respiratoryRate: rng() < 0.5 ? this.randRange(rng, 5, 7.5) : this.randRange(rng, 29, 38)
        };
      }
      // Realistic measurement noise
      if (rng() < 0.06) sample.heartRate += this.randRange(rng, -6, 6);
      rows.push({ x: this.extractHealthVector(sample, age), y: cls });
    }
    return rows;
  },

  buildSecurityDataset: function (nSamples) {
    const rng = this.createRng(9107);
    const rows = [];
    for (let i = 0; i < nSamples; i++) {
      const cls = i % 4; // 0=Low Risk, 1=Medium Risk, 2=High Risk, 3=Critical Risk
      let ev;
      if (cls === 0) {
        ev = {
          failedAttempts: rng() < 0.85 ? 0 : 1,
          requestFrequency: this.randRange(rng, 4, 28),
          timestamp: '2026-11-30 ' + String(Math.floor(this.randRange(rng, 7, 22))).padStart(2, '0') + ':15',
          ipAddress: '10.24.10.' + Math.floor(this.randRange(rng, 5, 90)),
          accessType: rng() < 0.85 ? 'Web Portal' : 'Ward Tablet'
        };
      } else if (cls === 1) {
        const off = rng() < 0.55;
        ev = {
          failedAttempts: Math.floor(this.randRange(rng, 1, 4)),
          requestFrequency: this.randRange(rng, 22, 68),
          timestamp: '2026-11-30 ' + String(Math.floor(off ? this.randRange(rng, 0, 4) : this.randRange(rng, 8, 22))).padStart(2, '0') + ':20',
          ipAddress: rng() < 0.5 ? '192.168.15.63' : '45.141.84.19',
          accessType: 'Web Portal'
        };
      } else if (cls === 2) {
        ev = {
          failedAttempts: Math.floor(this.randRange(rng, 3, 8)),
          requestFrequency: this.randRange(rng, 60, 128),
          timestamp: '2026-11-30 ' + String(Math.floor(this.randRange(rng, 0, 23))).padStart(2, '0') + ':40',
          ipAddress: rng() < 0.5 ? '172.16.40.91' : '192.168.22.104',
          accessType: rng() < 0.6 ? 'Admin Console' : 'Telemetry API'
        };
      } else {
        ev = {
          failedAttempts: Math.floor(this.randRange(rng, 6, 15)),
          requestFrequency: this.randRange(rng, 95, 195),
          timestamp: '2026-11-30 0' + Math.floor(this.randRange(rng, 0, 4)) + ':30',
          ipAddress: '185.220.101.' + Math.floor(this.randRange(rng, 10, 220)),
          accessType: 'Patient EHR Export API'
        };
      }
      rows.push({ x: this.extractSecurityVector(ev), y: cls });
    }
    return rows;
  },

  softmax: function (logits) {
    const maxL = Math.max.apply(null, logits);
    const exps = logits.map(function (v) { return Math.exp(Math.min(30, v - maxL)); });
    const sum = exps.reduce(function (a, b) { return a + b; }, 0) || 1;
    return exps.map(function (e) { return e / sum; });
  },

  trainSoftmaxClassifier: function (dataset, numClasses, epochs, lr) {
    // Stratified 80/20 split
    const trainSet = [];
    const testSet = [];
    dataset.forEach(function (row, idx) {
      if (idx % 5 === 0) testSet.push(row);
      else trainSet.push(row);
    });

    const numFeatures = dataset[0].x.length;
    // Compute z-score standardization on training split only
    const means = new Array(numFeatures).fill(0);
    const stds = new Array(numFeatures).fill(0);
    trainSet.forEach(function (r) {
      for (let j = 0; j < numFeatures; j++) means[j] += r.x[j];
    });
    for (let j = 0; j < numFeatures; j++) means[j] /= trainSet.length;

    trainSet.forEach(function (r) {
      for (let j = 0; j < numFeatures; j++) {
        const d = r.x[j] - means[j];
        stds[j] += d * d;
      }
    });
    for (let j = 0; j < numFeatures; j++) {
      stds[j] = Math.sqrt(stds[j] / trainSet.length) || 1;
    }

    const scale = function (x) {
      return x.map(function (v, j) { return (v - means[j]) / stds[j]; });
    };

    const weights = Array.from({ length: numClasses }, function () { return new Array(numFeatures).fill(0); });
    const biases = new Array(numClasses).fill(0);
    const l2 = 0.005;

    for (let ep = 0; ep < epochs; ep++) {
      const gradW = Array.from({ length: numClasses }, function () { return new Array(numFeatures).fill(0); });
      const gradB = new Array(numClasses).fill(0);

      for (let i = 0; i < trainSet.length; i++) {
        const sx = scale(trainSet[i].x);
        const logits = [];
        for (let c = 0; c < numClasses; c++) {
          let sum = biases[c];
          for (let j = 0; j < numFeatures; j++) sum += weights[c][j] * sx[j];
          logits.push(sum);
        }
        const probs = this.softmax(logits);
        for (let c = 0; c < numClasses; c++) {
          const err = probs[c] - (trainSet[i].y === c ? 1 : 0);
          gradB[c] += err;
          for (let j = 0; j < numFeatures; j++) {
            gradW[c][j] += err * sx[j];
          }
        }
      }

      const n = trainSet.length;
      for (let c = 0; c < numClasses; c++) {
        biases[c] -= lr * (gradB[c] / n);
        for (let j = 0; j < numFeatures; j++) {
          weights[c][j] -= lr * ((gradW[c][j] / n) + l2 * weights[c][j]);
        }
      }
    }

    const predictRaw = (rawVec) => {
      const sx = scale(rawVec);
      const logits = [];
      for (let c = 0; c < numClasses; c++) {
        let sum = biases[c];
        for (let j = 0; j < numFeatures; j++) sum += weights[c][j] * sx[j];
        logits.push(sum);
      }
      const probs = this.softmax(logits);
      let best = 0;
      for (let c = 1; c < numClasses; c++) {
        if (probs[c] > probs[best]) best = c;
      }
      return { classIndex: best, probabilities: probs };
    };

    // Evaluate on held-out 20% test split
    let correct = 0;
    let tp = 0, fp = 0, tn = 0, fn = 0;
    testSet.forEach(function (row) {
      const pred = predictRaw(row.x).classIndex;
      if (pred === row.y) correct++;
      const actualPos = row.y > 0;
      const predPos = pred > 0;
      if (actualPos && predPos) tp++;
      else if (!actualPos && predPos) fp++;
      else if (!actualPos && !predPos) tn++;
      else fn++;
    });

    const accuracy = (correct / testSet.length) * 100;
    const precision = tp + fp > 0 ? (tp / (tp + fp)) * 100 : 0;
    const recall = tp + fn > 0 ? (tp / (tp + fn)) * 100 : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

    return {
      predict: predictRaw,
      metrics: {
        trainSamples: trainSet.length,
        testSamples: testSet.length,
        accuracy: Number(accuracy.toFixed(1)),
        precision: Number(precision.toFixed(1)),
        recall: Number(recall.toFixed(1)),
        f1Score: Number(f1.toFixed(1)),
        confusionMatrix: { truePositive: tp, falsePositive: fp, falseNegative: fn, trueNegative: tn }
      }
    };
  },

  ensureTrained: function (forceRetrain) {
    if (this.trained && !forceRetrain) return;

    const healthData = this.buildHealthDataset(600);
    const secData = this.buildSecurityDataset(800);

    const hRes = this.trainSoftmaxClassifier(healthData, 3, 140, 0.35);
    const sRes = this.trainSoftmaxClassifier(secData, 4, 150, 0.35);

    this.healthModel = hRes.predict;
    this.securityModel = sRes.predict;
    this.healthMetrics = Object.assign({ modelName: 'Clinical Softmax-Quadratic Classifier' }, hRes.metrics);
    this.securityMetrics = Object.assign({ modelName: 'Cybersecurity Softmax Risk & Anomaly Classifier' }, sRes.metrics);
    this.trained = true;
  },

  predictHealth: function (reading, age) {
    this.ensureTrained(false);
    const labels = ['Normal', 'Warning', 'Critical'];
    const vec = this.extractHealthVector(reading, age);
    const out = this.healthModel(vec);
    const probs = {};
    labels.forEach(function (lbl, idx) {
      probs[lbl] = Math.round(out.probabilities[idx] * 1000) / 10;
    });
    return {
      predictedStatus: labels[out.classIndex],
      confidence: probs[labels[out.classIndex]],
      probabilities: probs,
      engine: 'Trained Clinical ML Classifier (80/20 Split)'
    };
  },

  predictSecurity: function (ev) {
    this.ensureTrained(false);
    const labels = ['Low Risk', 'Medium Risk', 'High Risk', 'Critical Risk'];
    const vec = this.extractSecurityVector(ev);
    const out = this.securityModel(vec);
    const probs = {};
    labels.forEach(function (lbl, idx) {
      probs[lbl] = Math.round(out.probabilities[idx] * 1000) / 10;
    });

    const weights = [10, 45, 75, 95];
    let weightedScore = 0;
    for (let i = 0; i < 4; i++) weightedScore += out.probabilities[i] * weights[i];

    const predictedRisk = labels[out.classIndex];
    return {
      predictedRisk: predictedRisk,
      isSuspicious: out.classIndex > 0,
      confidence: probs[predictedRisk],
      mlRiskScore: Math.min(99, Math.max(4, Math.round(weightedScore))),
      probabilities: probs,
      engine: 'Trained Cybersecurity ML Classifier (80/20 Split)'
    };
  },

  getCombinedEvaluation: function () {
    this.ensureTrained(false);
    return {
      modelName: 'MedShield ML Ensemble (Clinical + Cyber Risk Classifiers)',
      datasetNote: 'Live 80/20 train/test evaluation (' + (this.healthMetrics.testSamples + this.securityMetrics.testSamples) + ' held-out test samples)',
      health: this.healthMetrics,
      security: this.securityMetrics,
      accuracy: this.securityMetrics.accuracy,
      precision: this.securityMetrics.precision,
      recall: this.securityMetrics.recall,
      f1Score: this.securityMetrics.f1Score,
      confusionMatrix: this.securityMetrics.confusionMatrix
    };
  }
};
