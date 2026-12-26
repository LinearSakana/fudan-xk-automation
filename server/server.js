'use strict';

const Fastify = require('fastify');
const { Scheduler } = require('./scheduler');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 30522);

const REQUEST_ERROR_CODES = {
  400: 'INVALID_REQUEST',
  409: 'SCHEDULER_CONFLICT',
};

function buildServer() {
  const fastify = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
    },
  });

  const scheduler = new Scheduler({
    logger: fastify.log,
    baseUrl: process.env.XK_BASE_URL || 'https://xk.fudan.edu.cn',
  });

  // Minimal CORS support for userscript -> localhost calls.
  fastify.addHook('onRequest', async (request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type');
    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  let shutdownError;
  let shutdownTimer;
  fastify.post('/start', async (request, reply) => {
    if (shutdownError) throw shutdownError;
    const payload = request.body || {};
    await scheduler.start(payload);
    return reply.send({ ok: true });
  });

  fastify.post('/stop', async (_request, reply) => {
    const result = await scheduler.stop({ preserveFatalError: Boolean(shutdownError) });
    return reply.send({ ok: true, removedCourses: result.removedCourses || [] });
  });

  fastify.post('/course/pause', async (request, reply) => {
    const lessonAssoc = request.body?.lessonAssoc;
    const state = scheduler.pauseCourse(lessonAssoc);
    return reply.send({ ok: true, ...state });
  });

  fastify.post('/course/resume', async (request, reply) => {
    const lessonAssoc = request.body?.lessonAssoc;
    const state = scheduler.resumeCourse(lessonAssoc);
    return reply.send({ ok: true, ...state });
  });

  fastify.get('/status', async (_request, reply) => {
    return reply.send(scheduler.getState());
  });

  fastify.setErrorHandler((error, _request, reply) => {
    if (error.fatalCode === 'CAPTCHA_RECORDS_UNAVAILABLE') {
      if (!shutdownError) {
        shutdownError = error;
        console.error(
          `\n验证码 LUT 加载失败（已重试 2 次）：${error.detail}\n` +
          '请在项目根目录的 .env 或启动终端中设置 CAPTCHA_RECORDS_PATH，' +
          '检查目录中的六个 JSON 文件后重启服务。服务将在 10 秒后退出。\n',
        );
        shutdownTimer = setTimeout(() => {
          if (require.main === module) process.exitCode = 1;
          fastify.close();
        }, 10_000);
      }
    } else {
      fastify.log.error({ err: error }, 'request failed');
    }
    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    const code = error.fatalCode || REQUEST_ERROR_CODES[statusCode] || error.code || 'INTERNAL_ERROR';
    return reply.status(statusCode).send({ ok: false, code, error: error.message });
  });

  fastify.addHook('onClose', async () => {
    clearTimeout(shutdownTimer);
    await scheduler.stop();
  });

  return fastify;
}

async function main() {
  const server = buildServer();
  await server.listen({ host: HOST, port: PORT });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  buildServer,
};
