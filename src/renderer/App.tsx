import { useEffect, useRef, useState } from 'react';
import appLogo from './assets/app_logo.png';
import { StartScreen } from './components/StartScreen';
import { PagesTool } from './components/PagesTool';
import { EditTool, EditHistory } from './components/EditTool';
import { SignTool } from './components/SignTool';
import { ExportTool } from './components/ExportTool';
import { EraseTool } from './components/EraseTool';
import {
    CertificateInfo, DocInfo, EditorData, EngineEvent, EraseBatch, EraseBox, LaunchRequest, PagePreview,
    Progress, SessionState,
} from './types';
import { placementPage, rememberedPlacement } from './components/DigitalSign';
import {
    Files, Type, PenTool, Download, Undo2, Redo2, Plus, X, Loader2, AlertTriangle, Save, Eraser,
} from 'lucide-react';
import clsx from 'clsx';

type Tool = 'pages' | 'edit' | 'erase' | 'sign' | 'export';

/** Ancho al que se pide la página para borrar: da para acercarla al 200 %. */
const ERASE_PREVIEW = 1600;

const EMPTY_SESSION: SessionState = {
    open: false, name: null, path: null, version: 0, total: 0,
    canUndo: false, canRedo: false, busy: null, dirty: false,
};

const TOOLS: { id: Tool; label: string; icon: JSX.Element; accent: string }[] = [
    { id: 'pages', label: 'Páginas', icon: <Files className="w-5 h-5" />, accent: 'bg-amber-50 text-amber-600 ring-amber-100' },
    { id: 'edit', label: 'Editar', icon: <Type className="w-5 h-5" />, accent: 'bg-sky-50 text-sky-600 ring-sky-100' },
    { id: 'erase', label: 'Borrar', icon: <Eraser className="w-5 h-5" />, accent: 'bg-rose-50 text-rose-600 ring-rose-100' },
    { id: 'sign', label: 'Firmar', icon: <PenTool className="w-5 h-5" />, accent: 'bg-indigo-50 text-indigo-600 ring-indigo-100' },
    { id: 'export', label: 'Exportar', icon: <Download className="w-5 h-5" />, accent: 'bg-emerald-50 text-emerald-600 ring-emerald-100' },
];

