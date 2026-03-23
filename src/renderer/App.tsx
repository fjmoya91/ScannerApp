import { useState, useEffect, useRef } from 'react';
import { DropZone } from './components/DropZone';
import { FileRow } from './components/FileRow';
import { FileItem } from './types';
import { FolderOpen, Play, Check, PenTool, LayoutTemplate, Trash, Loader2 } from 'lucide-react';
import { PdfPreview } from './components/PdfPreview';
import clsx from 'clsx';

function App() {
    // Mode: 'scanner' | 'signer'
    const [mode, setMode] = useState<'scanner' | 'signer'>('scanner');

    // Common State
    const [files, setFiles] = useState<FileItem[]>([]);
    const [outputDir, setOutputDir] = useState<string | null>(null);
    const [isConverting, setIsConverting] = useState(false);

    // Signer State
    const [signatureFile, setSignatureFile] = useState<File | null>(null);
    const signatureInputRef = useRef<HTMLInputElement>(null);

    // DNI State
    const [dniFront, setDniFront] = useState<File | null>(null);
    const [dniBack, setDniBack] = useState<File | null>(null);
    const dniFrontInputRef = useRef<HTMLInputElement>(null);
    const dniBackInputRef = useRef<HTMLInputElement>(null);

    // Preview & Positioning State
    const [previews, setPreviews] = useState<string[]>([]);
    const [isPreviewLoading, setIsPreviewLoading] = useState(false);
    const [signaturePosition, setSignaturePosition] = useState<{ pageIndex: number, x: number, y: number } | null>(null);

    useEffect(() => {
        // Listen for events from Main/Python
        if (!window.ipcRenderer) {
            console.error("IPC Renderer not found!");
            return;
        }

        window.ipcRenderer.onConversionEvent((data) => {
            if (data.event === 'preview-ready') {
                setPreviews(data.data.previews);
                setIsPreviewLoading(false);
                return;
            }

            setFiles(prev => prev.map(f => {
                if (f.path === data.filePath) {
                    // Map event to state
                    if (data.event === 'progress') {
                        return {
                            ...f,
                            status: 'processing',
                            progress: data.data.percentage,
                            message: data.data.message
                        };
                    }
                    if (data.event === 'complete') {
                        return {
                            ...f,
                            status: 'completed',
                            progress: 100,
                            message: 'Listo',
                            outputPath: data.data.path
                        };
                    }
                    if (data.event === 'error') {
                        return {
                            ...f,
                            status: 'error',
                            message: data.data.message
                        };
                    }
                }
                return f;
            }));
        });

        return () => {
            window.ipcRenderer.removeConversionListener();
        };
    }, []);

    const handleFilesDropped = (droppedFiles: File[]) => {
        const docs = mode === 'signer'
            ? droppedFiles.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.name.toLowerCase().endsWith('.docx'))
            : droppedFiles;

        const newItems: FileItem[] = docs.map(f => ({
            id: Math.random().toString(36).substring(7),
            path: (f as any).path,
            name: f.name,
            status: 'pending',
            progress: 0
        }));

        if (mode === 'signer' && newItems.length > 0) {
            // Only handle one preview for simplicity in signer mode
            setFiles([newItems[0]]);
            setPreviews([]);
            setIsPreviewLoading(true);
            setSignaturePosition(null);
            if (window.ipcRenderer) {
                window.ipcRenderer.previewFile(newItems[0].path);
            }
        } else {
            setFiles(prev => [...prev, ...newItems]);
        }
    };

    const removeFile = (id: string) => {
        setFiles(prev => prev.filter(f => f.id !== id));
    };

    const resetAll = () => {
        setFiles([]);
        setOutputDir(null);
        setIsConverting(false);
        setSignatureFile(null);
        setDniFront(null);
        setDniBack(null);
        setPreviews([]);
        setSignaturePosition(null);
    };

    const startConversion = async () => {
        if (files.length === 0) return;
        if (mode === 'signer' && !signatureFile) return;

        if (!outputDir) {
            const folder = await window.ipcRenderer.selectFolder();
            if (!folder) return;
            setOutputDir(folder);
            setIsConverting(true);
            processFiles(folder);
        } else {
            setIsConverting(true);
            processFiles(outputDir);
        }
    };

    const processFiles = (folder: string) => {
        files.forEach(f => {
            if (f.status === 'pending') {
                if (mode === 'signer' && signatureFile) {
                    // Start signature process
                    window.ipcRenderer.signFile(
                        f.path,
                        (signatureFile as any).path,
                        folder,
                        dniFront ? (dniFront as any).path : null,
                        dniBack ? (dniBack as any).path : null,
                        signaturePosition ? { x: signaturePosition.x, y: signaturePosition.y } : undefined
                    );
                } else {
                    window.ipcRenderer.convertFile(f.path, folder);
                }
            }
        });
    };

    const pendingCount = files.filter(f => f.status === 'pending').length;
    const canConvert = pendingCount > 0 && (mode === 'scanner' || (mode === 'signer' && !!signatureFile));

    const handleSignatureSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            setSignatureFile(e.target.files[0]);
        }
    };

    // Drag state
    const [dragTarget, setDragTarget] = useState<string | null>(null);

    const handleDragOver = (e: React.DragEvent, target: string) => {
        e.preventDefault();
        setDragTarget(target);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        setDragTarget(null);
    };

    const handleDrop = (e: React.DragEvent, target: string) => {
        e.preventDefault();
        setDragTarget(null);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            const file = e.dataTransfer.files[0];
            if (target === 'signature') setSignatureFile(file);
            if (target === 'dni-front') setDniFront(file);
            if (target === 'dni-back') setDniBack(file);
        }
    };

    return (
        <div className="min-h-screen p-8 bg-slate-50 font-sans selection:bg-blue-100 transition-colors duration-500">
            <div className="max-w-3xl mx-auto">
                <header className="mb-10 text-center">
                    <div className={clsx(
                        "inline-block p-3 rounded-2xl shadow-lg mb-4 transition-colors duration-500",
                        mode === 'scanner' ? "bg-blue-600 shadow-blue-200" : "bg-indigo-600 shadow-indigo-200"
                    )}>
                        <FolderOpen className="w-8 h-8 text-white" />
                    </div>
                    <h1 className="text-4xl font-bold text-slate-800 mb-2 tracking-tight">Scanner App</h1>
                    <p className="text-slate-500 text-lg">Tu digitalizador de documentos seguro y offline</p>
                </header>

                {/* Tabs */}
                <div className="flex justify-center mb-8 bg-white p-1 rounded-2xl shadow-sm inline-flex mx-auto w-full max-w-sm ring-1 ring-slate-100">
                    <button
                        onClick={() => { setMode('scanner'); resetAll(); }}
                        className={clsx(
                            "flex-1 py-2 rounded-xl text-sm font-semibold transition-all duration-300 flex items-center justify-center gap-2",
                            mode === 'scanner'
                                ? "bg-blue-50 text-blue-600 shadow-sm ring-1 ring-blue-100"
                                : "text-slate-400 hover:text-slate-600 hover:bg-slate-50"
                        )}
                    >
                        <LayoutTemplate className="w-4 h-4" />
                        Escáner Normal
                    </button>
                    <button
                        onClick={() => { setMode('signer'); resetAll(); }}
                        className={clsx(
                            "flex-1 py-2 rounded-xl text-sm font-semibold transition-all duration-300 flex items-center justify-center gap-2",
                            mode === 'signer'
                                ? "bg-indigo-50 text-indigo-600 shadow-sm ring-1 ring-indigo-100"
                                : "text-slate-400 hover:text-slate-600 hover:bg-slate-50"
                        )}
                    >
                        <PenTool className="w-4 h-4" />
                        Generar Anexo
                    </button>
                </div>

                <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/50 p-8 mb-8 ring-1 ring-slate-100 transition-all duration-300">
                    <div className="mb-6">
                        <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4">
                            {mode === 'signer' ? '1. Documento para firmar' : 'Documentos'}
                        </h2>
                        <DropZone onFilesDropped={handleFilesDropped} />
                    </div>

                    {mode === 'signer' && isPreviewLoading && (
                        <div className="mb-6 h-[400px] border-2 border-dashed border-slate-200 rounded-3xl flex flex-col items-center justify-center gap-4 text-slate-400 bg-slate-50/50">
                            <Loader2 className="w-10 h-10 animate-spin opacity-20" />
                            <p className="text-sm font-medium">Generando vista previa...</p>
                        </div>
                    )}

                    {mode === 'signer' && previews.length > 0 && (
                        <div className="mb-6 animate-in zoom-in-95 duration-500">
                            <PdfPreview
                                previews={previews}
                                currentPosition={signaturePosition}
                                onPositionSelected={(pageIndex, coords) => setSignaturePosition({ pageIndex, ...coords })}
                            />
                        </div>
                    )}

                    {mode === 'signer' && (
                        <>
                            <div className="mb-6 animate-in fade-in slide-in-from-bottom-4">
                                <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4">
                                    2. Firma del Cedente (PNG)
                                </h2>
                                <div
                                    onClick={() => signatureInputRef.current?.click()}
                                    onDragOver={(e) => handleDragOver(e, 'signature')}
                                    onDragLeave={handleDragLeave}
                                    onDrop={(e) => handleDrop(e, 'signature')}
                                    className={clsx(
                                        "border-2 border-dashed rounded-2xl h-32 flex items-center justify-center cursor-pointer transition-all",
                                        dragTarget === 'signature'
                                            ? "border-indigo-500 bg-indigo-50 scale-[1.02]"
                                            : (signatureFile
                                                ? "border-emerald-400 bg-emerald-50"
                                                : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50")
                                    )}
                                >
                                    <input
                                        type="file"
                                        accept=".png,.jpg,.jpeg"
                                        className="hidden"
                                        ref={signatureInputRef}
                                        onChange={handleSignatureSelect}
                                    />
                                    {signatureFile ? (
                                        <div className="text-center">
                                            <Check className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                                            <p className="text-emerald-700 font-medium">{signatureFile.name}</p>
                                        </div>
                                    ) : (
                                        <div className="text-center text-slate-400">
                                            <PenTool className="w-8 h-8 mx-auto mb-2 opacity-50" />
                                            <p>{dragTarget === 'signature' ? "Suelta aquí" : "Clic o arrastra para cargar firma"}</p>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="mb-6 animate-in fade-in slide-in-from-bottom-5">
                                <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4">
                                    3. DNI del Cedente (Fotos)
                                </h2>
                                <div className="grid grid-cols-2 gap-4">
                                    {/* Front DNI */}
                                    <div
                                        onClick={() => dniFrontInputRef.current?.click()}
                                        onDragOver={(e) => handleDragOver(e, 'dni-front')}
                                        onDragLeave={handleDragLeave}
                                        onDrop={(e) => handleDrop(e, 'dni-front')}
                                        className={clsx(
                                            "border-2 border-dashed rounded-2xl h-32 flex flex-col items-center justify-center cursor-pointer transition-all",
                                            dragTarget === 'dni-front'
                                                ? "border-indigo-500 bg-indigo-50 scale-[1.02]"
                                                : (dniFront
                                                    ? "border-emerald-400 bg-emerald-50"
                                                    : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50")
                                        )}
                                    >
                                        <input
                                            type="file"
                                            accept=".png,.jpg,.jpeg"
                                            className="hidden"
                                            ref={dniFrontInputRef}
                                            onChange={(e) => e.target.files && setDniFront(e.target.files[0])}
                                        />
                                        {dniFront ? (
                                            <div className="text-center p-2">
                                                <Check className="w-6 h-6 text-emerald-500 mx-auto mb-1" />
                                                <p className="text-emerald-700 font-medium text-xs truncate max-w-[120px]">{dniFront.name}</p>
                                            </div>
                                        ) : (
                                            <div className="text-center text-slate-400">
                                                <p className="font-bold text-xs mb-1">ANVERSO</p>
                                                <p className="text-xs">{dragTarget === 'dni-front' ? "Suelta aquí" : "Clic o arrastra"}</p>
                                            </div>
                                        )}
                                    </div>

                                    {/* Back DNI */}
                                    <div
                                        onClick={() => dniBackInputRef.current?.click()}
                                        onDragOver={(e) => handleDragOver(e, 'dni-back')}
                                        onDragLeave={handleDragLeave}
                                        onDrop={(e) => handleDrop(e, 'dni-back')}
                                        className={clsx(
                                            "border-2 border-dashed rounded-2xl h-32 flex flex-col items-center justify-center cursor-pointer transition-all",
                                            dragTarget === 'dni-back'
                                                ? "border-indigo-500 bg-indigo-50 scale-[1.02]"
                                                : (dniBack
                                                    ? "border-emerald-400 bg-emerald-50"
                                                    : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50")
                                        )}
                                    >
                                        <input
                                            type="file"
                                            accept=".png,.jpg,.jpeg"
                                            className="hidden"
                                            ref={dniBackInputRef}
                                            onChange={(e) => e.target.files && setDniBack(e.target.files[0])}
                                        />
                                        {dniBack ? (
                                            <div className="text-center p-2">
                                                <Check className="w-6 h-6 text-emerald-500 mx-auto mb-1" />
                                                <p className="text-emerald-700 font-medium text-xs truncate max-w-[120px]">{dniBack.name}</p>
                                            </div>
                                        ) : (
                                            <div className="text-center text-slate-400">
                                                <p className="font-bold text-xs mb-1">REVERSO</p>
                                                <p className="text-xs">{dragTarget === 'dni-back' ? "Suelta aquí" : "Clic o arrastra"}</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <p className="text-xs text-slate-400 mt-2 text-center">
                                    Se recortará y añadirá automáticamente al Anexo de Cesión.
                                </p>
                            </div>
                        </>
                    )}
                </div>

                {
                    files.length > 0 && (
                        <div className="mb-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <div className="flex items-center justify-between mb-4 px-2">
                                <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest">
                                    {mode === 'signer' ? 'Documento a Firmar' : `Cola (${files.length})`}
                                </h2>
                                <button onClick={resetAll} className="text-xs font-semibold text-red-400 hover:text-red-600 hover:underline">
                                    Limpiar Todo
                                </button>
                            </div>

                            <div className="space-y-3">
                                {files.map((file) => (
                                    <FileRow key={file.id} item={file} onRemove={removeFile} />
                                ))}
                            </div>

                            <div className="flex justify-center pt-8 gap-4">
                                <button
                                    onClick={startConversion}
                                    disabled={!canConvert}
                                    className={clsx(
                                        "flex items-center space-x-3 px-10 py-4 rounded-2xl font-bold text-lg transition-all shadow-xl",
                                        canConvert
                                            ? (mode === 'signer' ? "bg-indigo-600 hover:bg-indigo-500 shadow-indigo-300/50" : "bg-blue-600 hover:bg-blue-500 shadow-blue-300/50") + " text-white hover:scale-105 active:scale-95"
                                            : "bg-slate-100 text-slate-400 cursor-not-allowed shadow-none"
                                    )}
                                >
                                    <Play className={clsx("w-6 h-6", canConvert && "fill-current")} />
                                    <span>{mode === 'signer' ? "Firmar y Generar" : "Iniciar Conversión"}</span>
                                </button>
                            </div>

                            {outputDir && (
                                <div className="mt-8 text-center">
                                    <span className="inline-flex items-center text-xs text-emerald-600 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-100">
                                        <Check className="w-3 h-3 mr-1" />
                                        Guardando en: {outputDir}
                                    </span>
                                </div>
                            )}
                        </div>
                    )
                }
            </div >
        </div >
    );
}

export default App;
