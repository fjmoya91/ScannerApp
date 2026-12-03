import { app, BrowserWindow, ipcMain, dialog, shell, protocol } from 'electron'
import * as signServer from './signServer'
import { join, dirname, basename, resolve, extname } from 'node:path'
import { spawn, ChildProcess } from 'node:child_process'
import { writeFileSync, readFileSync, mkdtempSync, rmSync, existsSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DIST = join(__dirname, '../build/renderer')
// En desarrollo los estáticos están en `public/`; empaquetados, Vite ya los ha
// copiado DENTRO de `build/renderer`, y `public/` no viaja en el asar. Con la
// ruta de desarrollo, el icono de la ventana no existía en la app instalada y
// Windows caía al de Electron por defecto.
process.env.VITE_PUBLIC = app.isPackaged
    ? process.env.DIST
    : join(process.env.DIST, '../../public')

let win: BrowserWindow | null
/** El usuario ya ha dicho que sí al aviso de salir: no volver a preguntar. */
let closing = false
const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

function createWindow() {
    if (process.platform === 'win32') {
        app.setAppUserModelId('com.antigravity.scannerapp');
    }
    win = new BrowserWindow({
        icon: join(process.env.VITE_PUBLIC || '', 'icon.ico'),
        webPreferences: {
            preload: join(__dirname, 'preload.js'),
        },
        width: 1280,
        height: 860,
        minWidth: 960,
        title: "Scanner App",
        autoHideMenuBar: true
    })

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
        console.error('Failed to load:', errorCode, errorDescription);
    });

    // Cerrar la ventana borra la sesión y con ella las firmas estampadas que no
    // se hayan guardado. Deliberadamente NO se ofrece «guardar y salir»: eso
    // obliga a encadenar el diálogo de guardado con una operación del motor que
    // es asíncrona, y una app que no se deja cerrar es peor que la que avisa.
    win.on('close', (event) => {
        if (closing || !isDirty() || !win) return
        event.preventDefault()
        const choice = dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['Cancelar', 'Salir sin guardar'],
            defaultId: 0,
            cancelId: 0,
            title: 'Cambios sin guardar',
            message: 'El documento tiene cambios sin guardar.',
            detail: 'Se perderán las firmas y los cambios que hayas hecho. '
                + 'Cancela y usa «Guardar» si quieres conservarlos.',
        })
        if (choice === 1) {
            closing = true
            win.close()
        }
    })

    // Lanzada para firmar («Firmar PDF», botón derecho): la página lo sabe desde
    // el primer pintado por la URL, y en vez de la pantalla de inicio enseña
    // «Firmar PDF» mientras se abre el documento. Preguntarlo por IPC llega
    // tarde: daba unos segundos de pantalla de inicio que confundían.
    const query: Record<string, string> = pendingLaunch?.sign ? { firmar: '1' } : {}
    if (VITE_DEV_SERVER_URL) {
        const url = new URL(VITE_DEV_SERVER_URL)
        for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
        win.loadURL(url.toString())
    } else {
        win.loadFile(join(process.env.DIST || '', 'index.html'), { query })
    }
}

app.on('window-all-closed', () => {
    closeSession()
    win = null
    if (process.platform !== 'darwin') app.quit()
})

// ---------------------------------------------------------------------------
// Fuentes del sistema para el editor
//
// Escribir sobre el PDF y VERLO igual en pantalla exige que el navegador dibuje
// con el MISMO fichero que usará el motor. Chromium no da acceso a las fuentes
// instaladas por su nombre de forma fiable (las de LOCALAPPDATA, las .ttc y las
// familias con varios pesos fallan), así que se sirven por un esquema propio y
// el renderer declara un @font-face real para cada cara.

const FONT_DIRS = [
    join(process.env.WINDIR || 'C:\\Windows', 'Fonts'),
    join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts'),
].filter(Boolean).map((dir) => resolve(dir).toLowerCase())

const FONT_TYPES: Record<string, string> = {
    '.ttf': 'font/ttf', '.otf': 'font/otf', '.ttc': 'font/collection',
    '.woff': 'font/woff', '.woff2': 'font/woff2',
}

/** Sólo ficheros de fuente y sólo dentro de las carpetas de fuentes. */
function allowedFont(target: string) {
    const full = resolve(target)
    const type = FONT_TYPES[extname(full).toLowerCase()]
    if (!type) return null
    const lower = full.toLowerCase()
    return FONT_DIRS.some((dir) => lower.startsWith(dir + '\\')) ? { full, type } : null
}

