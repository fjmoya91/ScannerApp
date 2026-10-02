import React, { useEffect, useState } from 'react';
import { Check, Loader2, AlertTriangle, RotateCw } from 'lucide-react';
import clsx from 'clsx';
import { SignaturePad, NIBS } from '../components/SignaturePad';
import { MuestraTrazo } from '../components/MuestraTrazo';
import { INSTRUMENTS, ExtractedInk } from '../lib/ink';

/**
 * Lo que ve el TELÉFONO: elegir con qué se firma, girar y firmar.
 *
 * La hoja es el mismo `SignaturePad` del ordenador, así que la tinta y el trazo
 * son idénticos — y en un móvil sale ganando, porque un lápiz (Apple Pencil,
 * S Pen) entrega PRESIÓN de verdad, cosa que el ratón no puede dar.
 *
 * Aquí NO se ve el documento, a propósito: el PDF no sale del ordenador. Solo
 * sube el PNG de la firma. Es lo que hace esto razonable sobre una Wi-Fi
 * cualquiera, y de paso evita pedirle a nadie que busque el «Fdo.» haciendo
 * zoom en una pantalla de seis pulgadas.
 */

type Paso = 'ajustes' | 'firmando' | 'enviando' | 'hecho';

/** Por defecto, pluma y punta fina: es lo que más se parece a firmar en papel. */
const INSTRUMENTO_INICIAL = INSTRUMENTS.findIndex((i) => i.key === 'pluma');
const PUNTA_INICIAL = 0;

export const PhoneSign: React.FC = () => {
    const [paso, setPaso] = useState<Paso>('ajustes');
    const [instrumento, setInstrumento] = useState(Math.max(0, INSTRUMENTO_INICIAL));
    const [punta, setPunta] = useState(PUNTA_INICIAL);
    const [error, setError] = useState<string | null>(null);
    const [vertical, setVertical] = useState(false);
    const [firmarIgual, setFirmarIgual] = useState(false);

    /**
     * Se mira la FORMA de la pantalla, no la orientación del aparato: un iPad en
     * vertical es más ancho que muchos móviles en horizontal, y ahí no hay nada
     * que pedirle a nadie.
     */
    useEffect(() => {
        const mirar = () => setVertical(window.innerHeight > window.innerWidth);
        mirar();
        window.addEventListener('resize', mirar);
        window.addEventListener('orientationchange', mirar);
        return () => {
            window.removeEventListener('resize', mirar);
            window.removeEventListener('orientationchange', mirar);
        };
    }, []);

    const enviar = async (ink: ExtractedInk) => {
        setPaso('enviando');
        setError(null);
        try {
            // Al mismo sitio del que vino la página: el token ya está en la URL.
            const res = await fetch(location.pathname, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dataUrl: ink.dataUrl, instrumento: ink.instrument.key }),
            });
            if (!res.ok) {
                throw new Error(res.status === 410
                    ? 'El enlace ha caducado. Pide otro desde el ordenador.'
                    : 'El ordenador no aceptó la firma.');
            }
            setPaso('hecho');
        } catch (err: any) {
            setError(err?.message ?? 'No se pudo enviar. ¿Sigues en la misma Wi-Fi?');
            setPaso('firmando');
        }
    };

    // ------------------------------------------------------------- pantallas

    if (paso === 'hecho') {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 text-center">
                <div className="w-20 h-20 rounded-full bg-emerald-100 flex items-center justify-center">
                    <Check className="w-10 h-10 text-emerald-600" />
                </div>
                <h1 className="text-xl font-bold text-slate-800">Firma enviada</h1>
                <p className="text-sm text-slate-500 max-w-xs">
                    Ya puedes dejar el teléfono. La firma está en el ordenador.
                </p>
            </div>
        );
    }

    if (paso === 'enviando') {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center gap-4">
                <Loader2 className="w-10 h-10 text-indigo-500 animate-spin" />
                <p className="text-sm text-slate-500">Enviando la firma…</p>
            </div>
        );
    }

    if (paso === 'ajustes') {
        return (
            <div className="min-h-screen bg-slate-50 p-5 flex flex-col gap-5">
                <header>
                    <h1 className="text-xl font-bold text-slate-800">¿Con qué quieres firmar?</h1>
                    <p className="text-sm text-slate-500">Puedes cambiarlo ahora; después ya no.</p>
                </header>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 flex justify-center">
                    <MuestraTrazo instrumento={instrumento} factor={NIBS[punta].factor} />
                </div>

                <div>
                    <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Instrumento</h2>
                    <div className="grid grid-cols-3 gap-2">
                        {INSTRUMENTS.map((opcion, i) => (
                            <button
                                key={opcion.key}
                                onClick={() => setInstrumento(i)}
                                className={clsx(
                                    "py-3.5 rounded-2xl text-sm font-bold border-2 transition-colors",
                                    instrumento === i
                                        ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                                        : "border-slate-200 bg-white text-slate-600",
                                )}
                            >
                                {opcion.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Trazo</h2>
                    <div className="grid grid-cols-3 gap-2">
                        {NIBS.map((opcion, i) => (
                            <button
                                key={opcion.key}
                                onClick={() => setPunta(i)}
                                className={clsx(
                                    "py-3.5 rounded-2xl text-sm font-bold border-2 transition-colors",
                                    punta === i
                                        ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                                        : "border-slate-200 bg-white text-slate-600",
                                )}
                            >
                                {opcion.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="flex-1" />
                <button
                    onClick={() => setPaso('firmando')}
                    className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base shadow-lg active:scale-95 transition-transform"
                    style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
                >
                    Continuar
                </button>
            </div>
        );
    }

    // ------------------------------------------------------------- firmando
    return (
        <>
            {error && (
                <div className="fixed top-0 inset-x-0 z-[70] m-3 flex gap-2 bg-red-50 border border-red-200 text-red-800 rounded-2xl px-4 py-3 shadow-lg">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <p className="text-xs flex-1">{error}</p>
                </div>
            )}

            {/* El bloc se monta YA, aunque el teléfono esté de pie: así, al
                girarlo, la hoja aparece hecha y con su tamaño. El aviso va
                encima y se quita solo. */}
            <SignaturePad
                modo="movil"
                instrumento={instrumento}
                punta={punta}
                onCancel={() => { /* en el móvil no hay a dónde volver */ }}
                onAccept={enviar}
            />

            {vertical && !firmarIgual && (
                <div className="fixed inset-0 z-[60] bg-slate-900 text-white flex flex-col items-center justify-center gap-6 p-8 text-center">
                    <RotateCw className="w-16 h-16 text-indigo-300 animate-pulse" />
                    <div>
                        <h2 className="text-xl font-bold">Gira el teléfono</h2>
                        <p className="text-sm text-slate-300 mt-1 max-w-xs">
                            En horizontal tienes toda la pantalla para firmar, y la firma sale
                            mucho mejor.
                        </p>
                    </div>
                    {/* Salida discreta: en una tableta grande, o con el bloqueo
                        de rotación puesto, firmar de pie es perfectamente
                        razonable y no hay que dejar a nadie encerrado. */}
                    <button
                        onClick={() => setFirmarIgual(true)}
                        className="text-xs text-slate-400 underline underline-offset-4"
                    >
                        Firmar así igualmente
                    </button>
                </div>
            )}
        </>
    );
};

export default PhoneSign;
