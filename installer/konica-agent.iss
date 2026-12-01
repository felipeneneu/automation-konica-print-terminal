#define MyAppName "Automation Pro Konica"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Automation Pro"
#define MyAppExeName "konica-agent.exe"

[Setup]
AppId={{8F6C2B4E-3F2A-4D7A-9C1B-5A9D8F102030}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\AutomationProKonica
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=..\dist\installer
OutputBaseFilename=AutomationProKonica-Setup
SetupIconFile=..\assets\logo.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "portuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\dist\konica-agent.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\presets.json"; DestDir: "{app}"; Flags: ignoreversion onlyifdoesntexist
Source: "..\.env.example"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{group}\Desinstalar {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir {#MyAppName} agora"; Flags: nowait postinstall skipifsilent

[Code]
var
  ConfigPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  ConfigPage := CreateInputQueryPage(
    wpSelectDir,
    'Configuração da Konica Minolta',
    'Informe o endereço da impressora e o usuário do operador.',
    'Esses dados serão salvos no arquivo .env da instalação e podem ser alterados depois.'
  );
  ConfigPage.Add('URL da Konica (ex: http://192.168.234.68:30083):', False);
  ConfigPage.Add('Usuário na Konica:', False);
  ConfigPage.Values[0] := 'http://192.168.234.68:30083';
  ConfigPage.Values[1] := 'automation pro';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  EnvPath: string;
  EnvContent: string;
begin
  if CurStep = ssPostInstall then
  begin
    EnvPath := ExpandConstant('{app}\.env');
    if not FileExists(EnvPath) then
    begin
      EnvContent :=
        'KONICA_URL=' + Trim(ConfigPage.Values[0]) + #13#10 +
        'KONICA_USER=' + Trim(ConfigPage.Values[1]) + #13#10 +
        'KONICA_TIMEOUT_MS=15000' + #13#10;
      SaveStringToFile(EnvPath, EnvContent, False);
    end;
  end;
end;
