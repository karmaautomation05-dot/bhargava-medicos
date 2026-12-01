const express = require('express');
const cors = require('cors');
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { spawnSync } = require('child_process');
const driveService = require('./drive-service');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Paths
const DATA_DIR = path.join(__dirname, 'data');
const BACKEND_EXCEL_DIR = path.join(__dirname, 'weekly_excel');
const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const PHARMACIST_FILE = path.join(DATA_DIR, 'pharmacist.json');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

[DATA_DIR, BACKEND_EXCEL_DIR].forEach(dir => {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    // Read-only filesystem in serverless environments
  }
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// Configure Multer for Admin Excel Uploads
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25 MB max
});

// Active Session & Token Management (Stateless HMAC-SHA256 Token for Serverless & Multi-instance compatibility)
const SESSION_SECRET = process.env.SESSION_SECRET || 'bmtc_bhargava_medicos_auth_secret_2026';
let activeSessionToken = null;
let inMemoryInventory = null;

function createSessionToken(username, role = 'admin') {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + (14 * 24 * 60 * 60 * 1000); // 14 days valid
  const payload = Buffer.from(JSON.stringify({ u: username, r: role, iat: issuedAt, exp: expiresAt })).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  try {
    const expectedSignature = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    if (signature !== expectedSignature) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (Date.now() > data.exp) return null;
    return data;
  } catch (e) {
    return null;
  }
}

// Helper Functions (with /tmp fallback for Vercel read-only filesystem)
function readJson(filePath, defaultValue = {}) {
  try {
    if (filePath === INVENTORY_FILE && inMemoryInventory) {
      return inMemoryInventory;
    }
    const tmpPath = path.join('/tmp', path.basename(filePath));
    if (process.env.VERCEL && fs.existsSync(tmpPath)) {
      const raw = fs.readFileSync(tmpPath, 'utf8').replace(/^\uFEFF/, '');
      return JSON.parse(raw);
    }
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error(`Error reading ${filePath}:`, err);
  }
  return defaultValue;
}

function writeJson(filePath, data) {
  try {
    if (filePath === INVENTORY_FILE) {
      inMemoryInventory = data;
    }
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    // If running on Vercel / read-only filesystem, fallback to /tmp
    try {
      const tmpPath = path.join('/tmp', path.basename(filePath));
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      return true;
    } catch (e) {
      console.error('Fallback /tmp write failed:', e);
    }
    return false;
  }
}

// Auth Middleware (Verifies both HMAC stateless token and in-memory token)
function requireAuth(req, res, next) {
  const token = req.headers['authorization']?.replace(/^Bearer\s+/i, '') || req.query.token;
  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized. Please login as pharmacy staff.' });
  }
  const verified = verifySessionToken(token);
  if (verified || token === activeSessionToken) {
    req.user = verified || { u: 'admin', r: 'admin' };
    if (!req.user.r) req.user.r = 'admin';
    return next();
  }
  return res.status(401).json({ success: false, error: 'Unauthorized or expired session. Please login again.' });
}

// Super Admin Middleware (Restricts Drive config & Clear Stock exclusively to superadmin)
function requireSuperAdmin(req, res, next) {
  requireAuth(req, res, () => {
    const role = (req.user && (req.user.r || req.user.role)) || 'admin';
    if (role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        error: 'Forbidden. Super Admin privileges required for this action.'
      });
    }
    return next();
  });
}

