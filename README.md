# fudan-xk-automation
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0) [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://makeapullrequest.com)
>本项目仅用于研究 **浏览器自动化与并发调度技术** 。  
>作者**绝不支持**利用本工具进行大规模抢课、影响他人正常选课的行为。

## Getting started

Install [the browser script](userscript/course-grabber.user.js) in Tampermonkey. With Node.js 20.18.1 or later installed, run these commands in the project folder.

```bash
npm install
npm run start:server
```

Keep the terminal open and refresh the course selection page. Select a course manually once to set up your session.

## Captcha

If you already have captcha records, place the folder in the project root and name it `captcha-records`. To create your own records, follow these steps.

1. Copy [captcha-records-example](captcha-records-example/) to `captcha-records/`.
2. Open the course selection page in Chrome or Edge. Press F12 and paste [this script](userscript/manual-captcha-solver.js) into the console.
3. Select your copy and solve captchas as usual.
4. **Before leaving the page**, run `await manualCaptchaSolver.stop()` in the console. This saves your results and replaces previous answers for the same captchas.
