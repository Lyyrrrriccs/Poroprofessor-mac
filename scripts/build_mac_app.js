const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const distDir = path.join(rootDir, 'dist');
const appName = 'PoroMac.app';
const targetApp = path.join(distDir, appName);
const electronApp = path.join(rootDir, 'node_modules', 'electron', 'dist', 'Electron.app');
const assetsDir = path.join(rootDir, 'assets');

console.log(`❄️  Building PoroMac.app v${pkg.version} for macOS...`);

// 1. Clean & create dist directory
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// 2. Copy Electron.app bundle preserving symlinks (-R)
execSync(`cp -R "${electronApp}" "${targetApp}"`);

// 2b. Compile native Apple Vision OCR helper for Chat-Ping Summoner Tracking
const ocrSrc = path.join(rootDir, 'scripts', 'chat_ocr.swift');
const binDir = path.join(rootDir, 'bin');
const ocrBin = path.join(binDir, 'poromac-chat-ocr');
if (fs.existsSync(ocrSrc)) {
  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync('/tmp/swift-module-cache', { recursive: true });
    execSync(`swiftc -O -module-cache-path /tmp/swift-module-cache -framework Vision -framework ImageIO -framework Foundation "${ocrSrc}" -o "${ocrBin}"`);
    fs.chmodSync(ocrBin, 0o755);
    console.log('👁  Compiled Apple Vision OCR helper: bin/poromac-chat-ocr');
  } catch (err) {
    console.warn('OCR helper compile notice:', err.message);
  }
}

// 2c. Compile native AppKit League GameClient refocus helper (zero tab-out)
const focusSrc = path.join(rootDir, 'scripts', 'focus_lol.swift');
const focusBin = path.join(binDir, 'poromac-focus-lol');
if (fs.existsSync(focusSrc)) {
  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync('/tmp/swift-module-cache', { recursive: true });
    execSync(`swiftc -O -module-cache-path /tmp/swift-module-cache -framework AppKit "${focusSrc}" -o "${focusBin}"`);
    fs.chmodSync(focusBin, 0o755);
    console.log('🎯 Compiled League refocus helper: bin/poromac-focus-lol');
  } catch (err) {
    console.warn('Focus helper compile notice:', err.message);
  }
}

// 3. Copy application source into Contents/Resources/app
const resourcesAppDir = path.join(targetApp, 'Contents', 'Resources', 'app');
fs.mkdirSync(resourcesAppDir, { recursive: true });

fs.copyFileSync(path.join(rootDir, 'package.json'), path.join(resourcesAppDir, 'package.json'));
execSync(`cp -R "${path.join(rootDir, 'src')}" "${path.join(resourcesAppDir, 'src')}"`);
if (fs.existsSync(ocrBin) || fs.existsSync(focusBin)) {
  const destBinDir = path.join(resourcesAppDir, 'bin');
  fs.mkdirSync(destBinDir, { recursive: true });
  if (fs.existsSync(ocrBin)) {
    const destOcrBin = path.join(destBinDir, 'poromac-chat-ocr');
    fs.copyFileSync(ocrBin, destOcrBin);
    fs.chmodSync(destOcrBin, 0o755);
  }
  if (fs.existsSync(focusBin)) {
    const destFocusBin = path.join(destBinDir, 'poromac-focus-lol');
    fs.copyFileSync(focusBin, destFocusBin);
    fs.chmodSync(destFocusBin, 0o755);
  }
}
if (fs.existsSync(assetsDir)) {
  execSync(`cp -R "${assetsDir}" "${path.join(resourcesAppDir, 'assets')}"`);
  const icnsPath = path.join(assetsDir, 'icon.icns');
  if (fs.existsSync(icnsPath)) {
    fs.copyFileSync(icnsPath, path.join(targetApp, 'Contents', 'Resources', 'electron.icns'));
  }
}

// 4. Customize Info.plist with PoroMac name and bundle identifier
const plistPath = path.join(targetApp, 'Contents', 'Info.plist');
try {
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleName PoroMac" "${plistPath}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName PoroMac" "${plistPath}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.tobias.poromac" "${plistPath}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${pkg.version}" "${plistPath}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${pkg.version}" "${plistPath}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile electron.icns" "${plistPath}"`);
  // Set LSUIElement so macOS allows the panel window to float over Fullscreen Spaces & Games
  execSync(`/usr/libexec/PlistBuddy -c "Delete :LSUIElement" "${plistPath}" 2>/dev/null || true`);
  execSync(`/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "${plistPath}"`);
  // Describe Screen Recording usage for macOS Privacy & Security (TAB-click OCR)
  execSync(`/usr/libexec/PlistBuddy -c "Delete :NSScreenCaptureUsageDescription" "${plistPath}" 2>/dev/null || true`);
  execSync(`/usr/libexec/PlistBuddy -c "Add :NSScreenCaptureUsageDescription string 'PoroMac liest lokal den LoL-Chatbereich aus, um Summoner-Spell-Pings per TAB-Klick automatisch zu erkennen.'" "${plistPath}"`);
} catch (err) {
  console.warn('Plist update notice:', err.message);
}

// 5. Re-sign bundle ad-hoc so macOS Apple Silicon (arm64) allows launching without Gatekeeper error
try {
  execSync(`codesign --force --deep --sign - "${targetApp}"`);
} catch (err) {
  console.warn('Codesign notice:', err.message);
}

console.log(`✅ Build complete: ${targetApp}`);