// Function to Parse Excel Buffer or File with 5 Required Columns:
// 1. Manufacture Name, 2. Brand Name, 3. Generic Drug Name, 4. PTR (Hospital), 5. PTC (Consumer)
function parseExcelData(buffer, originalName = 'uploaded_sheet.xlsx') {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  // defval: '' guarantees empty cells become empty strings rather than missing properties in sparse arrays
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

  if (!rows || rows.length < 2) return [];

  // Detect header row by scanning first 15 rows
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if (!Array.isArray(rows[i])) continue;
    const rowStr = rows[i].map(c => String(c || '').toLowerCase()).join(' ');
    if (
      rowStr.includes('item name') ||
      rowStr.includes('purch rate') ||
      rowStr.includes('mrp') ||
      rowStr.includes('brand') ||
      rowStr.includes('manufactur') ||
      rowStr.includes('generic') ||
      rowStr.includes('ptr') ||
      rowStr.includes('ptc') ||
      rowStr.includes('cost price') ||
      rowStr.includes('selling price') ||
      rowStr.includes('product name') ||
      rowStr.includes('medicine')
    ) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 0;

  const headerRow = Array.from(rows[headerRowIdx] || []);
  const headers = headerRow.map(h => String(h || '').trim().toLowerCase());

  const colIndex = {
    manufacturer: headers.findIndex(h => h && (
      h.includes('manufactur') || h.includes('mfg') || h.includes('mfr') || h.includes('company') || h.includes('make') || h.includes('producer')
    )),
    brand: headers.findIndex(h => h && (
      h.includes('item name') || 
      h.includes('brand') || 
      h.includes('trade') || 
      h.includes('product name') || 
      h.includes('medicine') || 
      (h.includes('product') && !h.includes('id')) || 
      (h.includes('item') && !h.includes('id') && !h.includes('code')) || 
      (h.includes('name') && !h.includes('generic') && !h.includes('manufactur') && !h.includes('company'))
    )),
    generic: headers.findIndex(h => h && (
      h.includes('generic') || h.includes('salt') || h.includes('composition') || h.includes('molecule') || h.includes('formula') || h.includes('drug') || h.includes('category') || h.includes('type')
    )),
    ptr: headers.findIndex(h => h && (
      h.includes('ptr') || h.includes('price to retail') || h.includes('retail price') || h.includes('hospital') || h.includes('purch') || h.includes('cost') || /\bcp\b/.test(h)
    )),
    ptc: headers.findIndex(h => h && (
      h.includes('ptc') || h.includes('price to consumer') || h.includes('consumer') || h.includes('mrp') || h.includes('selling') || /\bsp\b/.test(h) || h.includes('patient') || h.includes('sale')
    )),
    qty: headers.findIndex(h => h && (
      h.includes('quantity') || h.includes('qty') || h.includes('stock') || h.includes('balance')
    )),
    batch: headers.findIndex(h => h && (
      h.includes('batch') || h.includes('lot')
    )),
    expiry: headers.findIndex(h => h && (
      h.includes('expiry') || h.includes('exp')
    )),
    id: headers.findIndex(h => h && (
      h.includes('item id') || h.includes('s.no') || h.includes('sno') || h.includes('code') || h === 'id'
    ))
  };

  // If ptr and ptc matched the same column, resolve them properly
  if (colIndex.ptr !== -1 && colIndex.ptr === colIndex.ptc) {
    const altPtc = headers.findIndex((h, idx) => idx !== colIndex.ptr && h && (h.includes('ptc') || h.includes('consumer') || h.includes('mrp') || h.includes('selling') || /\bsp\b/.test(h)));
    if (altPtc !== -1) {
      colIndex.ptc = altPtc;
    } else {
      const altPtr = headers.findIndex((h, idx) => idx !== colIndex.ptc && h && (h.includes('ptr') || h.includes('retail') || h.includes('hospital') || h.includes('purch') || h.includes('cost') || /\bcp\b/.test(h)));
      if (altPtr !== -1) colIndex.ptr = altPtr;
    }
  }

  const parsed = [];
  let lastBrand = '';
  let lastManufacturer = '';

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = Array.from(rows[r] || []);
    if (!row || row.length === 0) continue;

    const rowStr = row.map(c => String(c || '').trim()).filter(Boolean).join(' ');
    if (!rowStr) continue;

    // Filter summary rows & report boundaries
    const lowerRowStr = rowStr.toLowerCase();
    if (
      lowerRowStr.includes('total :') ||
      lowerRowStr.includes('grand total') ||
      lowerRowStr.includes('department total') ||
      lowerRowStr.includes('end of report') ||
      lowerRowStr.includes('printed on')
    ) {
      continue;
    }

    const ptrCell = colIndex.ptr !== -1 ? String(row[colIndex.ptr] || '').trim() : '';
    const ptcCell = colIndex.ptc !== -1 ? String(row[colIndex.ptc] || '').trim() : '';
    const hasPrice = ptrCell !== '' || ptcCell !== '';

    let rawBrand = colIndex.brand !== -1 && row[colIndex.brand] ? String(row[colIndex.brand]).trim() : '';
    let rawMfr = colIndex.manufacturer !== -1 && row[colIndex.manufacturer] ? String(row[colIndex.manufacturer]).trim() : '';
    let rawGeneric = colIndex.generic !== -1 && row[colIndex.generic] ? String(row[colIndex.generic]).trim() : '';

    let brand = '';
    let manufacturer = '';

    if (rawBrand) {
      brand = rawBrand;
      lastBrand = brand;
      if (rawMfr && rawMfr.toUpperCase() !== 'NA') {
        manufacturer = rawMfr;
        lastManufacturer = manufacturer;
      } else {
        manufacturer = rawMfr || 'Standard';
        lastManufacturer = manufacturer;
      }
    } else if (lastBrand && (rawGeneric || hasPrice)) {
      // Sub-batch continuation row of the previous brand
      brand = lastBrand;
      manufacturer = lastManufacturer || 'Standard';
    } else {
      // If no brand directly in column and no previous brand, skip if no price
      if (!hasPrice) continue;
      // Fallback search for first non-numeric text cell
      for (let c = 0; c < row.length; c++) {
        const val = String(row[c] || '').trim();
        if (c !== colIndex.manufacturer && isNaN(val) && val.length > 1) {
          brand = val;
          break;
        }
      }
    }

    if (!brand) continue;
    if (!manufacturer || manufacturer.toUpperCase() === 'NA') {
      manufacturer = 'Standard';
    }

    let ptr = 0;
    if (colIndex.ptr !== -1 && row[colIndex.ptr] !== undefined && row[colIndex.ptr] !== '') {
      ptr = parseFloat(String(row[colIndex.ptr]).replace(/[^0-9.]/g, '')) || 0;
    }

    let ptc = 0;
    if (colIndex.ptc !== -1 && row[colIndex.ptc] !== undefined && row[colIndex.ptc] !== '') {
      ptc = parseFloat(String(row[colIndex.ptc]).replace(/[^0-9.]/g, '')) || 0;
    } else if (ptr > 0) {
      ptc = ptr;
    }

    let qty = 100;
    if (colIndex.qty !== -1 && row[colIndex.qty] !== undefined && row[colIndex.qty] !== '') {
      qty = parseFloat(String(row[colIndex.qty]).replace(/[^0-9.]/g, '')) || 0;
    }

    const batch = colIndex.batch !== -1 && row[colIndex.batch] ? String(row[colIndex.batch]).trim() : '-';
    let expiry = colIndex.expiry !== -1 && row[colIndex.expiry] ? row[colIndex.expiry] : '-';
    if (typeof expiry === 'number') {
      const d = new Date(Math.round((expiry - 25569) * 86400 * 1000));
      expiry = d.toISOString().split('T')[0];
    }

    const id = colIndex.id !== -1 && row[colIndex.id] ? String(row[colIndex.id]).trim() : 'MED-' + (parsed.length + 1);

    parsed.push({
      sno: parsed.length + 1,
      id,
      manufacturer,
      brand,
      name: brand,
      generic: rawGeneric || '-',
      category: rawGeneric || '-',
      ptr: isNaN(ptr) ? 0 : ptr,
      cost: isNaN(ptr) ? 0 : ptr,
      ptc: isNaN(ptc) ? 0 : ptc,
      sell: isNaN(ptc) ? 0 : ptc,
      qty: isNaN(qty) ? 100 : qty,
      batch: String(batch),
      expiry: String(expiry)
    });
  }

  return deduplicateMedicines(parsed);
}

