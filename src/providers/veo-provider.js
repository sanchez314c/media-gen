'use strict';

const fs = require('fs').promises;
const path = require('path');
const BaseProvider = require('./base-provider');

const VEO_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const VEO_MODEL = 'veo-3.1-generate-preview';
const POLL_INTERVAL_MS = 10000;
const MAX_POLL_ATTEMPTS = 360; // 1 hour max at 10s intervals

class VeoProvider extends BaseProvider {
  constructor(config = {}) {
    super(config);
    this._apiKey = config.apiKey || '';
  }

  get id() {
    return 'veo-3.1';
  }

  get name() {
    return 'Google Veo 3.1';
  }

  get capabilities() {
    return {
      firstFrame: true,
      aspectRatios: ['16:9', '9:16', '1:1'],
      maxDuration: 8,
      hasAudio: true,
    };
  }

  isConfigured() {
    return typeof this._apiKey === 'string' && this._apiKey.length > 0;
  }

  /**
   * Generate a video using Google Veo 3.1.
   *
   * @param {object} params
   * @param {string} params.prompt
   * @param {string} params.outputPath - Where to save the final .mp4
   * @param {string} [params.aspectRatio='16:9']
   * @param {number} [params.duration=8]
   * @param {string|null} [params.firstFramePath=null]
   * @param {function} [params.onProgress]
   * @returns {Promise<{ videoPath: string, metadata: object }>}
   */
  async generate({ prompt, outputPath, aspectRatio = '16:9', duration = 8, firstFramePath = null, onProgress = null }) {
    if (!this.isConfigured()) {
      throw new Error('Veo provider is not configured: missing API key');
    }

    this._createAbortController();
    const startTime = Date.now();

    // Build the request body
    const instance = { prompt };

    if (firstFramePath) {
      const imageBuffer = await fs.readFile(firstFramePath);
      const base64 = imageBuffer.toString('base64');
      const ext = path.extname(firstFramePath).toLowerCase().replace('.', '');
      const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
      const mimeType = mimeMap[ext] || 'image/png';
      instance.image = {
        imageBytes: base64,
        mimeType,
      };
    }

    const durationClamped = Math.min(Math.max(Math.round(duration), 1), this.capabilities.maxDuration);

    const body = {
      instances: [instance],
      parameters: {
        aspectRatio,
        resolution: '720p',
        durationSeconds: String(durationClamped),
        personGeneration: 'allow_adult',
      },
    };

    // Step 1: Submit the generation request
    const generateUrl = `${VEO_BASE_URL}/models/${VEO_MODEL}:predictLongRunning`;
    const submitResp = await this._fetch(generateUrl, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this._apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!submitResp.ok) {
      const errText = await submitResp.text();
      throw new Error(`Veo generation request failed (${submitResp.status}): ${errText}`);
    }

    const submitData = await submitResp.json();
    const operationName = submitData.name;

    if (!operationName) {
      throw new Error('Veo response missing operation name');
    }

    // Step 2: Poll for completion
    const pollUrl = `${VEO_BASE_URL}/${operationName}`;
    let pollCount = 0;
    let operationResult = null;

    while (pollCount < MAX_POLL_ATTEMPTS) {
      await this._sleep(POLL_INTERVAL_MS);
      pollCount++;

      const elapsed = Math.round((Date.now() - startTime) / 1000);

      if (onProgress) {
        onProgress({
          status: 'polling',
          elapsed,
          pollCount,
          operationName,
        });
      }

      const pollResp = await this._fetch(pollUrl, {
        method: 'GET',
        headers: {
          'x-goog-api-key': this._apiKey,
        },
      });

      if (!pollResp.ok) {
        const errText = await pollResp.text();
        throw new Error(`Veo polling failed (${pollResp.status}): ${errText}`);
      }

      const pollData = await pollResp.json();

      if (pollData.done === true) {
        operationResult = pollData;
        break;
      }
    }

    if (!operationResult) {
      throw new Error(`Veo generation timed out after ${MAX_POLL_ATTEMPTS} poll attempts`);
    }

    // Check for errors in the operation result
    if (operationResult.error) {
      const err = operationResult.error;
      throw new Error(`Veo generation failed: [${err.code}] ${err.message}`);
    }

    // Step 3: Extract video URI and download
    const genResponse = operationResult.response && operationResult.response.generateVideoResponse;
    if (!genResponse || !genResponse.generatedSamples || genResponse.generatedSamples.length === 0) {
      throw new Error('Veo response contains no generated samples');
    }

    const videoUri = genResponse.generatedSamples[0].video && genResponse.generatedSamples[0].video.uri;
    if (!videoUri) {
      throw new Error('Veo response missing video URI');
    }

    if (onProgress) {
      onProgress({
        status: 'downloading',
        elapsed: Math.round((Date.now() - startTime) / 1000),
        pollCount,
      });
    }

    // Download the video binary
    const downloadUrl = videoUri.includes('?') ? `${videoUri}&key=${this._apiKey}` : `${videoUri}?key=${this._apiKey}`;
    const downloadResp = await this._fetch(downloadUrl, {
      method: 'GET',
      headers: {
        'x-goog-api-key': this._apiKey,
      },
    });

    if (!downloadResp.ok) {
      const errText = await downloadResp.text();
      throw new Error(`Veo video download failed (${downloadResp.status}): ${errText}`);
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
        model: VEO_MODEL,
        prompt,
        aspectRatio,
        duration: durationClamped,
        resolution: '720p',
        hadFirstFrame: !!firstFramePath,
        operationName,
        pollCount,
        totalElapsedSeconds: totalElapsed,
        fileSizeBytes: videoBuffer.length,
      },
    };
  }
}

module.exports = VeoProvider;
