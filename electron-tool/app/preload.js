'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('builderApi', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-always-on-top'),
  isAlwaysOnTop: () => ipcRenderer.invoke('window:is-always-on-top'),
  drag: (point) => ipcRenderer.send('window:drag', point),
  pickDirectory: () => ipcRenderer.invoke('dialog:directory'),
  pickIcon: () => ipcRenderer.invoke('dialog:icon'),
  pickOutput: (defaultPath) => ipcRenderer.invoke('dialog:output', defaultPath),
  checkIndex: (dir) => ipcRenderer.invoke('fs:check-index', dir),
  checkMain: (dir) => ipcRenderer.invoke('fs:check-main', dir),
  toolIconData: () => ipcRenderer.invoke('app:tool-icon'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', text),
  detectIcon: (dir) => ipcRenderer.invoke('icon:detect', dir),
  fileSize: (file) => ipcRenderer.invoke('fs:size', file),
  readImage: (file) => ipcRenderer.invoke('fs:read-image', file),
  loadConfig: (dir) => ipcRenderer.invoke('config:load', dir),
  build: (data) => ipcRenderer.invoke('build', data),
  testRun: (data) => ipcRenderer.invoke('test:run', data),
  onBuildLog: (callback) => {
    ipcRenderer.on('build:log', (_event, message) => callback(message));
  },
});
