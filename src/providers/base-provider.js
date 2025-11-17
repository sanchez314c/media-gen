'use strict';

/**
 * BaseProvider - Abstract base class for all AI video generation providers.
 * Every provider must extend this class and implement all abstract methods.
 */
class BaseProvider {
  constructor(config = {}) {
    if (new.target === BaseProvider) {
      throw new Error('BaseProvider is abstract and cannot be instantiated directly');
    }
    this._config = { ...config };
    this._abortController = null;
  }

  /**
   * Unique provider identifier (e.g. 'veo-3.1')
   * @returns {string}
   */
  get id() {
    throw new Error('Provider must implement get id()');
  }

  /**
   * Human-readable provider name (e.g. 'Google Veo 3.1')
   * @returns {string}
   */
  get name() {
    throw new Error('Provider must implement get name()');
  }

  /**
   * Provider capabilities descriptor.
   * @returns {{ firstFrame: boolean, aspectRatios: string[], maxDuration: number, hasAudio: boolean }}
   */
  get capabilities() {
    throw new Error('Provider must implement get capabilities()');
  }

  /**
   * Returns true if the provider has the necessary API key / credentials configured.
   * @returns {boolean}
   */
  isConfigured() {
    throw new Error('Provider must implement isConfigured()');
  }

  /**
   * Generate a video segment.
   * @param {object} params
   * @param {string} params.prompt - The text prompt describing the video.
   * @param {string} params.outputPath - Absolute path where the final video file should be saved.
   * @param {string} [params.aspectRatio='16:9'] - Desired aspect ratio.
   * @param {number} [params.duration=8] - Duration in seconds.
   * @param {string|null} [params.firstFramePath=null] - Path to an image to use as the first frame.
   * @param {function} [params.onProgress] - Progress callback: ({ status, elapsed, pollCount, ... }) => void
   * @returns {Promise<{ videoPath: string, metadata: object }>}
   */
  async generate({ prompt, outputPath, aspectRatio, duration, firstFramePath, onProgress }) {
    throw new Error('Provider must implement generate()');
  }

  /**
   * Abort any in-flight generation request.
   */
  abort() {
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
  }

  /**
   * Creates a fresh AbortController for a new request cycle.
   * @returns {AbortController}
   */
  _createAbortController() {
    this._abortController = new AbortController();
    return this._abortController;
  }

  /**
   * Helper: make a fetch request with the current abort signal.
   * @param {string} url
   * @param {object} options - Standard fetch options (method, headers, body, etc.)
   * @returns {Promise<Response>}
   */
  async _fetch(url, options = {}) {
    if (!this._abortController) {
      this._createAbortController();
    }
    const resp = await fetch(url, {
      ...options,
      signal: this._abortController.signal,
    });
    return resp;
  }

  /**
   * Helper: sleep for ms milliseconds, respecting abort.
   * @param {number} ms
   * @returns {Promise<void>}
   */
  _sleep(ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (this._abortController) {
        this._abortController.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('Generation aborted'));
        }, { once: true });
      }
    });
  }
}

module.exports = BaseProvider;
