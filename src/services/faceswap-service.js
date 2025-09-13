'use strict';

const fs = require('fs').promises;
const path = require('path');

const REPLICATE_API = 'https://api.replicate.com/v1';
const ROOP_MODEL = 'arabyai-replicate/roop_face_swap';
const ROOP_VERSION = '11b6bf0f4e14d808f655e87e5448233cceff10a45f659d71539cafb7163b2e84';

/**
 * FaceSwapService — Chains face swap operations via roop on Replicate.
 *
 * For multi-face scenes, each swap pass replaces one face at a time.
 * The output of each pass becomes the input for the next.
 *
 * Usage:
 *   const result = await faceswapService.swap({
 *     videoPath: '/path/to/video.mp4',
 *     faces: [
 *       { name: 'Elon Musk', imagePath: '/path/to/elon.jpg' },
 *       { name: 'Joe Rogan', imagePath: '/path/to/rogan.jpg' },
 *     ],
 *     outputPath: '/path/to/output.mp4',
 *     apiKey: 'r8_...',
 *     onProgress: (data) => console.log(data),
 *   });
 */

class FaceSwapService {
  constructor() {
    this._abortController = null;
  }

  /**
   * Upload a local file to Replicate's file hosting.
   */
  async _uploadFile(filePath, apiKey, signal) {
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

    const resp = await fetch(REPLICATE_API + '/files', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'multipart/form-data; boundary=' + boundary,
      },
      body,
      signal,
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error('File upload failed (' + resp.status + '): ' + text);
    }

    const data = await resp.json();
    return data.urls.get;
  }

  /**
   * Run a single face swap pass via roop on Replicate.
   * Returns the output video URL.
   */
  async _runSingleSwap({ videoUrl, faceImageUrl, apiKey, signal, onProgress, passIndex, totalPasses }) {
    // Create prediction using version-based endpoint (community models)
    const createResp = await fetch(
      REPLICATE_API + '/predictions',
      {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: ROOP_VERSION,
          input: {
            target_video: videoUrl,
            swap_image: faceImageUrl,
          },
        }),
        signal,
      }
    );

    if (!createResp.ok) {
      const text = await createResp.text();
      throw new Error('Face swap prediction failed (' + createResp.status + '): ' + text);
    }

    const prediction = await createResp.json();
    const pollUrl = prediction.urls.get;

    if (onProgress) {
      onProgress({
        phase: 'swap',
        pass: passIndex + 1,
        totalPasses,
        status: 'submitted',
        predictionId: prediction.id,
      });
    }

    // Poll for completion
    const startTime = Date.now();
    let pollCount = 0;

    while (true) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 5000);
        if (signal) {
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Face swap aborted'));
          }, { once: true });
        }
      });

      pollCount++;
      const pollResp = await fetch(pollUrl, {
        headers: { 'Authorization': 'Bearer ' + apiKey },
        signal,
      });

      if (!pollResp.ok) {
        throw new Error('Face swap poll failed (' + pollResp.status + ')');
      }

      const status = await pollResp.json();
      const elapsed = Math.round((Date.now() - startTime) / 1000);

      if (onProgress) {
        onProgress({
          phase: 'swap',
          pass: passIndex + 1,
          totalPasses,
          status: status.status,
          elapsed,
          pollCount,
          predictionId: prediction.id,
        });
      }

      if (status.status === 'succeeded') {
        const outputUrl = typeof status.output === 'string' ? status.output : status.output[0];
        return outputUrl;
      }

      if (status.status === 'failed') {
        throw new Error('Face swap failed: ' + (status.error || 'unknown'));
      }

      if (status.status === 'canceled') {
        throw new Error('Face swap canceled');
      }

      if (elapsed > 600) {
        throw new Error('Face swap timed out after 10 minutes');
      }
    }
  }

  /**
   * Run the full face swap pipeline.
   *
   * @param {object} params
   * @param {string} params.videoPath - Local path to the source video
   * @param {string} [params.videoUrl] - Or a remote URL to the source video (skips upload)
   * @param {Array<{name: string, imagePath: string}>} params.faces - Faces to swap in order
   * @param {string} params.outputPath - Where to save the final result
   * @param {string} params.apiKey - Replicate API key
   * @param {function} [params.onProgress] - Progress callback
   * @returns {Promise<{outputPath: string, passes: number, elapsed: number}>}
   */
  async swap({ videoPath, videoUrl, faces, outputPath, apiKey, onProgress }) {
    this._abortController = new AbortController();
    const signal = this._abortController.signal;

    const totalPasses = faces.length;
    const startTime = Date.now();

    // Upload source video if we have a local path and no URL
    let currentVideoUrl = videoUrl;
    if (!currentVideoUrl && videoPath) {
      if (onProgress) {
        onProgress({ phase: 'upload', status: 'uploading video', file: videoPath });
      }
      currentVideoUrl = await this._uploadFile(videoPath, apiKey, signal);
    }

    if (!currentVideoUrl) {
      throw new Error('No video source provided (need videoPath or videoUrl)');
    }

    // Upload all face images up front
    const faceUrls = [];
    for (let i = 0; i < faces.length; i++) {
      if (onProgress) {
        onProgress({
          phase: 'upload',
          status: 'uploading face image',
          face: faces[i].name,
          index: i + 1,
          total: faces.length,
        });
      }
      const url = await this._uploadFile(faces[i].imagePath, apiKey, signal);
      faceUrls.push(url);
    }

    // Chain face swaps — each pass feeds into the next
    for (let i = 0; i < faces.length; i++) {
      if (onProgress) {
        onProgress({
          phase: 'swap',
          pass: i + 1,
          totalPasses,
          status: 'starting',
          face: faces[i].name,
        });
      }

      const outputUrl = await this._runSingleSwap({
        videoUrl: currentVideoUrl,
        faceImageUrl: faceUrls[i],
        apiKey,
        signal,
        onProgress,
        passIndex: i,
        totalPasses,
      });

      currentVideoUrl = outputUrl;
    }

    // Download the final result
    if (onProgress) {
      onProgress({ phase: 'download', status: 'downloading final video' });
    }

    const dlResp = await fetch(currentVideoUrl, { signal });
    if (!dlResp.ok) {
      throw new Error('Failed to download face-swapped video');
    }

    const buffer = Buffer.from(await dlResp.arrayBuffer());
    await fs.writeFile(outputPath, buffer);

    const totalElapsed = Math.round((Date.now() - startTime) / 1000);

    return {
      outputPath,
      passes: totalPasses,
      elapsed: totalElapsed,
    };
  }

  abort() {
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
  }
}

module.exports = new FaceSwapService();
