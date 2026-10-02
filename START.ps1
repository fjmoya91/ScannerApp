# Hidden startup script
Set-Location "C:\Proyectos\ScannerApp"
# Start npm run dev in background and suppress output
Start-Process "npm" -ArgumentList "run dev" -WindowStyle Hidden
