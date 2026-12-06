import https from 'node:https';
import tls from 'node:tls';

const hostname = 'api.telegram.org';

export function telegramTransport(token, port) {
  if (!/^\d+:[\w-]+$/.test(token || '') || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Проверьте конфигурацию Telegram и порт SSH-форварда');
  }
  const agent = new https.Agent({keepAlive:false});
  agent.createConnection = () => tls.connect({
    host:'127.0.0.1', port, servername:hostname, rejectUnauthorized:true
  });
  return (method, body) => new Promise((resolve, reject) => {
    const request = https.request({
      hostname, method:'POST', path:'/bot'+token+'/'+method, agent,
      headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(method==='getUpdates'?30000:12000)
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 2_000_000) request.destroy();
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          resolve({status:response.statusCode, data:JSON.parse(Buffer.concat(chunks))});
        } catch { reject(new Error('Некорректный ответ Telegram')); }
      });
      response.on('error', () => reject(new Error('Ответ Telegram прерван')));
      response.on('close', () => { if (!response.complete) reject(new Error('Ответ Telegram прерван')); });
    });
    request.on('error', () => reject(new Error('Связь с Telegram через форвард прервана')));
    request.end(JSON.stringify(body));
  });
}
