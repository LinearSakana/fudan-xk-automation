// Paste into DevTools on the course page. Save with await manualCaptchaSolver.stop().
(async () => {
    'use strict';

    if (window.manualCaptchaSolver) return console.warn('采集器已打开，请勿重复运行。');
    if (!window.showDirectoryPicker || !window.crypto?.subtle) {
        return console.error('请使用桌面版 Chrome 或 Edge，在 HTTPS 选课页面的控制台中运行。');
    }

    // Same sorted position ID fingerprints as server/captcha-records.js.
    const hashes = {
        '3437e4cb-a995-4fae-aeea-14174abc0d6a': 'oIm7p+TA0dBW/r719A3Le/zpxJBn+C1lXjl1wUUMHpg=',
        '393c5000-304d-4d2d-9ce1-3db6345e0a6b': 'xwI6qxaWgmn5FkhnZFd/pZkGVvopFkQ+IFZI37/v6a0=',
        '3ab5eec0-fbb6-4c3f-bfcc-0ce693077db3': '4JkcD00WaV8DXtm4LgljCXPYYo2VGVXFqvHg+xRpwMo=',
        '60176ec4-7482-4763-876a-431eceefe779': 'oHLpUa+QUnbobz9ai8NIwqoTXTmPOU0NxfF1h8B7AJA=',
        'c6e7c8e9-b681-4dc2-8d61-e45588f8c7fa': 'OUH29oYe8b9KKIDTjYEMo4CdOZmjzuSSyiCyi9No/HM=',
        'c9f5d967-9c4b-43fe-b2eb-dc0a2ef01ed7': 'An45/gJBB4ORqEFByjTeZ6hzqSJjlDCtHAv4zt6/aLA=',
    };
    const files = new Map();
    const solver = {};
    window.manualCaptchaSolver = solver;

    async function pickDirectory() {
        const pick = () => window.showDirectoryPicker({mode: 'readwrite'});
        try {
            return await pick();
        } catch (error) {
            if (error.name !== 'SecurityError') throw error;
            console.info('请单击页面以打开 LUT 目录选择窗口。');
            await new Promise(resolve => document.addEventListener('click', resolve, {once: true}));
            return pick();
        }
    }

    try {
        const directory = await pickDirectory();
        for await (const name of directory.keys()) {
            if (/\.json$/i.test(name) && !(name.endsWith('.json') && Object.hasOwn(hashes, name.slice(0, -5)))) {
                throw new Error(`目录中有多余的文件：${name}`);
            }
        }
        for (const [id, hash] of Object.entries(hashes)) {
            const name = `${id}.json`;
            const handle = await directory.getFileHandle(name);
            const data = JSON.parse(await (await handle.getFile()).text());
            const keys = Object.keys(data ?? {}).sort();
            const bytes = new TextEncoder().encode(keys.join('\n'));
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            if (keys.length !== 100 || btoa(String.fromCharCode(...new Uint8Array(digest))) !== hash) {
                throw new Error(`${name} 的位置键与模板不匹配`);
            }
            if (Object.values(data).some(value => !Number.isSafeInteger(value) || value < -1)) {
                throw new Error(`${name} 中的位移必须为非负整数或 -1`);
            }
            files.set(id, {handle, data});
        }
    } catch (error) {
        delete window.manualCaptchaSolver;
        if (error.name !== 'AbortError') console.error('无法读取 LUT，请检查目录和六个 JSON 文件。', error);
        return;
    }

    const images = new Map();
    const pending = new Set();
    const updates = new Map();
    let sequence = 0;
    let stopped = false;
    let saving = null;

    // Pair each swipe with the image requested for that session, even if responses arrive out of order.
    function observe(input, readResponse) {
        if (stopped || !input) return;
        let url;
        try {
            url = new URL(input, document.baseURI);
        } catch {
            return;
        }
        if (url.origin !== location.origin) return;
        const match = url.pathname.match(/^\/api\/v1\/student\/course-select\/(getRandomImg|rstImgSwipe)$/);
        if (!match) return;
        const params = url.searchParams;
        const session = JSON.stringify([params.get('studentId'), params.get('turnId')]);
        if (match[1] === 'getRandomImg') {
            images.set(session, readResponse().catch(() => null));
            return;
        }

        const image = images.get(session);
        const raw = params.get('moveEndX');
        const offset = Number(raw);
        if (!image || !raw?.trim() || !Number.isSafeInteger(offset) || offset < 0) return;
        const order = ++sequence;
        const task = Promise.all([image, readResponse()]).then(([challenge, result]) => {
            if (!pending.has(task) || challenge?.result !== 0 || (result?.data?.success ?? result?.success) !== true) return;
            const {imgIndex, posIndex} = challenge.data || {};
            const data = files.get(imgIndex)?.data;
            if (!data || !Object.hasOwn(data, posIndex)) return;
            const key = imgIndex + '/' + posIndex;
            if (updates.get(key) > order) return;
            data[posIndex] = offset;
            updates.set(key, order);
        }).catch(() => {}).finally(() => pending.delete(task));
        pending.add(task);
    }

    const proto = XMLHttpRequest.prototype;
    const {open, send} = proto;
    const fetch = window.fetch;
    const urls = new WeakMap();
    function wrappedOpen(method, url) {
        const result = open.apply(this, arguments);
        urls.set(this, url);
        return result;
    }
    function wrappedSend() {
        observe(urls.get(this), () => new Promise(resolve => {
            this.addEventListener('loadend', () => {
                if (this.status < 200 || this.status >= 300) return resolve(null);
                try {
                    resolve(this.responseType === 'json' ? this.response : JSON.parse(this.responseText));
                } catch {
                    resolve(null);
                }
            }, {once: true});
        }));
        return send.apply(this, arguments);
    }
    function wrappedFetch(input) {
        const response = fetch.apply(this, arguments);
        observe(input?.url ?? input, () => response.then(r => r.ok ? r.clone().json() : null));
        return response;
    }

    async function save() {
        if (pending.size) {
            await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, 5000))]);
            if (pending.size) console.warn('已跳过 5 秒内未收到验证结果的请求。');
            pending.clear();
        }
        for (const {handle, data} of files.values()) {
            const writer = await handle.createWritable();
            try {
                await writer.write(JSON.stringify(data, null, 2) + '\n');
                await writer.close();
            } catch (error) {
                await writer.abort().catch(() => {});
                throw error;
            }
        }
        delete window.manualCaptchaSolver;
        console.info(`已覆盖写入 6 个文件，本次更新 ${updates.size} 个位置。`);
    }

    solver.stop = () => {
        stopped = true;
        if (proto.open === wrappedOpen) proto.open = open;
        if (proto.send === wrappedSend) proto.send = send;
        if (window.fetch === wrappedFetch) window.fetch = fetch;
        saving ??= save().catch(error => {
            saving = null;
            console.error('保存未完成，修复写入权限后可再次执行 await manualCaptchaSolver.stop()。', error);
            throw error;
        });
        return saving;
    };
    proto.open = wrappedOpen;
    proto.send = wrappedSend;
    window.fetch = wrappedFetch;
    console.info('正在采集人工验证成功的位移。结束并保存请执行 await manualCaptchaSolver.stop()');
})();
