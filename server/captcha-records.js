'use strict';

const { createHash } = require('node:crypto');
const { readFile, readdir } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { parseEnv } = require('node:util');

const ROOT = path.resolve(__dirname, '..');
// SHA-256 of each image's sorted position IDs joined with LF, independent of offsets.
const KEY_HASHES = {
  '3437e4cb-a995-4fae-aeea-14174abc0d6a': 'oIm7p+TA0dBW/r719A3Le/zpxJBn+C1lXjl1wUUMHpg=',
  '393c5000-304d-4d2d-9ce1-3db6345e0a6b': 'xwI6qxaWgmn5FkhnZFd/pZkGVvopFkQ+IFZI37/v6a0=',
  '3ab5eec0-fbb6-4c3f-bfcc-0ce693077db3': '4JkcD00WaV8DXtm4LgljCXPYYo2VGVXFqvHg+xRpwMo=',
  '60176ec4-7482-4763-876a-431eceefe779': 'oHLpUa+QUnbobz9ai8NIwqoTXTmPOU0NxfF1h8B7AJA=',
  'c6e7c8e9-b681-4dc2-8d61-e45588f8c7fa': 'OUH29oYe8b9KKIDTjYEMo4CdOZmjzuSSyiCyi9No/HM=',
  'c9f5d967-9c4b-43fe-b2eb-dc0a2ef01ed7': 'An45/gJBB4ORqEFByjTeZ6hzqSJjlDCtHAv4zt6/aLA=',
};

async function recordsDirectory() {
  let directory = process.env.CAPTCHA_RECORDS_PATH;
  if (directory === undefined) {
    try {
      const env = parseEnv(await readFile(path.join(ROOT, '.env'), 'utf8'));
      directory = env.CAPTCHA_RECORDS_PATH;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  directory = directory?.trim() || 'lut';
  if (/^(?:[\\/]{2}|[a-z][a-z\d+.-]*:\/\/)/i.test(directory)) {
    throw new Error('CAPTCHA_RECORDS_PATH 必须指向本机目录');
  }
  return path.resolve(ROOT, directory);
}

async function readRecords(directory, signal) {
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => /\.json$/i.test(entry.name));
  const expected = Object.keys(KEY_HASHES);
  const missing = expected.find((id) => !files.some((f) => f.isFile() && f.name === `${id}.json`));
  if (missing) throw new Error(`缺少文件 ${missing}.json`);
  if (files.length !== expected.length) throw new Error('目录中有多余的 JSON 文件');

  const records = new Map();
  for (const id of expected) {
    const name = `${id}.json`;
    const text = await readFile(path.join(directory, name), { encoding: 'utf8', signal });
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`${name} 不是有效的 JSON`);
    }
    const keys = Object.keys(data ?? {}).sort();
    const hash = createHash('sha256').update(keys.join('\n')).digest('base64');
    if (keys.length !== 100 || hash !== KEY_HASHES[id]) {
      throw new Error(`${name} 的位置键与模板不匹配`);
    }
    const offsets = new Map();
    for (const key of keys) {
      const value = data[key];
      if (!Number.isSafeInteger(value) || value < -1) {
        throw new Error(`${name} 中的位移必须为非负整数或 -1`);
      }
      if (value !== -1) offsets.set(key, value);
    }
    records.set(id, offsets);
  }
  return records;
}

async function loadRecords(signal) {
  for (let attempt = 1; ; attempt++) {
    let directory;
    try {
      directory = await recordsDirectory();
      return await readRecords(directory, signal);
    } catch (cause) {
      signal?.throwIfAborted();
      if (attempt < 3) {
        await sleep(1000, undefined, { signal });
        continue;
      }
      const reason = {
        ENOENT: '找不到目录或文件',
        ENOTDIR: '路径不是目录',
        EACCES: '没有读取权限',
        EPERM: '没有读取权限',
      }[cause.code] || cause.message;
      const error = new Error('本地验证码 LUT 加载失败，请检查 CAPTCHA_RECORDS_PATH 和六个 JSON 文件。');
      error.fatalCode = 'CAPTCHA_RECORDS_UNAVAILABLE';
      error.statusCode = 503;
      error.detail = `${directory || 'CAPTCHA_RECORDS_PATH'}（${reason}）`;
      throw error;
    }
  }
}

module.exports = { loadRecords };
