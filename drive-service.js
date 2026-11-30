const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, 'data', 'drive_config.json');

// Get configuration
function getDriveConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
    }
  } catch (e) {
    console.error('Error reading drive_config.json:', e);
  }
  return {
    enabled: false,
    webhookUrl: process.env.GOOGLE_DRIVE_WEBHOOK_URL || '',
    folderName: process.env.GOOGLE_DRIVE_FOLDER_NAME || 'Bhargava_Medicos_Stock_Uploads',
    folderId: process.env.GOOGLE_DRIVE_FOLDER_ID || ''
  };
}

// Save configuration
function saveDriveConfig(config) {
  try {
    const dataDir = path.join(__dirname, 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('Error saving drive_config.json:', e);
    return false;
  }
}

/**
 * Uploads a file buffer (PDF or Excel) to Google Drive via Google Apps Script Webhook
 * @param {Buffer} buffer - File buffer
 * @param {string} fileName - Original file name
 * @param {string} mimeType - File mime type
 * @param {object} [customConfig] - Optional override config
 * @returns {Promise<{success: boolean, fileUrl?: string, fileId?: string, error?: string}>}
 */
async function uploadToGoogleDrive(buffer, fileName, mimeType, customConfig = null) {
  const config = customConfig || getDriveConfig();
  const webhookUrl = (config.webhookUrl || process.env.GOOGLE_DRIVE_WEBHOOK_URL || '').trim();

  if (!webhookUrl || webhookUrl === '' || webhookUrl.includes('...')) {
    return {
      success: false,
      configured: false,
      error: 'Google Drive webhook URL is empty or invalid. Please paste your full deployed Web App URL.'
    };
  }

  if (webhookUrl.includes('/edit')) {
    return {
      success: false,
      configured: false,
      error: 'You pasted the script Editor URL (ending in /edit). Please click Deploy -> New deployment -> Web app, and copy the Web App URL (ending in /exec).'
    };
  }

  try {
    const base64Data = buffer.toString('base64');
    const payload = {
      filename: fileName,
      mimeType: mimeType || (fileName.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      fileData: base64Data,
      folderName: config.folderName || 'Bhargava_Medicos_Stock_Uploads',
      folderId: config.folderId || ''
    };

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });

    const responseText = await res.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (parseErr) {
      if (responseText.includes('accounts.google.com') || responseText.includes('ServiceLogin')) {
        return {
          success: false,
          configured: true,
          error: 'Google Access Denied: In Google Apps Script, click Deploy -> Manage deployments -> Edit, and change "Who has access" to "Anyone".'
        };
      }
      return {
        success: false,
        configured: true,
        error: 'Google returned non-JSON response: ' + responseText.slice(0, 150)
      };
    }

    if (data && (data.status === 'success' || data.success)) {
      return {
        success: true,
        configured: true,
        fileId: data.fileId || data.id,
        fileUrl: data.fileUrl || data.url || (data.fileId ? `https://drive.google.com/file/d/${data.fileId}/view` : null),
        message: 'Successfully backed up to Google Drive.'
      };
    } else {
      return {
        success: false,
        configured: true,
        error: data.error || data.message || 'Unknown response from Google Drive Webhook'
      };
    }
  } catch (err) {
    console.error('Google Drive upload error:', err.message);
    return {
      success: false,
      configured: true,
      error: 'Failed to upload to Google Drive: ' + err.message
    };
  }
}

module.exports = {
  getDriveConfig,
  saveDriveConfig,
  uploadToGoogleDrive
};
