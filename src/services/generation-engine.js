'use strict';

const path = require('path');
const fs = require('fs').promises;
const EventEmitter = require('events');
const { getProvider } = require('../providers/provider-registry');
const ffmpegService = require('./ffmpeg-service');

/**
 * GenerationEngine - Orchestrates the multi-segment video generation pipeline.
 *
 * Emits events:
 *   'segment-start'    ({ segmentIndex, totalSegments, prompt, providerId })
 *   'segment-progress' ({ segmentIndex, ...providerProgress })
 *   'segment-complete' ({ segmentIndex, videoPath, metadata })
 *   'segment-error'    ({ segmentIndex, error })
 *   'pipeline-complete' ({ segmentResults, finalVideoPath, totalElapsedSeconds })
 */
class GenerationEngine extends EventEmitter {
  constructor() {
    super();
    this._aborted = false;
    this._currentProvider = null;
  }

  /**
   * Run the full multi-segment generation pipeline.
   *
   * @param {object} params
   * @param {Array<{ prompt: string, providerId: string, aspectRatio?: string, duration?: number }>} params.segments
   * @param {string} params.baseStylePrompt - Base style/mood prompt prepended to each segment
   * @param {string|null} params.firstFramePath - Image path for the first segment's first frame
   * @param {boolean} params.useLastFrameCarry - Extract last frame of seg N as first frame of seg N+1
   * @param {string} params.outputDir - Directory to write all segment files and final output
   * @param {string} params.projectName - Used for naming output files
   * @param {object} params.providerConfigs - Provider config map: { 'veo-3.1': { apiKey }, 'grok-video': { apiKey } }
   * @returns {Promise<{ segmentResults: Array, finalVideoPath: string, totalElapsedSeconds: number }>}
   */
  async run({ segments, baseStylePrompt = '', firstFramePath = null, useLastFrameCarry = true, outputDir, projectName = 'project', providerConfigs = {} }) {
    if (!segments || segments.length === 0) {
      throw new Error('Pipeline requires at least one segment');
    }

    this._aborted = false;
    const pipelineStart = Date.now();

    // Ensure output directory exists
    await fs.mkdir(outputDir, { recursive: true });

    const segmentResults = [];
    let carryFramePath = firstFramePath || null;

    for (let i = 0; i < segments.length; i++) {
      if (this._aborted) {
        throw new Error('Pipeline aborted by user');
      }

      const segment = segments[i];
      const segmentIndex = i;
      const totalSegments = segments.length;

      // Compose the full prompt
      const fullPrompt = this._composePrompt(baseStylePrompt, segment.prompt, segmentIndex, totalSegments);

      // Determine first frame for this segment
      let segmentFirstFrame = null;
      if (segmentIndex === 0) {
        segmentFirstFrame = carryFramePath;
      } else if (useLastFrameCarry && carryFramePath) {
        segmentFirstFrame = carryFramePath;
      }

      this.emit('segment-start', {
        segmentIndex,
        totalSegments,
        prompt: fullPrompt,
        providerId: segment.providerId,
        hasFirstFrame: !!segmentFirstFrame,
      });

      try {
        // Create provider instance
        const providerConfig = providerConfigs[segment.providerId] || {};
        const provider = getProvider(segment.providerId, providerConfig);
        this._currentProvider = provider;

        // Build output path for this segment
        const segmentFilename = `${projectName}_seg${String(segmentIndex + 1).padStart(3, '0')}.mp4`;
        const segmentOutputPath = path.join(outputDir, segmentFilename);

        // Generate the segment
        const result = await provider.generate({
          prompt: fullPrompt,
          outputPath: segmentOutputPath,
          aspectRatio: segment.aspectRatio || '16:9',
          duration: segment.duration,
          firstFramePath: segmentFirstFrame,
          onProgress: (progress) => {
            if (!this._aborted) {
              this.emit('segment-progress', {
                segmentIndex,
                ...progress,
              });
            }
          },
        });

        this._currentProvider = null;

        segmentResults.push({
          segmentIndex,
          videoPath: result.videoPath,
          metadata: result.metadata,
          success: true,
        });

        this.emit('segment-complete', {
          segmentIndex,
          videoPath: result.videoPath,
          metadata: result.metadata,
        });

        // Extract last frame for next segment if needed
        if (useLastFrameCarry && segmentIndex < totalSegments - 1) {
          try {
            carryFramePath = await ffmpegService.extractLastFrame(result.videoPath);
          } catch (frameErr) {
            // Non-fatal: log and continue without carry frame
            carryFramePath = null;
            this.emit('segment-progress', {
              segmentIndex,
              status: 'warning',
              message: `Could not extract last frame: ${frameErr.message}`,
            });
          }
        }
      } catch (err) {
        this._currentProvider = null;

        segmentResults.push({
          segmentIndex,
          videoPath: null,
          metadata: null,
          success: false,
          error: err.message,
        });

        this.emit('segment-error', {
          segmentIndex,
          error: err.message,
        });

        // If aborted, stop the entire pipeline
        if (this._aborted) {
          throw new Error('Pipeline aborted by user');
        }

        // Otherwise continue to next segment (partial results)
      }
    }

    // Stitch successful segments into final video
    const successfulPaths = segmentResults
      .filter((r) => r.success && r.videoPath)
      .map((r) => r.videoPath);

    let finalVideoPath = null;

    if (successfulPaths.length > 0) {
      const finalFilename = `${projectName}_final.mp4`;
      finalVideoPath = path.join(outputDir, finalFilename);

      try {
        await ffmpegService.stitchSegments(successfulPaths, finalVideoPath);
      } catch (stitchErr) {
        // If stitching fails with multiple segments, the individual files still exist
        if (successfulPaths.length === 1) {
          finalVideoPath = successfulPaths[0];
        } else {
          finalVideoPath = null;
          this.emit('segment-error', {
            segmentIndex: -1,
            error: `Stitching failed: ${stitchErr.message}`,
          });
        }
      }
    }

    const totalElapsed = Math.round((Date.now() - pipelineStart) / 1000);

    const pipelineResult = {
      segmentResults,
      finalVideoPath,
      totalElapsedSeconds: totalElapsed,
    };

    this.emit('pipeline-complete', pipelineResult);

    return pipelineResult;
  }

  /**
   * Abort the current pipeline. Cancels the current provider's in-flight request.
   */
  abort() {
    this._aborted = true;
    if (this._currentProvider) {
      this._currentProvider.abort();
    }
  }

  /**
   * Compose the full prompt for a segment.
   *
   * @param {string} baseStyle - Base style/mood prompt
   * @param {string} segmentPrompt - Segment-specific prompt
   * @param {number} segmentIndex - 0-based index
   * @param {number} totalSegments - Total number of segments
   * @returns {string}
   */
  _composePrompt(baseStyle, segmentPrompt, segmentIndex, totalSegments) {
    const parts = [];

    if (baseStyle && baseStyle.trim().length > 0) {
      parts.push(baseStyle.trim());
    }

    if (segmentPrompt && segmentPrompt.trim().length > 0) {
      parts.push(segmentPrompt.trim());
    }

    // Add continuation context for segments after the first
    if (segmentIndex > 0) {
      const suffix = `This is segment ${segmentIndex + 1} of ${totalSegments}. Continue smoothly from the previous scene, maintaining visual consistency in style, lighting, and color palette.`;
      parts.push(suffix);
    }

    return parts.join('\n\n');
  }
}

module.exports = GenerationEngine;
