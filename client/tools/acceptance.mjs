import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
export async function acceptanceServer(port,target) {
  const server=await createServer({
    root:fileURLToPath(new URL('../',import.meta.url)),plugins:[react()],configFile:false,envDir:false,
    server:{host:'127.0.0.1',port,strictPort:true,proxy:{'/api':{target,changeOrigin:true}}},
    logLevel:'error',clearScreen:false,
  });
  await server.listen();
  return server;
}
