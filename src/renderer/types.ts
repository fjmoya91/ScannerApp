/// <reference types="vite/client" />

/** State of the working document kept by the main process. */
export interface SessionState {
    open: boolean;
    name: string | null;
    path: string | null;
    version: number;
    total: number;
    canUndo: boolean;
    canRedo: boolean;
    busy: string | null;
    /** Hay trabajo hecho que no está en ningún fichero del usuario. */
    dirty: boolean;
}

export interface DocPage {
    index: number;
    width: number;
    height: number;
    rotation: number;
    thumb: string | null;
}

/** Emitted by the engine after every operation that changes the document. */
export interface DocInfo {
    path: string;
    pageCount: number;
    pages: DocPage[];
    hasText: boolean;
    size: number;
    /**
     * Sólo trae la miniatura de las páginas que cambiaron (borrar toca una).
     * Las demás llegan a null y se conservan las de `base`, la versión de la
     * que salió esta.
     */
    partial?: boolean;
    base?: string;
}

/** Una página dibujada a tamaño grande, para las herramientas que la enseñan. */
export interface PagePreview {
    index: number;
    /** Versión del documento de la que se sacó. */
    path?: string;
    width: number;
    height: number;
    image: string;
}

/** Un recuadro sobre la página, en fracción de su ancho y alto (0-1). */
export interface Box {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

/** Una zona a borrar y el color con el que queda rellena. */
export interface EraseBox extends Box {
    fill: string;
}

/** Lo que se mandó borrar y el motor aún no ha devuelto. */
export interface EraseBatch {
    id: number;
    page: number;
    rects: EraseBox[];
}

export type ItemKind = 'text' | 'image';

/**
 * Un trozo de párrafo con su propio formato.
 *
 * Un renglón como «Uw ≥ 0,8 (W/m²K)» son seis: la negrita azul, la «w» en
 * subíndice, el gris, el «2» en superíndice... Guardarlos por separado es lo
 * que permite corregir una cifra sin uniformar el resto.
 */
export interface TextRun {
    text: string;
    font: string;
    fontLabel?: string;
    size: number;
    color: string;
    bold: boolean;
    italic: boolean;
    /** Puntos por encima de la línea base: positivo sube, negativo baja. */
    rise?: number;
    /**
     * El cuerpo que tenía antes de convertirse en super o subíndice, para poder
     * devolvérselo al quitarlo. Sólo lo usa la interfaz; el motor lo ignora.
     */
    base?: number;
}

/** A text line or an image found inside a page, in relative coordinates. */
export interface EditorItem {
    id: string;
    kind: ItemKind;
    page: number;
    order: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;

    // text only
    text?: string;
    /** El texto partido por formato. Sin esto, todo el párrafo iría igual. */
    runs?: TextRun[];
    font?: string;
    fontKey?: string;
    fontLabel?: string;
    fontExact?: boolean;
    size?: number;
    color?: string;
    bold?: boolean;
    italic?: boolean;
    baseline?: number;
    originX?: number;
    /** Separación real entre líneas del párrafo, en puntos. */
    leading?: number;
    /** Cuántas líneas ocupaba en el original. */
    lineCount?: number;
    /** 0 izquierda, 1 centrado, 2 derecha. */
    align?: number;
    upright?: boolean;

