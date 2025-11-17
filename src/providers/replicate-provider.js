'use strict';

const BaseProvider = require('./base-provider');
const fs = require('fs').promises;
const path = require('path');

const REPLICATE_API = 'https://api.replicate.com/v1';

/**
 * ReplicateProvider — Wraps any Replicate-hosted video model.
 * Supports Kling v3 Omni, Runway Gen-4.5, and any future model on the platform.
 */
class ReplicateProvider extends BaseProvider {
  constructor(config = {}) {
    super(config);
    this._apiKey = config.apiKey || process.env.REPLICATE_API_KEY || '';
    this._modelId = config.modelId || 'kwaivgi/kling-v3-omni-video';
    this._modelLabel = config.modelLabel || 'Kling v3 Omni';
    this._providerId = config.providerId || 'kling-v3';
  }

  get id() {
    return this._providerId;
  }

  get name() {
    return this._modelLabel + ' (Replicate)';
  }

  get capabilities() {
    const caps = {
      'kling-v3': {
        firstFrame: true,
        aspectRatios: ['16:9', '9:16', '1:1'],
        maxDuration: 15,
        hasAudio: true,
      },
      'runway-gen45': {
        firstFrame: true,
        aspectRatios: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'],
        maxDuration: 10,
        hasAudio: false,
      },
    };
    return caps[this._providerId] || caps['kling-v3'];
  }

  isConfigured() {
    return !!this._apiKey;
  }

  /**
   * Upload a local file to Replicate's file hosting and return the serving URL.
   */
  async _uploadFile(filePath) {
    const fileData = await fs.readFile(filePath);
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const mimeMap = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';
    const fileName = path.basename(filePath);

    // Replicate files API requires multipart form with "content" field
    const boundary = '----FormBoundary' + Date.now().toString(36);
    const header = '--' + boundary + '\r\n' +
      'Content-Disposition: form-data; name="content"; filename="' + fileName + '"\r\n' +
      'Content-Type: ' + contentType + '\r\n\r\n';
    const footer = '\r\n--' + boundary + '--\r\n';

    const headerBuf = Buffer.from(header, 'utf-8');
    const footerBuf = Buffer.from(footer, 'utf-8');
    const body = Buffer.concat([headerBuf, fileData, footerBuf]);

    const resp = await this._fetch(REPLICATE_API + '/files', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + this._apiKey,
        'Content-Type': 'multipart/form-data; boundary=' + boundary,
      },
      body,
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error('Replicate file upload failed (' + resp.status + '): ' + text);
    }

    const data = await resp.json();
    return data.urls.get;
  }

  /**
   * Create a prediction and poll until complete.
   */
  async generate({ prompt, outputPath, aspectRatio, duration, firstFramePath, onProgress }) {
    this._createAbortController();

    const input = { prompt };

    // Model-specific input mapping
    if (this._providerId === 'kling-v3') {
      input.duration = Math.min(duration || 10, 15);
      input.aspect_ratio = aspectRatio || '16:9';
      input.mode = 'pro';
      input.generate_audio = true;
      if (firstFramePath) {
        input.start_image = await this._uploadFile(firstFramePath);
      }
    } else if (this._providerId === 'runway-gen45') {
      input.duration = duration <= 5 ? 5 : 10;
      input.aspect_ratio = aspectRatio || '16:9';
      if (firstFramePath) {
        input.image = await this._uploadFile(firstFramePath);
      }
    } else {
      // Generic fallback
      input.duration = duration || 10;
      input.aspect_ratio = aspectRatio || '16:9';
    }

    // Create prediction
    const createResp = await this._fetch(
      REPLICATE_API + '/models/' + this._modelId + '/predictions',
      {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + this._apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ input }),
      }
    );

    if (!createResp.ok) {
      const text = await createResp.text();
      throw new Error('Replicate prediction failed (' + createResp.status + '): ' + text);
    }

    const prediction = await createResp.json();
    const predictionId = prediction.id;
    const pollUrl = prediction.urls.get;

    if (onProgress) {
      onProgress({ status: 'submitted', predictionId, elapsed: 0 });
    }

    // Poll for completion
    const startTime = Date.now();
    let pollCount = 0;

    while (true) {
      await this._sleep(5000);
      pollCount++;

      const pollResp = await this._fetch(pollUrl, {
        headers: { 'Authorization': 'Bearer ' + this._apiKey },
      });

      if (!pollResp.ok) {
        throw new Error('Replicate poll failed (' + pollResp.status + ')');
      }

      const status = await pollResp.json();
      const elapsed = Math.round((Date.now() - startTime) / 1000);

      if (onProgress) {
        onProgress({
          status: status.status,
          elapsed,
          pollCount,
          predictionId,
        });
      }

      if (status.status === 'succeeded') {
        // Download the output video
        const videoUrl = typeof status.output === 'string' ? status.output : status.output[0];
        const dlResp = await this._fetch(videoUrl);
        if (!dlResp.ok) {
          throw new Error('Failed to download video from Replicate');
        }

        const buffer = Buffer.from(await dlResp.arrayBuffer());
        await fs.writeFile(outputPath, buffer);

        return {
          videoPath: outputPath,
          metadata: {
            provider: this.id,
            model: this._modelId,
            predictionId,
            duration: input.duration,
            elapsed,
            metrics: status.metrics || null,
          },
        };
      }

      if (status.status === 'failed') {
        throw new Error('Replicate generation failed: ' + (status.error || 'unknown error'));
      }

      if (status.status === 'canceled') {
        throw new Error('Replicate generation was canceled');
      }

      // Timeout after 15 minutes
      if (elapsed > 900) {
        throw new Error('Replicate generation timed out after 15 minutes');
      }
    }
  }
}

module.exports = ReplicateProvider;
