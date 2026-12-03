import React, { useEffect, useRef, useState } from 'react';
import {
    PenTool, Check, Loader2, CreditCard, Upload,
    Pencil, AlertTriangle, Plus, ScanLine, FolderOpen, X, Smartphone, ShieldCheck,
} from 'lucide-react';
import clsx from 'clsx';
import { Box, CertificateChoice, CertificateInfo, DocPage, SignatureStyle } from '../types';
import {
    CertBoxLayer, DigitalSignPanel, DigitalOptions, DEFAULT_DIGITAL, rememberedDigital,
    rememberedPlacement, rememberPlacement, placementPage,
} from './DigitalSign';
import { SignaturePad } from './SignaturePad';
import { PageNav } from './PageNav';
import { PhoneSignModal } from './PhoneSignModal';
import { SignaturePlacement, Placement } from './SignaturePlacement';
import { ExtractedInk, INSTRUMENTS, DEFAULT_INSTRUMENT } from '../lib/ink';

interface SignToolProps {
    pages: DocPage[];
    pageIndex: number;
    preview: string | null;
    loading: boolean;
    busy: boolean;
    onPageChange: (index: number) => void;
    /** Sube cada vez que el motor termina de estampar. */
    stamped: number;
    lastOutput: string | null;
    onStamp: (stamp: { page: number; image: string; x: number; y: number; width: number; rotation: number; ink: boolean }) => void;
    onDni: (front: string | null, back: string | null) => void;
    onScan: () => void;
    onOpenOutput: (path: string) => void;
    /** Firma con certificado: lo que el motor dijo del último .pfx abierto. */
    certInfo: (CertificateInfo & { error?: undefined }) | { error: string } | null;
    onCheckCertificate: (cert: CertificateChoice) => void;
    onDigitalSign: (spec: {
        cert: CertificateChoice; page: number; rect: number[] | null;
        reason: string; location: string;
        appearance: {
            graphic: 'none' | 'name' | 'image';
            image: string | null;
            text: SignatureStyle['text'];
        };
        lock: boolean; timestamp: boolean;
    }) => void;
    /** El último documento firmado con certificado. */
    signedOutput: { path: string; signer?: string } | null;
    /**
     * «Firmar PDF»: se abre ya en «Certificado digital», con el recuadro donde
     * se puso la última vez, y se guarda solo con este nombre.
     */
    quickSaveName?: string | null;
}

