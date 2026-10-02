Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\Proyectos\ScannerApp"
' Run npm run dev in background (0 is hidden)
WshShell.Run "cmd /c npm run dev", 0, False
