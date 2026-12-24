"""Smoke-test a source or bundled backend on a temporary loopback port, then stop it."""
import asyncio
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import httpx
from dotenv import dotenv_values

root=Path(__file__).resolve().parents[1]
async def main():
    environment={**os.environ,**{k:v for k,v in dotenv_values(root/'.env').items() if v is not None}}
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    native=secrets.token_urlsafe(32)
    environment.update(AI_API_PORT=str(port),DESKTOP_WORKSPACE_TOKEN=native,AI_MAX_OUTPUT_TOKENS='1024',AI_TOOL_ROUNDS='8')
    runtime = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else None
    if runtime:
        command = [str(runtime/'node'), str(runtime/'server.cjs')]
        environment['MAC_AI_ENGINE'] = str(runtime/'python-api/mac-ai-api')
        environment['PATH'] = '/usr/bin:/bin'
    else:
        command = [str(root/'gui/node_modules/node/bin/node'), str(root/'server/dist/server.cjs')]
    with tempfile.TemporaryDirectory(prefix='mac-ai-python-smoke-') as folder:
        log=Path(folder)/'service.log'
        with log.open('wb') as output:
            process=subprocess.Popen(command,cwd=root/'backend',env=environment,stdout=output,stderr=subprocess.STDOUT)
        try:
            async with httpx.AsyncClient(base_url=f'http://127.0.0.1:{port}',headers={'Authorization':'Bearer '+environment['AI_API_KEY']},timeout=180,trust_env=False) as client:
                for _ in range(150):
                    if process.poll() is not None:
                        raise RuntimeError('Backend exited: '+log.read_text()[-1500:])
                    try:
                        if (await client.get('/ready')).status_code==200:break
                    except httpx.ConnectError:pass
                    await asyncio.sleep(.1)
                else:raise RuntimeError('Backend readiness timed out')
                active=(await client.get('/v1/models')).json()['data'][0]['id']
                payload={'model':active,'messages':[{'role':'user','content':'한국어로 짧게 인사해.'}],'stream':False,'think':False,'options':{'num_ctx':4096,'num_predict':32}}
                if os.environ.get('MAC_AI_CPU_TEST')=='1':payload['options']['num_gpu']=0
                response=await client.post('/api/chat',json=payload)
                assert response.status_code==200,response.text
                assert response.json()['message']['content'].strip(),response.text
                payload['stream']=True
                async with client.stream('POST','/api/chat',json=payload) as response:
                    assert response.status_code==200
                    frames=[json.loads(line) async for line in response.aiter_lines() if line.strip()]
                assert frames[-1]['done'] is True
                project=Path(folder).resolve()/'project';project.mkdir()
                (project/'AGENTS.md').write_text('# Guidelines\n한국어로 응답한다.\n')
                (project/'composer.tsx').write_text('export function Composer(){ return <textarea placeholder="input message" />; }')
                native_headers={'x-desktop-workspace-token':native}
                assert (await client.post('/api/local/workspace',json={'path':str(project)},headers=native_headers)).status_code==200
                ticket=(await client.post('/api/local/ticket',headers=native_headers)).json()['ticket']
                response=await client.post('/api/agent/chat',headers={'x-desktop-agent-ticket':ticket},json={'model':active,'messages':[{'role':'user','content':'agent.md 읽어봐'}],'workspace':{'dir':str(project)}})
                assert response.status_code==200,response.text
                assert response.json()['references_read']==['AGENTS.md']
                if os.environ.get('MAC_AI_EXPLORE_TEST')=='1':
                    ticket=(await client.post('/api/local/ticket',headers=native_headers)).json()['ticket']
                    explored=await client.post('/api/agent/chat',headers={'x-desktop-agent-ticket':ticket},json={'model':active,'num_ctx':16384,'messages':[{'role':'user','content':'여기서 input 창 관련된 파일 찾아봐'}],'workspace':{'dir':str(project)}})
                    assert explored.status_code==200,explored.text
                    found=explored.json()
                    print(json.dumps({'live_discovery':found.get('discovery',{}).get('status'),'references':found.get('references_read'),'tools':[e['name'] for e in found.get('tool_events',[])]},ensure_ascii=False))
                    assert found.get('discovery',{}).get('status')=='completed',found.get('message')
                print(json.dumps({'backend':'bundle' if len(sys.argv)>1 else 'source','readiness':True,'model':active,'json_chat':True,'stream_frames':len(frames),'native_fuzzy_read':True},ensure_ascii=False))
        finally:
            process.terminate()
            try:process.wait(timeout=20)
            except subprocess.TimeoutExpired:process.kill();process.wait()
        assert process.returncode in (0,-15),process.returncode

if __name__=='__main__':asyncio.run(main())
