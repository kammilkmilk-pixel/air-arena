' Silent launcher for Air Arena (no CMD/PowerShell window flash).
Option Explicit
Dim fso, shell, scriptDir, ps1, args, i, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1 = fso.BuildPath(scriptDir, "ensure-dev-server.ps1")

args = ""
If WScript.Arguments.Count = 0 Then
    args = "-Open"
Else
    For i = 0 To WScript.Arguments.Count - 1
        args = args & " " & WScript.Arguments(i)
    Next
End If

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """ " & Trim(args)
shell.Run cmd, 0, False
