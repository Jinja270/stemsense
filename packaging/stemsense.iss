; Inno Setup Script for STEMSense Accessible STEM Reader (Combined Both Edition)
; Compile with Inno Setup 6 (ISCC.exe packaging\stemsense.iss) to produce dist\STEMSense-Setup.exe.
; Designed for keyboard-first & screen-reader accessibility:
;   - Standard Windows native controls with clear labels and access keys
;   - Zero custom mouse-only UI or splash images blocking assistive tech
;   - Supports per-user (non-admin) installation via PrivilegesRequiredOverridesAllowed=dialog
;   - Delegates runtime, Chromium, venv, frontend build, and hardware-gated Kokoro setup
;     to scripts\install_windows.ps1 via embedded TNewMemo log output

#define MyAppName "STEMSense"
#define MyEdition "both"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppURL "https://github.com/Jinja270/stemsense"
#define MyAppExeName "Launch_STEMSense.bat"
#define MyAppUserModelId "STEMSense.App"
#define MyAppDescription "Launch STEMSense Accessible STEM Reader"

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
OutputDir=..\dist
OutputBaseFilename=STEMSense-Setup
SetupIconFile=..\assets\stemsense.ico
UninstallDisplayIcon={app}\assets\stemsense.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName} Accessible STEM Reader
CloseApplications=yes

[Messages]
WelcomeLabel1=Welcome to the STEMSense Setup Wizard
WelcomeLabel2=This wizard installs STEMSense, a keyboard-first and screen-reader accessible STEM textbook reader.%n%nUse Tab, Shift+Tab, Arrow keys, Space, and Enter to navigate every step.%n%nAfter copying files, the accessible bootstrapper will configure Python, Node.js, a dedicated Chromium browser, and optional offline Kokoro TTS based on your hardware.

#include "stemsense_common.inc.iss"