export const SignTool: React.FC<SignToolProps> = ({
    pages, pageIndex, preview, loading, busy, onPageChange, stamped, lastOutput,
    onStamp, onDni, onScan, onOpenOutput,
    certInfo, onCheckCertificate, onDigitalSign, signedOutput, quickSaveName,
}) => {
    // A mano (estampar un trazo) o con certificado (sellar el PDF, como
    // «Firmar con certificado» de Acrobat). La firma manuscrita cargada sirve
    // para las dos: con certificado puede ir dentro del sello.
    const [mode, setMode] = useState<'hand' | 'cert'>(() => (quickSaveName ? 'cert' : 'hand'));
    const [digital, setDigital] = useState<DigitalOptions>(() => {
        const { reason, location, lock, timestamp } = rememberedDigital();
        return {
            ...DEFAULT_DIGITAL,
            reason: reason ?? '', location: location ?? '',
            lock: lock ?? false, timestamp: timestamp ?? false,
        };
    });
    const [certBox, setCertBox] = useState<Box | null>(
        () => (quickSaveName ? rememberedPlacement()?.box ?? null : null));
    const [signature, setSignature] = useState<string | null>(null);
    const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
    const [drawn, setDrawn] = useState<ExtractedInk | null>(null);
    const [drawing, setDrawing] = useState(false);
    const [signError, setSignError] = useState<string | null>(null);
    const [placement, setPlacement] = useState<Placement | null>(null);
    const [ink, setInk] = useState(true);
    const [aspect, setAspect] = useState(3);
    const [imageBroken, setImageBroken] = useState(false);
    const [dniFront, setDniFront] = useState<string | null>(null);
    const [dniBack, setDniBack] = useState<string | null>(null);
    const [dropping, setDropping] = useState(false);
    const [conMovil, setConMovil] = useState(false);
    const [donePage, setDonePage] = useState<number | null>(null);
    const canvasRef = useRef<HTMLDivElement>(null);

    const page = pages[pageIndex];

    /**
     * Estampada: la firma ya forma parte del documento, así que se suelta la
     * colocada — si no, se vería dos veces, la de la página y la de encima.
     *
     * La imagen SÍ se conserva: lo normal es repetir la misma firma en varias
     * páginas, y volver a cargarla para eso sería absurdo. Para el segundo
     * firmante está «Añadir otra firma», que sí la suelta.
     */
    /**
     * La página que se estampó, anotada AL PULSAR y no al llegar el aviso: el
     * motor tarda, y si mientras tanto se cambia de página, el acuse nombraba
     * la que estuvieras mirando en vez de la que lleva la firma.
     */
    const enVueloRef = useRef<number | null>(null);

    useEffect(() => {
        if (!stamped) return;
        if (enVueloRef.current !== null) setDonePage(enVueloRef.current);
        enVueloRef.current = null;
        setPlacement(null);
        // Sólo al llegar el aviso del motor.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stamped]);

    const otraFirma = () => {
        setSignature(null);
        setSignatureUrl(null);
        setDrawn(null);
        setPlacement(null);
        setDonePage(null);
        setSignError(null);
        setImageBroken(false);
    };

    const pickSignature = async () => {
        const [path] = await window.api.selectFiles({ images: true });
        if (!path) return;
        setSignError(null);
        setSignature(path);
        setDrawn(null);
        setImageBroken(false);
        const url = `file:///${path.replace(/\\/g, '/')}`;
        setSignatureUrl(url);
        medirAspecto(url);
    };

    /**
     * El aspecto decide el ALTO con el que se estampa. Se reinicia antes de
     * medir: si la imagen nueva tardara o no cargara, se colocaría con el de la
     * anterior y lo estampado no sería lo que se vio en pantalla.
     */
    const medirAspecto = (url: string) => {
        setAspect(3);
        const img = new Image();
        img.onload = () => img.naturalHeight && setAspect(img.naturalWidth / img.naturalHeight);
        img.onerror = () => setSignError('No se pudo leer esa imagen de firma.');
        img.src = url;
    };

    /**
     * Una imagen soltada en el panel.
     *
     * Va por el data URL y no por `File.path` —que es lo que usa la pantalla de
     * inicio— por dos motivos: `path` sólo existe dentro de Electron (en el
     * navegador, donde se prueba esto, no hay), y las versiones nuevas de
     * Electron lo han retirado. El fichero se deja en el temporal por el mismo
     * camino que la firma dibujada.
     */
    const dropSignature = async (file: File) => {
        if (!file.type.startsWith('image/')) {
            setSignError('Eso no es una imagen. Suelta un PNG o un JPG con tu firma.');
            return;
        }
        setSignError(null);
        try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
                reader.readAsDataURL(file);
            });
            // Igual que con la dibujada: el fichero temporal es la vía barata,
            // pero el motor acepta la imagen incrustada si no se puede escribir.
            setSignature(dataUrl);
            try {
                const path = await window.api.saveTempImage?.(dataUrl, 'firma');
                if (path) setSignature(path);
            } catch { /* se estampa desde el data URL */ }
            setSignatureUrl(dataUrl);
            setDrawn(null);
            setImageBroken(false);
            medirAspecto(dataUrl);
        } catch (err: any) {
            setSignError(err?.message ?? 'No se pudo usar esa imagen.');
        }
    };

    /**
     * La firma dibujada ya sale en azul y con su transparencia, así que el
     * motor la estampa tal cual (`ink: false`): recolorearla aplanaría a un
     * azul plano la densidad del trazo, que es justo lo que la hace creíble.
     *
     * Se muestra desde el propio data URL — nada de `file:///`, que en algunos
     * entornos no carga — pero el motor necesita un fichero, así que se deja
     * una copia en el temporal de la sesión.
     */
    const useDrawn = async (result: ExtractedInk) => {
        setDrawing(false);
        setSignError(null);
        setDrawn(result);
        setImageBroken(false);
        setSignatureUrl(result.dataUrl);
        setAspect(result.width / Math.max(1, result.height));
        // La firma que se acaba de dibujar NO se pierde porque falle el disco:
        // el motor también la acepta incrustada. El fichero es sólo la vía
        // barata, no un requisito.
        setSignature(result.dataUrl);
        try {
            const path = await window.api.saveTempImage?.(result.dataUrl, 'firma');
            if (path) setSignature(path);
        } catch {
            /* se estampa desde el data URL */
        }
    };

    /**
     * La firma llegada del teléfono entra por el MISMO sitio que la dibujada
     * aquí: para todo lo que viene después —colocar, girar, estampar— da igual
     * de dónde salió el trazo.
     */
    useEffect(() => {
        window.api.onPhoneSignature(({ dataUrl, instrumento }) => {
            setConMovil(false);
            const img = new Image();
            img.onload = () => useDrawn({
                dataUrl,
                width: img.naturalWidth,
                height: img.naturalHeight,
                // Con qué firmó en el teléfono, para que el panel lo diga igual.
                instrument: INSTRUMENTS.find((i) => i.key === instrumento) ?? DEFAULT_INSTRUMENT,
            });
            img.onerror = () => setSignError('La firma del móvil llegó dañada. Vuelve a intentarlo.');
            img.src = dataUrl;
        });
        return () => window.api.offPhoneSignature();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const pickCard = async (side: 'front' | 'back') => {
        const [path] = await window.api.selectFiles({ images: true });
        if (!path) return;
        side === 'front' ? setDniFront(path) : setDniBack(path);
    };

    /** Clic en la página: coloca la firma ahí, conservando tamaño e inclinación. */
    const place = (e: React.MouseEvent) => {
        if (!signatureUrl || !canvasRef.current) return;
        const bounds = canvasRef.current.getBoundingClientRect();
        const x = (e.clientX - bounds.left) / bounds.width;
        const y = (e.clientY - bounds.top) / bounds.height;
        setDonePage(null);
        setPlacement((current) => ({ width: 0.28, rotation: 0, ...current, x, y }));
    };

    const apply = () => {
        if (!signature || !placement || !page) return;
        enVueloRef.current = pageIndex;
        onStamp({
            page: page.index, image: signature,
            x: placement.x, y: placement.y,
            width: placement.width, rotation: placement.rotation,
            ink: drawn ? false : ink,
        });
    };

    const name = (path: string | null) => path ? path.split(/[\\/]/).pop() : null;

    /**
     * «Firmar PDF» con sello recordado: se firma SOLO, una vez, en cuanto están
     * el certificado de la última vez, su estilo y la página del sello. Sin
     * recuadro recordado (la primera vez) no: se coloca y se pulsa «Firmar», y
     * desde entonces los siguientes ya van solos.
     */
    const [panelLoaded, setPanelLoaded] = useState(false);
    const autoSigned = useRef(false);
    const autoPlacement = useRef(quickSaveName ? rememberedPlacement() : null);
    useEffect(() => {
        const placed = autoPlacement.current;
        if (!placed || autoSigned.current || !panelLoaded || busy || loading) return;
        if (mode !== 'cert' || !digital.cert || !certBox || !page) return;
        if (page.index !== placementPage(placed, pages.length)) return;
        autoSigned.current = true;
        signDigitally();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [panelLoaded, busy, loading, mode, digital.cert, certBox, page, pages.length]);

    const signDigitally = () => {
        if (!digital.cert || !page) return;
        if (!digital.invisible && !certBox) return;
        if (certBox && !digital.invisible) {
            rememberPlacement({
                box: certBox, page: page.index,
                last: pages.length > 1 && page.index === pages.length - 1,
            });
        }
        const { style } = digital;
        onDigitalSign({
            cert: digital.cert,
            page: page.index,
            rect: digital.invisible || !certBox
                ? null : [certBox.x0, certBox.y0, certBox.x1, certBox.y1],
            reason: digital.reason.trim(),
            location: digital.location.trim(),
            // El estilo, ya resuelto: «mi firma manuscrita» es la de «A mano»
            // si la hay, y si no, el nombre.
            appearance: {
                graphic: style.graphic === 'hand' ? (signature ? 'image' : 'name')
                    : style.graphic === 'image' && !style.image ? 'name' : style.graphic,
                image: style.graphic === 'hand' ? signature
                    : style.graphic === 'image' ? style.image ?? null : null,
                text: style.text,
            },
            lock: digital.lock,
            timestamp: digital.timestamp,
        });
    };

    return (
        <div className="grid lg:grid-cols-[1fr_320px] gap-6">
            {/* page */}
            <div>
                <div className="flex items-center justify-center gap-2 mb-3">
                    <PageNav pageIndex={pageIndex} pageCount={pages.length} onPageChange={onPageChange} />
                </div>

                <div className="flex justify-center">
                    <div
                        ref={canvasRef}
                        onClick={mode === 'hand' ? place : undefined}
                        className={clsx(
                            "relative bg-white shadow-2xl shadow-slate-300/50 w-full max-w-2xl select-none",
                            mode === 'cert' || signatureUrl ? "cursor-crosshair" : "cursor-not-allowed"
                        )}
                        style={{ aspectRatio: page ? `${page.width} / ${page.height}` : '1 / 1.414' }}
                    >
                        {(preview || page?.thumb) && (
                            <img
                                src={preview ?? page!.thumb!}
                                alt=""
                                draggable={false}
                                className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                            />
                        )}

                        {mode === 'cert' && !digital.invisible && (
                            <CertBoxLayer
                                value={certBox}
                                onChange={setCertBox}
                                pageAspect={page ? page.width / page.height : 0.707}
                                options={digital}
                                hand={signatureUrl}
                            />
                        )}

                        {mode === 'hand' && signatureUrl && placement && (
                            <SignaturePlacement
                                src={signatureUrl}
                                aspect={aspect}
                                page={canvasRef}
                                value={placement}
                                onChange={setPlacement}
                                broken={imageBroken}
                                onBroken={() => setImageBroken(true)}
                                // La dibujada ya viene en tinta azul: recolorearla
                                // aquí la enseñaría distinta de como se estampa.
                                filter={ink && !drawn
                                    ? 'brightness(0.55) sepia(1) hue-rotate(190deg) saturate(6)'
                                    : undefined}
                            />
                        )}

                        {loading && (
                            // Sin `pointer-events-none`, si la vista previa falla
                            // el velo se queda para siempre y se traga el clic de
                            // colocar la firma, sin salida visible.
                            <div className="absolute inset-0 bg-white/70 flex items-center justify-center pointer-events-none">
                                <Loader2 className="w-9 h-9 text-indigo-500 animate-spin" />
                            </div>
                        )}
                    </div>
                </div>

                <p className="text-center text-[11px] text-slate-400 mt-3">
                    {mode === 'cert' ? (digital.invisible
                        ? 'Firma invisible: el certificado sella el documento entero sin dibujar nada en la página.'
                        : certBox
                            ? 'Arrastra el recuadro para moverlo y la esquina para cambiar el tamaño. Puedes dibujar otro encima.'
                            : 'Arrastra sobre la página para crear el área de la firma, o haz clic para ponerla de un tamaño normal.')
                    : !signatureUrl
                        ? 'Dibuja tu firma a mano o carga una imagen (PNG o JPG).'
                        : placement
                            ? 'Arrástrala para moverla, las esquinas para el tamaño y el tirador de arriba para girarla.'
                            : 'Haz clic en la página para colocar la firma. Se estampa sin rasterizar el documento.'}
                </p>
            </div>

            {/* controls */}
            <div className="space-y-5">
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-2xl">
                    {([
                        { id: 'hand', label: 'A mano', icon: <Pencil className="w-3.5 h-3.5" /> },
                        { id: 'cert', label: 'Certificado digital', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
                    ] as const).map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => setMode(tab.id)}
                            className={clsx("flex items-center justify-center gap-1.5 text-xs font-bold py-2 rounded-xl transition-colors",
                                mode === tab.id ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
                        >
                            {tab.icon} {tab.label}
                        </button>
                    ))}
                </div>

                {mode === 'cert' ? (
                    <DigitalSignPanel
                        busy={busy}
                        options={digital}
                        onChange={(change) => setDigital(current => ({ ...current, ...change }))}
                        placed={!!certBox}
                        hand={signatureUrl}
                        certInfo={certInfo}
                        onCheck={onCheckCertificate}
                        onSign={signDigitally}
                        signed={signedOutput}
                        onOpenOutput={onOpenOutput}
                        saveName={quickSaveName}
                        onLoaded={() => setPanelLoaded(true)}
                    />
                ) : (<>
                <div>
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Firma</h3>

                    <button
                        onClick={() => setDrawing(true)}
                        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl font-bold text-sm text-white bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-200 transition-all hover:scale-[1.02] active:scale-95 mb-2"
                    >
                        <Pencil className="w-4 h-4" />
                        {drawn ? 'Volver a firmar a mano' : 'Firmar a mano'}
                    </button>

                    <button
                        onClick={() => setConMovil(true)}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-sm text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors mb-2"
                    >
                        <Smartphone className="w-4 h-4" /> Firmar desde el móvil
                    </button>

                    <div className="relative">
                    <button
                        onClick={pickSignature}
                        onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
                        onDragLeave={() => setDropping(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setDropping(false);
                            const [file] = Array.from(e.dataTransfer.files);
                            if (file) dropSignature(file);
                        }}
                        className={clsx(
                            "w-full border-2 border-dashed rounded-2xl h-28 flex flex-col items-center justify-center gap-2 transition-all px-2",
                            dropping
                                ? "border-indigo-500 bg-indigo-50 scale-[1.02]"
                                : signatureUrl
                                    ? "border-emerald-400 bg-emerald-50"
                                    : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50"
                        )}
                    >
                        {signatureUrl && !imageBroken && !dropping
                            ? <img
                                src={signatureUrl}
                                alt=""
                                onError={() => setImageBroken(true)}
                                className="h-14 max-w-[70%] object-contain"
                            />
                            : <Upload className={clsx("w-7 h-7", dropping ? "text-indigo-500" : "text-slate-400")} />}
                        <span className={clsx("text-xs font-medium truncate max-w-[90%]",
                            dropping ? "text-indigo-600"
                                : signatureUrl ? "text-emerald-700" : "text-slate-400")}>
                            {dropping ? 'Suelta la imagen aquí'
                                : drawn ? `Firma a mano · ${drawn.instrument.label}`
                                    : (name(signature) ?? 'Arrastra aquí una imagen de tu firma')}
                        </span>
                        {!signatureUrl && !dropping && (
                            <span className="text-[10px] text-slate-400">o haz clic para buscarla</span>
                        )}
                    </button>

                    {/* Quitar tiene que estar SIEMPRE, no sólo después de
                        estampar bien: si el estampado falla, sin esto no hay
                        forma de cambiar de firma sin cerrar el documento. */}
                    {signatureUrl && (
                        <button
                            onClick={otraFirma}
                            title="Quitar esta firma"
                            className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-white border border-slate-300 text-slate-400 hover:text-red-500 hover:border-red-300 shadow-sm flex items-center justify-center transition-colors"
                        >
                            <X className="w-3.5 h-3.5" />
                        </button>
                    )}
                    </div>

                    {signError && (
                        <p className="mt-2 flex gap-1.5 text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                            <span>{signError}</span>
                        </p>
                    )}
                </div>

                {donePage !== null && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                        <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                            <Check className="w-4 h-4" />
                            Firma estampada en la página {donePage + 1}
                        </p>
                        <p className="text-[11px] text-emerald-600/80 mt-1">
                            Vuelve a hacer clic en la página para repetir esta misma firma.
                        </p>
                        <button
                            onClick={otraFirma}
                            className="mt-2.5 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-white border border-emerald-300 hover:bg-emerald-100 transition-colors"
                        >
                            <Plus className="w-3.5 h-3.5" /> Añadir otra firma
                        </button>
                    </div>
                )}

                {signatureUrl && (
                    <>
                        {placement && (
                            <p className="text-xs text-slate-500">
                                {Math.round(placement.width * 100)} % del ancho
                                {placement.rotation !== 0 && ` · ${placement.rotation}°`}
                            </p>
                        )}

                        {drawn ? (
                            <p className="text-[11px] text-slate-400">
                                Trazo en {drawn.instrument.tinta}, con fondo transparente.
                            </p>
                        ) : (
                            <label className="flex items-center gap-2 text-xs text-slate-600">
                                <input
                                    type="checkbox" checked={ink}
                                    onChange={(e) => setInk(e.target.checked)}
                                    className="accent-indigo-600"
                                />
                                Tinta azul de bolígrafo (fondo transparente)
                            </label>
                        )}

                        <button
                            onClick={apply}
                            disabled={busy || !placement || !signature}
                            className={clsx(
                                "w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl font-bold text-white transition-all",
                                busy || !placement || !signature
                                    ? "bg-slate-300 cursor-not-allowed"
                                    : "bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-200 hover:scale-105 active:scale-95"
                            )}
                        >
                            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <PenTool className="w-5 h-5" />}
                            Estampar firma
                        </button>
                    </>
                )}

                <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5" /> Anexo DNI
                    </h3>
                    <p className="text-[11px] text-slate-400 mb-3">
                        Añade una página al final con las fotos del DNI recortadas automáticamente.
                    </p>
                    <div className="grid grid-cols-2 gap-2 mb-3">
                        {(['front', 'back'] as const).map(side => {
                            const value = side === 'front' ? dniFront : dniBack;
                            return (
                                <button
                                    key={side}
                                    onClick={() => pickCard(side)}
                                    className={clsx(
                                        "border-2 border-dashed rounded-xl h-20 flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-all px-1",
                                        value ? "border-emerald-400 bg-emerald-50 text-emerald-700"
                                            : "border-slate-300 text-slate-400 hover:border-indigo-400"
                                    )}
                                >
                                    <span>{side === 'front' ? 'ANVERSO' : 'REVERSO'}</span>
                                    <span className="truncate max-w-full">{name(value) ?? 'Clic para cargar'}</span>
                                </button>
                            );
                        })}
                    </div>
                    <button
                        onClick={() => onDni(dniFront, dniBack)}
                        disabled={busy || (!dniFront && !dniBack)}
                        className={clsx(
                            "w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all",
                            busy || (!dniFront && !dniBack)
                                ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                                : "bg-slate-800 text-white hover:bg-slate-700"
                        )}
                    >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        Añadir página de DNI
                    </button>
                </div>
                </>)}

                <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <ScanLine className="w-3.5 h-3.5" /> Descargar digitalizado
                    </h3>
                    <p className="text-[11px] text-slate-400 mb-3">
                        El documento firmado pasado por el escáner: cada página va a JPG y
                        vuelve a PDF. Se descarga una copia — <strong>lo que tienes abierto
                            sigue siendo editable</strong>.
                    </p>
                    <button
                        onClick={onScan}
                        disabled={busy}
                        className={clsx(
                            "w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all",
                            busy
                                ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                                : "bg-slate-800 text-white hover:bg-slate-700"
                        )}
                    >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
                        Descargar como escaneado
                    </button>

                    {lastOutput && (
                        <button
                            onClick={() => onOpenOutput(lastOutput)}
                            className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-slate-500 hover:bg-slate-100 transition-colors"
                            title={lastOutput}
                        >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span className="truncate">Ver {name(lastOutput)}</span>
                        </button>
                    )}
                </div>
            </div>

            {drawing && (
                <SignaturePad onCancel={() => setDrawing(false)} onAccept={useDrawn} />
            )}

            {conMovil && <PhoneSignModal onClose={() => setConMovil(false)} />}
        </div>
    );
};
