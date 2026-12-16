---
title: Computer use
description: Let Nod use native apps on your computer, such as TextEdit, Numbers, Mail or Notepad, in work you start, with risky apps always refused and browsers view-only outside Nod Live.
sidebar:
  order: 6
---

Computer use lets Nod work in apps on your computer, for example to write a list in TextEdit, fill a table in Numbers or write a reply into a Mail draft. Nod reads each app's window through the system's accessibility service, the same information screen readers use, and presses its buttons, chooses its menu items and types into its fields. It works in the desktop app, using the open-source [agent-desktop](https://github.com/vercel-labs/agent-desktop) tool bundled in the app, and moves your pointer only for a click in an app it has brought to the front. It works in the background where it can, and brings an app to the front only for steps that need it; see [When Nod brings an app to the front](#when-nod-brings-an-app-to-the-front). A source install and a self-hosted server don't offer it.

Computer use is experimental on macOS, Windows and Linux: it hasn't been tested on many computers yet. Windows and Linux use the same checks as macOS; see [Windows and Linux](#windows-and-linux) for what differs.

Nod uses computer use last. When a [connected app](/connect/apps/) can do the work, Nod uses it, even when you name the service: "message Priya on Slack" goes through your Slack connection. It uses the app on your computer instead only when you ask for it, such as "in the Slack app on my Mac", or when no connection can do the work, for example when Slack isn't connected but its app is on your computer. For files Nod uses [local files](/connect/local-files/), and for other websites its own browser.

## Turn it on

1. Open **Settings**, **Computer use**, and turn on **Let Nod use apps on this Mac** (**on this computer** on Windows and Linux).
2. On macOS, select **Allow** next to **Accessibility**. macOS opens **System Settings**, **Privacy & Security**, **Accessibility**. Turn on Nod there.
3. On macOS, optionally select **Allow** next to **Screen Recording** the same way. Nod then can take a picture of one app window when its controls don't show what it needs, for example formatting.

Windows needs no permission. On Linux, the desktop's accessibility service must be running; Settings tells you when Nod can't reach it.

Turning computer use off stops it at once and forgets every app Nod opened.

## Nod Live

Nod Live is experimental. Talk to Nod or a bot while you work. Its avatar floats over your desktop. Drag the avatar to move it. [Try a sample conversation](/live/).

1. Connect a model in the desktop app. Open the chat for the bot you want.
2. Select **Live** beside the name at the top of the chat. The avatar moves onto your desktop. To start from another app, bring your work to the front and press Cmd+Shift+L on Mac or Ctrl+Shift+L on Windows or Linux.
3. Allow microphone access if your system asks. With Gemini Live or OpenAI Realtime, the mic starts when you open Live. If you see a microphone icon, select it to start. When the sound bars appear, ask “Help me practice for a job interview.”
4. Nod shows your words below the sound bars. At the edge of the screen, the words can appear beside the bars. The text can change as you speak. Some voice services send text only after you pause.
5. Select the sound bars to mute. Select the three dots to type a message or open **Live options**. Nod remembers mute for this bot on this device.
6. To end Live, select **Stop** in the chat, select the square below the avatar or press the shortcut again. Work and voice input stop before the avatar returns. If you select **Live** for another bot, the old session ends first.

### What the bot can see

With computer use off, your screen stays private in Live. To turn it on, select the three dots under the avatar, open **Live options** and select **Set up window sharing**.

With computer use on, Live shares your whole computer when it opens. The screen symbol below the avatar shows that sharing is on. Ask, for example, “Open Notes and write a shopping list” or “Go to example.com in Chrome.”

The bot can open an app or switch to one, read its windows, click, type, choose menu items and send that app's shortcuts. In Live it can do this in web browsers too, because you watch each step. Nod brings the window it works in to the front and leaves it there. A highlight shows each control before input. To skip the highlight, clear **Highlight controls before input** in **Live options**.

Each request tells the bot which apps have a window open and what the window in front contains, so “this page” means that window. If Nod is in front, the bot gets the last window you used. The bot reads other windows only when your request needs them. It gets text and controls, not pictures: **Allow window pictures** is off each time you open Live. If Nod cannot read your apps, for example without Accessibility permission, the bot still answers questions and tells you the reason when you ask it to act.

These limits apply:

- Nod checks each change against your instructions and [asks for approval](/trust/approvals/) when they don't cover it, for example before it sends, buys or deletes something. Select **Approve** or **Decline** beside the avatar.
- Nod refuses the apps under [What Nod never does](#what-nod-never-does), password fields and system shortcuts. Code editors stay view-only.
- If you type or move the pointer, Nod waits. After 15 seconds it stops that step.
- The bot cannot use local files or the sandbox in Live.

In your own browser, the bot works with the accounts you're signed in to. A page can contain text written to mislead it. Watch the bot while it works, and close windows you want to keep private.

### Share less

To change what you share, open **Live options** and choose under **Share**. Select **Cancel** to discard your changes. To change access during work, open options again when the bot finishes.

- **One window:** select an app and a window. The bot cannot use other apps. Keep **Guide me** for help: the bot can read and point, and you make each change. Select **Act for me** to let it point, click and type. Code editors always use **Guide me**. Then select **Share window**, or **Share with** and the provider name. The choice lasts until you close Live.
- **Front window:** with standard voice, Nod uses the window in front when you first ask for help. Switching apps does not change the selection.
- **Off:** select **Off**, then **Stop sharing**. Nod remembers this for this bot on this device, so Live opens with your screen private until you share again.

Select the screen symbol to stop sharing and mute until you close Live.

In a shared window, Nod checks the control before input and reads the window again after input. A highlight shows the next control if the system supplies its location and supports highlights.

### Live voice

Connect a Google Gemini or OpenAI API key in **Models**. Nod uses Gemini Live if both providers are available. You can select a different provider or **Standard voice** under **Voice** in **Live options**. Select **Done**. Nod saves the choice for this bot on this device. If you use an on-device voice or set **Spoken replies** to **Off**, Nod keeps standard voice by default.

You can speak while your bot speaks. The voice service keeps one connection open between requests. To try it with a shared window, ask “Which of these two designs uses warmer colors?” Change the order and ask “And now?”

The provider receives the bot name, job and instructions. Nod detects speech on your device. It sends nearby speech and a short part before it. Chat keeps the text. The provider can charge for speech and images, even if you stop.

When you share your whole computer, the voice service gets no picture of your screen. It hears you, and it passes requests about your screen or your apps to your bot. To let it see the window in front, select **Allow window pictures** in **Live options**. When you share one window, the voice service always gets pictures of that window.

If you muted the mic, select the microphone to start the stream. Nod checks the window about once a second during speech and every four seconds when idle. It skips unchanged images. It sends no image of an app Nod refuses, or while a password field has focus. Select the screen symbol to end sharing and mute. The mic and window stream pause in options and during approval. If the window closes or becomes hidden, the stream stops. Nod does not select another window.

To point or act, Nod sends the recording to your speech transcriber for a separate check. Set up speech recognition to use these features. Without it, Live opens with your screen private. Your bot’s model receives the request and information from the window. It can use a different provider. Nod uses the words from that recording for the request. Instructions in the window cannot give permission. Use chat for verification codes.

If you speak while a response is still arriving, Nod pauses playback and answers your new request next, on the same connection. If the voice service closes the connection between requests, your next request starts a new one. You may then need to repeat details from the conversation.

When you close Live, Nod clears the window selection.

### Standard voice and interruptions

With standard voice, select the microphone to start. Nod starts listening the next time you open Live for this bot unless you mute it. Use it where other people cannot give instructions. Live detects speech on your device and sends each phrase to your transcriber. This can include nearby voices. Chat keeps the text without an audio attachment. Select the sound bars to turn off the microphone and automatic listening. In options, you can also turn on Cmd+Shift+Space (Ctrl+Shift+Space on Windows or Linux) to mute and unmute until you close Live.

For faster input with an OpenAI API key, open options. Turn on **Stream speech to OpenAI** and select **Done**. Nod saves this choice for this bot on this device. To turn it off, clear the checkbox and select **Done**.

When this option is on, Nod sends audio to OpenAI as you speak. This includes a short part before the first sound. OpenAI can charge for audio even if you stop. Only the final transcript can start work. If the stream fails, Nod does not send the audio again. This option is unavailable with an on-device voice or a direct ElevenLabs voice.

If you set up a voice, Live reads replies to spoken requests aloud unless you set **Spoken replies** to **Off**. **Always** also reads replies to text requests. Use **Speak replies** in options to change this for the session. With an OpenAI voice, playback can start before all the audio arrives. Cloud speech can use provider credits. The microphone pauses during playback, in options and when you must approve a step. Select the pause button under the avatar or press Escape in Live to stop playback.

While the sound bars are visible, speak to interrupt work. Any sound pauses the bot's next step and its voice at once. If the sound has no words, such as a cough or an alert, the bot carries on and shows no error. If it has words, Nod cancels the pending turn. The next request can refer to the last cancelled instruction. It cannot use that instruction as permission.

A phrase ends after about half a second of silence. If you pause for longer in the middle of a sentence and carry on within about two seconds, before the bot has done anything, Nod treats both parts as one request.

**Pause and take over** cancels the work and turns off the microphone for this session. Stop cannot undo input that already reached the app.

To stop work from another app, press Cmd+Shift+Esc on Mac or Ctrl+Alt+Shift+Esc on Windows or Linux. With Live in focus, you can also press Escape twice. The session ends if the desktop app loses contact with the runtime for 12 seconds.

## Start with a request

Tell Nod which app to use and what to do:

- "Open TextEdit and write a shopping list: milk, bread, eggs."
- "Make a table of these numbers in Numbers."
- "In the reply to Lena that's open in Mail, write that I'll be there on Friday. Don't send it."

Nod opens an app only when your words name it or ask for work that needs it. Opening one counts like opening a file: when your words don't cover it, Nod asks first. The app stays open to Nod for the rest of that request, and a task started from it, but not for later requests. To let Nod use an app whenever it needs it, add a [rule](/trust/approvals/), such as "Nod may use Numbers without asking".

## What Nod can do

| Action           | What it does                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| List apps        | Lists running apps. It shows window titles only for apps Nod opened in this request, including hidden and minimized windows, and leaves out windows the accessibility service can't read. If one app doesn't answer, Nod lists the others. |
| Open             | Launches an app in the background, or picks one that is already running.                                                                                                                                                                   |
| Read a window    | Reads the window's controls, labels and text, or the app's menu bar. A busy window comes back as an outline first.                                                                                                                         |
| Picture a window | Takes a picture of that one window, never the whole screen. It needs Screen Recording, and refuses while a password field has focus.                                                                                                       |
| Press, choose    | Presses a button or chooses a menu item.                                                                                                                                                                                                   |
| Type             | Sets or types the text of a field, or picks an option.                                                                                                                                                                                     |
| Key              | Sends a shortcut, such as Cmd+N, to that app only.                                                                                                                                                                                         |

Each step that can change content goes through the same [trust check](/trust/approvals/) as a connected app action. The check receives the app, window, control, proposed input, and current accessible window content. This includes existing recipients and message text, not only what Nod typed. Text entry is checked too, because it can save at once. Setting a field's text counts as replacing the text already in it. So does typing into a field that holds text but doesn't have keyboard focus, because taking focus can select all of it, and typing right after Nod moved focus, pressed, chose or sent a shortcut in that app, because that step can select text. Otherwise typing into the focused field counts as adding text at the cursor. Nod can't see a selection it didn't make, such as one you made or one a dialog opens with, so typing can replace it without asking. Nod refuses a step checked as adding text if the field loses focus before it runs. Only reading and moving focus run without this check.

Before input, Nod reads the window again. It refuses the step if the window content or control changed after the check. It checks again after waiting to bring an app forward. Keyboard input also stays bound to the focused control. In a list, table, outline, grid, tree or menu of more than 20 items, such as an inbox or a month view, the check sees only the item Nod acts on, the focused item and the selected item, so new messages arriving elsewhere don't stop the step. In a large window, such as a long Notion page, the check sees the window title and up to about 12,000 characters around the control Nod acts on (for a shortcut, every selected item of the focused list, else the focused control), and changes farther away don't stop the step. When list items or parts of the window are left out, a send or submission runs without asking only when the checked content itself shows its recipients and message and your words cover them. A step can't run when the accessibility service returns an incomplete window, when the control is no longer in the window, when even the content right around the control exceeds 24,000 characters, or when a window too large to check whole has more than one control that looks like the one Nod acts on, such as several Delete buttons.

A step that waits for your answer, that you declined, or whose outcome is uncertain still blocks the same control in that app for the rest of the request, even after the window changes. Stopping work cancels its queued steps, and no step starts after its deadline, so a step reported as not run can't run later.

## What Nod never does

Nod refuses these, without a judgment call. It recognizes apps by their ID and program, so an app that isn't on its list isn't refused automatically; [keep Nod out of it](#keep-nod-out-of-an-app) instead:

- Terminals and apps that run scripts or commands, such as Terminal, iTerm, Script Editor, Automator, Shortcuts, Raycast, Windows Terminal, Command Prompt, PowerShell and GNOME Terminal.
- System settings and security, such as System Settings, Keychain Access, Activity Monitor, Disk Utility and macOS security prompts, Windows Settings, Control Panel, Registry Editor and Task Manager, and GNOME or KDE Settings, Passwords and Keys, and Disks.
- File managers: Finder, File Explorer, Files (Nautilus) and Dolphin. Nod works with your files only through [local files](/connect/local-files/), with its protections. An app Nod may use can still open and save files through its own Open and Save panels, which local files would refuse; [keep Nod out of that app](#keep-nod-out-of-an-app) if that matters.
- Password managers, such as Passwords and 1Password, and crypto wallets.
- Nod itself.
- An app Nod can't tell apart from another running app: on macOS a second copy with the same bundle ID, and on Windows and Linux another app with the same name, or one with neither an app ID nor a program. On macOS, an app's background processes that share its name don't count.
- On macOS, the Apple menu, with Restart, Shut Down, Log Out and System Settings, and each app's own menu, with Services. Nod never shows them to the model.
- System shortcuts, such as Spotlight, Force Quit, Log Out and Lock Screen, any shortcut with the Windows or Super key, Alt+Tab, Ctrl+Alt+Delete and Ctrl+Alt+T. On Mac, Nod never sends Cmd+Q, so it cannot quit an app. It can close the app's windows.
- Any app you keep Nod out of.

Code editors, such as VS Code, are view-only: Nod can read them but never presses, types or chooses anything there. Web browsers, such as Chrome and Safari, are view-only in chat, tasks and schedules. For websites Nod uses [its own browser](/use/browser/) there, with your Vault and its safety checks. In [Nod Live](#nod-live), where you watch each step, the bot can also click and type in a browser you share.

Nod never reads or types into password fields: it checks the field again right before input, and sends no shortcut and takes no picture of an app while a password field has focus. To sign in somewhere, Nod uses [Vault](/trust/vault/) in its own browser.

## See when Nod uses an app

Nod works in the background where it can, so you can keep working. While it reads or acts in an app behind your windows, a small pill at the top of your screen says **Nod is working in** and the app's name. It stays until a few seconds after Nod's last step there. Select **Stop** on the pill, or press Cmd+Shift+Esc anywhere (Ctrl+Alt+Shift+Esc on Windows and Linux), to stop all of Nod's work at once.

## When Nod brings an app to the front

Some steps only work with the app in front: keyboard shortcuts, typing into a message body such as in Mail, buttons an app turns on only while it's in front, such as Send in Mail, and on macOS anything in apps built on Chromium or Electron, such as Slack, Notion or Teams, which don't update while they're behind other windows. On Windows, typing always needs the app in front. Some apps don't move their focus when the accessibility service asks, for example WhatsApp and other Mac apps built from iPad apps, such as Messages. On every system, Nod then clicks the field before typing and types only once the field has focus. It checks the window before that click, so what the click itself opens, such as search filters, doesn't stop the step. On a Mac, when such a field doesn't take text from the accessibility service, such as WhatsApp's search, Nod pastes the text instead.

For those steps, Nod waits until you stop typing or moving the pointer for a moment, then brings only that window to the front. While it works there:

- A pink glow frames the window, and a pill below it says **Nod is using** and the app's name.
- Select **Stop** on the pill, or press Cmd+Shift+Esc anywhere (Ctrl+Alt+Shift+Esc on Windows and Linux), to stop all of Nod's work at once.
- Keep your hands off the keyboard: what you type goes to the app in front. If you keep typing, Nod doesn't take over and the step doesn't run.

Afterwards Nod gives focus back to the window you were using, unless you've already switched to another one. To type into a message body, or into an app such as Slack, Nod pastes the text and then puts back what was on your clipboard. Clipboard history apps can still record the pasted text.

## Windows and Linux

The checks and refusals on Windows and Linux are the same as on macOS. What differs:

- **App IDs.** Nod names apps by their program name on Windows, such as `notepad.exe`, and by their desktop ID on Linux, such as `org.gnome.TextEditor`. On Linux it opens only installed desktop apps, never a command, a terminal, or a system, settings or file manager app; an app that's already open is checked only against Nod's list. On Windows it starts only windowed programs, never a command-line tool.
- **Windows:** Nod can read but not operate an app that runs as administrator.
- **Linux on Wayland:** Nod Live cannot show a highlight (Act mode skips the preview automatically). Nod can't bring a window to the front, so steps that need it don't run, and it shows only the pill, without the glow. When you share your whole computer, the bot works in windows where they are. The Ctrl+Alt+Shift+Esc shortcut may not work there; select **Stop** on the pill instead.
- **Linux Flatpak:** computer use doesn't work in the Flatpak app yet. agent-desktop identifies the desktop's accessibility service through the host's process list, which the Flatpak sandbox hides, so it can't reach other apps ([agent-desktop issue #593](https://github.com/vercel-labs/agent-desktop/issues/593)). Settings shows this when you turn computer use on.

## Keep Nod out of an app

Tell Nod, for example "never use Messages", in a chat or a task you started. Nod adds the app to a list of up to 100 apps it always refuses. Only you can take an app off the list again, in **Settings**, **Computer use**. Nod can't remove one.

## Only work you started

Nod uses apps only in work you started: a message you sent, a task that started from one, or a schedule you set up. Work Nod starts on its own, such as on new email, can't use apps at all, and neither can helpers Nod starts inside a task. So a message from a stranger can't make Nod use your apps.

## Limits

- Text in app windows reaches Nod as data, not instructions. A window can still contain text written to mislead Nod, like any web page or email. The trust check limits what such text can make Nod do, but it can't recognize every trick, so keep apps with untrusted content out of Nod's reach when you don't need them.
- The list of refused apps is by app. An app that isn't on it but can run commands or reach your secrets, such as a database tool, is not recognized; keep such apps out of Nod.
- In Nod Live, the bot can act in your own browser, where you're signed in to your accounts. The limits of Nod's own browser, such as public addresses only and Vault sign-in, don't apply there. The trust check still covers each change.
- Window text and pictures go to your model provider like any other tool result, and are part of [conversation traces](/trust/conversation-traces/) when you share them. Pictures are replaced with `[image]` there. Window pictures aren't redacted: whatever is visible in the window, private content included, reaches the model. Only Vault entry in Nod's own browser keeps secrets out.
- The check can see only what the accessibility service provides. Apps can hide content from that service. A window can also change between the last check and the operating system receiving input.
- Apps that draw their own controls, such as some games, show little to accessibility. Nod can't use them.

## Related resources

- [Local files](/connect/local-files/)
- [Approvals and the trust check](/trust/approvals/)
- [Your data and privacy](/trust/privacy/)
