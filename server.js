const express = require('express');
const cors = require('cors');
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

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

// Active Session Storage (Single User Session)
let activeSessionToken = null;
let inMemoryInventory = null;

// Helper Functions (with /tmp fallback for Vercel read-only filesystem)
function readJson(filePath, defaultValue = {}) {
  try {
    if (filePath === INVENTORY_FILE && inMemoryInventory) {
      return inMemoryInventory;
    }
    const tmpPath = path.join('/tmp', path.basename(filePath));
    if (process.env.VERCEL && fs.existsSync(tmpPath)) {
      return JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
    }
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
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

// Auth Middleware
function requireAuth(req, res, next) {
  const token = req.headers['authorization']?.replace('Bearer ', '') || req.query.token;
  if (token && token === activeSessionToken) {
    return next();
  }
  return res.status(401).json({ success: false, error: 'Unauthorized. Please login as pharmacy staff.' });
}

// Function to Parse Excel Buffer or File
function parseExcelData(buffer, originalName = 'uploaded_sheet.xlsx') {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

  if (!rows || rows.length < 2) return [];

  // Detect header row
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    if (!Array.isArray(rows[i])) continue;
    const rowStr = rows[i].map(c => String(c || '').toLowerCase()).join(' ');
    if (
      rowStr.includes('medicine') ||
      rowStr.includes('name') ||
      rowStr.includes('item') ||
      rowStr.includes('cost') ||
      rowStr.includes('mrp') ||
      rowStr.includes('price')
    ) {
      headerRowIdx = i;
      break;
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 0;

  const headers = rows[headerRowIdx].map(h => String(h || '').trim().toLowerCase());

  const colIndex = {
    id: headers.findIndex(h => h.includes('id') || h.includes('code')),
    name: headers.findIndex(h => h.includes('medicine') || h.includes('name') || h.includes('item') || h.includes('product')),
    category: headers.findIndex(h => h.includes('category') || h.includes('type') || h.includes('form')),
    batch: headers.findIndex(h => h.includes('batch') || h.includes('lot')),
    expiry: headers.findIndex(h => h.includes('expiry') || h.includes('exp')),
    qty: headers.findIndex(h => h.includes('quantity') || h.includes('qty') || h.includes('stock')),
    cost: headers.findIndex(h => h.includes('cost') || h.includes('purchase') || h.includes('cp') || h.includes('buy')),
    sell: headers.findIndex(h => h.includes('sell') || h.includes('sale') || h.includes('mrp') || h.includes('sp') || h.includes('retail'))
  };

  const parsed = [];
  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;

    let name = '';
    if (colIndex.name !== -1 && row[colIndex.name]) {
      name = String(row[colIndex.name]).trim();
    } else {
      for (let c = 0; c < row.length; c++) {
        if (row[c] && isNaN(row[c]) && String(row[c]).trim().length > 1) {
          name = String(row[c]).trim();
          break;
        }
      }
    }

    if (!name) continue;

    const cost = colIndex.cost !== -1 ? parseFloat(row[colIndex.cost]) : 0;
    const sell = colIndex.sell !== -1 ? parseFloat(row[colIndex.sell]) : 0;
    const qty = colIndex.qty !== -1 ? parseInt(row[colIndex.qty]) : 0;
    const batch = colIndex.batch !== -1 && row[colIndex.batch] ? String(row[colIndex.batch]).trim() : '-';
    let expiry = colIndex.expiry !== -1 && row[colIndex.expiry] ? row[colIndex.expiry] : '-';

    if (typeof expiry === 'number') {
      const d = new Date(Math.round((expiry - 25569) * 86400 * 1000));
      expiry = d.toISOString().split('T')[0];
    }

    const category = colIndex.category !== -1 && row[colIndex.category] ? String(row[colIndex.category]).trim() : 'General';
    const id = colIndex.id !== -1 && row[colIndex.id] ? String(row[colIndex.id]).trim() : 'ITEM-' + (parsed.length + 1);

    parsed.push({
      id,
      name,
      category,
      batch,
      expiry: String(expiry),
      qty: isNaN(qty) ? 0 : qty,
      cost: isNaN(cost) ? 0 : cost,
      sell: isNaN(sell) ? 0 : sell
    });
  }

  return parsed;
}

// Initial Sync from backend weekly_excel folder if exists
function syncFromWeeklyExcelFolder() {
  try {
    const files = fs.readdirSync(BACKEND_EXCEL_DIR)
      .filter(f => f.endsWith('.xlsx') || f.endsWith('.xls') || f.endsWith('.csv'))
      .map(f => ({ name: f, path: path.join(BACKEND_EXCEL_DIR, f), mtime: fs.statSync(path.join(BACKEND_EXCEL_DIR, f)).mtime }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > 0) {
      const buf = fs.readFileSync(files[0].path);
      const meds = parseExcelData(buf, files[0].name);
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
// AUTHENTICATION ROUTES (SINGLE USER LOGIN)
// -------------------------------------------------------------

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const authConfig = readJson(AUTH_FILE, { username: 'admin', password: 'medicos123' });

  if (username === authConfig.username && password === authConfig.password) {
    // Generate new session token
    activeSessionToken = crypto.randomBytes(24).toString('hex');
    return res.json({
      success: true,
      token: activeSessionToken,
      user: {
        username: authConfig.username,
        displayName: authConfig.displayName || 'Pharmacy Administrator'
      }
    });
  }

  return res.status(401).json({ success: false, error: 'Invalid Username or Password.' });
});

app.post('/api/logout', (req, res) => {
  activeSessionToken = null;
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.get('/api/check-auth', (req, res) => {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  if (token && token === activeSessionToken) {
    const authConfig = readJson(AUTH_FILE, { username: 'admin' });
    return res.json({ success: true, username: authConfig.username, displayName: authConfig.displayName });
  }
  return res.json({ success: false });
});

// -------------------------------------------------------------
// 1. PATIENT PUBLIC ROUTES (SIMPLE, READ-ONLY, ONLY WEEKLY REPORT)
// -------------------------------------------------------------

// GET: Patient public list (strictly shows Medicine Name, Category, Stock Status & MRP - NO COST PRICE)
app.get('/api/patient-medicines', (req, res) => {
  const inv = readJson(INVENTORY_FILE, { medicines: [] });
  const meds = (inv.medicines || []).map(m => ({
    name: m.name,
    category: m.category,
    status: m.qty > 20 ? 'In Stock' : (m.qty > 0 ? 'Limited Stock' : 'Out of Stock'),
    price: m.sell
  }));

  res.json({
    success: true,
    lastUpdated: inv.lastUpdated || 'Current Week',
    count: meds.length,
    medicines: meds
  });
});

// GET: Patient Download Weekly Report (.xlsx)
app.get('/api/download-weekly-report', (req, res) => {
  try {
    const selectedMonth = req.query.month || 'November 2026';
    const selectedWeek = req.query.week || 'Week 4 (22nd - 28th)';
    const inv = readJson(INVENTORY_FILE, { medicines: [] });
    const meds = inv.medicines || [];

    const reportRows = [
      ['BHARGAVA MEDICOS - WEEKLY MEDICINE AVAILABILITY REPORT'],
      ['Bhargava Medical and Trauma Centre, 30E, O Block, Kidwai Nagar, Kanpur | 24x7 Helpline: +91-7309038872'],
      [`Report Period: ${selectedMonth} · ${selectedWeek} | Generated On: ${new Date().toLocaleDateString('en-IN')}`],
      [''],
      ['S.No', 'Medicine / Product Name', 'Category', 'Availability Status', 'MRP / Retail Price (₹)']
    ];

    meds.forEach((m, idx) => {
      const status = m.qty > 20 ? 'Available (In Stock)' : (m.qty > 0 ? 'Limited Stock' : 'Out of Stock');
      reportRows.push([
        idx + 1,
        m.name,
        m.category,
        status,
        m.sell ? `₹${parseFloat(m.sell).toFixed(2)}` : 'On Request'
      ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(reportRows);
    ws['!cols'] = [{ wch: 6 }, { wch: 38 }, { wch: 16 }, { wch: 22 }, { wch: 22 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Weekly_Report');

    const safeFilename = `Bhargava_Medicos_Report_${selectedMonth.replace(/[^a-zA-Z0-9]/g, '_')}_${selectedWeek.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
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

// GET: Full Admin Inventory with Cost Price & Selling Price (Protected)
app.get('/api/admin/inventory', requireAuth, (req, res) => {
  const inv = readJson(INVENTORY_FILE, { medicines: [] });
  res.json({
    success: true,
    sourceFile: inv.sourceFile || 'weekly_sheet.xlsx',
    lastUpdated: inv.lastUpdated || '-',
    count: (inv.medicines || []).length,
    medicines: inv.medicines || []
  });
});

// POST: Pharmacy Admin Uploads Weekly Excel Sheet
app.post('/api/upload-excel', requireAuth, uploadExcel.single('excelFile'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No Excel file provided.' });
    }

    const month = req.body.month || 'November 2026';
    const week = req.body.week || 'Week 4 (22nd - 28th)';

    const parsedMedicines = parseExcelData(req.file.buffer, req.file.originalname);
    if (parsedMedicines.length === 0) {
      return res.status(400).json({ success: false, error: 'Could not extract valid medicine records from this Excel file. Ensure columns include Medicine Name, Price, Qty.' });
    }

    const payload = {
      sourceFile: req.file.originalname,
      month: month,
      week: week,
      lastUpdated: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      medicines: parsedMedicines
    };

    // Save to inventory file
    writeJson(INVENTORY_FILE, payload);

    // Save physical backup copy to weekly_excel/
    try {
      const safeMonth = month.replace(/[^a-zA-Z0-9]/g, '_');
      const safeWeek = week.replace(/[^a-zA-Z0-9]/g, '_');
      const backupDir = process.env.VERCEL ? '/tmp' : BACKEND_EXCEL_DIR;
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const backupPath = path.join(backupDir, `${safeMonth}_${safeWeek}_${req.file.originalname}`);
      fs.writeFileSync(backupPath, req.file.buffer);
    } catch (e) {
      console.warn('Backup save warning:', e.message);
    }

    res.json({
      success: true,
      message: `Successfully uploaded ${req.file.originalname} for ${month} · ${week}.`,
      filename: req.file.originalname,
      month: month,
      week: week,
      count: parsedMedicines.length,
      medicines: parsedMedicines
    });
  } catch (err) {
    console.error('Excel upload error:', err);
    res.status(500).json({ success: false, error: 'Failed to process Excel file: ' + err.message });
  }
});

// GET: Admin Export Full Financial Stock Sheet
app.get('/api/admin/export-excel', requireAuth, (req, res) => {
  try {
    const inv = readJson(INVENTORY_FILE, { medicines: [] });
    const meds = inv.medicines || [];

    const exportRows = meds.map(m => {
      return {
        'Item ID': m.id,
        'Medicine Name': m.name,
        'Category': m.category,
        'Batch No': m.batch,
        'Expiry Date': m.expiry,
        'Stock Qty': m.qty,
        'Cost Price (₹)': m.cost,
        'Selling Price (₹)': m.sell,
        'Total Cost Value (₹)': (m.cost * m.qty).toFixed(2),
        'Total Sales Value (₹)': (m.sell * m.qty).toFixed(2)
      };
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bhargava_Medicos_Stock');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="Bhargava_Medicos_Admin_Stock.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET: Pharmacist & License Details (Public)
app.get('/api/pharmacist', (req, res) => {
  const details = readJson(PHARMACIST_FILE, {
    name: "Pharm. Gaurav Bhargava",
    degree: "B.Pharm, R.Ph",
    registrationNo: "UP-PH-49821",
    licenseNo: "UP/KN/20B/2021/8872",
    licenseNo21B: "UP/KN/21B/2021/8873",
    licenseExpiry: "31-Dec-2028"
  });
  res.json({ success: true, data: details });
});

// GET: Download / View Official Drug License PDF
app.get('/api/download-license', (req, res) => {
  const licensePdfPath = path.join(__dirname, 'public', 'assets', 'bhargava_medicos_drug_license.pdf');
  const fallbackPath = path.join(__dirname, 'public', 'assets', 'sample_license.pdf');
  const targetPath = fs.existsSync(licensePdfPath) ? licensePdfPath : fallbackPath;

  if (fs.existsSync(targetPath)) {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="Bhargava_Medicos_Drug_License_Form_20B_21B.pdf"');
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
