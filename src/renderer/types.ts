/// <reference types="vite/client" />

export type FileStatus = 'pending' | 'processing' | 'completed' | 'error';

export interface FileItem {
    id: string;
    path: string;
    name: string;
    status: FileStatus;
    progress: number;
    message?: string;
    outputPath?: string;
}

export interface ElectronAPI {
    selectFolder: () => Promise<string | null>;
    convertFile: (filePath: string, outputDir: string) => void;
    signFile: (filePath: string, signaturePath: string, outputDir: string, dniFront?: string | null, dniBack?: string | null, coords?: { x: number, y: number }) => void;
    previewFile: (filePath: string) => void;
    onConversionEvent: (callback: (data: any) => void) => void;
    removeConversionListener: () => void;
}

declare global {
    interface Window {
        ipcRenderer: ElectronAPI
    }
}
