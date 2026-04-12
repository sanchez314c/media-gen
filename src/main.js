'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, Menu } = require('electron');
const path = require('path');
const { exec, execFile } = require('child_process');
const fs = require('fs').promises;
const fsSync = require('fs');
const os = require('os');
const Store = require('electron-store').default || require('electron-store');

const store = new Store();

let mainWindow;
const activeAbortControllers = new Set();

// Configuration
const CONFIG = {
  workDir: path.join(os.homedir(), '.media-gen'),
  projectsDir: path.join(os.homedir(), '.media-gen', 'projects'),
  tempDir: path.join(os.homedir(), '.media-gen', 'temp'),
  defaultOutputDir: store.get('defaultOutputDir', path.join(os.homedir(), 'Desktop')),
  defaultProvider: store.get('defaultProvider', 'veo-3.1'),
};

// Lazy-loaded service references (resolved after app ready)
let providerRegistry = null;
let generationEngine = null;
let ffmpegService = null;
let projectService = null;
let faceswapService = null;

function loadServices() {
  providerRegistry = require('./providers/provider-registry');
  generationEngine = require('./services/generation-engine');
  ffmpegService = require('./services/ffmpeg-service');
  projectService = require('./services/project-service');
  faceswapService = require('./services/faceswap-service');
}

// Ensure directories exist
async function ensureDirectories() {
  await fs.mkdir(CONFIG.workDir, { recursive: true });
  await fs.mkdir(CONFIG.projectsDir, { recursive: true });
  await fs.mkdir(CONFIG.tempDir, { recursive: true });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    frame: false,
    transparent: true,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    backgroundColor: '#00000000',
    hasShadow: false,
    icon: path.join(__dirname, '..', 'resources', 'icons', 'icon.png'),
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    abortAllGenerations();
    mainWindow = null;
  });

  mainWindow.webContents.on('crashed', (event, killed) => {
    if (!killed && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  mainWindow.webContents.on('unresponsive', () => {
    logError(new Error('Main window became unresponsive'));
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }
}

function abortAllGenerations() {
  for (const controller of activeAbortControllers) {
    try {
      controller.abort();
    } catch (e) {
      logError(e);
    }
  }
  activeAbortControllers.clear();
}

function sendToRenderer(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send(channel, data);
    } catch (e) {
      logError(e);
    }
  }
}

// ============================================
// APP LIFECYCLE
// ============================================

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  await ensureDirectories();
  loadServices();
  createWindow();
});

