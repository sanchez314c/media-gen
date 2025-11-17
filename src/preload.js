'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Video generation
  generateVideo: (config) => ipcRenderer.invoke('generate-video', config),
  generatePipeline: (config) => ipcRenderer.invoke('generate-pipeline', config),
  cancelGeneration: () => ipcRenderer.invoke('cancel-generation'),

  // Providers
  getProviders: () => ipcRenderer.invoke('get-providers'),

  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (settings) => ipcRenderer.invoke('update-settings', settings),

  // File dialogs
  selectImage: () => ipcRenderer.invoke('select-image'),
  selectOutputDir: () => ipcRenderer.invoke('select-output-dir'),

  // FFmpeg operations
  extractFrame: (config) => ipcRenderer.invoke('extract-frame', config),
  stitchSegments: (config) => ipcRenderer.invoke('stitch-segments', config),
  probeVideo: (videoPath) => ipcRenderer.invoke('probe-video', videoPath),

  // Project persistence
  saveProject: (project) => ipcRenderer.invoke('save-project', project),
  loadProject: (name) => ipcRenderer.invoke('load-project', name),
  listProjects: () => ipcRenderer.invoke('list-projects'),
  deleteProject: (name) => ipcRenderer.invoke('delete-project', name),

  // System / dependencies
  checkDependencies: () => ipcRenderer.invoke('check-dependencies'),
  openFileLocation: (filePath) => ipcRenderer.invoke('open-file-location', filePath),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // Window controls
  windowMinimize: () => ipcRenderer.invoke('window-minimize'),
  windowMaximize: () => ipcRenderer.invoke('window-maximize'),
  windowClose: () => ipcRenderer.invoke('window-close'),

  // Event listeners (main -> renderer)
  onGenerationProgress: (callback) => {
    ipcRenderer.on('generation-progress', (event, data) => callback(data));
  },

  onSegmentComplete: (callback) => {
    ipcRenderer.on('segment-complete', (event, data) => callback(data));
  },

  onGenerationError: (callback) => {
    ipcRenderer.on('generation-error', (event, data) => callback(data));
  },

  onPipelineComplete: (callback) => {
    ipcRenderer.on('pipeline-complete', (event, data) => callback(data));
  },

  onAppError: (callback) => {
    ipcRenderer.on('app-error', (event, error) => callback(error));
  },
});
