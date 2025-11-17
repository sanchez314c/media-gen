#!/usr/bin/env node
'use strict';

/**
 * CLI Face Swap Tool
 *
 * Usage:
 *   node scripts/faceswap-cli.js \
 *     --video /path/to/video.mp4 \
 *     --face "Elon Musk:/path/to/elon.jpg" \
 *     --face "Joe Rogan:/path/to/rogan.jpg" \
 *     --output /path/to/output.mp4 \
 *     --api-key r8_xxxxx
 *
 * Or use --video-url for a remote video URL.
 */

const path = require('path');
const faceswapService = require('../src/services/faceswap-service');

function parseArgs(argv) {
  const args = {
    video: null,
    videoUrl: null,
    faces: [],
    output: null,
    apiKey: process.env.REPLICATE_API_KEY || '',
  };

  for (let i = 2; i < argv.length; i++) {
    switch (argv[i]) {
      case '--video':
        args.video = argv[++i];
        break;
      case '--video-url':
        args.videoUrl = argv[++i];
        break;
      case '--face': {
        const val = argv[++i];
        const colonIdx = val.lastIndexOf(':');
        if (colonIdx === -1) {
          console.error('--face format: "Name:/path/to/face.jpg"');
          process.exit(1);
        }
        args.faces.push({
          name: val.slice(0, colonIdx),
          imagePath: val.slice(colonIdx + 1),
        });
        break;
      }
      case '--output':
        args.output = argv[++i];
        break;
      case '--api-key':
        args.apiKey = argv[++i];
        break;
      default:
        console.error('Unknown arg:', argv[i]);
        process.exit(1);
    }
  }

  return args;
}

async function main() {
  const args = parseArgs(process.argv);

  if (!args.video && !args.videoUrl) {
    console.error('Error: --video or --video-url required');
    process.exit(1);
  }
  if (args.faces.length === 0) {
    console.error('Error: at least one --face required');
    process.exit(1);
  }
  if (!args.apiKey) {
    console.error('Error: --api-key or REPLICATE_API_KEY env var required');
    process.exit(1);
  }

  const output = args.output || path.join(
    path.dirname(args.video || '.'),
    'faceswap_' + Date.now() + '.mp4'
  );

  console.log('Face Swap Pipeline');
  console.log('  Video:', args.video || args.videoUrl);
  console.log('  Faces:', args.faces.map((f) => f.name).join(', '));
  console.log('  Output:', output);
  console.log('');

  const result = await faceswapService.swap({
    videoPath: args.video,
    videoUrl: args.videoUrl,
    faces: args.faces,
    outputPath: output,
    apiKey: args.apiKey,
    onProgress: (data) => {
      if (data.phase === 'upload') {
        console.log('[UPLOAD]', data.status, data.face || data.file || '');
      } else if (data.phase === 'swap') {
        console.log(
          '[SWAP ' + data.pass + '/' + data.totalPasses + ']',
          data.face || '',
          data.status,
          data.elapsed ? '(' + data.elapsed + 's)' : ''
        );
      } else if (data.phase === 'download') {
        console.log('[DOWNLOAD]', data.status);
      }
    },
  });

  console.log('');
  console.log('COMPLETE');
  console.log('  Output:', result.outputPath);
  console.log('  Passes:', result.passes);
  console.log('  Total time:', result.elapsed + 's');
}

main().catch((err) => {
  console.error('FATAL:', err.message);
  process.exit(1);
});