app.on('window-all-closed', () => {
  abortAllGenerations();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  abortAllGenerations();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// ============================================
// ERROR HANDLING
// ============================================

function logError(error) {
  try {
    const errorLog = path.join(CONFIG.workDir, 'error.log');
    const timestamp = new Date().toISOString();
    const errorMessage = '[' + timestamp + '] ' + (error.stack || error.toString()) + '\n';
    fsSync.appendFileSync(errorLog, errorMessage);
  } catch (e) {
    // Logging failed, ignore
  }
}

process.on('uncaughtException', (error) => {
  logError(error);
  sendToRenderer('app-error', error.message);
  if (error.message.includes('FATAL')) {
    app.quit();
  }
});

process.on('unhandledRejection', (reason, promise) => {
  logError(new Error('Unhandled rejection: ' + reason));
  sendToRenderer('app-error', String(reason));
});

// ============================================
// IPC: VIDEO GENERATION
// ============================================

ipcMain.handle('generate-video', async (event, config) => {
  try {
    const {
      prompt,
      providerId,
      aspectRatio,
      duration,
      firstFramePath,
      outputDir,
    } = config;

    const provider = providerRegistry.getProvider(providerId || CONFIG.defaultProvider);
    if (!provider) {
      return { success: false, error: 'Provider not found: ' + (providerId || CONFIG.defaultProvider) };
    }

    if (!provider.isConfigured()) {
      return { success: false, error: 'Provider "' + provider.name + '" is not configured. Set its API key in settings.' };
    }

    const outDir = outputDir || CONFIG.defaultOutputDir;
    await fs.mkdir(outDir, { recursive: true });

    const timestamp = Date.now();
    const safePrompt = prompt.slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
    const outputPath = path.join(outDir, safePrompt + '_' + timestamp + '.mp4');

    activeAbortControllers.add(provider._abortController || provider._createAbortController());

    const result = await provider.generate({
      prompt,
      outputPath,
      aspectRatio: aspectRatio || '16:9',
      duration: duration || 8,
      firstFramePath: firstFramePath || null,
      onProgress: (progressData) => {
        sendToRenderer('generation-progress', {
          segmentIndex: 0,
          ...progressData,
        });
      },
    });

    activeAbortControllers.delete(provider._abortController);

    sendToRenderer('segment-complete', {
      segmentIndex: 0,
      videoPath: result.videoPath,
      thumbnailPath: null,
      duration: result.metadata ? result.metadata.duration : null,
    });

    return { success: true, videoPath: result.videoPath, metadata: result.metadata };
  } catch (error) {
    logError(error);
    sendToRenderer('generation-error', { segmentIndex: 0, error: error.message });
    return { success: false, error: error.message };
  }
});

ipcMain.handle('generate-pipeline', async (event, config) => {
  try {
    const {
      segments,
      baseStylePrompt,
      firstFramePath,
      useLastFrameCarry,
      outputDir,
      projectName,
    } = config;

    const outDir = outputDir || CONFIG.defaultOutputDir;
    await fs.mkdir(outDir, { recursive: true });

    const engine = generationEngine.create({
      providerRegistry,
      ffmpegService,
      tempDir: CONFIG.tempDir,
      outputDir: outDir,
    });

    // Track the engine's internal abort controller
    const engineController = engine.abortController;
    if (engineController) {
      activeAbortControllers.add(engineController);
    }

    // Wire engine events to renderer
    engine.on('progress', (data) => sendToRenderer('generation-progress', data));
    engine.on('segment-complete', (data) => sendToRenderer('segment-complete', data));
    engine.on('error', (data) => sendToRenderer('generation-error', data));

    const result = await engine.run({
      segments,
      baseStylePrompt: baseStylePrompt || '',
      firstFramePath: firstFramePath || null,
      useLastFrameCarry: useLastFrameCarry !== false,
      projectName: projectName || 'untitled',
    });

    if (engineController) {
      activeAbortControllers.delete(engineController);
    }

    sendToRenderer('pipeline-complete', {
      finalVideoPath: result.finalVideoPath,
      segmentPaths: result.segmentPaths,
      totalDuration: result.totalDuration,
    });

    return {
      success: true,
      finalVideoPath: result.finalVideoPath,
      segmentPaths: result.segmentPaths,
    };
  } catch (error) {
    logError(error);
    sendToRenderer('generation-error', { segmentIndex: -1, error: error.message });
    return { success: false, error: error.message };
  }
});

ipcMain.handle('cancel-generation', async () => {
  try {
    // Abort all active generation processes
    abortAllGenerations();

    // Also tell the engine to abort if loaded
    if (generationEngine && typeof generationEngine.abortAll === 'function') {
      generationEngine.abortAll();
    }

    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: FACE SWAP
// ============================================

ipcMain.handle('face-swap', async (event, config) => {
  try {
    const { videoPath, videoUrl, faces, outputPath, outputDir } = config;

    const apiKey = store.get('replicateApiKey', process.env.REPLICATE_API_KEY || '');
    if (!apiKey) {
      return { success: false, error: 'Replicate API key not configured. Set it in settings.' };
    }

    const outDir = outputDir || CONFIG.defaultOutputDir;
    await fs.mkdir(outDir, { recursive: true });

    const finalOutputPath = outputPath || path.join(
      outDir,
      'faceswap_' + Date.now() + '.mp4'
    );

    const result = await faceswapService.swap({
      videoPath: videoPath || null,
      videoUrl: videoUrl || null,
      faces,
      outputPath: finalOutputPath,
      apiKey,
      onProgress: (data) => {
        sendToRenderer('faceswap-progress', data);
      },
    });

    sendToRenderer('faceswap-complete', {
      outputPath: result.outputPath,
      passes: result.passes,
      elapsed: result.elapsed,
    });

    return { success: true, outputPath: result.outputPath, elapsed: result.elapsed };
  } catch (error) {
    logError(error);
    sendToRenderer('faceswap-error', { error: error.message });
    return { success: false, error: error.message };
  }
});

ipcMain.handle('cancel-faceswap', async () => {
  try {
    if (faceswapService) {
      faceswapService.abort();
    }
    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: PROVIDERS
// ============================================

ipcMain.handle('get-providers', async () => {
  try {
    const providerList = providerRegistry.listProviders();
    const geminiKey = store.get('geminiApiKey', process.env.GEMINI_API_KEY || '');
    const xaiKey = store.get('xaiApiKey', process.env.XAI_API_KEY || '');
    const replicateKey = store.get('replicateApiKey', process.env.REPLICATE_API_KEY || '');
    const list = providerList.map((p) => ({
      id: p.id,
      name: p.name,
      capabilities: p.capabilities,
      configured:
        (p.id === 'veo-3.1' && !!geminiKey) ||
        (p.id === 'grok-video' && !!xaiKey) ||
        ((p.id === 'kling-v3' || p.id === 'runway-gen45') && !!replicateKey),
    }));
    return { success: true, providers: list };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message, providers: [] };
  }
});

// ============================================
// IPC: SETTINGS
// ============================================

ipcMain.handle('get-settings', async () => {
  try {
    return {
      success: true,
      settings: {
        geminiApiKey: store.get('geminiApiKey', ''),
        xaiApiKey: store.get('xaiApiKey', ''),
        replicateApiKey: store.get('replicateApiKey', ''),
        defaultProvider: store.get('defaultProvider', 'veo-3.1'),
        defaultAspectRatio: store.get('defaultAspectRatio', '16:9'),
        defaultOutputDir: store.get('defaultOutputDir', path.join(os.homedir(), 'Desktop')),
        promptTemplates: store.get('promptTemplates', []),
      },
    };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('update-settings', async (event, settings) => {
  try {
    const allowedKeys = [
      'geminiApiKey',
      'xaiApiKey',
      'replicateApiKey',
      'defaultProvider',
      'defaultAspectRatio',
      'defaultOutputDir',
      'promptTemplates',
    ];

    for (const key of allowedKeys) {
      if (settings[key] !== undefined) {
        store.set(key, settings[key]);
      }
    }

    // Update runtime config if relevant keys changed
    if (settings.defaultProvider !== undefined) {
      CONFIG.defaultProvider = settings.defaultProvider;
    }
    if (settings.defaultOutputDir !== undefined) {
      CONFIG.defaultOutputDir = settings.defaultOutputDir;
    }

    // Refresh provider credentials if API keys changed
    if (settings.geminiApiKey !== undefined || settings.xaiApiKey !== undefined || settings.replicateApiKey !== undefined) {
      providerRegistry.refreshCredentials({
        geminiApiKey: store.get('geminiApiKey', ''),
        xaiApiKey: store.get('xaiApiKey', ''),
        replicateApiKey: store.get('replicateApiKey', ''),
      });
    }

    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: FILE DIALOGS
// ============================================

ipcMain.handle('select-image', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: 'Select Image',
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
      ],
    });

    if (!result.canceled && result.filePaths.length > 0) {
      return { success: true, path: result.filePaths[0] };
    }

    return { success: false, error: 'No file selected' };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('select-output-dir', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select Output Directory',
      buttonLabel: 'Select',
    });

    if (!result.canceled && result.filePaths.length > 0) {
      return { success: true, path: result.filePaths[0] };
    }

    return { success: false, error: 'No directory selected' };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: FFMPEG OPERATIONS
// ============================================

ipcMain.handle('extract-frame', async (event, config) => {
  try {
    const { videoPath, timestamp } = config;
    const result = await ffmpegService.extractFrame(videoPath, timestamp, CONFIG.tempDir);
    return { success: true, framePath: result.framePath };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('stitch-segments', async (event, config) => {
  try {
    const { segmentPaths, outputPath } = config;
    const result = await ffmpegService.stitchSegments(segmentPaths, outputPath);
    return { success: true, outputPath: result.outputPath };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('probe-video', async (event, videoPath) => {
  try {
    const data = await ffmpegService.probeVideo(videoPath);
    return { success: true, data };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: PROJECT PERSISTENCE
// ============================================

ipcMain.handle('save-project', async (event, project) => {
  try {
    const result = await projectService.save(project, CONFIG.projectsDir);
    return { success: true, path: result.path };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('load-project', async (event, name) => {
  try {
    const project = await projectService.load(name, CONFIG.projectsDir);
    return { success: true, project };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('list-projects', async () => {
  try {
    const projects = await projectService.listProjects();
    return { success: true, projects };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message, projects: [] };
  }
});

ipcMain.handle('delete-project', async (event, name) => {
  try {
    await projectService.remove(name, CONFIG.projectsDir);
    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: SYSTEM / DEPENDENCIES
// ============================================

ipcMain.handle('check-dependencies', async () => {
  try {
    const ffmpegInstalled = await new Promise((resolve) => {
      exec('which ffmpeg', (error) => {
        resolve(!error);
      });
    });

    return { success: true, ffmpeg: ffmpegInstalled };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message, ffmpeg: false };
  }
});

ipcMain.handle('open-file-location', async (event, filePath) => {
  try {
    shell.showItemInFolder(filePath);
    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('open-external', async (event, url) => {
  try {
    await shell.openExternal(url);
    return { success: true };
  } catch (error) {
    logError(error);
    return { success: false, error: error.message };
  }
});

// ============================================
// IPC: WINDOW CONTROLS
// ============================================

ipcMain.handle('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});

ipcMain.handle('window-maximize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.handle('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});
