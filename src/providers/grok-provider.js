'use strict';

const fs = require('fs').promises;
const path = require('path');
const BaseProvider = require('./base-provider');

const GROK_API_BASE = 'https://api.x.ai/v1';
const GROK_MODEL = 'grok-imagine-video';
const POLL_INTERVAL_MS = 5000;
const MAX_POLL_ATTEMPTS = 720; // 1 hour max at 5s intervals

class GrokProvider extends BaseProvider {
  constructor(config = {}) {
    super(config);
    this._apiKey = config.apiKey || '';
  }

  get id() {
    return 'grok-video';
  }

  get name() {
    return 'xAI Grok Imagine Video';
  }

  get capabilities() {
    return {
      firstFrame: true,
      aspectRatios: ['16:9', '9:16', '1:1'],
      maxDuration: 10,
      hasAudio: false,
    };
  }

  isConfigured() {
    return typeof this._apiKey === 'string' && this._apiKey.length > 0;
  }

  /**
   * Generate a video using xAI Grok Imagine Video.
   *
   * @param {object} params
   * @param {string} params.prompt
   * @param {string} params.outputPath
   * @param {string} [params.aspectRatio='16:9']
   * @param {number} [params.duration=10]
   * @param {string|null} [params.firstFramePath=null]
   * @param {function} [params.onProgress]
   * @returns {Promise<{ videoPath: string, metadata: object }>}
   */
  async generate({ prompt, outputPath, aspectRatio = '16:9', duration = 10, firstFramePath = null, onProgress = null }) {
    if (!this.isConfigured()) {
      throw new Error('Grok provider is not configured: missing API key');
    }

    this._createAbortController();
    const startTime = Date.now();

    const durationClamped = Math.min(Math.max(Math.round(duration), 1), this.capabilities.maxDuration);

    // Build request body
    const body = {
      model: GROK_MODEL,
      prompt,
      duration: durationClamped,
      aspect_ratio: aspectRatio,
      resolution: '720p',
    };

    // If first-frame image is provided, encode as data URI
    if (firstFramePath) {
      const imageBuffer = await fs.readFile(firstFramePath);
      const base64 = imageBuffer.toString('base64');
      const ext = path.extname(firstFramePath).toLowerCase().replace('.', '');
      const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
      const mimeType = mimeMap[ext] || 'image/png';
      body.image_url = `data:${mimeType};base64,${base64}`;
    }

    // Step 1: Submit generation request
    const submitUrl = `${GROK_API_BASE}/videos/generations`;
    const submitResp = await this._fetch(submitUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this._apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!submitResp.ok) {
      const errText = await submitResp.text();
      throw new Error(`Grok generation request failed (${submitResp.status}): ${errText}`);
    }

    const submitData = await submitResp.json();
    const requestId = submitData.request_id;

    if (!requestId) {
      throw new Error('Grok response missing request_id');
    }

    // Step 2: Poll for completion
    const pollUrl = `${GROK_API_BASE}/videos/${requestId}`;
    let pollCount = 0;
    let pollResult = null;

    while (pollCount < MAX_POLL_ATTEMPTS) {
      await this._sleep(POLL_INTERVAL_MS);
      pollCount++;

      const elapsed = Math.round((Date.now() - startTime) / 1000);

      if (onProgress) {
        onProgress({
          status: 'polling',
          elapsed,
          pollCount,
          requestId,
        });
      }

      const pollResp = await this._fetch(pollUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${this._apiKey}`,
        },
      });

      if (!pollResp.ok) {
        const errText = await pollResp.text();
        throw new Error(`Grok polling failed (${pollResp.status}): ${errText}`);
      }

      const pollData = await pollResp.json();

      if (pollData.status === 'done') {
        pollResult = pollData;
        break;
      }

      if (pollData.status === 'failed' || pollData.status === 'error') {
        const errMsg = pollData.error || pollData.message || 'Unknown error';
        throw new Error(`Grok generation failed: ${errMsg}`);
      }
    }

    if (!pollResult) {
      throw new Error(`Grok generation timed out after ${MAX_POLL_ATTEMPTS} poll attempts`);
    }

    // Step 3: Extract video URL and download
    const videoUrl = pollResult.video && pollResult.video.url;
    if (!videoUrl) {
      throw new Error('Grok response missing video URL');
    }

    if (onProgress) {
      onProgress({
        status: 'downloading',
        elapsed: Math.round((Date.now() - startTime) / 1000),
        pollCount,
      });
    }

    const downloadResp = await this._fetch(videoUrl, {
      method: 'GET',
    });

    if (!downloadResp.ok) {
      const errText = await downloadResp.text();
      throw new Error(`Grok video download failed (${downloadResp.status}): ${errText}`);
    }

    const videoBuffer = Buffer.from(await downloadResp.arrayBuffer());

    // Ensure output directory exists
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, videoBuffer);

    const totalElapsed = Math.round((Date.now() - startTime) / 1000);

    if (onProgress) {
      onProgress({
        status: 'complete',
        elapsed: totalElapsed,
        pollCount,
      });
    }

    return {
      videoPath: outputPath,
      metadata: {
        provider: this.id,
        model: GROK_MODEL,
        prompt,
        aspectRatio,
        duration: durationClamped,
        resolution: '720p',
        hadFirstFrame: !!firstFramePath,
        requestId,
        pollCount,
        totalElapsedSeconds: totalElapsed,
        fileSizeBytes: videoBuffer.length,
      },
    };
  }
}

module.exports = GrokProvider;
