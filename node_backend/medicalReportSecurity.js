const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const MAX_PDF_PAGES = 1000;
const SCAN_TIMEOUT_MS = 90000;

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function getWindowsDefenderPath() {
  if (process.platform !== 'win32') {
    throw makeError('Windows Defender scanning is unavailable on this platform.', 'MEDICAL_REPORT_SCANNER_UNAVAILABLE');
  }

  const candidates = ['C:\\Program Files\\Windows Defender\\MpCmdRun.exe'];
  const platformDirectory = 'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform';
  if (fs.existsSync(platformDirectory)) {
    const versionDirectories = fs.readdirSync(platformDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(platformDirectory, entry.name))
      .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
    candidates.push(...versionDirectories.map((directory) => path.join(directory, 'MpCmdRun.exe')));
  }

  const scannerPath = candidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  });
  if (!scannerPath) {
    throw makeError('Windows Defender command-line scanner was not found.', 'MEDICAL_REPORT_SCANNER_UNAVAILABLE');
  }
  return scannerPath;
}

async function validatePdfBuffer(pdfBuffer) {
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (_) {
    throw makeError('PDF structural validation is unavailable.', 'MEDICAL_REPORT_PARSER_UNAVAILABLE');
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    disableFontFace: true,
    isEvalSupported: false,
    stopAtErrors: true,
    useWasm: false,
  });
  let document;
  try {
    document = await loadingTask.promise;
    if (!Number.isInteger(document.numPages) || document.numPages < 1 || document.numPages > MAX_PDF_PAGES) {
      throw makeError('PDF page count is outside the allowed range.', 'INVALID_PDF_STRUCTURE');
    }
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      await page.getOperatorList({ intent: 'display' });
      await page.getAnnotations({ intent: 'display' });
      page.cleanup();
    }
  } catch (_) {
    throw makeError('The uploaded file is not a structurally valid PDF.', 'INVALID_PDF_STRUCTURE');
  } finally {
    await loadingTask.destroy();
  }
}

async function scanMedicalReportFile(filePath) {
  const scannerPath = getWindowsDefenderPath();
  try {
    await execFileAsync(
      scannerPath,
      ['-Scan', '-ScanType', '3', '-File', filePath],
      { windowsHide: true, timeout: SCAN_TIMEOUT_MS, maxBuffer: 1024 * 1024 }
    );
  } catch (error) {
    if (Number(error.code) === 2) {
      throw makeError('The malware scanner rejected the file or could not complete its scan.', 'MEDICAL_REPORT_SCAN_REJECTED');
    }
    throw makeError('The malware scanner could not complete its scan.', 'MEDICAL_REPORT_SCANNER_FAILED');
  }
}

module.exports = {
  scanMedicalReportFile,
  validatePdfBuffer,
};
