import test from 'node:test';
import assert from 'node:assert/strict';
import { closeProjectPorts, ownedServer } from './desktop-ports.mjs';
const root = '/tmp/mac-ai-port-fixture';
const api = { pid: 12, executable: `${root}/target/debug/mac-ai-api`, cwd: root };
const next = { pid: 34, executable: '/usr/local/bin/node', cwd: `${root}/gui` };
const quiet = () => {};

test('terminates both existing project listeners and waits for released ports', async () => {
  const active = new Map([[3000,[34]],[8088,[12]]]);
  const signals = [];
  await closeProjectPorts([3000,8088], root, {
    listeners: (port) => active.get(port) ?? [], inspect: (pid) => pid===12 ? api : next,
    kill: (pid,signal) => { signals.push([pid,signal]); },
    delay: async () => active.clear(), log: quiet,
  });
  assert.deepEqual(signals, [[34,'SIGTERM'],[12,'SIGTERM']]);
  assert.equal(active.size,0);
});
test('preflights every port before stopping anything when a foreign server is present', async () => {
  const signals = [];
  await assert.rejects(closeProjectPorts([3000,8080], root, {
    listeners: (port) => port===3000 ? [34] : [56],
    inspect: (pid) => pid===34 ? next : {pid:56,executable:'/usr/bin/other-app',cwd:'/tmp/other'},
    kill: (...args) => signals.push(args), log: quiet,
  }), /다른 프로그램/);
  assert.equal(signals.length,0);
});
test('does not terminate a reused PID whose identity changed', async () => {
  let checks=0;
  await assert.rejects(closeProjectPorts([8080],root, {
    listeners: () => [12], inspect: () => ++checks===1 ? api : {...api,executable:'/usr/bin/other'},
    kill: () => assert.fail('must not signal a replaced process'), log: quiet,
  }), /실행 정보가 변경/);
});
test('force terminates an unresponsive project server after the grace period', async () => {
  let active=true; const signals=[];
  await closeProjectPorts([8080],root,{
    listeners: () => active ? [12] : [], inspect: () => api,
    kill: (_pid,signal) => { signals.push(signal);if(signal==='SIGKILL') active=false; },
    delay: async()=>{}, log: quiet,
  });
  assert.deepEqual(signals,['SIGTERM','SIGKILL']);
});
test('only recognizes executables and working directories within this project', () => {
  assert.equal(ownedServer(api,root),true);
  assert.equal(ownedServer(next,root),true);
  assert.equal(ownedServer({...next,cwd:'/tmp/another-project/gui'},root),false);
  assert.equal(ownedServer({...api,executable:'/tmp/another-project/target/debug/mac-ai-api'},root),false);
});

test('closes a real project Node listener discovered through lsof', async () => {
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { listeners } = await import('./desktop-ports.mjs');
  const folder=mkdtempSync(`${tmpdir()}/mac-ai-ports-`);
  mkdirSync(`${folder}/gui`);
  const child=spawn(process.execPath,['-e',"require('node:net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)})"], {cwd:`${folder}/gui`,stdio:['ignore','pipe','pipe']});
  try {
    const [chunk]=await once(child.stdout,'data');
    const port=Number(chunk.toString().trim());
    assert.ok(listeners(port).includes(child.pid));
    await closeProjectPorts([port],folder,{log:quiet});
    assert.deepEqual(listeners(port),[]);
  } finally {
    if(child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');
    rmSync(folder,{recursive:true,force:true});
  }
});

test('Python ownership requires the exact environment, backend cwd and live open marker', () => {
  const python={pid:90,executable:`${root}/backend/.venv/bin/python`,cwd:`${root}/backend`,markers:[`${root}/backend/.run/api-90.json`]};
  assert.equal(ownedServer(python,root),true);
  assert.equal(ownedServer({...python,markers:[]},root),false);
  assert.equal(ownedServer({...python,pid:91},root),false);
  assert.equal(ownedServer({...python,cwd:'/tmp/foreign'},root),false);
});

test('closes a real Python backend listener only with its open identity marker', async () => {
  const {mkdtempSync,mkdirSync,symlinkSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {spawn}=await import('node:child_process');
  const {once}=await import('node:events');
  const {fileURLToPath}=await import('node:url');
  const {listeners,inspect}=await import('./desktop-ports.mjs');
  const realPython=fileURLToPath(new URL('../../backend/.venv/bin/python',import.meta.url));
  const folder=mkdtempSync(`${tmpdir()}/mac-ai-python-ports-`);
  mkdirSync(`${folder}/backend/.venv/bin`,{recursive:true});
  mkdirSync(`${folder}/backend/.run`);
  symlinkSync(realPython,`${folder}/backend/.venv/bin/python`);
  const child=spawn(`${folder}/backend/.venv/bin/python`,['-u','-c',`import os,socket,time
f=open('.run/api-'+str(os.getpid())+'.json','w');f.write('{}');f.flush()
s=socket.socket();s.bind(('127.0.0.1',0));s.listen();print(s.getsockname()[1],flush=True)
time.sleep(30)`],{cwd:`${folder}/backend`,stdio:['ignore','pipe','pipe']});
  try {
    const [chunk]=await once(child.stdout,'data');
    const port=Number(chunk.toString().trim());
    assert.ok(ownedServer(inspect(child.pid),folder));
    await closeProjectPorts([port],folder,{log:quiet});
    assert.deepEqual(listeners(port),[]);
  } finally {
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    rmSync(folder,{recursive:true,force:true});
  }
});