protocol.registerSchemesAsPrivileged([{
    scheme: 'sfont',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

function serveFonts() {
    protocol.handle('sfont', (request) => {
        try {
            // sfont://f/<base64url de la ruta>
            const encoded = decodeURIComponent(new URL(request.url).pathname).replace(/^\//, '')
            const font = allowedFont(Buffer.from(encoded, 'base64url').toString('utf-8'))
            if (!font || !existsSync(font.full)) return new Response('', { status: 404 })

            return new Response(readFileSync(font.full), {
                status: 200,
                headers: {
                    'Content-Type': font.type,
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'public, max-age=31536000, immutable',
                },
            })
        } catch {
            return new Response('', { status: 404 })
        }
    })
}

// ---------------------------------------------------------------------------
// «Firmar PDF»: abrir la app directamente en la firma con certificado
//
// El acceso directo lanza `Scanner App.exe --firmar`: sin ruta, la app abre el
// selector de PDF nada más arrancar; con ruta (un PDF soltado encima del acceso
// directo, o «Firmar con certificado» del menú del Explorador) lo abre ya. Una
// ruta de PDF sin `--firmar` («Abrir con») abre el documento sin más.

interface LaunchRequest { sign: boolean; path: string | null }

function parseLaunch(argv: string[]): LaunchRequest | null {
    const sign = argv.some((arg) => arg.toLowerCase() === '--firmar')
    // argv[0] es el ejecutable; en desarrollo, argv[1] es la carpeta de la app.
    const file = argv.slice(1).find((arg) => !arg.startsWith('-')
        && /\.pdf$/i.test(arg) && existsSync(arg))
    if (!sign && !file) return null
    return { sign, path: file ? resolve(file) : null }
}

/** Lo que pidió el arranque, hasta que el renderer lo recoge (una sola vez). */
let pendingLaunch = parseLaunch(process.argv)

/** Completa la petición: si falta el PDF, lo pregunta. */
async function resolveLaunch(request: LaunchRequest, fresh: boolean) {
    if (request.path || !request.sign) return request
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
        title: 'Firmar PDF con certificado',
        properties: ['openFile'],
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (result.canceled || !result.filePaths[0]) {
        // La app se abrió SOLO para firmar: sin documento, no pinta nada abierta.
        if (fresh) app.quit()
        return null
    }
    return { sign: true, path: result.filePaths[0] }
}

ipcMain.handle('launch-request', async () => {
    const request = pendingLaunch
    pendingLaunch = null
    return request ? resolveLaunch(request, true) : null
})

/**
 * Un nombre libre junto al original: `<nombre>_fdo.pdf`, como el resto de
 * firmados de la casa; si ya existe, `<nombre>_fdo (2).pdf`… Nunca se pisa nada.
 */
ipcMain.handle('signed-path', (_e, { source }: { source: string }) => {
    const folder = dirname(source)
    const base = basename(source, extname(source))
    let target = join(folder, `${base}_fdo.pdf`)
    for (let n = 2; existsSync(target); n++) target = join(folder, `${base}_fdo (${n}).pdf`)
    return target
})

// Una sola ventana: la app es de un documento, y dos procesos sobre la misma
// carpeta de datos pierden lo recordado (certificado, estilo, recuadro). Volver
// a lanzarla —el acceso directo con la app ya abierta— trae la que hay delante
// y le pasa el PDF.
const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
    app.quit()
} else {
    app.on('second-instance', async (_event, argv) => {
        if (!win) return
        if (win.isMinimized()) win.restore()
        win.focus()
        const request = parseLaunch(argv)
        if (!request) return
        const resolved = await resolveLaunch(request, false)
        if (resolved) win?.webContents.send('launch-request', resolved)
    })

    app.whenReady().then(() => {
        serveFonts()
        createWindow()
    })
}

// ---------------------------------------------------------------------------
// The working document
//
// One PDF lives for the whole session and every tool writes a new version of
// it, so operations can be chained (merge -> pages -> text -> signature) and
// undone one by one.
// ---------------------------------------------------------------------------

interface Session {
    dir: string
    versions: string[]
    cursor: number
    counter: number
    name: string
    /** Versión que se guardó por última vez; con otra distinta hay trabajo sin guardar. */
    savedCursor: number
}

let session: Session | null = null
let running: string | null = null
/** El motor en marcha, para poder pararlo al cerrar el documento. */
let child: ChildProcess | null = null
/**
 * Sube al abrir o cerrar documento. Un motor de la sesión anterior puede tardar
 * segundos en morir: su callback llegaría cuando ya hay OTRO trabajo en marcha y
 * le pisaría el `running`, arrancando dos motores a la vez.
 */
let generation = 0

function closeSession() {
    generation++
    if (child) {
        try { child.kill() } catch { /* ya estaba muerto */ }
        child = null
    }
    if (session) {
        try { rmSync(session.dir, { recursive: true, force: true }) } catch { /* best effort */ }
    }
    // Las firmas dibujadas eran de ESTE documento.
    if (imageDir) {
        try { rmSync(imageDir, { recursive: true, force: true }) } catch { /* best effort */ }
        imageDir = null
    }
    session = null
    running = null
    queue.length = 0
}

function startSession(name: string) {
    closeSession()
    session = {
        dir: mkdtempSync(join(tmpdir(), 'scannerapp-doc-')),
        versions: [],
        cursor: -1,
        counter: 0,
        name,
        // La versión 0 es el documento tal y como se abrió: hasta que no se
        // hace algo, no hay nada que perder.
        savedCursor: 0,
    }
    return session
}

/**
 * Hay trabajo hecho que no está en ningún fichero del usuario.
 *
 * Cuenta también lo que está EN VUELO: entre pulsar «Estampar» y el primer aviso
 * del motor no existe todavía la versión con la firma, y cerrar ahí la borraba
 * sin decir nada.
 */
function isDirty() {
    if (!session) return false
    const enVuelo = (running !== null && VERSION_OPS.has(running))
        || queue.some((job) => VERSION_OPS.has(job.spec?.op))
    return enVuelo || (session.cursor >= 0 && session.cursor !== session.savedCursor)
}

function currentPath(): string | null {
    if (!session || session.cursor < 0) return null
    return session.versions[session.cursor]
}

function nextVersionPath(): string {
    if (!session) throw new Error('No hay documento abierto')
    session.counter += 1
    return join(session.dir, `v${session.counter}.pdf`)
}

function commitVersion(path: string) {
    if (!session) return
    // A new change after an undo drops the versions that were ahead
    session.versions = session.versions.slice(0, session.cursor + 1)
    session.versions.push(path)
    session.cursor = session.versions.length - 1
}

function sessionState() {
    return {
        open: !!session && session.cursor >= 0,
        name: session?.name ?? null,
        path: currentPath(),
        version: session ? session.cursor + 1 : 0,
        total: session ? session.versions.length : 0,
        canUndo: !!session && session.cursor > 0,
        canRedo: !!session && session.cursor < session.versions.length - 1,
        busy: running,
        dirty: isDirty(),
    }
}

function sendSession() {
    win?.webContents.send('session-changed', sessionState())
}

ipcMain.handle('session-state', () => sessionState())

ipcMain.handle('session-close', () => {
    closeSession()
    return sessionState()
})

/**
 * Confirma tirar el trabajo sin guardar. Mismo diálogo nativo que al cerrar la
 * ventana, para que la advertencia sea la misma se cierre por donde se cierre.
 */
ipcMain.handle('confirm-discard', () => {
    if (!isDirty() || !win) return true
    return dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Cancelar', 'Cerrar sin guardar'],
        defaultId: 0,
        cancelId: 0,
        title: 'Cambios sin guardar',
        message: 'El documento tiene cambios sin guardar.',
        detail: 'Se perderán las firmas y los cambios que hayas hecho. '
            + 'Cancela y usa «Guardar» si quieres conservarlos.',
    }) === 1
})

ipcMain.handle('session-step', (_e, { direction }: { direction: number }) => {
    // Con el motor trabajando NO se mueve el cursor: la versión que salga se
    // encadenaría a la que el usuario acaba de deshacer, `commitVersion` cortaría
    // la rama y el «deshacer» quedaría anulado en el contenido.
    if (session && !running) {
        const next = session.cursor + direction
        if (next >= 0 && next < session.versions.length) session.cursor = next
    }
    return sessionState()
})

// --------------------------------------------------------------- operations

const VERSION_OPS = new Set(['load', 'append', 'pages', 'stamp', 'dni', 'rasterize', 'apply', 'erase'])

interface Job { command: 'doc' | 'edit', spec: any, name?: string }

const queue: Job[] = []

ipcMain.on('doc-op', (_e, job: Job) => {
    queue.push(job)
    pump()
})

function pump() {
    if (running || queue.length === 0) return
    const job = queue.shift()!
    const op = job.spec?.op
    const createsVersion = VERSION_OPS.has(op)

    try {
        if (op === 'load') {
            startSession(job.name || 'Documento')
        } else if (!session) {
            throw new Error('No hay ningún documento abierto.')
        }

        // Resolved now, not when the job was queued: a job ahead of this one
        // may have produced a newer version of the document.
        const payload = { ...job.spec }
        if (op !== 'load') {
            const source = currentPath()
            if (!source) throw new Error('No hay ningún documento abierto.')
            payload.source = source
        }

        const outputFile = createsVersion ? nextVersionPath() : (payload.output ?? null)
        // La versión que se está guardando es la de AHORA, no la que haya
        // cuando termine: si no, deshacer durante el guardado sellaba como
        // guardada una versión distinta de la que fue al fichero.
        const savingCursor = session ? session.cursor : -1

        runEngine(job.command, payload, outputFile, (code) => {
            if (code === 0 && createsVersion && outputFile && existsSync(outputFile)) {
                commitVersion(outputFile)
            }
            // Guardado: a partir de aquí esta versión ya está en un fichero del
            // usuario. `export-scanned` NO cuenta — es una copia aplanada, el
            // documento editable sigue sin guardar.
            if (code === 0 && op === 'save-as' && session) {
                session.savedCursor = savingCursor
            }
            running = null
            child = null
            sendSession()
            pump()
        })
    } catch (err: any) {
        running = null
        child = null
        win?.webContents.send('engine-event', {
            op, event: 'error', data: { message: err?.message ?? String(err) }
        })
        sendSession()
        pump()
    }
}

function runEngine(command: 'doc' | 'edit', spec: any, outputFile: string | null,
    onDone: (code: number) => void) {

    // Sin ventana no hay a quién contestar, pero el trabajo ya salió de la cola:
    // hay que cerrarlo o la cola se queda atascada para siempre.
    if (!win) { onDone(-1); return }

    // La contraseña de un certificado .pfx NO va al fichero de la orden, que
    // queda en el disco aunque sea un momento: viaja en el entorno del motor.
    let secret: string | null = null
    if (spec?.cert && typeof spec.cert.password === 'string') {
        secret = spec.cert.password
        spec = { ...spec, cert: { ...spec.cert } }
        delete spec.cert.password
    }

    const specDir = mkdtempSync(join(tmpdir(), 'scannerapp-spec-'))
    const specPath = join(specDir, 'spec.json')
    writeFileSync(specPath, JSON.stringify(spec), 'utf-8')

    // app.py wants an existing input path and an existing output folder
    const folder = spec.folder ?? (outputFile ? dirname(outputFile) : specDir)
    const args = [specPath, folder, '--command', command, '--spec-file', specPath]
    if (outputFile) args.push('--output-file', outputFile)

    running = spec.op
    const gen = generation
    launchEngine(args, spec.op, secret, (code) => {
        try { rmSync(specDir, { recursive: true, force: true }) } catch { /* best effort */ }
        // Motor de una sesión ya cerrada: no puede tocar el estado de la nueva.
        if (gen !== generation) return
        onDone(code)
    })
    // Que el renderer sepa YA que hay algo en marcha. Sin esto, `session.busy`
    // sólo llegaba al terminar, y durante operaciones que no emiten progreso
    // (guardar, vista previa) los botones seguían vivos: doble clic en
    // «Estampar» encolaba dos, y cerrar podía llevarse trabajo en vuelo.
    sendSession()
}

function enginePath() {
    return app.isPackaged
        ? join(process.resourcesPath, 'engine', 'app.py')
        : join(__dirname, '../', 'engine', 'app.py')
}

function launchEngine(cliArgs: string[], op: string, secret: string | null,
    onClose: (code: number) => void) {
    const finalArgs = [enginePath(), ...cliArgs]
    console.log('Launching engine:', op, finalArgs)

    const env = secret === null ? process.env
        : { ...process.env, SCANNERAPP_CERT_PASSWORD: secret }
    const python = spawn('python', finalArgs, { windowsHide: true, env })
    child = python

    // `error` y `close` pueden llegar los DOS (Node emite ambos si el proceso no
    // se pudo lanzar). Sin este cerrojo, el segundo mensaje pisaba al primero
    // —«terminó con el código null» en vez de «comprueba que Python está en el
    // PATH»— y `pump()` corría dos veces, arrancando dos motores a la vez.
    let done = false
    const finish = (code: number) => {
        if (done) return
        done = true
        onClose(code)
    }

    let stderrData = ''
    python.stderr.on('data', (data) => {
        stderrData += data.toString()
        console.error(`stderr: ${data}`)
    })

    let buffer = ''
    python.stdout.on('data', (data) => {
        buffer += data.toString()
        const lines = buffer.split('\n')
        // The last piece may be an incomplete JSON line: keep it for next time
        buffer = lines.pop() ?? ''
        lines.forEach((line) => {
            if (!line.trim()) return
            try {
                const event = JSON.parse(line)
                if (event.event) {
                    event.op = op
                    win?.webContents.send('engine-event', event)
                }
            } catch {
                console.log('Engine stdout:', line)
            }
        })
    })

    python.on('error', (err) => {
        win?.webContents.send('engine-event', {
            op, event: 'error',
            data: {
                message: `No se pudo iniciar Python: ${err.message}. ` +
                    `Comprueba que Python está instalado y en el PATH.`
            }
        })
        finish(-1)
    })

    python.on('close', (code) => {
        // Si ya se avisó del fallo de arranque, no se pisa con uno genérico.
        if (code !== 0 && !done) {
            win?.webContents.send('engine-event', {
                op, event: 'error',
                data: { message: stderrData || `El motor terminó con el código ${code}` }
            })
        } else if (stderrData) {
            console.warn('Stderr with code 0:', stderrData)
        }
        finish(code ?? -1)
    })
}

// ------------------------------------------------------------------ dialogs

ipcMain.handle('select-folder', async () => {
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
        properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
})

ipcMain.handle('select-save-file', async (_e, { defaultName }: { defaultName: string }) => {
    if (!win) return null
    const result = await dialog.showSaveDialog(win, {
        defaultPath: defaultName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    return result.canceled ? null : (result.filePath ?? null)
})

ipcMain.handle('select-files', async (_e, { images, certificate }: { images?: boolean; certificate?: boolean } = {}) => {
    if (!win) return []
    const filters = certificate
        ? [{ name: 'Certificado digital', extensions: ['pfx', 'p12'] }]
        : images
            ? [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg'] }]
            : [{ name: 'Documentos', extensions: ['pdf', 'docx', 'jpg', 'jpeg', 'png', 'bmp', 'tif', 'tiff'] }]
    const result = await dialog.showOpenDialog(win, {
        properties: certificate ? ['openFile'] : ['openFile', 'multiSelections'],
        filters,
    })
    return result.canceled ? [] : result.filePaths
})

ipcMain.handle('open-path', async (_e, { targetPath }: { targetPath: string }) => {
    if (!targetPath) return false
    const err = await shell.openPath(targetPath)
    return !err
})

ipcMain.handle('show-in-folder', async (_e, { targetPath }: { targetPath: string }) => {
    if (!targetPath) return false
    shell.showItemInFolder(targetPath)
    return true
})

ipcMain.handle('base-name', (_e, { path }: { path: string }) => basename(path))

// ------------------------------------------------- certificados de Windows
//
// Los mismos que ofrece Acrobat al «Firmar con certificado»: los personales
// del usuario que tienen clave privada. Sólo se LEEN; la firma la hace el
// motor pidiéndosela a Windows, así que la clave no sale nunca del almacén
// (ni de la tarjeta, si es un DNIe).

const LIST_CERTIFICATES = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$now = Get-Date
$flags = [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]
$simple = [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName
$mail = [System.Security.Cryptography.X509Certificates.X509NameType]::EmailName
$out = @(Get-ChildItem 'Cert:\CurrentUser\My' | Where-Object { $_.HasPrivateKey } | ForEach-Object {
    $ku = $_.Extensions | Where-Object { $_ -is [System.Security.Cryptography.X509Certificates.X509KeyUsageExtension] } | Select-Object -First 1
    $canSign = (-not $ku) -or (($ku.KeyUsages -band ($flags::DigitalSignature -bor $flags::NonRepudiation)) -ne 0)
    [pscustomobject]@{
        thumbprint = $_.Thumbprint
        name = $_.GetNameInfo($simple, $false)
        issuer = $_.GetNameInfo($simple, $true)
        email = $_.GetNameInfo($mail, $false)
        notBefore = $_.NotBefore.ToString('o')
        notAfter = $_.NotAfter.ToString('o')
        subject = $_.Subject
        expired = ($_.NotAfter -lt $now)
        canSign = [bool]$canSign
    }
})
ConvertTo-Json -InputObject $out -Compress
`

/** Los que pone Windows para el inicio de sesión o el móvil: no son para firmar. */
const NOT_PERSONAL = /MS-Organization|login\.windows\.net|Microsoft Intune|Windows Azure|P2P/i

ipcMain.handle('list-certificates', () => new Promise((resolveList) => {
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    // Codificado, para que ni las comillas ni los acentos pasen por la línea de órdenes
    const encoded = Buffer.from(LIST_CERTIFICATES, 'utf16le').toString('base64')
    const ps = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true })
    let out = ''
    ps.stdout.on('data', (data) => { out += data.toString('utf-8') })
    ps.on('error', () => resolveList([]))
    ps.on('close', () => {
        try {
            const list = JSON.parse(out.trim() || '[]')
            resolveList((Array.isArray(list) ? list : [list])
                .filter((c: any) => c && c.canSign && !NOT_PERSONAL.test(`${c.issuer} ${c.name}`))
                // Los vigentes primero, y entre ellos el que caduca más tarde
                .sort((a: any, b: any) => (Number(a.expired) - Number(b.expired))
                    || String(b.notAfter).localeCompare(String(a.notAfter))))
        } catch {
            resolveList([])
        }
    })
}))

// ------------------------------------------------------- firmar desde el móvil

signServer.onFirma((dataUrl, instrumento) => {
    win?.webContents.send('phone-signature', { dataUrl, instrumento })
})

ipcMain.handle('phone-sign-start', async () => {
    // La página del móvil es el propio renderer ya compilado. En desarrollo hay
    // que haber pasado `vite build` al menos una vez.
    return signServer.abrir(process.env.DIST || '')
})

ipcMain.handle('phone-sign-stop', () => {
    signServer.cerrar()
    return true
})

app.on('will-quit', () => signServer.cerrar())

// ------------------------------------------------------- estilos de firma
//
// Como «Crear estilo de firma» de Acrobat: el logo, qué texto sale... Se guardan
// en la carpeta de datos del usuario, que una actualización no toca, y así
// cada firma nueva sale ya con el estilo de siempre.

const stylesFile = () => join(app.getPath('userData'), 'estilos-firma.json')

ipcMain.handle('signature-styles-load', () => {
    try {
        const data = JSON.parse(readFileSync(stylesFile(), 'utf-8'))
        return {
            styles: Array.isArray(data?.styles) ? data.styles : [],
            current: typeof data?.current === 'string' ? data.current : null,
        }
    } catch {
        return { styles: [], current: null }
    }
})

ipcMain.handle('signature-styles-save', (_e, data: { styles: unknown[]; current: string | null }) => {
    if (!data || !Array.isArray(data.styles)) return false
    const target = stylesFile()
    // Primero a un temporal y luego encima: un corte a medias no deja el
    // fichero roto y los estilos perdidos.
    writeFileSync(`${target}.tmp`, JSON.stringify({ styles: data.styles, current: data.current ?? null }), 'utf-8')
    renameSync(`${target}.tmp`, target)
    return true
})

// --------------------------------------------------------------- imágenes
//
// El motor estampa desde un fichero, así que una firma dibujada en pantalla
// necesita una copia en disco. Vive en el temporal y se borra al cerrar.

let imageDir: string | null = null

ipcMain.handle('save-temp-image', (_e, { dataUrl, name }: { dataUrl: string; name?: string }) => {
    const match = /^data:image\/(png|jpe?g|webp|bmp);base64,([\s\S]+)$/i.exec(dataUrl ?? '')
    if (!match) throw new Error('La imagen de la firma no es válida.')
    if (!imageDir) imageDir = mkdtempSync(join(tmpdir(), 'scannerapp-img-'))
    // La extensión real, no siempre .png: el motor abre por contenido, pero un
    // JPEG llamado .png despista a cualquiera que mire el temporal.
    const ext = match[1].toLowerCase().replace('jpeg', 'jpg')
    const safe = (name || 'imagen').replace(/[^\w-]+/g, '_')
    const file = join(imageDir, `${safe}-${Date.now()}.${ext}`)
    writeFileSync(file, Buffer.from(match[2], 'base64'))
    return file
})

app.on('will-quit', () => {
    if (imageDir) {
        try { rmSync(imageDir, { recursive: true, force: true }) } catch { /* best effort */ }
        imageDir = null
    }
})
