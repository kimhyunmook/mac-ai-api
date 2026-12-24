import { prepareServices, readSettings, startNext } from './dev-services.mjs';

// Tauri starts NestJS with its own workspace token.
prepareServices();
const child = startNext(readSettings(), 3000);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
