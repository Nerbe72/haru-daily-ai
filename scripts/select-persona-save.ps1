$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class ForegroundWindow : IWin32Window {
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    public IntPtr Handle { get; private set; }

    public ForegroundWindow() {
        Handle = GetForegroundWindow();
    }
}
"@

$dialog = [System.Windows.Forms.SaveFileDialog]::new()
try {
    $dialog.Title = "페르소나 저장 위치 선택"
    $dialog.FileName = $env:PROJECTF_EXPORT_FILENAME
    $dialog.Filter = "ProjectF 페르소나 (*.projectf.json)|*.projectf.json"
    $dialog.DefaultExt = "projectf.json"
    $dialog.AddExtension = $true
    $dialog.CheckPathExists = $true
    $dialog.OverwritePrompt = $true
    if ($dialog.ShowDialog([ForegroundWindow]::new()) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.FileName)
    }
} finally {
    $dialog.Dispose()
}
