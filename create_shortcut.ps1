# Deja el acceso directo del escritorio apuntando a la app compilada MAS RECIENTE.
#
# Hay dos sitios posibles porque electron-builder no puede escribir en 'dist' si
# la app esta abierta, y entonces se acaba compilando en 'dist2'. Se coge la mas
# nueva, no una fija: apuntar siempre a 'dist2' dejo el icono del escritorio
# abriendo durante un mes una version vieja, sin que se notara.
#
# IMPORTANTE: hay que volver a ejecutar esto DESPUES DE CADA COMPILACION, o el
# acceso directo se queda clavado en la copia anterior.
$Candidates = @(
    "C:\Proyectos\ScannerApp\dist\win-unpacked\Scanner App.exe",
    "C:\Proyectos\ScannerApp\dist2\win-unpacked\Scanner App.exe"
)

$Found = $Candidates | Where-Object { Test-Path $_ }
$Target = $Found | Sort-Object { (Get-Item $_).LastWriteTime } -Descending | Select-Object -First 1

if (-not $Target) {
    Write-Error "No hay ninguna compilacion. Ejecuta antes: npm run build"
    exit 1
}

if ($Found.Count -gt 1) {
    Write-Warning "Hay $($Found.Count) compilaciones. Se usa la mas reciente; las otras sobran:"
    $Found | Where-Object { $_ -ne $Target } | ForEach-Object {
        Write-Warning "  $_  ($((Get-Item $_).LastWriteTime))"
    }
}

$WshShell = New-Object -ComObject WScript.Shell
$DesktopPath = [System.Environment]::GetFolderPath('Desktop')
$ShortcutPath = "$DesktopPath\ScannerApp.lnk"

if (Test-Path $ShortcutPath) { Remove-Item $ShortcutPath }

$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $Target
$Shortcut.WorkingDirectory = Split-Path $Target
# El icono, del PROPIO ejecutable: si se toma de public\icon.ico, el acceso
# directo puede ensenar un icono que la app compilada ya no lleva dentro.
$Shortcut.IconLocation = "$Target,0"
$Shortcut.Description = "Scanner App"
$Shortcut.Save()

Write-Host "Acceso directo creado en: $ShortcutPath"
Write-Host "Apunta a: $Target"
