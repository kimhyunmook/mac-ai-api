import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform === 'darwin') {
  const app = fileURLToPath(new URL('../src-tauri/target/release/bundle/macos/Mac AI.app', import.meta.url));
  const info = spawnSync('codesign', ['-dv', app], { encoding: 'utf8' });
  // Only seal the local linker-signed build. Preserve Developer ID signatures.
  if (!process.env.APPLE_SIGNING_IDENTITY && info.stderr.includes('adhoc,linker-signed')) {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  }
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
}
