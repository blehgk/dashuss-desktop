const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dashussDesktop', {
    getState: () => ipcRenderer.invoke('desktop:state'),
    start: service => ipcRenderer.invoke('desktop:service', 'start', service),
    stop: service => ipcRenderer.invoke('desktop:service', 'stop', service),
    relink: () => ipcRenderer.invoke('desktop:relink'),
    openTv: () => ipcRenderer.invoke('desktop:tv'),
    onState: callback => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('desktop:state-update', listener);
        return () => ipcRenderer.removeListener('desktop:state-update', listener);
    },
});
