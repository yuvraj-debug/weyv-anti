$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = 'C:\Users\yuvraj\Desktop\Weyv Ultra.lnk'
$psi.UseShellExecute = $true
$proc = [System.Diagnostics.Process]::Start($psi)
Start-Sleep -Seconds 3
Get-Process Weyv, pulse* -ErrorAction SilentlyContinue | Select-Object Id, ProcessName, Handles
