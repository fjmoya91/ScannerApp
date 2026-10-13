import { useEffect, useRef, useState } from 'react';
import { EditTool, EditHistory } from '../components/EditTool';
import { EditorPage, FontFamily } from '../types';

/**
 * Banco de pruebas del editor de texto: `?edit` en el navegador, sin Electron
 * ni motor detrás. Los párrafos son los que devolvería `text_editor.scan`, con
 * su línea base y su interlineado, para poder probar a mano lo que no se ve en
 * una prueba automática: dónde cae el cursor, si lo escrito se lee, y si el
 * texto queda sobre la misma línea que tenía.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

const paragraph = (
    id: string, order: number,
    x: number, baseline: number, width: number, lines: number, leading: number,
    text: string, size: number, extra: Partial<EditorPage['items'][number]> = {},
) => ({
    id, kind: 'text' as const, page: 0, order,
    x0: x / PAGE_WIDTH,
    y0: (baseline - size * 0.78) / PAGE_HEIGHT,
    x1: (x + width) / PAGE_WIDTH,
    y1: (baseline + leading * (lines - 1) + size * 0.24) / PAGE_HEIGHT,
    text,
    font: 'Arial', fontKey: 'arial', fontLabel: 'Arial', fontExact: true,
    size, color: '#111111', bold: false, italic: false,
    baseline: baseline / PAGE_HEIGHT,
    originX: x / PAGE_WIDTH,
    leading, lineCount: lines, align: 0,
    upright: true,
    ...extra,
});

const LOGO = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">'
    + '<rect width="200" height="100" rx="12" fill="#0ea5e9"/>'
    + '<text x="100" y="62" font-family="Arial" font-size="34" font-weight="bold" fill="#fff" text-anchor="middle">LOGO</text></svg>');

const PAGE: EditorPage = {
    index: 0,
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    rotation: 0,
    // Una página en blanco basta: lo que se comprueba aquí es la capa de encima.
    // Va sin base64 porque `btoa` no sabe de acentos ni de «≥».
    preview: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}">`
        + `<rect width="100%" height="100%" fill="#fff"/>`
        + `<text x="60" y="120" font-family="Arial" font-size="20" font-weight="bold">Factura No 508006309</text>`
        + `<text x="60" y="150" font-family="Arial" font-size="11">Fecha Factura: 15/12/2025</text>`
        + `<text x="60" y="220" font-family="Arial" font-size="11">Conjunto bomba de calor aerotermia mural ESTIA GAMMA 6E, con</text>`
        + `<text x="60" y="236" font-family="Arial" font-size="11">deposito integrado de 190 litros y resistencia de apoyo, instalado</text>`
        + `<text x="60" y="252" font-family="Arial" font-size="11">y puesto en marcha por personal autorizado.</text>`
        + `<text x="400" y="220" font-family="Arial" font-size="11">8.750,00</text>`
        + `<text x="60" y="300" font-family="Arial" font-size="12" font-weight="bold" fill="#0d2659">U<tspan font-size="8" dy="2.5">w</tspan>`
        + `<tspan dy="-2.5"> ≥ 0,8 </tspan><tspan font-weight="normal" fill="#8c949e">(W/m</tspan>`
        + `<tspan font-size="8" dy="-5" font-weight="normal" fill="#8c949e">2</tspan>`
        + `<tspan dy="5" font-weight="normal" fill="#8c949e">K)</tspan></text>`
        // La tabla de conceptos de una factura: el texto en tres renglones,
        // partidos donde no cabía la palabra siguiente, y los importes al lado.
        + `<rect x="40" y="350" width="515" height="18" fill="#ff9900" stroke="#777"/>`
        + `<text x="150" y="364" font-family="Arial" font-size="13" font-weight="bold" fill="#1a1a80">CONCEPTO</text>`
        + Array.from({ length: 12 }, (_, i) => `<line x1="40" x2="555" y1="${385 + i * 13.2}" y2="${385 + i * 13.2}" stroke="#999"/>`).join('')
        + `<text x="42" y="408" font-family="Arial" font-size="10">Sustitución de caldera de gasoil por</text>`
        + `<text x="42" y="421.2" font-family="Arial" font-size="10">aerotermia Panasonic 12 KW con</text>`
        + `<text x="42" y="434.4" font-family="Arial" font-size="10">aerotermo ariston de 200 litros</text>`
        + `<text x="420" y="408" font-family="Arial" font-size="10">1   13.000,45 €   13.000,45 €</text>`
        + `<image href="${LOGO}" x="440" y="60" width="100" height="50"/>`
        + `<text x="42" y="520" font-family="Arial" font-size="10">Nota: incluye desmontaje y retirada</text>`
        + `<text x="42" y="533.2" font-family="Arial" font-size="10">de la caldera antigua.</text>`
        + `</svg>`),
    // Lo que el motor manda como página sin texto: la tabla, sin letras.
    background: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}">`
        + `<rect width="100%" height="100%" fill="#fff"/>`
        + `<rect x="40" y="350" width="515" height="18" fill="#ff9900" stroke="#777"/>`
        + Array.from({ length: 12 }, (_, i) => `<line x1="40" x2="555" y1="${385 + i * 13.2}" y2="${385 + i * 13.2}" stroke="#999"/>`).join('')
        + `</svg>`),
    missingFonts: [
        { font: 'SVROXD+Montserrat-Bold', using: 'Arial', onScreen: false },
        { font: 'XNCSPT+Montserrat-Regular', using: 'Arial', onScreen: false },
        { font: 'OKPLOL+DIN-Medium', using: 'Arial', onScreen: true },
    ],
    items: [
        paragraph('p0t0', 0, 60, 120, 260, 1, 23.2, 'Factura No 508006309', 20, { bold: true }),
        paragraph('p0t1', 1, 60, 150, 160, 1, 12.76, 'Fecha Factura: 15/12/2025', 11),
        // Tres renglones que el motor entrega como UN párrafo: los dos primeros
        // llegaban al borde, así que se unen con espacio y pueden refluir.
        paragraph('p0t2', 2, 60, 220, 329, 3, 16,
            'Conjunto bomba de calor aerotermia mural ESTIA GAMMA 6E, con '
            + 'deposito integrado de 190 litros y resistencia de apoyo, instalado '
            + 'y puesto en marcha por personal autorizado.', 11),
        paragraph('p0t3', 3, 400, 220, 60, 1, 12.76, '8.750,00', 11, { align: 2 }),
        // Un renglón con cuatro formatos: negrita azul, subíndice, gris y
        // superíndice. Es el caso que antes se uniformaba al tocarlo.
        paragraph('p0t4', 4, 60, 300, 150, 1, 13.92, 'Uw ≥ 0,8 (W/m2K)', 12, {
            bold: true, color: '#0d2659',
            runs: [
                { text: 'U', font: 'Arial', fontLabel: 'Arial', size: 12, color: '#0d2659', bold: true, italic: false, rise: 0 },
                { text: 'w', font: 'Arial', fontLabel: 'Arial', size: 8, color: '#0d2659', bold: true, italic: false, rise: -2.5 },
                { text: ' ≥ 0,8 ', font: 'Arial', fontLabel: 'Arial', size: 12, color: '#0d2659', bold: true, italic: false, rise: 0 },
                { text: '(W/m', font: 'Arial', fontLabel: 'Arial', size: 12, color: '#8c949e', bold: false, italic: false, rise: 0 },
                { text: '2', font: 'Arial', fontLabel: 'Arial', size: 8, color: '#8c949e', bold: false, italic: false, rise: 5 },
                { text: 'K)', font: 'Arial', fontLabel: 'Arial', size: 12, color: '#8c949e', bold: false, italic: false, rise: 0 },
            ],
        }),
        // El concepto como lo entrega ahora el motor: los tres renglones unidos
        // por espacios, porque cada corte fue por falta de sitio.
        paragraph('p0t5', 5, 42, 408, 160, 3, 13.2,
            'Sustitución de caldera de gasoil por aerotermia Panasonic 12 KW con '
            + 'aerotermo ariston de 200 litros', 10),
        paragraph('p0t6', 6, 420, 408, 132, 1, 11.6, '1   13.000,45 €   13.000,45 €', 10),
        // Y uno con el salto puesto a mano, para «Texto seguido».
        paragraph('p0t7', 7, 42, 520, 162, 2, 13.2,
            'Nota: incluye desmontaje y retirada\nde la caldera antigua.', 10),
        // Un logo, para probar las esquinas, copiar y alinear con imágenes.
        {
            id: 'p0i0', kind: 'image' as const, page: 0, order: 8, xref: 12,
            x0: 440 / PAGE_WIDTH, y0: 60 / PAGE_HEIGHT, x1: 540 / PAGE_WIDTH, y1: 110 / PAGE_HEIGHT,
            thumb: LOGO,
        },
    ],
};

const FONTS: FontFamily[] = [
    { key: 'arial', name: 'Arial', category: 'sans' },
    { key: 'calibri', name: 'Calibri', category: 'sans' },
    { key: 'timesnewroman', name: 'Times New Roman', category: 'serif' },
    { key: 'couriernew', name: 'Courier New', category: 'mono' },
];

export default function EditPlayground() {
    const [ops, setOps] = useState<any[] | null>(null);
    // Aquí no hay motor detrás: las descargas sólo dejan constancia de que se
    // pidieron, para poder ver cómo queda la barra.
    const [saved, setSaved] = useState<string | null>(null);
    // Lo que en la app hace la barra de arriba: Ctrl+Z deshace lo no aplicado.
    const history = useRef<EditHistory | null>(null);
    const [canUndo, setCanUndo] = useState({ canUndo: false, canRedo: false });
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const focused = document.activeElement as HTMLElement | null;
            if (!(event.ctrlKey || event.metaKey) || focused?.isContentEditable) return;
            const key = event.key.toLowerCase();
            if (key === 'z') { event.preventDefault(); history.current?.[event.shiftKey ? 'redo' : 'undo'](); }
            if (key === 'y') { event.preventDefault(); history.current?.redo(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    return (
        <div className="min-h-screen bg-slate-50 p-6">
            <h1 className="text-lg font-bold text-slate-700 mb-4">
                Editor de texto — banco de pruebas
            </h1>
            <EditTool
                page={PAGE}
                fonts={FONTS}
                pageCount={1}
                pageIndex={0}
                loading={false}
                busy={false}
                onPageChange={() => { /* una sola página */ }}
                onApply={setOps}
                onSave={() => setSaved('documento.pdf')}
                onScan={() => setSaved('documento_escaneado.pdf')}
                lastOutput={saved}
                onOpenOutput={(path) => setSaved(path)}
                historyRef={history}
                onHistoryChange={setCanUndo}
            />
            <p className="mt-2 text-[11px] text-slate-400" data-testid="history">
                deshacer: {String(canUndo.canUndo)} · rehacer: {String(canUndo.canRedo)}
            </p>
            {ops && (
                <pre className="mt-6 text-[11px] bg-slate-900 text-emerald-300 rounded-xl p-4 overflow-auto max-h-72">
                    {JSON.stringify(ops, null, 2)}
                </pre>
            )}
        </div>
    );
}
