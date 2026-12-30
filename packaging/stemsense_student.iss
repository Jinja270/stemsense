; Inno Setup Script for STEMSense Student Edition
; Compile with Inno Setup 6 (ISCC.exe packaging\stemsense_student.iss) to produce dist\STEMSense-Student-Setup.exe.
; Installs side-by-side with STEMSense Teacher Edition using isolated ports (API :8001 / Web :3001)
; and an isolated database (data\stemsense_student.db).

#define MyAppName "STEMSense Student"
#define MyEdition "student"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppURL "https://github.com/Jinja270/stemsense"
#define MyAppExeName "Launch_STEMSense_Student.bat"
#define MyAppUserModelId "STEMSense.Student"
#define MyAppDescription "Launch STEMSense Student Edition"

[Setup]
AppId={{427E8A25-D277-45C4-881A-DB2FF50E4721}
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
OutputBaseFilename=STEMSense-Student-Setup
SetupIconFile=..\assets\stemsense.ico
UninstallDisplayIcon={app}\assets\stemsense.ico
WizardImageFile=..\assets\installer\wizard_student.bmp
WizardSmallImageFile=..\assets\installer\wizard_student_small.bmp
WizardImageStretch=yes
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName} Edition
CloseApplications=yes

[Messages]
WelcomeLabel1=Install STEMSense Student
WelcomeLabel2=Sets up the keyboard-first, screen-reader accessible STEM textbook reader for live classes and offline study.%n%nRuns on ports 8001 and 3001 on localhost so it works side-by-side with STEMSense Teacher Edition.%n%nNavigate with Tab, Shift+Tab, Arrow keys, Space, and Enter. After copying files, Setup configures Python, Node.js, Chromium, and offline neural speech inside this window.

#include "stemsense_common.inc.iss"
