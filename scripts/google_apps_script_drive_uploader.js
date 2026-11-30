/**
 * BHARGAVA MEDICOS - Google Drive Automatic Backup Webhook
 * 
 * SETUP INSTRUCTIONS (Takes less than 2 minutes):
 * 1. Go to https://script.google.com/home/start (or open Google Drive -> "+ New" -> "More" -> "Google Apps Script")
 * 2. Delete any template code and paste this entire file into Code.gs
 * 3. Click "Deploy" (top right blue button) -> "New deployment"
 * 4. Click the gear icon next to "Select type" -> choose "Web app"
 * 5. Configuration:
 *    - Description: Bhargava Medicos Drive Backup
 *    - Execute as: Me (your Google account)
 *    - Who has access: Anyone
 * 6. Click "Deploy" -> Click "Authorize access" and sign in with your Google account
 * 7. Copy the "Web app URL" (it looks like: https://script.google.com/macros/s/AKfycb.../exec)
 * 8. Paste that URL into the Admin Portal "Google Drive Settings" card!
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var filename = data.filename || ("Stock_Report_" + Utilities.formatDate(new Date(), "GMT+5:30", "yyyyMMdd_HHmmss") + ".pdf");
    var mimeType = data.mimeType || "application/pdf";
    var folderName = data.folderName || "Bhargava_Medicos_Stock_Uploads";
    
    // Find or create target folder in Google Drive
    var folder;
    if (data.folderId && data.folderId.trim() !== "") {
      folder = DriveApp.getFolderById(data.folderId.trim());
    } else {
      var folders = DriveApp.getFoldersByName(folderName);
      if (folders.hasNext()) {
        folder = folders.next();
      } else {
        folder = DriveApp.createFolder(folderName);
      }
    }
    
    // Decode base64 and create file
    var bytes = Utilities.base64Decode(data.fileData);
    var blob = Utilities.newBlob(bytes, mimeType, filename);
    var file = folder.createFile(blob);
    
    // Set file description
    file.setDescription("Uploaded from Bhargava MEDICOS Pharmacy Portal on " + new Date().toLocaleString());
    
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      success: true,
      fileId: file.getId(),
      fileUrl: file.getUrl(),
      fileName: file.getName(),
      folderName: folder.getName(),
      message: "File successfully saved to Google Drive"
    })).setMimeType(ContentService.MimeType.JSON);
    
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      success: false,
      error: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: "online",
    message: "Bhargava MEDICOS Google Drive Upload Service is operational."
  })).setMimeType(ContentService.MimeType.JSON);
}
