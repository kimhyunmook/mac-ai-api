import { createServer } from 'node:net';
import { once } from 'node:events';

// A busy port may belong to another application or to a live generation.
export async function checkPorts(ports) {
  for (const port of ports) {
    const socket = createServer();
    try {
      socket.listen(port, '127.0.0.1');
      await once(socket, 'listening');
    } catch (cause) {
      throw new Error(`${port} 포트에 연결할 수 없습니다. 실행 중인 서비스를 확인하세요.`, { cause });
    } finally {
      if (socket.listening) socket.close();
    }
  }
}