function App() {
    const [session, setSession] = useState<SessionState>(EMPTY_SESSION);
    const [info, setInfo] = useState<DocInfo | null>(null);
    const [editor, setEditor] = useState<EditorData | null>(null);
    const [preview, setPreview] = useState<PagePreview | null>(null);
    const [tool, setTool] = useState<Tool>('pages');
    const [pageIndex, setPageIndex] = useState(0);
    const [progress, setProgress] = useState<Progress | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [lastOutput, setLastOutput] = useState<string | null>(null);
    // Aparte del anterior: el panel de firma ofrece «ver» lo que ACABA de
    // digitalizar. Con el compartido, guardar el PDF normal dejaba ahí un
    // enlace a un fichero que no es la copia escaneada.
    const [scannedOutput, setScannedOutput] = useState<string | null>(null);
    // Sube cada vez que el motor termina de estampar. La herramienta de firma
    // lo necesita para soltar la firma colocada: a partir de ahí ya forma parte
    // del documento, y si no se soltara se vería dos veces.
    const [stamped, setStamped] = useState(0);
    // Firma con certificado: lo que se sabe del .pfx que se abrió, y el último
    // documento firmado (que es un fichero aparte, no una versión).
    const [certInfo, setCertInfo] = useState<(CertificateInfo & { error?: undefined }) | { error: string } | null>(null);
    const [signedOutput, setSignedOutput] = useState<{ path: string; signer?: string } | null>(null);
    // «Firmar PDF»: el original abierto para firmar, y dónde irá el firmado
    // (`<nombre>_fdo.pdf` a su lado). Mientras lo haya, se firma sin diálogo.
    const [quick, setQuick] = useState<{ source: string; target: string } | null>(null);
    // Lanzada para firmar (`?firmar=1`, ver main.ts): hasta que el documento
    // está abierto se enseña «Firmar PDF», no la pantalla de inicio. Se apaga
    // al abrirse, o si no llega a abrirse nada (cancelado, error).
    const [awaitingSign, setAwaitingSign] = useState(
        () => new URLSearchParams(window.location.search).has('firmar'));
    // Al llegar la lista de páginas, ir a la del sello de la última vez.
    const jumpToSeal = useRef(false);
    // Zonas mandadas a borrar que el motor aún no ha devuelto, en el orden en
    // que se mandaron: la cola del proceso principal las atiende en ese orden,
    // así que cada aviso de «hecho» corresponde a la primera.
    const [pendingErase, setPendingErase] = useState<EraseBatch[]>([]);
    const eraseSeq = useRef(0);
    // Lo que el editor tiene sin aplicar se deshace allí antes que en el
    // documento: Ctrl+Z tras mover un texto devuelve el texto, no la versión.
    const editHistoryRef = useRef<EditHistory | null>(null);
    const [editHistory, setEditHistory] = useState({ canUndo: false, canRedo: false });
    const previewRef = useRef<PagePreview | null>(null);
    previewRef.current = preview;

    const busy = !!progress || !!session.busy;
    const infoPathRef = useRef<string | null>(null);
    infoPathRef.current = info?.path ?? null;
    // La lista de páginas al día SIN esperar a que se pinte: dos avisos del
    // motor seguidos pueden llegar antes del siguiente render, y el segundo
    // necesita las miniaturas que trajo el primero.
    const infoRef = useRef<DocInfo | null>(null);
    const showInfo = (value: DocInfo | null) => {
        infoRef.current = value;
        setInfo(value);
    };

    // ------------------------------------------------------------- plumbing
    useEffect(() => {
        if (!window.api) {
            setError('No se pudo conectar con la aplicación.');
            return;
        }

        window.api.sessionState().then(setSession);
        window.api.onSessionChanged(setSession);

        window.api.onEngineEvent((event: EngineEvent) => {
            switch (event.event) {
                case 'progress':
                    setProgress(event.data);
                    break;

                case 'doc-ready': {
                    let next: DocInfo = event.data;
                    if (next.partial) {
                        // Sólo trae la miniatura de la página que cambió: las
                        // demás se conservan de la versión de la que sale. Si
                        // ya no son esas —no debería pasar—, se piden todas.
                        const prev = infoRef.current;
                        if (prev && prev.path === next.base && prev.pageCount === next.pageCount) {
                            next = {
                                ...next,
                                pages: next.pages.map((p, i) => (p.thumb ? p
                                    : { ...p, thumb: prev.pages[i]?.thumb ?? null })),
                            };
                        } else {
                            window.api.doc({ op: 'info' });
                        }
                    }
                    showInfo(next);
                    setProgress(null);
                    // Estampar no emite 'complete': acaba refrescando el
                    // documento, así que el aviso llega por aquí.
                    if (event.op === 'stamp') setStamped((n) => n + 1);
                    // La página que lo enseña hecho llegó justo antes que esto.
                    if (event.op === 'erase') setPendingErase((list) => list.slice(1));
                    break;
                }

                case 'editor-ready':
                    setEditor(event.data);
                    setProgress(null);
                    break;

                case 'page-preview':
                    setPreview(event.data);
                    // Borrar sigue trabajando después de mandar la página.
                    if (event.op !== 'erase') setProgress(null);
                    break;

                case 'cert-info':
                    setCertInfo(event.data);
                    setProgress(null);
                    break;

                case 'complete':
                    setProgress(null);
                    if (event.op === 'digital-sign') {
                        setSignedOutput({ path: event.data.path, signer: event.data.signer });
                    }
                    if (event.op === 'save-as' || event.op === 'export-images'
                        || event.op === 'export-scanned') {
                        setLastOutput(event.data.path);
                    }
                    if (event.op === 'export-scanned') setScannedOutput(event.data.path);
                    if (Array.isArray(event.data?.warnings) && event.data.warnings.length) {
                        setWarnings(event.data.warnings);
                    }
                    break;

                case 'error':
                    setProgress(null);
                    // Una contraseña mal escrita se dice junto al certificado,
                    // no en un aviso rojo arriba del todo.
                    if (event.op === 'cert-info') {
                        setCertInfo({ error: event.data?.message ?? 'No se pudo leer el certificado.' });
                        break;
                    }
                    setError(event.data?.message ?? 'Error desconocido');
                    // Si el PDF a firmar no se pudo abrir, el error se lee en
                    // la pantalla de inicio, no en una espera que no acaba.
                    setAwaitingSign(false);
                    // Lo que se pintó a la espera no llegó a borrarse.
                    if (event.op === 'erase') setPendingErase([]);
                    break;
            }
        });

        // Lanzada con un PDF («Firmar PDF», soltarlo en el acceso directo,
        // «Abrir con»), o vuelta a lanzar así con la app ya abierta.
        const onLaunch = async (request: LaunchRequest | null) => {
            if (!request?.path) { setAwaitingSign(false); return; }
            if (!(await window.api.confirmDiscard())) { setAwaitingSign(false); return; }
            // Con la app ya abierta en la pantalla de inicio, tampoco se enseña.
            if (request.sign) setAwaitingSign(true);
            const name = (request.path.split(/[\\/]/).pop() ?? 'Documento').replace(/\.[^/.]+$/, '');
            const target = request.sign ? await window.api.signedPathFor(request.path) : null;
            openDocument([request.path], name,
                request.sign && target ? { source: request.path, target } : null);
        };
        window.api.launchRequest().then(onLaunch).catch(() => setAwaitingSign(false));
        window.api.onLaunchRequest(onLaunch);

        return () => window.api.removeListeners();
    }, []);

    // El documento ya está (o ya se ven sus páginas): fuera la espera. Las dos,
    // porque relanzar con otro documento abierto no cambia `session.open`.
    useEffect(() => {
        if (session.open || info) setAwaitingSign(false);
    }, [session.open, info]);

    useEffect(() => {
        if (!info || !jumpToSeal.current) return;
        jumpToSeal.current = false;
        setPageIndex(placementPage(rememberedPlacement(), info.pageCount));
    }, [info]);

    // A new version of the document: refresh the page list if nobody did
    useEffect(() => {
        if (session.path && session.path !== infoPathRef.current && !session.busy) {
            window.api.doc({ op: 'info' });
        }
    }, [session.path, session.busy]);

    // Keep the page selection inside the document
    useEffect(() => {
        if (info && pageIndex >= info.pageCount) {
            setPageIndex(Math.max(0, info.pageCount - 1));
        }
    }, [info, pageIndex]);

    // Each tool asks the engine for what it needs to draw
    useEffect(() => {
        if (!session.open || !session.path) return;
        if (tool === 'edit') {
            setEditor(null);
            window.api.edit({ op: 'scan', pages: [pageIndex], previewWidth: 1200 });
        } else if (tool === 'sign') {
            setPreview(null);
            window.api.doc({ op: 'page-preview', index: pageIndex, width: 1400 });
        } else if (tool === 'erase') {
            // Borrar devuelve él mismo la página ya borrada: si la que hay es
            // de esta página y de esta versión, no se vuelve a pedir. Tampoco
            // se quita la anterior mientras llega la nueva: se sigue viendo la
            // página, no un velo.
            const current = previewRef.current;
            if (current && current.index === pageIndex && current.path === session.path) return;
            window.api.doc({ op: 'page-preview', index: pageIndex, width: ERASE_PREVIEW });
        }
    }, [tool, pageIndex, session.path, session.open]);

    // -------------------------------------------------------------- actions
    const openDocument = (paths: string[], name: string,
        quickSign: { source: string; target: string } | null = null) => {
        setError(null);
        setWarnings([]);
        setLastOutput(null);
        setSignedOutput(null);
        showInfo(null);
        setPageIndex(0);
        setQuick(quickSign);
        jumpToSeal.current = !!quickSign;
        setTool(quickSign ? 'sign' : 'pages');
        window.api.doc({ op: 'load', sources: paths }, name);
    };

    const addFiles = async () => {
        const paths = await window.api.selectFiles();
        if (paths.length) window.api.doc({ op: 'append', sources: paths });
    };

    const erase = (page: number, rects: EraseBox[]) => {
        eraseSeq.current += 1;
        setPendingErase((list) => [...list, { id: eraseSeq.current, page, rects }]);
        window.api.doc({ op: 'erase', page, rects, previewWidth: ERASE_PREVIEW });
    };

    const closeDocument = async () => {
        // Cerrar borra la sesión entera: las firmas estampadas que no se hayan
        // guardado no están en ningún sitio.
        if (!(await window.api.confirmDiscard())) return;
        const state = await window.api.closeSession();
        setSession(state);
        showInfo(null);
        setEditor(null);
        setPreview(null);
        setPendingErase([]);
        setWarnings([]);
        setError(null);
    };

    const localUndo = tool === 'edit' && editHistory.canUndo;
    const localRedo = tool === 'edit' && editHistory.canRedo;

    const step = async (direction: number) => {
        if (direction < 0 && localUndo && editHistoryRef.current) {
            editHistoryRef.current.undo();
            return;
        }
        if (direction > 0 && localRedo && editHistoryRef.current) {
            editHistoryRef.current.redo();
            return;
        }
        const state = direction < 0 ? await window.api.undo() : await window.api.redo();
        setSession(state);
    };

    // Ctrl+Z deshace el último cambio del documento, y Ctrl+Y (o Ctrl+Mayús+Z)
    // lo rehace. Escribiendo dentro de un texto NO: ahí Ctrl+Z tiene que
    // deshacer lo tecleado, y de eso ya se encarga el propio navegador.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!event.ctrlKey && !event.metaKey) return;
            const key = event.key.toLowerCase();
            if (key !== 'z' && key !== 'y') return;

            const focused = document.activeElement as HTMLElement | null;
            if (focused && (focused.isContentEditable
                || focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')) return;

            event.preventDefault();
            if (session.busy) return;
            const forward = key === 'y' || event.shiftKey;
            if (forward ? (localRedo || session.canRedo) : (localUndo || session.canUndo)) {
                step(forward ? 1 : -1);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const save = async () => {
        const target = await window.api.selectSaveFile(`${session.name || 'documento'}.pdf`);
        if (target) window.api.doc({ op: 'save-as', output: target });
    };

    /**
     * Una copia por la que ha pasado el escáner. NO toca el documento de
     * trabajo — a diferencia de «Aspecto escaneado», que lo rasteriza para el
     * resto de la sesión y deja el texto sin poder editar.
     */
    const exportScanned = async () => {
        const target = await window.api.selectSaveFile(
            `${session.name || 'documento'}_escaneado.pdf`);
        if (target) window.api.doc({ op: 'export-scanned', output: target, dpi: 200 });
    };

    const exportImages = async (dpi: number, format: 'jpg' | 'png') => {
        const folder = await window.api.selectFolder();
        if (folder) {
            window.api.doc({
                op: 'export-images', folder, dpi, format,
                name: session.name || 'documento',
            });
        }
    };

    // --------------------------------------------------------------- render
    if (!session.open && awaitingSign) {
        return (
            <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-5 p-8">
                <div className="w-20 h-20 rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100
                                flex items-center justify-center shadow-sm">
                    <PenTool className="w-10 h-10" />
                </div>
                <div className="text-center">
                    <h1 className="text-3xl font-bold text-slate-800 tracking-tight">Firmar PDF</h1>
                    <p className="text-slate-500 mt-1">Con tu certificado digital</p>
                </div>
                <div className="flex items-center gap-2 text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{progress?.message || 'Abriendo el documento…'}</span>
                </div>
            </div>
        );
    }

    if (!session.open) {
        return (
            <div className="min-h-screen bg-slate-50 p-8">
                <header className="text-center mb-10">
                    <img src={appLogo} alt="" className="w-20 h-20 mx-auto mb-4 drop-shadow-2xl" />
                    <h1 className="text-4xl font-bold text-slate-800 tracking-tight">ScannerApp</h1>
                    <p className="text-slate-500 text-lg">
                        Une, edita, firma y exporta tus documentos sin salir de la app
                    </p>
                </header>

                {error && <Banner message={error} onClose={() => setError(null)} />}
                {progress && <ProgressBar progress={progress} />}

                <StartScreen busy={busy} onOpen={openDocument} />
            </div>
        );
    }

    const pages = info?.pages ?? [];
    // Sólo la de la página que se mira: una que llega tarde de otra página no
    // puede colarse en pantalla.
    const pagePreview = preview && preview.index === pageIndex ? preview : null;

    return (
        // Alto de la ventana, no más: así se desplaza sólo el área de trabajo
        // y lo que va «pegado» arriba dentro de ella —la barra del editor— se
        // queda a la vista. Con la ventana entera desplazándose, la barra se
        // iba con la página y para cambiar la letra de un texto de abajo había
        // que subir a buscarla, perdiendo de vista lo que se editaba.
        <div className="h-screen bg-slate-50 flex flex-col">
            {/* document bar */}
            <header className="bg-white border-b border-slate-200 px-5 py-3 flex items-center gap-3 flex-wrap sticky top-0 z-30">
                <img src={appLogo} alt="" className="w-8 h-8" />
                <div className="min-w-0">
                    <p className="font-bold text-slate-800 text-sm truncate max-w-[240px]" title={session.name ?? ''}>
                        {session.name}
                    </p>
                    <p className="text-[11px] text-slate-400">
                        {info ? `${info.pageCount} página${info.pageCount === 1 ? '' : 's'}` : 'cargando...'}
                        {session.total > 1 && ` · cambio ${session.version} de ${session.total}`}
                        {info && !info.hasText && ' · sin texto editable'}
                        {session.dirty && (
                            <span className="text-amber-600 font-semibold"> · sin guardar</span>
                        )}
                    </p>
                </div>

                <div className="flex items-center gap-1 ml-2">
                    <button
                        onClick={() => step(-1)}
                        disabled={!(localUndo || session.canUndo) || busy}
                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent"
                        title="Deshacer (Ctrl+Z)"
                    >
                        <Undo2 className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => step(1)}
                        disabled={!(localRedo || session.canRedo) || busy}
                        className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent"
                        title="Rehacer (Ctrl+Y)"
                    >
                        <Redo2 className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1" />

                <button
                    onClick={addFiles}
                    disabled={busy}
                    className="flex items-center gap-1.5 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-full transition-colors disabled:opacity-40"
                >
                    <Plus className="w-3.5 h-3.5" /> Añadir archivos
                </button>
                <button
                    onClick={save}
                    disabled={busy}
                    className="flex items-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 px-4 py-2 rounded-full transition-colors disabled:opacity-40"
                >
                    <Save className="w-3.5 h-3.5" /> Guardar
                </button>
                <button
                    onClick={closeDocument}
                    disabled={busy}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-40"
                    title="Cerrar documento"
                >
                    <X className="w-4 h-4" />
                </button>
            </header>

            {progress && <ProgressBar progress={progress} />}

            <div className="flex-1 flex min-h-0">
                {/* tool rail */}
                <nav className="w-24 bg-white border-r border-slate-200 py-4 flex flex-col gap-1 px-2 shrink-0">
                    {TOOLS.map(item => (
                        <button
                            key={item.id}
                            onClick={() => setTool(item.id)}
                            className={clsx(
                                "py-3 rounded-xl text-[11px] font-semibold transition-all flex flex-col items-center gap-1.5",
                                tool === item.id
                                    ? `${item.accent} ring-1 shadow-sm`
                                    : "text-slate-400 hover:text-slate-600 hover:bg-slate-50"
                            )}
                        >
                            {item.icon}
                            {item.label}
                        </button>
                    ))}
                </nav>

                <main className="flex-1 p-6 overflow-auto">
                    {error && <Banner message={error} onClose={() => setError(null)} />}

                    {warnings.length > 0 && (
                        <div className="mb-4 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 max-w-3xl">
                            <div className="flex items-center justify-between mb-1">
                                <p className="font-semibold">Avisos al aplicar los cambios</p>
                                <button onClick={() => setWarnings([])} className="text-amber-600 hover:text-amber-800">
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>
                            <ul className="list-disc list-inside space-y-0.5">
                                {warnings.map((w, i) => <li key={i}>{w}</li>)}
                            </ul>
                        </div>
                    )}

                    {!info ? (
                        <div className="h-96 flex flex-col items-center justify-center text-slate-400 gap-3">
                            <Loader2 className="w-10 h-10 animate-spin opacity-40" />
                            <p className="text-sm">Preparando el documento...</p>
                        </div>
                    ) : tool === 'pages' ? (
                        <PagesTool
                            pages={pages}
                            busy={busy}
                            onApply={(plan) => window.api.doc({ op: 'pages', pages: plan })}
                            onAddFiles={addFiles}
                        />
                    ) : tool === 'edit' ? (
                        <EditTool
                            page={editor?.pages?.[0] ?? null}
                            fonts={editor?.fonts ?? []}
                            pageCount={info.pageCount}
                            pageIndex={pageIndex}
                            loading={!editor}
                            busy={busy}
                            onPageChange={setPageIndex}
                            onApply={(ops) => {
                                setWarnings([]);
                                window.api.edit({ op: 'apply', ops });
                            }}
                            onSave={save}
                            onScan={exportScanned}
                            lastOutput={lastOutput}
                            onOpenOutput={(path) => window.api.showInFolder(path)}
                            historyRef={editHistoryRef}
                            onHistoryChange={setEditHistory}
                        />
                    ) : tool === 'erase' ? (
                        <EraseTool
                            pages={pages}
                            pageIndex={pageIndex}
                            preview={pagePreview}
                            stale={!!pagePreview && pagePreview.path !== session.path}
                            pending={pendingErase}
                            busy={busy}
                            lastOutput={lastOutput}
                            onPageChange={setPageIndex}
                            onErase={erase}
                            onScan={exportScanned}
                            onSave={save}
                            onOpenOutput={(path) => window.api.showInFolder(path)}
                        />
                    ) : tool === 'sign' ? (
                        <SignTool
                            pages={pages}
                            pageIndex={pageIndex}
                            preview={pagePreview?.image ?? null}
                            loading={!pagePreview}
                            busy={busy}
                            onPageChange={setPageIndex}
                            stamped={stamped}
                            lastOutput={scannedOutput}
                            onStamp={(stamp) => window.api.doc({ op: 'stamp', stamps: [stamp] })}
                            onDni={(front, back) => window.api.doc({ op: 'dni', front, back })}
                            onScan={exportScanned}
                            onOpenOutput={(path) => window.api.showInFolder(path)}
                            certInfo={certInfo}
                            onCheckCertificate={(cert) => {
                                setCertInfo(null);
                                window.api.doc({ op: 'cert-info', cert });
                            }}
                            onDigitalSign={async (spec) => {
                                // «Firmar PDF» guarda solo junto al original, con
                                // el nombre libre de AHORA (sin pisar nada).
                                const target = quick
                                    ? await window.api.signedPathFor(quick.source)
                                    : await window.api.selectSaveFile(
                                        `${session.name || 'documento'}_firmado.pdf`);
                                if (!target) return;
                                setSignedOutput(null);
                                setError(null);
                                window.api.doc({ op: 'digital-sign', output: target, ...spec });
                            }}
                            signedOutput={signedOutput}
                            quickSaveName={quick ? quick.target.split(/[\\/]/).pop() : null}
                        />
                    ) : (
                        <ExportTool
                            pageCount={info.pageCount}
                            busy={busy}
                            lastOutput={lastOutput}
                            onSave={save}
                            onExportImages={exportImages}
                            onRasterize={(dpi) => window.api.doc({ op: 'rasterize', dpi })}
                        />
                    )}
                </main>
            </div>
        </div>
    );
}

const ProgressBar: React.FC<{ progress: Progress }> = ({ progress }) => (
    <div className="bg-white border-b border-slate-200 px-5 py-2">
        <div className="flex items-center gap-3 max-w-3xl mx-auto">
            <Loader2 className="w-4 h-4 text-blue-500 animate-spin shrink-0" />
            <span className="text-xs text-slate-600 truncate flex-1">{progress.message}</span>
            <div className="w-40 h-1.5 bg-slate-100 rounded-full overflow-hidden shrink-0">
                <div
                    className="h-full bg-blue-500 rounded-full transition-all duration-300"
                    style={{ width: `${progress.percentage}%` }}
                />
            </div>
        </div>
    </div>
);

const Banner: React.FC<{ message: string; onClose: () => void }> = ({ message, onClose }) => (
    <div className="mb-4 max-w-3xl mx-auto flex gap-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl px-4 py-3">
        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
        <p className="text-xs flex-1 whitespace-pre-wrap break-words max-h-40 overflow-auto">{message}</p>
        <button onClick={onClose} className="text-red-400 hover:text-red-600 shrink-0">
            <X className="w-4 h-4" />
        </button>
    </div>
);

export default App;
