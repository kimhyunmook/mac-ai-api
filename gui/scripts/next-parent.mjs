// Packaged SSR exits if its Tauri host disappears, including abnormal host exit.
const parent = Number(process.env.DESKTOP_PARENT_PID);
if (Number.isInteger(parent) && parent > 0) {
  setInterval(() => {
    if (process.ppid !== parent) process.kill(process.pid, 'SIGTERM');
  }, 1000).unref();
}
await import(new URL('./next/server.js', import.meta.url));
