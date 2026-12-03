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

# «Firmar PDF»: la misma app, lanzada con --firmar. Pregunta el PDF nada mas
# abrir y va directa a «Certificado digital», con el recuadro de la ultima vez;
# el firmado se guarda solo junto al original como <nombre>_fdo.pdf. Soltar un
# PDF ENCIMA del icono lo abre sin preguntar. Ctrl+Alt+F lo lanza desde donde sea
# (el atajo solo vale en un acceso directo del escritorio o del menu Inicio).
$SignPath = "$DesktopPath\Firmar PDF.lnk"
if (Test-Path $SignPath) { Remove-Item $SignPath }
$Sign = $WshShell.CreateShortcut($SignPath)
$Sign.TargetPath = $Target
$Sign.Arguments = "--firmar"
$Sign.WorkingDirectory = Split-Path $Target
$Sign.IconLocation = "$Target,0"
$Sign.Hotkey = "CTRL+ALT+F"
$Sign.Description = "Firmar un PDF con certificado digital (Scanner App)"
$Sign.Save()

Write-Host "Acceso directo creado en: $SignPath  (Ctrl+Alt+F)"

# «Firmar con certificado» en el boton derecho de cualquier PDF del Explorador:
# lo mismo que soltarlo sobre «Firmar PDF». Va en HKCU (solo este usuario, sin
# permisos de administrador) y bajo SystemFileAssociations\.pdf, que vale sea cual
# sea el programa que abre los PDF (Adobe, Edge...) sin tocar esa asociacion.
# MultiSelectModel=Single: con varios PDF seleccionados no sale, porque el Explorador
# lanzaria la app una vez por fichero y cada uno interrumpiria la firma del anterior.
# En Windows 11 sale en «Mostrar mas opciones» (o Mayus + clic derecho).
$Verb = "HKCU:\Software\Classes\SystemFileAssociations\.pdf\shell\ScannerAppFirmar"
New-Item -Path "$Verb\command" -Force | Out-Null
Set-ItemProperty -Path $Verb -Name "MUIVerb" -Value "Firmar con certificado"
Set-ItemProperty -Path $Verb -Name "Icon" -Value "$Target,0"
Set-ItemProperty -Path $Verb -Name "MultiSelectModel" -Value "Single"
Set-ItemProperty -Path "$Verb\command" -Name "(default)" -Value "`"$Target`" --firmar `"%1`""

Write-Host "Boton derecho de los PDF: 'Firmar con certificado'"
