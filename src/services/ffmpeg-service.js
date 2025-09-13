'use strict';

const fs = require('fs').promises;
const path = require('path');
const { spawn } = require('child_process');

/**
 * Run an FFmpeg/FFprobe command and capture stdout/stderr.
 *
 * @param {string} command - 'ffmpeg' or 'ffprobe'
 * @param {string[]} args - Command arguments
 * @param {object} [options]
 * @param {AbortSignal} [options.signal] - Optional abort signal
 * @returns {Promise<{ stdout: Buffer, stderr: Buffer, code: number }>}
 */
function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks = [];
    const stderrChunks = [];

    proc.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    proc.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    proc.on('error', (err) => {
      reject(new Error(`Failed to run ${command}: ${err.message}`));
    });

    proc.on('close', (code) => {
      resolve({
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks),
        code: code || 0,
      });
    });

    if (options.signal) {
      options.signal.addEventListener('abort', () => {
        proc.kill('SIGTERM');
        reject(new Error(`${command} process aborted`));
      }, { once: true });
    }
  });
}

/**
 * Extract the last frame from a video as a PNG image.
 * Uses -sseof to seek near the end for efficiency.
 *
 * @param {string} videoPath - Absolute path to input video
 * @returns {Promise<string>} Absolute path to the extracted PNG
 */
async function extractLastFrame(videoPath) {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  const outputPath = path.join(dir, `${base}_lastframe.png`);

  const args = [
    '-y',
    '-sseof', '-0.05',
    '-i', videoPath,
    '-frames:v', '1',
    '-q:v', '2',
    outputPath,
  ];

  const result = await runCommand('ffmpeg', args);

  if (result.code !== 0) {
    const stderr = result.stderr.toString('utf8');
    throw new Error(`extractLastFrame failed (exit ${result.code}): ${stderr}`);
  }

  // Verify file was created
  try {
    await fs.access(outputPath);
  } catch {
    throw new Error(`extractLastFrame produced no output file at ${outputPath}`);
  }

  return outputPath;
}

/**
 * Stitch multiple video segments into a single output file.
 * First attempts stream copy via concat demuxer. Falls back to re-encoding
 * with libx264/aac if copy fails (mismatched codecs, etc).
 *
 * @param {string[]} segmentPaths - Array of absolute paths to video files, in order
 * @param {string} outputPath - Absolute path for the final stitched video
 * @returns {Promise<string>} The outputPath on success
 */
async function stitchSegments(segmentPaths, outputPath) {
  if (!segmentPaths || segmentPaths.length === 0) {
    throw new Error('stitchSegments requires at least one segment');
  }

  if (segmentPaths.length === 1) {
    // Single segment: just copy the file
    await fs.copyFile(segmentPaths[0], outputPath);
    return outputPath;
  }

  // Create concat list file
  const listDir = path.dirname(outputPath);
  const listPath = path.join(listDir, `_concat_list_${Date.now()}.txt`);

  const listContent = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
  await fs.writeFile(listPath, listContent, 'utf8');

  try {
    // Attempt 1: stream copy (fast, lossless)
    const copyArgs = [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listPath,
      '-c', 'copy',
      outputPath,
    ];

    const copyResult = await runCommand('ffmpeg', copyArgs);

    if (copyResult.code === 0) {
      return outputPath;
    }

    // Attempt 2: re-encode (handles mismatched codecs/containers)
    const reencodeArgs = [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listPath,
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '18',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      outputPath,
    ];

    const reencodeResult = await runCommand('ffmpeg', reencodeArgs);

    if (reencodeResult.code !== 0) {
      const stderr = reencodeResult.stderr.toString('utf8');
      throw new Error(`stitchSegments re-encode failed (exit ${reencodeResult.code}): ${stderr}`);
    }

    return outputPath;
  } finally {
    // Clean up the concat list file
    try {
      await fs.unlink(listPath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Probe a video file for metadata using ffprobe.
 *
 * @param {string} videoPath - Absolute path to the video
 * @returns {Promise<{ duration: number, width: number, height: number, codec: string, fps: number, hasAudio: boolean }>}
 */
async function probeVideo(videoPath) {
  const args = [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    videoPath,
  ];

  const result = await runCommand('ffprobe', args);

  if (result.code !== 0) {
    const stderr = result.stderr.toString('utf8');
    throw new Error(`probeVideo failed (exit ${result.code}): ${stderr}`);
  }

  const data = JSON.parse(result.stdout.toString('utf8'));

  // Find video stream
  const videoStream = (data.streams || []).find((s) => s.codec_type === 'video');
  const audioStream = (data.streams || []).find((s) => s.codec_type === 'audio');

  if (!videoStream) {
    throw new Error(`No video stream found in ${videoPath}`);
  }

  // Parse FPS from r_frame_rate (e.g. "30/1" or "24000/1001")
  let fps = 0;
  if (videoStream.r_frame_rate) {
    const parts = videoStream.r_frame_rate.split('/');
    if (parts.length === 2) {
      const num = parseFloat(parts[0]);
      const den = parseFloat(parts[1]);
      fps = den > 0 ? Math.round((num / den) * 100) / 100 : 0;
    } else {
      fps = parseFloat(parts[0]) || 0;
    }
  }

  // Duration: prefer format duration, fall back to stream duration
  let duration = 0;
  if (data.format && data.format.duration) {
    duration = parseFloat(data.format.duration);
  } else if (videoStream.duration) {
    duration = parseFloat(videoStream.duration);
  }

  return {
    duration: Math.round(duration * 100) / 100,
    width: parseInt(videoStream.width, 10) || 0,
    height: parseInt(videoStream.height, 10) || 0,
    codec: videoStream.codec_name || 'unknown',
    fps,
    hasAudio: !!audioStream,
  };
}

/**
 * Generate a thumbnail image from a video at a given timestamp.
 *
 * @param {string} videoPath - Absolute path to video
 * @param {number|string} timestamp - Seconds or 'HH:MM:SS' format
 * @param {string} outputPath - Absolute path for the output JPEG
 * @returns {Promise<string>} The outputPath on success
 */
async function generateThumbnail(videoPath, timestamp, outputPath) {
  const ts = typeof timestamp === 'number' ? String(timestamp) : timestamp;

  const args = [
    '-y',
    '-ss', ts,
    '-i', videoPath,
    '-frames:v', '1',
    '-q:v', '2',
    outputPath,
  ];

  // Ensure output directory exists
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const result = await runCommand('ffmpeg', args);

  if (result.code !== 0) {
    const stderr = result.stderr.toString('utf8');
    throw new Error(`generateThumbnail failed (exit ${result.code}): ${stderr}`);
  }

  return outputPath;
}

/**
 * Check if ffmpeg and ffprobe are available on the system PATH.
 *
 * @returns {Promise<boolean>}
 */
async function checkFfmpeg() {
  try {
    const ffmpegResult = await runCommand('ffmpeg', ['-version']);
    const ffprobeResult = await runCommand('ffprobe', ['-version']);
    return ffmpegResult.code === 0 && ffprobeResult.code === 0;
  } catch {
    return false;
  }
}

module.exports = {
  extractLastFrame,
  stitchSegments,
  probeVideo,
  generateThumbnail,
  checkFfmpeg,
};
