; Inno Setup 6 script for STEMSense Accessible STEM Reader
#define MyAppName "STEMSense"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppExeName "Launch_STEMSense.bat"

[Setup]
AppId={{8F9F4A5B-1C2D-4E3F-9A0B-5C6D7E8F9012}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
OutputDir=..\dist
OutputBaseFilename=STEMSense-Setup
Compression=lzma
SolidCompression=yes
WizardStyle=classic

[Files]
Source: "..\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".venv\*,web\node_modules\*,web\.next\*,.env,.cache\*,models\kokoro\*,.git\*,dist\*,playwright-report\*,test-results\*"

[Icons]
Name: "{group}\Launch {#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Run]
Filename: "{app}\Install_STEMSense.bat"; Description: "Configure Python environment, hardware TTS probe, and web build"; Flags: postinstall shellexec waituntilterminated
