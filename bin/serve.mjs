// 启动出版权利服务：先载入 fixtures/ 的来源资料，再监听 HTTP 请求。
import { seedFromFixtures } from '../lib/seed.mjs';
import { createApp } from '../lib/server.mjs';

const port = Number(process.env.PORT ?? 8080);
const state = await seedFromFixtures(new Date().toISOString());
const server = createApp(state);
server.listen(port, () => {
  console.log(`出版权利服务已启动：http://localhost:${port}`);
  console.log('端点与业务流程见 docs/service.md');
});
