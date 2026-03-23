import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

process.env.DIST = join(__dirname, '../build/renderer')
process.env.VITE_PUBLIC = app.isPackaged ? process.env.DIST : join(process.env.DIST, '../../public')

let win: BrowserWindow | null
// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']

function createWindow() {
    win = new BrowserWindow({
        icon: join(process.env.VITE_PUBLIC || '', 'electron-vite.svg'),
        webPreferences: {
            preload: join(__dirname, 'preload.js'),
        },
        width: 800,
        height: 600,
        title: "Scanner App",
        autoHideMenuBar: true
    })

    // Open DevTools for debugging (uncomment to debug)
    // win.webContents.openDevTools();

    // Log the path we're trying to load
    console.log('DIST path:', process.env.DIST);
    console.log('Loading file:', join(process.env.DIST || '', 'index.html'));

    // Test active push message to Renderer-process.
    win.webContents.on('did-finish-load', () => {
        win?.webContents.send('main-process-message', (new Date).toLocaleString())
    })

    // Handle load errors
    win.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
        console.error('Failed to load:', errorCode, errorDescription);
    });

    if (VITE_DEV_SERVER_URL) {
        win.loadURL(VITE_DEV_SERVER_URL)
    } else {
        // win.loadFile('dist/index.html')
        win.loadFile(join(process.env.DIST || '', 'index.html'))
    }
}

app.on('window-all-closed', () => {
    win = null
})

app.whenReady().then(createWindow)

// IPC Handlers

ipcMain.handle('select-folder', async () => {
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
        properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled) return null;
    return result.filePaths[0];
});

ipcMain.on('convert-file', (_, { filePath, outputDir }) => {
    launchEngine(['process', filePath, outputDir]);
});

ipcMain.on('sign-file', (_, { filePath, signaturePath, outputDir, dniFront, dniBack, coords }) => {
    launchEngine(['sign', filePath, signaturePath, outputDir, dniFront, dniBack], coords);
});

ipcMain.on('preview-file', (_, { filePath }) => {
    launchEngine(['preview', filePath]);
});

function launchEngine(customArgs: string[], coords?: { x: number, y: number }) {
    if (!win) return;

    // Parse helper args to CLI args
    // convert-file: [process, file, out] -> python app.py file out
    // sign-file: [sign, file, sig, out, dniF, dniB] -> python app.py file out --signature sig ...
    // preview-file: [preview, file] -> python app.py file . --command preview

    let cliArgs: string[] = [];
    const command = customArgs[0];
    const filePath = customArgs[1];

    if (command === 'process') {
        cliArgs = [filePath, customArgs[2], '--command', 'process'];
    } else if (command === 'sign') {
        cliArgs = [filePath, customArgs[3], '--signature', customArgs[2], '--command', 'sign'];
        if (customArgs[4]) cliArgs.push('--dni-front', customArgs[4]);
        if (customArgs[5]) cliArgs.push('--dni-back', customArgs[5]);
        if (coords) {
            cliArgs.push('--x', coords.x.toString());
            cliArgs.push('--y', coords.y.toString());
        }
    } else if (command === 'preview') {
        cliArgs = [filePath, '.', '--command', 'preview'];
    }

    let executable: string;
    let finalArgs: string[];

    if (app.isPackaged) {
        executable = join(process.resourcesPath, 'engine.exe');
        finalArgs = cliArgs;
    } else {
        const rootDir = join(__dirname, '../');
        const engineScript = join(rootDir, 'engine', 'app.py');
        executable = 'python';
        finalArgs = [engineScript, ...cliArgs];
    }

    console.log("Launching engine:", executable, finalArgs);

    const python = spawn(executable, finalArgs, {
        windowsHide: true
    });

    let stderrData = '';
    python.stderr.on('data', (data) => {
        stderrData += data.toString();
        console.error(`stderr: ${data}`);
    });

    python.stdout.on('data', (data) => {
        const lines = data.toString().split('\n');
        lines.forEach((line: string) => {
            if (!line.trim()) return;
            try {
                const event = JSON.parse(line);
                if (event.event) {
                    // Add filePath so renderer knows which one updated
                    event.filePath = filePath;
                    win?.webContents.send('conversion-event', event);
                }
            } catch (e) {
                console.log('Engine Stdout:', line);
            }
        });
    });

    python.on('close', (code) => {
        if (code !== 0) {
            const finalMsg = stderrData || `Process exited with code ${code}`;
            win?.webContents.send('conversion-event', {
                filePath,
                event: 'error',
                data: { message: finalMsg }
            });
        } else {
            if (stderrData) console.warn("Stderr with code 0:", stderrData);
        }
    });
}
