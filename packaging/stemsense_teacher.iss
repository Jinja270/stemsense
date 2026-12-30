; Inno Setup Script for STEMSense Teacher Edition
; Compile with Inno Setup 6 (ISCC.exe packaging\stemsense_teacher.iss) to produce dist\STEMSense-Teacher-Setup.exe.
; Installs side-by-side with STEMSense Student Edition using isolated ports (API :8000 / Web :3000)
; and an isolated database (data\stemsense_teacher.db).

#define MyAppName "STEMSense Teacher"
#define MyEdition "teacher"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppURL "https://github.com/Jinja270/stemsense"
#define MyAppExeName "Launch_STEMSense_Teacher.bat"
#define MyAppUserModelId "STEMSense.Teacher"
#define MyAppDescription "Launch STEMSense Teacher Edition"

[Setup]
AppId={{B59A8847-C2C3-46CF-A5F2-8859B4687475}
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
OutputBaseFilename=STEMSense-Teacher-Setup
SetupIconFile=..\assets\stemsense.ico
UninstallDisplayIcon={app}\assets\stemsense.ico
WizardImageFile=..\assets\installer\wizard_teacher.bmp
WizardSmallImageFile=..\assets\installer\wizard_teacher_small.bmp
WizardImageStretch=yes
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName} Edition
CloseApplications=yes

[Messages]
WelcomeLabel1=Install STEMSense Teacher
WelcomeLabel2=Sets up classroom hosting, live sync rooms, chapter management, and student doubt triage.%n%nRuns on ports 8000 and 3000 with LAN hosting enabled so it works side-by-side with STEMSense Student Edition.%n%nNavigate with Tab, Shift+Tab, Arrow keys, Space, and Enter. After copying files, Setup configures Python, Node.js, Chromium, and offline neural speech inside this window.

#include "stemsense_common.inc.iss"
