import { createServer, Server, IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, normalize, extname } from 'node:path'

/**
 * Firmar desde el móvil, por la red local.
 *
 * El PC levanta un servidor mínimo mientras dura el enlace, el móvil abre la
 * hoja de firma en su navegador y devuelve el PNG. No hay internet, ni terceros,
 * ni cuentas: la app sigue siendo offline.
 *
 * **El documento NO viaja.** Al teléfono solo se le manda la hoja en blanco y de
 * vuelta llega la firma. Ni el PDF ni ningún dato del cliente salen del equipo,
 * que es lo que hace que esto sea razonable sobre una Wi-Fi cualquiera.
 *
 * El transporte está aislado a propósito detrás de `abrir()` / `onFirma()`: el
 * día que haga falta un firmante REMOTO, se cambia esto por un relé en internet
 * sin tocar ni la pantalla del móvil ni la del PC.
 */

export interface EnlaceFirma {
    url: string
    /** Las demás direcciones del equipo, por si la primera no es la buena. */
    alternativas: string[]
    token: string
    caducaEn: number
}

/** Minutos que vive un enlace. Corto: es una firma, no una sesión. */
const VIDA_MINUTOS = 10
const MAX_CUERPO = 8 * 1024 * 1024   // una firma son ~200 KB; esto es techo de sobra

const TIPOS: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
}

interface Sesion {
    token: string
    caduca: number
    /** Un enlace vale para UNA firma: al recibirla deja de servir. */
    usado: boolean
}

let server: Server | null = null
let sesion: Sesion | null = null
let temporizador: NodeJS.Timeout | null = null
let alRecibir: ((dataUrl: string, instrumento: string) => void) | null = null
/** Carpeta con el renderer ya compilado; de ahí sale la página del móvil. */
let raiz = ''

/** Quién avisa al PC de que ha llegado una firma. */
export function onFirma(callback: (dataUrl: string, instrumento: string) => void) {
    alRecibir = callback
}

/**
 * Direcciones IPv4 del equipo en su red local, la más probable primero.
 *
 * Se ordenan porque un portátil normal tiene varias —Wi-Fi, cable, adaptadores
 * de VPN o de máquinas virtuales— y las de VirtualBox o Docker no las alcanza
 * ningún teléfono. El usuario ve la primera y puede elegir otra si no cuela.
 */
function direcciones(): string[] {
    const encontradas: { ip: string; peso: number }[] = []
    const interfaces = networkInterfaces()
    for (const [nombre, lista] of Object.entries(interfaces)) {
        for (const dir of lista ?? []) {
            if (dir.family !== 'IPv4' || dir.internal) continue
            const bajo = nombre.toLowerCase()
            let peso = 0
            if (dir.address.startsWith('192.168.')) peso += 3
            else if (/^10\./.test(dir.address)) peso += 2
            else if (/^172\.(1[6-9]|2\d|3[01])\./.test(dir.address)) peso += 2
            if (/wi-?fi|wlan|inalámbric|wireless/.test(bajo)) peso += 2
            if (/ethernet|lan/.test(bajo)) peso += 1
            // Virtuales: el móvil no llega ahí ni en el mejor de los casos.
            if (/virtualbox|vmware|hyper-v|docker|wsl|loopback|tailscale|zerotier/.test(bajo)) peso -= 6
            encontradas.push({ ip: dir.address, peso })
        }
    }
    return encontradas.sort((a, b) => b.peso - a.peso).map((d) => d.ip)
}

function cerrarSesion() {
    sesion = null
    if (temporizador) { clearTimeout(temporizador); temporizador = null }
    if (server) {
        // Se apaga en cuanto deja de hacer falta: nada escuchando en la red
        // mientras no haya un enlace vivo.
        try { server.close() } catch { /* ya cerrado */ }
        server = null
    }
}

export function cerrar() {
    cerrarSesion()
}

export function estaActivo() {
    return !!sesion && !sesion.usado && Date.now() < sesion.caduca
}

/**
 * Adapta el HTML compilado para servirlo al teléfono.
 *
 * Vite compila con rutas RELATIVAS (`./assets/…`), pensadas para abrirse desde
 * un fichero. Servido en `/f/<token>`, el navegador las resuelve contra `/f/` y
 * pide `/f/assets/…`: la página salía EN BLANCO en el móvil. Se pasan a
 * absolutas.
 *
 * Y se fija el zoom: sin esto, un doble toque al firmar amplía la página y el
 * trazo se va a donde no toca.
 */
