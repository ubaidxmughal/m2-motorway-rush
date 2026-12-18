# Tells Windows to run Unreal Engine on the high-performance (NVIDIA) GPU instead of Intel UHD.
# Same as Settings > System > Display > Graphics > "High performance" for each app.
$engine = "$env:USERPROFILE\Epic Games\UE_5.9\Engine\Binaries\Win64"
$apps = @("$engine\UnrealEditor.exe", "$engine\UnrealEditor-Cmd.exe", "$engine\UnrealEditor-Win64-DebugGame.exe")
$key = "HKCU:\Software\Microsoft\DirectX\UserGpuPreferences"
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
foreach ($a in $apps) {
    New-ItemProperty -Path $key -Name $a -Value "GpuPreference=2;" -PropertyType String -Force | Out-Null
    Write-Host "High-performance GPU set for $a"
}
