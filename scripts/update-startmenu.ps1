$sh = New-Object -ComObject WScript.Shell
$p = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Weyv.lnk'
if (Test-Path $p) {
    $l = $sh.CreateShortcut($p)
    $l.Arguments = '--settings'
    $l.WorkingDirectory = 'C:\Users\yuvraj\AppData\Local\Programs\weyv'
    $l.Save()
    Write-Output "Start menu shortcut updated at $p"
}
