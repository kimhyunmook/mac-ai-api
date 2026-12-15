// A deterministic macOS app bundle, usable when CLI file watching is unavailable.
import { cp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const gui = fileURLToPath(new URL('../', import.meta.url));
if (process.platform !== 'darwin') throw Error('Use tauri build on this platform');
execFileSync(process.execPath, ['scripts/prepare-desktop.mjs'], {cwd: gui, stdio: 'inherit'});
execFileSync('cargo', ['build', '--release', '--locked'], {cwd: path.join(gui,'src-tauri'), stdio: 'inherit'});
const app = path.join(gui, 'src-tauri/target/release/bundle/macos/Mac AI.app');
await rm(app, {recursive:true, force:true});
await mkdir(path.join(app, 'Contents/MacOS'), {recursive:true});
await mkdir(path.join(app, 'Contents/Resources'), {recursive:true});
await cp(path.join(gui,'src-tauri/target/release/mac-ai-desktop'), path.join(app,'Contents/MacOS/mac-ai-desktop'));
await cp(path.join(gui,'src-tauri/resources'), path.join(app,'Contents/Resources/runtime'), {recursive:true});
await writeFile(path.join(app,'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>mac-ai-desktop</string>
<key>CFBundleIdentifier</key><string>local.mac-ai.desktop</string>
<key>CFBundleName</key><string>Mac AI</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>NSHighResolutionCapable</key><true/>
<key>LSMinimumSystemVersion</key><string>11.0</string>
</dict></plist>`);
execFileSync('codesign', ['--force','--deep','--sign','-',app], {stdio:'inherit'});
console.log(app);