function paginaMovil(html: string) {
    return html
        .replace(/(src|href)="\.\/assets\//g, '$1="/assets/')
        .replace(
            /<meta name="viewport"[^>]*>/,
            '<meta name="viewport" content="width=device-width, initial-scale=1, '
            + 'maximum-scale=1, user-scalable=no, viewport-fit=cover" />')
}

function servirEstatico(ruta: string, res: ServerResponse) {
    // Normalizado y confinado a la carpeta del renderer: sin esto, un
    // `/../../` serviría cualquier fichero del equipo a quien esté en la red.
    const limpio = normalize(ruta).replace(/^(\.\.[/\\])+/, '')
    const destino = join(raiz, limpio)
    if (!destino.startsWith(raiz) || !existsSync(destino) || !statSync(destino).isFile()) {
        res.writeHead(404).end('No encontrado')
        return
    }
    res.writeHead(200, {
        'Content-Type': TIPOS[extname(destino).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
    })
    res.end(readFileSync(destino))
}

function recibirFirma(req: IncomingMessage, res: ServerResponse) {
    let cuerpo = ''
    let excedido = false
    req.on('data', (trozo) => {
        if (excedido) return
        cuerpo += trozo
        if (cuerpo.length > MAX_CUERPO) {
            excedido = true
            res.writeHead(413).end('Demasiado grande')
            req.destroy()
        }
    })
    req.on('end', () => {
        if (excedido) return
        try {
            const { dataUrl, instrumento } = JSON.parse(cuerpo)
            if (typeof dataUrl !== 'string' || !/^data:image\/png;base64,/.test(dataUrl)) {
                res.writeHead(400).end('Firma no válida')
                return
            }
            // Marcar ANTES de avisar: si el móvil reintenta por un timeout de
            // red, no puede colar una segunda firma con el mismo enlace.
            if (sesion) sesion.usado = true
            res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}')
            alRecibir?.(dataUrl, typeof instrumento === 'string' ? instrumento : '')
            // Un respiro para que salga la respuesta antes de apagar.
            setTimeout(cerrarSesion, 500)
        } catch {
            res.writeHead(400).end('Petición no válida')
        }
    })
}

/**
 * Abre un enlace nuevo. Si había otro, se invalida: solo un enlace vivo a la
 * vez, para que no queden puertas abiertas de firmas anteriores.
 */
export function abrir(carpetaRenderer: string): Promise<EnlaceFirma> {
    cerrarSesion()
    raiz = normalize(carpetaRenderer)

    const token = randomBytes(16).toString('hex')
    const caduca = Date.now() + VIDA_MINUTOS * 60_000
    sesion = { token, caduca, usado: false }

    return new Promise((resolve, reject) => {
        const s = createServer((req, res) => {
            const url = new URL(req.url ?? '/', 'http://localhost')
            const ruta = url.pathname

            if (!estaActivo()) {
                res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8' })
                res.end('<meta charset="utf-8"><body style="font:16px system-ui;padding:2rem">'
                    + 'Este enlace de firma ya no vale. Pide uno nuevo desde el ordenador.</body>')
                return
            }

            // La página del móvil. El token va en la ruta, así que un vistazo a
            // la URL basta para saber si es el enlace bueno.
            if (ruta === `/f/${sesion!.token}`) {
                if (req.method === 'POST') return recibirFirma(req, res)
                const html = join(raiz, 'index.html')
                if (!existsSync(html)) {
                    res.writeHead(500).end('Falta la interfaz compilada')
                    return
                }
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
                res.end(paginaMovil(readFileSync(html, 'utf-8')))
                return
            }

            // Los recursos que pide esa página (js, css, fuentes).
            if (ruta.startsWith('/assets/') || ruta === '/favicon.ico') {
                return servirEstatico(ruta, res)
            }

            res.writeHead(404).end('No encontrado')
        })

        s.on('error', reject)
        // Puerto 0: lo elige el sistema. Uno fijo choca con lo que sea que el
        // usuario tenga levantado.
        s.listen(0, '0.0.0.0', () => {
            const puerto = (s.address() as { port: number }).port
            const ips = direcciones()
            if (!ips.length) {
                cerrarSesion()
                reject(new Error(
                    'El equipo no está conectado a ninguna red local. '
                    + 'Conéctate a la misma Wi-Fi que el teléfono.'))
                return
            }
            server = s
            temporizador = setTimeout(cerrarSesion, VIDA_MINUTOS * 60_000)
            const enlace = (ip: string) => `http://${ip}:${puerto}/f/${token}`
            resolve({
                url: enlace(ips[0]),
                alternativas: ips.slice(1).map(enlace),
                token,
                caducaEn: caduca,
            })
        })
    })
}
