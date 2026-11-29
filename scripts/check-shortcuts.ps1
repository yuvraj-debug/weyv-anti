$sh = New-Object -ComObject WScript.Shell
@('Weyv Ultra.lnk', 'Weyv.lnk') | ForEach-Object {
    $p = Join-Path 'C:\Users\yuvraj\Desktop' $_
    if (Test-Path $p) {
        $l = $sh.CreateShortcut($p)
        [PSCustomObject]@{
            Name = $_
            TargetPath = $l.TargetPath
            Arguments = $l.Arguments
            WorkingDirectory = $l.WorkingDirectory
            WindowStyle = $l.WindowStyle
            IconLocation = $l.IconLocation
        }
    }
}