    // image only
    xref?: number;
    area?: number;
    background?: boolean;
    thumb?: string | null;
}

export interface EditorPage {
    index: number;
    width: number;
    height: number;
    rotation: number;
    preview: string;
    /**
     * La misma página sin el texto: líneas, fondos e imágenes. Es lo que queda
     * debajo de un párrafo al reescribirlo, y con eso se tapa en pantalla.
     */
    background?: string | null;
    items: EditorItem[];
    /** Fuentes que vienen dentro del PDF, ya listas para usar como @font-face. */
    embedded?: { family: string; url: string }[];
    /**
     * Letras que el documento usa y el equipo no tiene. `onScreen` dice si aun
     * así se pueden dibujar aquí — el PDF conserva la suya en cualquier caso.
     */
    missingFonts?: { font: string; using: string; onScreen: boolean }[];
}

export interface FontFamily {
    key: string;
    name: string;
    category: 'serif' | 'sans' | 'mono';
    /** Fichero de cada cara: 'r' normal, 'b' negrita, 'ri' cursiva, 'bi' ambas. */
    faces?: Partial<Record<'r' | 'b' | 'ri' | 'bi', string>>;
}

export interface EditorData {
    path: string;
    pageCount: number;
    pages: EditorPage[];
    totalText: number;
    hasText: boolean;
    fonts: FontFamily[];
}

/** An item the user changed: the original plus the new state. */
export interface ItemDraft extends EditorItem {
    dirty?: boolean;
    deleted?: boolean;
    moved?: boolean;
    isNew?: boolean;
    origin?: { x0: number; y0: number; x1: number; y1: number };
    /**
     * Caja de ancho fijo: el texto baja de renglón al llegar al borde. Sin
     * fijar, decide el original (un párrafo de varios renglones se ajusta; un
     * renglón suelto hace crecer la caja con lo que se escribe). Se fija al
     * estirar la caja por un lateral.
     */
    wrap?: boolean;
    /** Una imagen añadida en el editor: su fichero (o data URL) para el motor. */
    src?: string;
}

export interface EngineEvent {
    op?: string;
    event: 'progress' | 'complete' | 'error' | 'doc-ready' | 'editor-ready' | 'page-preview' | 'cert-info';
    data: any;
}

export interface Progress {
    message: string;
    percentage: number;
}

export interface PhoneLink {
    url: string;
    /** Otras direcciones del equipo, por si la primera no es la de la Wi-Fi. */
    alternativas: string[];
    token: string;
    caducaEn: number;
}

/** Un certificado del almacén de Windows, como lo lista el proceso principal. */
export interface StoreCertificate {
    thumbprint: string;
    name: string;
    issuer: string;
    email?: string;
    notBefore: string;
    notAfter: string;
    expired: boolean;
    /** El nombre distintivo, como lo da Windows: CN=…, O=…, C=ES */
    subject?: string;
}

/**
 * Un estilo de firma con certificado, como «Configurar estilo de firma» de
 * Acrobat: qué va a la izquierda (el gráfico) y qué líneas de texto a la derecha.
 */
export interface SignatureStyle {
    id: string;
    title: string;
    /** Nada, el nombre en grande, una imagen importada (un logo) o la firma de «A mano». */
    graphic: 'none' | 'name' | 'image' | 'hand';
    /** La imagen importada, como data URL. */
    image?: string | null;
    text: {
        name: boolean;
        date: boolean;
        reason: boolean;
        location: boolean;
        /** Nombre distintivo: cn=…, serialNumber=…, c=ES */
        dn: boolean;
        /** «Firmado digitalmente por», «Fecha:», «Motivo:»… */
        labels: boolean;
    };
}

export interface SignatureStyles {
    styles: SignatureStyle[];
    /** El que se usó la última vez: sale elegido por defecto. */
    current: string | null;
}

/** Lo que el motor lee de un certificado (`cert-info`). */
export interface CertificateInfo {
    name: string;
    issuer: string;
    notBefore: string;
    notAfter: string;
    expired: boolean;
    notYetValid?: boolean;
    email?: string;
    serial?: string;
    dn?: string;
}

/** Con qué se firma: un fichero .pfx/.p12 o un certificado instalado en Windows. */
export type CertificateChoice =
    | { kind: 'pfx'; path: string; password: string }
    | { kind: 'store'; thumbprint: string };

/** Con qué se lanzó la app: `--firmar` (acceso directo «Firmar PDF») y/o un PDF. */
export interface LaunchRequest {
    sign: boolean;
    path: string | null;
}

export interface ElectronAPI {
    sessionState: () => Promise<SessionState>;
    closeSession: () => Promise<SessionState>;
    confirmDiscard: () => Promise<boolean>;
    undo: () => Promise<SessionState>;
    redo: () => Promise<SessionState>;
    doc: (spec: any, name?: string) => void;
    edit: (spec: any) => void;
    selectFolder: () => Promise<string | null>;
    selectSaveFile: (defaultName: string) => Promise<string | null>;
    selectFiles: (options?: { images?: boolean; certificate?: boolean }) => Promise<string[]>;
    listCertificates: () => Promise<StoreCertificate[]>;
    loadSignatureStyles: () => Promise<SignatureStyles>;
    saveSignatureStyles: (data: SignatureStyles) => Promise<boolean>;
    saveTempImage: (dataUrl: string, name?: string) => Promise<string | null>;

    /** Enlace temporal para firmar desde el móvil por la red local. */
    phoneSignStart: () => Promise<PhoneLink>;
    phoneSignStop: () => Promise<boolean>;
    onPhoneSignature: (callback: (data: { dataUrl: string; instrumento: string }) => void) => void;
    offPhoneSignature: () => void;
    launchRequest: () => Promise<LaunchRequest | null>;
    onLaunchRequest: (callback: (data: LaunchRequest) => void) => void;
    signedPathFor: (source: string) => Promise<string>;
    openPath: (targetPath: string) => Promise<boolean>;
    showInFolder: (targetPath: string) => Promise<boolean>;
    onEngineEvent: (callback: (data: EngineEvent) => void) => void;
    onSessionChanged: (callback: (data: SessionState) => void) => void;
    removeListeners: () => void;
}

declare global {
    interface Window {
        api: ElectronAPI;
    }
}
