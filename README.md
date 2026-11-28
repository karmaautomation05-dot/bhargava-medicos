# Bhargava MEDICOS - Pharmacy Portal & Weekly Excel Uploader (Node.js)

Official in-house pharmacy portal for **Bhargava Medical and Trauma Centre**, Kanpur.

## Features
1. **Header Details**:
   - Bhargava MEDICOS logo & hospital branding.
   - Registered Pharmacist Name (`Pharm. Gaurav Bhargava`, B.Pharm, R.Ph).
   - Drug License numbers (`20B/21B-UP/KN/2021/8872 & 8873`).
   - "View Certificate PDF" button with full printable Form 20B/21B state license.
2. **Medical Store Image**:
   - Official pharmacy storefront photo card with 24x7 timings, hospital address, and live portal link.
3. **Weekly Excel Upload (Node.js API)**:
   - Powered by `multer` and `xlsx` on Express.
   - Automatically parses columns (Medicine Name, Cost Price, Selling Price, Stock Quantity, Batch, Expiry).
   - Real-time calculated profit margin (% and ₹).
4. **Pharmacy PDF Vault**:
   - Stores invoices, doctor prescriptions, and drug test certificates in `/uploads/pdfs/`.
   - Embedded PDF preview, download, and delete controls.
5. **Medicine Cost & Selling Price Inventory**:
   - Full CRUD support (Add, Edit, Delete, Search, Category filter).
   - Financial KPIs: Total Medicines, Total Cost Value (₹), Total Selling Value (₹), Gross Profit.
   - One-click export to Excel and printable stock report.

## How to Run

### Option 1: Double-Click
Double-click `start.bat` in this folder.

### Option 2: Terminal
```bash
npm start
```
Then open: **http://localhost:3000** in your browser.
