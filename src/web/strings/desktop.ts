export const desktopText = {
  openNodToFinishSetup: 'Open Nod to finish setup.',
  nodCouldNotStartTryAgain: 'Nod could not start. Try again.',
  yourChoiceCouldNotBeSavedTryAgain: 'Your choice could not be saved. Try again.',
  nodUsesYourMacsKeychainToProtectYour:
    'Nod uses your Mac’s Keychain to protect your saved connections. Allow access if macOS asks.',
  nodUsesYourSystemsSecureStorageToProtect:
    'Nod uses your system’s secure storage to protect your saved connections.',
  preparingYourWorkspaceAndBrowser: 'Preparing your workspace and browser.',
  openingYourSavedWorkspace: 'Opening your saved workspace.',
  yourProgressIsSaved: 'Your progress is saved.',

  aNodServerIsAComputerYou:
    'A Nod server is a computer you host, such as a cloud VM or a Mac mini, that runs your assistant.',
  checkYourDescription: 'Check your description.',
  checkYourDescriptionAndTheReport: 'Check your description and the report.',
  chooseFolder: 'Choose folder',
  chooseRuntimeFile: 'Choose runtime file',
  connectAndRestartApp: 'Connect and restart app',
  connectingToYourServer: 'Connecting to your server…',
  connectToAServer: 'Connect to a server',
  connectToYourServer: 'Connect to your server',
  continueSetup: 'Continue setup',
  editReport: 'Edit report',
  exactReportAttachment: 'Exact report attachment',
  findNodAuthTokenInTheServers:
    'Find NOD_AUTH_TOKEN in the server’s .env file. Nod saves it in this computer’s secure storage.',
  hostYourOwnServer: 'Host your own server',
  includeStartupReport: 'Include startup report',
  installWsl: 'Install WSL',
  it: 'it',
  needAServer: 'Need a server?',
  newReport: 'New report',
  nodCanSendThisReportWhileIts: 'Nod can send this report while its background service is stopped.',
  nodKeepsRunningWhenThisComputerIs:
    'Nod keeps running when this computer is off or asleep. Every device you connect shares the same chats, files and connected apps.',
  nodNeedsAnotherTry: 'Nod needs another try',
  nodRunsInThisAppTasksRun:
    'Nod runs in this app. Tasks run only while Nod is on and this computer is awake.',
  onAServer: 'On a server',
  only: 'Only ',
  onThisComputer: 'On this computer',
  or: 'or',
  recipient: 'Recipient:',
  reconnectToServer: 'Reconnect to server',
  reportAStartupBug: 'Report a startup bug',
  reportsAreTurnedOff: 'Reports are turned off',
  retrySavedStatus: 'Retry saved status',
  runNodOnACloudVm: 'run Nod on a cloud VM',
  sends: ' sends ',
  sentWithoutTheDiagnosticReport: 'Sent without the diagnostic report.',
  setupCouldNotBeOpenedTryAgain: 'Setup could not be opened. Try again.',
  showStartupLog: 'Show startup log',
  startANewReport: 'Start a new report',
  theCollectorRejectedTheReportHttpstatusValue: (httpStatus: string, value: string) =>
    `The collector rejected the report${httpStatus}. ${value}`,
  them: 'them',
  theNodTeamAtN8n: 'The Nod team at n8n',
  thePreviousReportMayAlreadyHaveBeen:
    'The previous report may already have been sent. Starting a new report can create a duplicate. Nod will first keep a local copy of the unreadable saved status.',
  theReportActionFailed: 'The report action failed.',
  theReportFormCouldNotOpen: 'The report form could not open.',
  theSendResultIsUnknownHttpstatusCheck: (httpStatus: string) =>
    `The send result is unknown${httpStatus}. Check its status before sending another report.`,
  theStartupReportIncludesTechnicalStatesCounts:
    'The startup report includes technical states, counts and error codes. It omits log text and personal details. Review it before sending. Chat and app content are not collected.',
  useTheServersHttpsAddressThroughAn: 'Use the server’s HTTPS address. Through an SSH tunnel, use ',
  useThisComputer: 'Use this computer',
  useThisComputerSwitchesBackToThe:
    'Use this computer switches back to the local assistant on this computer, with its chats and files.',
  whatHappened: 'What happened?',
  withTheTunnelsLocalPort4310By: 'with the tunnel’s local port, 4310 by default.',
  yourConnectionCouldNotBeSaved: 'Your connection could not be saved.',
  yourLocalAssistantStaysOnThisComputer:
    'Your local assistant stays on this computer, with its chats and files. Nothing moves to the server. To switch back later, open Replay onboarding… and choose Change server, then Use this computer.',
  yourReportWasSent: 'Your report was sent.',
  yourSavedConnectionCouldNotBeOpened: 'Your saved connection could not be opened.',
  yourSavedSettingsCouldNotBeOpened: 'Your saved settings could not be opened. Try again.',
} as const;
