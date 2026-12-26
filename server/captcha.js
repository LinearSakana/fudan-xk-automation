'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const { loadRecords } = require('./captcha-records');

class CaptchaEngine {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.captchaMap = new Map();
  }

  async loadRecords(signal) {
    this.captchaMap = new Map();
    const records = await loadRecords(signal);
    signal?.throwIfAborted();
    const totalEntries = Array.from(records.values()).reduce((sum, map) => sum + map.size, 0);
    if (!totalEntries) {
      const error = new Error('本地验证码 LUT 尚未记录任何位移，请先进行人工采集。');
      error.fatalCode = 'CAPTCHA_RECORDS_EMPTY';
      error.statusCode = 422;
      throw error;
    }
    this.captchaMap = records;
    this.logger.info({ imgCount: records.size, totalEntries }, 'captcha records loaded');
  }

  solve(imgIndex, posIndex) {
    return this.captchaMap.get(String(imgIndex))?.get(String(posIndex)) ?? null;
  }

  async captchaLoop(options = {}) {
    const {
      studentId,
      turnId,
      request,
      isRunning,
      onVerified,
      onIterationError,
      intervalMs = 5,
      neglectVerificationResponse = true,
    } = options;

    if (!studentId || !turnId) {
      throw new Error('studentId and turnId are required for captcha loop');
    }
    if (typeof request !== 'function') {
      throw new Error('captcha loop request function is required');
    }
    if (typeof isRunning !== 'function') {
      throw new Error('captcha loop isRunning function is required');
    }

    let isCaptchaRequestInFlight = false;

    while (isRunning()) {
      if (isCaptchaRequestInFlight) {
        await sleep(intervalMs);
        continue;
      }

      isCaptchaRequestInFlight = true;
      try {
        const randomImgPath = `/api/v1/student/course-select/getRandomImg?studentId=${encodeURIComponent(
          String(studentId),
        )}&turnId=${encodeURIComponent(String(turnId))}`;

        const randomParsed = await request('GET', randomImgPath);
        if (randomParsed?.result !== 0 || !randomParsed?.data) {
          await sleep(intervalMs);
          continue;
        }

        const { imgIndex, posIndex } = randomParsed.data;
        const moveEndX = this.solve(imgIndex, posIndex);

        if (moveEndX === null) {
          this.logger.debug({ imgIndex, posIndex }, 'captcha mapping not found');
          await sleep(intervalMs);
          continue;
        }

        const rstImgPath = `/api/v1/student/course-select/rstImgSwipe?moveEndX=${encodeURIComponent(
          moveEndX,
        )}&wbili=1&studentId=${encodeURIComponent(String(studentId))}&turnId=${encodeURIComponent(String(turnId))}`;

        if (neglectVerificationResponse) {
          request('GET', rstImgPath).catch((error) => {
            if (typeof onIterationError === 'function') {
              onIterationError(error);
            }
          });
          if (typeof onVerified === 'function') {
            onVerified({ imgIndex, posIndex, moveEndX });
          }
          await sleep(intervalMs);
          continue;
        }

        const rstParsed = await request('GET', rstImgPath);
        const verified = rstParsed?.success === true || rstParsed?.data?.success === true;
        if (verified && typeof onVerified === 'function') {
          onVerified({ imgIndex, posIndex, moveEndX });
        }
      } catch (error) {
        if (typeof onIterationError === 'function') {
          onIterationError(error);
        } else {
          throw error;
        }
      } finally {
        isCaptchaRequestInFlight = false;
      }
    }
  }
}

module.exports = { CaptchaEngine };
