import { contextBridge, ipcRenderer } from 'electron'

const api = {
    // ---- working document session ----
    sessionState: () => ipcRenderer.invoke('session-state'),
    closeSession: () => ipcRenderer.invoke('session-close'),
    /** true si se puede tirar el trabajo sin guardar (o no había nada que perder) */
    confirmDiscard: () => ipcRenderer.invoke('confirm-discard'),
    undo: () => ipcRenderer.invoke('session-step', { direction: -1 }),
    redo: () => ipcRenderer.invoke('session-step', { direction: 1 }),

    // ---- engine operations ----
    /** Document level: load, append, pages, stamp, dni, rasterize, export, save */
    doc: (spec: any, name?: string) =>
        ipcRenderer.send('doc-op', { command: 'doc', spec, name }),
    /** Page contents: scan the text/image objects, or write them back */
    edit: (spec: any) =>
        ipcRenderer.send('doc-op', { command: 'edit', spec }),

    // ---- dialogs / shell ----
    selectFolder: () => ipcRenderer.invoke('select-folder'),
    selectSaveFile: (defaultName: string) =>
        ipcRenderer.invoke('select-save-file', { defaultName }),
    selectFiles: (options?: { images?: boolean; certificate?: boolean }) =>
        ipcRenderer.invoke('select-files', options ?? {}),
    /** Certificados personales del almacén de Windows con los que se puede firmar */
    listCertificates: () => ipcRenderer.invoke('list-certificates'),
    /** Estilos de firma guardados (logo, texto...), como en Acrobat */
    loadSignatureStyles: () => ipcRenderer.invoke('signature-styles-load'),
    saveSignatureStyles: (data: any) => ipcRenderer.invoke('signature-styles-save', data),
    /** Deja una imagen dibujada en pantalla como fichero, para el motor */
    saveTempImage: (dataUrl: string, name?: string) =>
        ipcRenderer.invoke('save-temp-image', { dataUrl, name }),
    // ---- firmar desde el móvil ----
    phoneSignStart: () => ipcRenderer.invoke('phone-sign-start'),
    phoneSignStop: () => ipcRenderer.invoke('phone-sign-stop'),
    onPhoneSignature: (callback: (data: { dataUrl: string }) => void) => {
        ipcRenderer.on('phone-signature', (_e, data) => callback(data))
    },
    offPhoneSignature: () => ipcRenderer.removeAllListeners('phone-signature'),

    // ---- «Firmar PDF» ----
    /** El PDF con el que se lanzó la app (`--firmar`, «Abrir con»), una sola vez. */
    launchRequest: () => ipcRenderer.invoke('launch-request'),
    /** El mismo aviso, cuando se vuelve a lanzar con la app ya abierta. */
    onLaunchRequest: (callback: (data: any) => void) => {
        ipcRenderer.on('launch-request', (_e, data) => callback(data))
    },
    /** Dónde guardar el firmado: `<nombre>_fdo.pdf` junto al original, sin pisar. */
    signedPathFor: (source: string) => ipcRenderer.invoke('signed-path', { source }),

    openPath: (targetPath: string) => ipcRenderer.invoke('open-path', { targetPath }),
    showInFolder: (targetPath: string) => ipcRenderer.invoke('show-in-folder', { targetPath }),

    // ---- events ----
    onEngineEvent: (callback: (data: any) => void) => {
        ipcRenderer.on('engine-event', (_e, data) => callback(data))
    },
    onSessionChanged: (callback: (data: any) => void) => {
        ipcRenderer.on('session-changed', (_e, data) => callback(data))
    },
    removeListeners: () => {
        ipcRenderer.removeAllListeners('engine-event')
        ipcRenderer.removeAllListeners('session-changed')
        ipcRenderer.removeAllListeners('launch-request')
    },
}

contextBridge.exposeInMainWorld('api', api)
