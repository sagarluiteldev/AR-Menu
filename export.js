const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

console.log('Packaging AR Food Viewer for transfer...');

const zipName = 'ar-food-viewer-portable.zip';

try {
    // Remove old zip if it exists
    if (fs.existsSync(zipName)) {
        fs.unlinkSync(zipName);
    }

    // Create a zip file containing the necessary files and directories
    // We exclude node_modules (if any), git history, and OS specific files
    const command = `zip -r ${zipName} . -x "*.git*" "*node_modules*" "*.DS_Store" "export.js" "*.zip"`;
    execSync(command, { stdio: 'inherit' });

    console.log('\n✅ Successfully created: ' + zipName);
    console.log('\nTo use on another computer:');
    console.log('1. Copy the ' + zipName + ' file to the other computer.');
    console.log('2. Unzip the file.');
    console.log('3. Open the unzipped folder in the terminal.');
    console.log('4. Run: npm install');
    console.log('5. Run: npm start');
    console.log('\nAll your uploaded 3D models and user accounts are included in this package.');

} catch (error) {
    console.error('Failed to create zip package:', error.message);
}
