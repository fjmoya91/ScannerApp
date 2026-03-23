import { contextBridge, ipcRenderer } from 'electron'

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('ipcRenderer', {
    on(...args: Parameters<typeof ipcRenderer.on>) {
        const [channel, listener] = args
        return ipcRenderer.on(channel, (event, ...args) => listener(event, ...args))
    },
    off(...args: Parameters<typeof ipcRenderer.off>) {
        const [channel, ...omit] = args
        return ipcRenderer.off(channel, ...omit)
    },
    send(...args: Parameters<typeof ipcRenderer.send>) {
        const [channel, ...omit] = args
        return ipcRenderer.send(channel, ...omit)
    },
    invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
        const [channel, ...omit] = args
        return ipcRenderer.invoke(channel, ...omit)
    },

    // Specific API
    selectFolder: () => ipcRenderer.invoke('select-folder'),
    convertFile: (filePath: string, outputDir: string) => ipcRenderer.send('convert-file', { filePath, outputDir }),
    signFile: (filePath: string, signaturePath: string, outputDir: string, dniFront?: string, dniBack?: string, coords?: { x: number, y: number }) =>
        ipcRenderer.send('sign-file', { filePath, signaturePath, outputDir, dniFront, dniBack, coords }),
    previewFile: (filePath: string) => ipcRenderer.send('preview-file', { filePath }),
    onConversionEvent: (callback: (data: any) => void) => {
        ipcRenderer.on('conversion-event', (_, data) => callback(data));
    },
    removeConversionListener: () => {
        ipcRenderer.removeAllListeners('conversion-event');
    }
})
