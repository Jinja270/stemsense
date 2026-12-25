; Inno Setup Script for STEMSense Accessible STEM Reader
; Compile with Inno Setup 6 (iscc packaging\stemsense.iss) to produce STEMSense-Setup.exe.
; Designed for keyboard-first & screen-reader accessibility:
;   - Standard Windows native controls with clear labels and access keys
;   - Zero custom mouse-only UI or splash images blocking assistive tech
;   - Delegates runtime, Chromium, venv, frontend build, and hardware-gated Kokoro setup
;     to Install_STEMSense.bat / scripts\install_windows.ps1

#define MyAppName "STEMSense"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppURL "https://github.com/Jinja270/stemsense"
#define MyAppExeName "Launch_STEMSense.bat"

[Setup]
AppId={{8D4F5B21-7C93-4A6F-B1E2-9A0C3F5D7E41}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=no
DisableWelcomePage=no
DisableDirPage=no
DisableReadyPage=no
DisableFinishedPage=no
ShowLanguageDialog=no
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=dist
OutputBaseFilename=STEMSense-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Welcome to the STEMSense Setup Wizard
WelcomeLabel2=This wizard installs STEMSense, a keyboard-first and screen-reader accessible STEM textbook reader.%n%nUse Tab, Shift+Tab, Arrow keys, Space, and Enter to navigate every step.%n%nAfter copying files, the accessible command-line bootstrapper will configure Python, Node.js, a dedicated Chromium browser, and optional offline Kokoro TTS based on your hardware.

[Tasks]
Name: "desktopicon"; Description: "&Create a desktop shortcut for STEMSense"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "startmenuicon"; Description: "Create a &Start Menu shortcut for STEMSense"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "runbootstrap"; Description: "&Run the STEMSense bootstrapper now (recommended)"; GroupDescription: "Setup actions:"; Flags: checkedonce
Name: "skipkokoro"; Description: "&Skip offline Kokoro TTS model download (use Web Speech / cloud fallback)"; GroupDescription: "Optional voice engine:"; Flags: unchecked

[Files]
Source: "..\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".git\*,.venv\*,.cache\*,data\*,runtime\*,web\node_modules\*,web\.next\*,web\test-results\*,web\playwright-report\*,packaging\dist\*,__pycache__\*,*.pyc,mindmap-out\*"

[Icons]
Name: "{group}\STEMSense"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Comment: "Launch STEMSense Accessible STEM Reader"; Tasks: startmenuicon
Name: "{group}\Install or Repair STEMSense"; Filename: "{app}\Install_STEMSense.bat"; WorkingDir: "{app}"; Comment: "Run STEMSense installer and hardware check"; Tasks: startmenuicon
Name: "{autodesktop}\STEMSense"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Comment: "Launch STEMSense Accessible STEM Reader"; Tasks: desktopicon

[Run]
Filename: "{app}\Install_STEMSense.bat"; Parameters: "-InstallDir ""{app}"" -SkipKokoro"; WorkingDir: "{app}"; StatusMsg: "Running STEMSense bootstrapper (skipping Kokoro TTS)..."; Flags: waituntilterminated; Tasks: runbootstrap skipkokoro
Filename: "{app}\Install_STEMSense.bat"; Parameters: "-InstallDir ""{app}"""; WorkingDir: "{app}"; StatusMsg: "Running STEMSense bootstrapper (checking hardware and configuring runtime)..."; Flags: waituntilterminated; Tasks: runbootstrap and not skipkokoro
Filename: "{app}\{#MyAppExeName}"; Description: "&Launch STEMSense after setup completes"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent unchecked