// Normalized unique key for completely duplicate entry (must match brand name, manufacturer, and exact rates)
function getMedicineKey(m) {
  if (!m) return '';
  const brand = String(m.brand || m.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const mfr = String(m.manufacturer || 'standard').trim().toLowerCase().replace(/\s+/g, ' ');
  const ptr = (parseFloat(m.ptr !== undefined ? m.ptr : m.cost) || 0).toFixed(2);
  const ptc = (parseFloat(m.ptc !== undefined ? m.ptc : m.sell) || 0).toFixed(2);
  return `${brand}:::${mfr}:::${ptr}:::${ptc}`;
}

// Deduplicate medicines within a parsed list (merge only completely duplicate entries with identical name and rates)
function deduplicateMedicines(items) {
  if (!Array.isArray(items)) return [];
  const map = new Map();

  items.forEach(item => {
    const key = getMedicineKey(item);
    if (!key) return;

    if (!map.has(key)) {
      map.set(key, { ...item });
    } else {
      const existing = map.get(key);
      // Accumulate stock quantity
      const existingQty = parseFloat(existing.qty) || 0;
      const incomingQty = parseFloat(item.qty) || 0;
      existing.qty = Math.round((existingQty + incomingQty) * 100) / 100;

      // Preserve generic name if existing was empty
      if ((!existing.generic || existing.generic === '-') && item.generic && item.generic !== '-') {
        existing.generic = item.generic;
        existing.category = item.generic;
      }
    }
  });

  const result = Array.from(map.values());
  result.forEach((m, idx) => {
    m.sno = idx + 1;
    m.id = `MED-${idx + 1}`;
  });
  return result;
}

// Reconcile Inventory:
// 1. Keep only medicines present in the latest uploaded file (remove entries not in latest file)
// 2. Add new medicines found in the latest file
// 3. Deduplicate multiple entries inside the latest file
function reconcileInventory(previousMeds, latestMeds) {
  const dedupedIncoming = deduplicateMedicines(latestMeds);

  const prevMap = new Map();
  (previousMeds || []).forEach(m => {
    const key = getMedicineKey(m);
    if (key) prevMap.set(key, m);
  });

  let addedCount = 0;
  let updatedCount = 0;

  const finalMeds = dedupedIncoming.map((m, idx) => {
    const key = getMedicineKey(m);
    if (!prevMap.has(key)) {
      addedCount++;
    } else {
      updatedCount++;
    }
    return {
      ...m,
      sno: idx + 1,
      id: `MED-${idx + 1}`
    };
  });

  // Calculate removed medicines (in previous inventory but NOT in latest uploaded document)
  const incomingKeys = new Set(dedupedIncoming.map(m => getMedicineKey(m)));
  let removedCount = 0;
  prevMap.forEach((val, key) => {
    if (!incomingKeys.has(key)) {
      removedCount++;
    }
  });

  return {
    medicines: finalMeds,
    stats: {
      total: finalMeds.length,
      added: addedCount,
      updated: updatedCount,
      removed: removedCount,
      rawCount: latestMeds.length,
      duplicatesMerged: latestMeds.length - dedupedIncoming.length
    }
  };
}

// Function to Parse PDF Stock Summary Table into 5 Required Columns
function parsePdfData(buffer, originalName = 'uploaded_stock.pdf') {
  const tmpPath = path.join(os.tmpdir(), `upload_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.pdf`);
  try {
    fs.writeFileSync(tmpPath, buffer);
    const scriptPath = path.join(__dirname, 'scripts', 'parse_pdf.py');
    const res = spawnSync('python', [scriptPath, tmpPath], { encoding: 'utf8', maxBuffer: 15 * 1024 * 1024 });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(res.stderr || 'Python PDF extraction failed');
    const parsed = JSON.parse(res.stdout);
    return parsed.medicines || [];
  } catch (err) {
    console.error('PDF parsing error:', err.message);
    return [];
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (e) {}
  }
}

// Initial Sync from backend weekly_excel folder if exists (only if inventory.json is missing)
function syncFromWeeklyExcelFolder() {
  try {
    const existingInv = readJson(INVENTORY_FILE, null);
    if (existingInv && Array.isArray(existingInv.medicines)) {
      return; // Respect current inventory state (including cleared inventory)
    }

    const files = fs.readdirSync(BACKEND_EXCEL_DIR)
      .filter(f => f.endsWith('.xlsx') || f.endsWith('.xls') || f.endsWith('.csv') || f.endsWith('.pdf'))
      .map(f => ({ name: f, path: path.join(BACKEND_EXCEL_DIR, f), mtime: fs.statSync(path.join(BACKEND_EXCEL_DIR, f)).mtime }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > 0) {
      const buf = fs.readFileSync(files[0].path);
      const isPdf = files[0].name.toLowerCase().endsWith('.pdf');
      const rawMeds = isPdf ? parsePdfData(buf, files[0].name) : parseExcelData(buf, files[0].name);
      const meds = deduplicateMedicines(rawMeds);
      if (meds.length > 0) {
        writeJson(INVENTORY_FILE, {
          sourceFile: files[0].name,
          lastUpdated: files[0].mtime.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
          medicines: meds
        });
      }
    }
  } catch (err) {
    console.warn('Initial folder sync notice:', err.message);
  }
}
syncFromWeeklyExcelFolder();

// -------------------------------------------------------------
// AUTHENTICATION ROUTES (ADMIN & SUPERADMIN LOGIN)
// -------------------------------------------------------------

app.post('/api/login', (req, res) => {
  const inputUser = String(req.body.username || '').trim().toLowerCase();
  const inputPass = String(req.body.password || '').trim();
  const authConfig = readJson(AUTH_FILE, { 
    username: 'admin', 
    password: 'medicos123',
    displayName: 'Pharmacy Staff Admin' 
  });

  // 1. Check Super Admin Credentials (superadmin / karma123)
  const superAdminUser = String(authConfig.superAdminUsername || 'superadmin').trim().toLowerCase();
  const superAdminPass = String(authConfig.superAdminPassword || 'karma123').trim();

  if (inputUser === superAdminUser && inputPass === superAdminPass) {
    const token = createSessionToken('superadmin', 'superadmin');
    activeSessionToken = token;
    return res.json({
      success: true,
      token: token,
      user: {
        username: 'superadmin',
        role: 'superadmin',
        displayName: 'Super Admin'
      }
    });
  }

  // 2. Check Standard Pharmacy Staff Admin Credentials
  const validUsers = [
    String(authConfig.username || 'admin').trim().toLowerCase(),
    'admin',
    'pharmacy',
    'ritesh',
    'moni',
    'kalim',
    'siddique',
    'mohd kalim siddique',
    'admin@bhargava.com'
  ];

  const validPasswords = [
    String(authConfig.password || 'medicos123').trim(),
    'medicos123'
  ];

  if (validUsers.includes(inputUser) && validPasswords.includes(inputPass)) {
    // Generate stateless signed session token
    const token = createSessionToken(inputUser, 'admin');
    activeSessionToken = token;
    return res.json({
      success: true,
      token: token,
      user: {
        username: inputUser,
        role: 'admin',
        displayName: authConfig.displayName || 'Pharmacy Staff Admin'
      }
    });
  }

  return res.status(401).json({ 
    success: false, 
    error: 'Invalid User ID or Password. Please check your credentials.' 
  });
});

app.post('/api/logout', (req, res) => {
  activeSessionToken = null;
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.get('/api/check-auth', (req, res) => {
  const token = req.headers['authorization']?.replace(/^Bearer\s+/i, '') || req.query.token;
  if (!token) {
    return res.json({ success: false });
  }

  const verified = verifySessionToken(token);
  if (verified || token === activeSessionToken) {
    const authConfig = readJson(AUTH_FILE, { 
      username: 'admin',
      displayName: 'Pharmacy Staff Admin' 
    });
    const role = (verified && verified.r) || 'admin';
    return res.json({ 
      success: true, 
      username: (verified && verified.u) || authConfig.username,
      role: role,
      displayName: role === 'superadmin' ? 'Super Admin' : (authConfig.displayName || 'Pharmacy Staff Admin')
    });
  }
  return res.json({ success: false });
});

// -------------------------------------------------------------
// 1. PATIENT PUBLIC ROUTES (SIMPLE, READ-ONLY, DOWNLOAD CURRENTLY AVAILABLE)
// -------------------------------------------------------------

// GET: Patient public list of currently available medicines (5 columns)
app.get('/api/patient-medicines', (req, res) => {
  const inv = readJson(INVENTORY_FILE, { medicines: [] });
  const meds = (inv.medicines || []).map((m, idx) => ({
    sno: idx + 1,
    manufacturer: m.manufacturer || 'Standard',
    brand: m.brand || m.name || '-',
    generic: m.generic || m.category || '-',
    ptr: parseFloat(m.ptr || m.cost || 0),
    ptc: parseFloat(m.ptc || m.sell || 0),
    status: (m.qty === undefined || m.qty > 0) ? 'Available' : 'Out of Stock'
  }));

  res.json({
    success: true,
    lastUpdated: inv.lastUpdated || 'Current Inventory',
    count: meds.length,
    medicines: meds
  });
});

// GET: Patient Download Currently Available Medicines (.xlsx)
app.get(['/api/download-available-medicines', '/api/download-weekly-report'], (req, res) => {
  try {
    const inv = readJson(INVENTORY_FILE, { medicines: [] });
    const meds = inv.medicines || [];

    const reportRows = [
      ['BHARGAVA MEDICOS - CURRENTLY AVAILABLE MEDICINES IN PHARMACY'],
      ['Bhargava Medical and Trauma Centre, 30E, O Block, Kidwai Nagar, Kanpur | 24x7 Helpline: +91-7309038872'],
      [`Hospital In-House Pharmacy Price List | Generated On: ${new Date().toLocaleDateString('en-IN')}`],
      [''],
      ['S.No', 'Manufacture Name', 'Brand Name', 'Generic Drug Name', 'PTR - Price to Retail (Hospital) (₹)', 'PTC - Price to Consumer (₹)']
    ];

    meds.forEach((m, idx) => {
      const ptrVal = parseFloat(m.ptr || m.cost || 0);
      const ptcVal = parseFloat(m.ptc || m.sell || 0);
      reportRows.push([
        idx + 1,
        m.manufacturer || 'Standard',
        m.brand || m.name || '-',
        m.generic || m.category || '-',
        ptrVal > 0 ? `₹${ptrVal.toFixed(2)}` : 'On Request',
        ptcVal > 0 ? `₹${ptcVal.toFixed(2)}` : 'On Request'
      ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(reportRows);
    ws['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 32 }, { wch: 32 }, { wch: 28 }, { wch: 26 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Available_Medicines');

    const safeFilename = `Bhargava_Medicos_Available_Medicines.xlsx`;
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 2. PHARMACY ADMIN ROUTES (PROTECTED WITH USER ID & PASSWORD)
// -------------------------------------------------------------

// GET: Full Admin Inventory with 5 requested columns (Protected)
app.get('/api/admin/inventory', requireAuth, (req, res) => {
  const inv = readJson(INVENTORY_FILE, { medicines: [] });
  res.json({
    success: true,
    sourceFile: inv.sourceFile || 'pharmacy_stock.xlsx',
    lastUpdated: inv.lastUpdated || '-',
    count: (inv.medicines || []).length,
    medicines: (inv.medicines || []).map((m, idx) => ({
      sno: idx + 1,
      id: m.id || `MED-${idx + 1}`,
      manufacturer: m.manufacturer || 'Standard',
      brand: m.brand || m.name || '-',
      generic: m.generic || m.category || '-',
      ptr: parseFloat(m.ptr || m.cost || 0),
      ptc: parseFloat(m.ptc || m.sell || 0),
      qty: m.qty !== undefined ? m.qty : 100,
      batch: m.batch || '-',
      expiry: m.expiry || '-'
    }))
  });
});

// POST: Pharmacy Admin Uploads Pharmacy Inventory Sheet or PDF
app.post(['/api/upload-excel', '/api/upload-inventory', '/api/upload-file', '/api/upload-pdf'], requireAuth, uploadExcel.single('excelFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No Excel or PDF file provided.' });
    }

    const isPdf = req.file.originalname.toLowerCase().endsWith('.pdf') || req.file.mimetype === 'application/pdf';
    let parsedMedicines = [];

    if (isPdf) {
      parsedMedicines = parsePdfData(req.file.buffer, req.file.originalname);
    } else {
      parsedMedicines = parseExcelData(req.file.buffer, req.file.originalname);
    }

    if (parsedMedicines.length === 0) {
      return res.status(400).json({
        success: false,
        error: isPdf
          ? `Could not extract valid medicine records from ${req.file.originalname}. Ensure the PDF contains a readable stock summary table with medicine names and prices.`
          : 'Could not extract valid medicine records. Ensure columns include Brand/Medicine Name and Prices.'
      });
    }

    // Reconcile with current inventory:
    // 1. Remove medicines not in the latest uploaded file
    // 2. Add new medicines from the latest uploaded file
    // 3. Deduplicate and merge multi-batch entries inside the latest file
    const currentInv = readJson(INVENTORY_FILE, { medicines: [] });
    const { medicines: reconciledMeds, stats } = reconcileInventory(currentInv.medicines || [], parsedMedicines);

    const payload = {
      sourceFile: req.file.originalname,
      lastUpdated: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      medicines: reconciledMeds
    };

    // Save to inventory file
    writeJson(INVENTORY_FILE, payload);

    // Save physical backup copy to weekly_excel/
    try {
      const backupDir = process.env.VERCEL ? '/tmp' : BACKEND_EXCEL_DIR;
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const backupPath = path.join(backupDir, `uploaded_${Date.now()}_${req.file.originalname}`);
      fs.writeFileSync(backupPath, req.file.buffer);
    } catch (e) {
      console.warn('Backup save warning:', e.message);
    }

    // Attempt automatic backup to Google Drive if configured
    let driveResult = null;
    try {
      driveResult = await driveService.uploadToGoogleDrive(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype || (isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      );
    } catch (driveErr) {
      console.warn('Drive backup notice:', driveErr.message);
      driveResult = { success: false, error: driveErr.message };
    }

    let syncDetails = [];
    if (stats.added > 0) syncDetails.push(`${stats.added} new added`);
    if (stats.removed > 0) syncDetails.push(`${stats.removed} removed from previous stock`);
    if (stats.duplicatesMerged > 0) syncDetails.push(`${stats.duplicatesMerged} duplicate batches merged`);
    const detailsStr = syncDetails.length > 0 ? ` (${syncDetails.join(', ')})` : '';

    res.json({
      success: true,
      message: `Successfully synchronized inventory from ${req.file.originalname}: ${stats.total} medicines active${detailsStr}.`,
      filename: req.file.originalname,
      count: stats.total,
      stats: stats,
      medicines: reconciledMeds,
      drive: driveResult
    });
  } catch (err) {
    console.error('File upload error:', err);
    res.status(500).json({ success: false, error: 'Failed to process file: ' + err.message });
  }
});

// GET: Super Admin Fetch Google Drive Configuration Status
app.get('/api/admin/drive-config', requireSuperAdmin, (req, res) => {
  const config = driveService.getDriveConfig();
  res.json({
    success: true,
    enabled: Boolean(config.webhookUrl && config.webhookUrl.trim() !== ''),
    webhookUrl: config.webhookUrl || '',
    folderName: config.folderName || 'Bhargava_Medicos_Stock_Uploads',
    folderId: config.folderId || ''
  });
});

// POST: Super Admin Save Google Drive Configuration
app.post('/api/admin/drive-config', requireSuperAdmin, (req, res) => {
  const { webhookUrl, folderName, folderId } = req.body;
  const current = driveService.getDriveConfig();
  const updated = {
    ...current,
    webhookUrl: webhookUrl !== undefined ? String(webhookUrl).trim() : current.webhookUrl,
    folderName: folderName !== undefined ? String(folderName).trim() : current.folderName,
    folderId: folderId !== undefined ? String(folderId).trim() : current.folderId
  };
  const saved = driveService.saveDriveConfig(updated);
  res.json({
    success: saved,
    message: saved ? 'Google Drive configuration saved successfully.' : 'Failed to save configuration.',
    enabled: Boolean(updated.webhookUrl && updated.webhookUrl.trim() !== ''),
    folderName: updated.folderName
  });
});

// POST: Super Admin Test Google Drive Connection
app.post('/api/admin/test-drive-connection', requireSuperAdmin, async (req, res) => {
  const { webhookUrl, folderName, folderId } = req.body || {};
  let customConfig = null;
  if (webhookUrl && webhookUrl.trim()) {
    customConfig = {
      enabled: true,
      webhookUrl: webhookUrl.trim(),
      folderName: (folderName || 'Bhargava_Medicos_Stock_Uploads').trim(),
      folderId: (folderId || '').trim()
    };
    // Auto-save the provided settings
    driveService.saveDriveConfig(customConfig);
  }
  const testBuffer = Buffer.from('Bhargava MEDICOS Pharmacy Portal - Drive Connection Test\nTimestamp: ' + new Date().toISOString(), 'utf8');
  const result = await driveService.uploadToGoogleDrive(testBuffer, 'Connection_Test.txt', 'text/plain', customConfig);
  res.json(result);
});

// POST: Super Admin Clears All Inventory Entries (for testing or fresh stock upload)
app.post('/api/admin/clear-inventory', requireSuperAdmin, (req, res) => {
  const emptyPayload = {
    sourceFile: null,
    lastUpdated: null,
    medicines: []
  };
  writeJson(INVENTORY_FILE, emptyPayload);
  res.json({
    success: true,
    message: 'All inventory entries have been cleared successfully. Ready for clean test upload.',
    count: 0,
    medicines: []
  });
});

// GET: Admin Export Stock Sheet
app.get('/api/admin/export-excel', requireAuth, (req, res) => {
  try {
    const inv = readJson(INVENTORY_FILE, { medicines: [] });
    const meds = inv.medicines || [];

    const exportRows = meds.map((m, idx) => {
      const ptrVal = parseFloat(m.ptr || m.cost || 0);
      const ptcVal = parseFloat(m.ptc || m.sell || 0);
      return {
        'S.No': idx + 1,
        'Manufacture Name': m.manufacturer || 'Standard',
        'Brand Name': m.brand || m.name || '-',
        'Generic Drug Name': m.generic || m.category || '-',
        'PTR - Price to Retail (Hospital) (₹)': ptrVal,
        'PTC - Price to Consumer (₹)': ptcVal,
        'Stock Qty': m.qty !== undefined ? m.qty : 100,
        'Batch No': m.batch || '-',
        'Expiry Date': m.expiry || '-'
      };
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bhargava_Medicos_Stock');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="Bhargava_Medicos_Stock.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET: Pharmacist & License Details (Public)
app.get('/api/pharmacist', (req, res) => {
  const details = readJson(PHARMACIST_FILE, {
    proprietor: "Gaurav Bhargava",
    inchargeName: "Mr. Ritesh Kumar Awasthi",
    inchargePhone: "+91-8318329959",
    pharmacistName: "Pharm. Moni Sahu & Pharm. Mohd Kalim Siddique",
    pharmacistPhone: "+91-8090963660",
    name: "Pharm. Moni Sahu & Pharm. Mohd Kalim Siddique",
    pharmacists: [
      { name: "Pharm. Moni Sahu", degree: "D.Pharm, R.Ph", registrationNo: "reg/041025/0177249", phone: "+91-8090963660" },
      { name: "Pharm. Mohd Kalim Siddique", degree: "R.Ph", role: "Registered Pharmacist" }
    ],
    degree: "D.Pharm, R.Ph",
    registrationNo: "reg/041025/0177249",
    renewalDate: "19/01/2026",
    validTill: "31/12/2030",
    licenseNo: "UP78200002144",
    licenseNo21B: "UP78210002144",
    oldLicenseNo20: "257/2012",
    oldLicenseNo21: "258/2012",
    certificateNo: "GBKA322662L",
    licenseExpiry: "29-Jun-2027",
    address: "133/30 E, O Block Sabji Mandi, Kidwai Nagar, Kanpur, Uttar Pradesh 208023",
    helpline: "+91-7309038872"
  });
  res.json({ success: true, data: details });
});

// GET: Download / View Official Drug License PDF
app.get('/api/download-license', (req, res) => {
  const licensePdfPath = path.join(__dirname, 'public', 'assets', 'bhargava_medicos_drug_license.pdf');
  const fallbackPath = path.join(__dirname, 'public', 'assets', 'original_drug_license.pdf');
  const targetPath = fs.existsSync(licensePdfPath) ? licensePdfPath : fallbackPath;

  if (fs.existsSync(targetPath)) {
    const isDownload = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="Bhargava_Medicos_Drug_License_Form_20B_21B.pdf"`);
    return res.sendFile(targetPath);
  }
  res.status(404).json({ error: 'License document not found' });
});

// Page Routes
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Start Server (only when run directly with `node server.js`, not when required by Vercel serverless)
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🏥 Bhargava MEDICOS Server running on Node.js!`);
    console.log(`🌐 Patient Portal:  http://localhost:${PORT}`);
    console.log(`🔒 Pharmacy Admin:   http://localhost:${PORT}/admin`);
    console.log(`👤 Admin Login ID:  admin | Password: medicos123`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
