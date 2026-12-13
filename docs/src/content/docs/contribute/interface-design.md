---
title: Interface design
description: The colors, type, spacing and icons Nod's interface uses, the rules that keep it simple, and how to check a UI change.
sidebar:
  order: 7
---

This page lists the design rules for Nod's web and desktop interface, and how to check a UI change before you open a pull request.

Nod follows the [n8n brand system](https://guidelines.n8n.design/): neutral gray surfaces, pink primary actions and clear text. Nod keeps its own symbol. It's a product mark, not a copy of the n8n logo.

## Keep it simple

Chat is the main work area. Tasks, schedules, apps, channels and the Vault support it. Keep navigation and results clear, and keep decoration out of active work.

| Do                                                      | Don't                                                   |
| ------------------------------------------------------- | ------------------------------------------------------- |
| Let the content speak for itself                        | Add eyebrow labels above titles                         |
| Use a title only when it adds something                 | Write titles that restate what the screen already shows |
| Keep text short, with little text per screen            | Explain a control that's already clear                  |
| Show a state with an icon or text, plus its color       | Let color alone carry a state or a safety decision      |
| Keep statuses, tabs and navigation items clear controls | Style controls as marketing capsules                    |

## Build a view

Use Vue 3 and TypeScript for web and desktop views. First find a view that does the same job. Use its controls and layout. Keep the shared parts in `src/web`.

| For this work                                           | Start here                                                             |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| Buttons, fields, search, selection, loading and notices | `design/ui.tsx`                                                        |
| Dialogs, popovers and menus                             | `design/overlays.tsx` and `design/action-menu.tsx`                     |
| Tabs, tooltips and search with a list of choices        | `design/tabs.tsx`, `design/tooltip.tsx` and `design/search-picker.tsx` |
| Icons, keyboard controls and short notifications        | `design/icons.tsx` and `design/controls.tsx`                           |
| Text that appears on the screen or in a screen reader   | `strings/common.ts` and the feature files in `strings/`                |
| Color, type and spacing                                 | `theme.css` and the shared control styles                              |

Only the design layer imports the n8n design system, Reka UI and Lucide. Nod uses n8n controls where they fit. The shared wrappers keep the size, focus style and theme consistent. If a control needs a new state, add a typed option to the shared control. Keep page data, API calls and feature rules out of this layer.

Use a typed function for a view with no local state. In these functions, Vue can pass listeners to the root element. Use `onValueChange` for a callback that takes a value. A browser `change` event can call `onChange` with an event object when an input loses focus. Check text entry with Tab and Enter.

Use `defineView` for a view that needs Vue state, a lifecycle hook or a slot. Read props in the render function or in `computed` so the view uses the latest values. If an action needs the current selection after it closes a panel, read the selection before you close the panel. This example goes in `src/web/components`.

```tsx
import { computed } from 'vue';
import { Button } from '../design/ui';
import { defineView } from '../lib/view';
import { commonText } from '../strings/common';

type SaveProps = {
  busy: boolean;
  onSave(): void;
};

export const SaveAction = defineView(function SaveAction(props: SaveProps) {
  const label = computed(() => (props.busy ? commonText.saving : commonText.save));
  return () => (
    <Button type="button" disabled={props.busy} onClick={props.onSave}>
      {label.value}
    </Button>
  );
});
```

- Use a feature string for a specific action or message. Use a common string only when it has the same meaning in each view. Give a message with variables a function with typed parameters. Keep the full sentence together. Keep API values and user content separate from the catalog.
- Use `Field` to connect the label and hint to a control. Give each icon button an accessible name. Use `onInput` to read text as it changes. Use `onChange` for a file selection.
- Calculate totals inside `computed`. Keep the render function free of changes to those totals. Switch filters twice and check that the same records give the same counts.
- Use `lengthStyle` from `src/web/lib/view.ts` for a measured CSS length, such as `width: lengthStyle(width.value)`. Vue does not add units to a number. The type check rejects numbers other than zero for common CSS lengths.
- Use `trackResize` from `src/web/lib/track-resize.ts` for a panel resize handle. Check the arrow keys and drag the handle. If the pointer loses capture, the view must save the width only once.
- Keep a request in the page or a composable in `hooks/`. Use `usePageData` for page reads. Pass a getter when the path can change. Stop timers, listeners and requests when the view closes. Discard results for a previous owner or record.
- Check the loading, empty, error and ready states. Keep the service reason in errors and remove secrets. Render untrusted text as a child. Use `SandboxedFrame` for HTML artifacts.

Run `pnpm run check` before you finish. The architecture check reports inline JSX text and labels, direct imports of design libraries outside the design layer, unsafe HTML attributes and literal CSS colors outside the theme. Also review text that comes from functions and data. The check cannot tell which values a person will see.

## Keep startup small

Create the contents of a tooltip or message menu when the person first opens it. Check that the first menu item gets focus and that Escape returns focus to the button.

The Reka UI patch prevents a closed dialog from keeping its elements in memory. When you update Reka UI, test without the patch first. Open and close the feedback dialog many times. Run garbage collection and compare the element and listener counts after each group of checks. Remove the patch if the counts stay stable without it.

Import n8n controls through `src/web/design/n8n.ts`. The web app and desktop launcher build this file first. This keeps unused editors, parsers and menus out of the controls. Nod supplies the icons through `design/icons.tsx`. The package patch keeps only the check, minus and spinner icons inside the n8n controls. Check these icons when you change the package version or add a control.

Load a page and its styles when the page opens. See `pages/settings.ts`. Keep chat imports in `workspace.tsx` so the access, setup and payment screens can open without the editor. Keep the view and icon factories free of side effects. The build can remove calls that create unused controls.

Run `pnpm run build`. The build counts each entry script and its static imports once, before compression. The limit is 625,000 bytes for the web app and 325,000 bytes for the desktop launcher. If a build exceeds a limit, check which imports added code. Also check the scripts that the browser loads when you open chat. A dynamic import can move the cost to that step.

## Color

The palette lives in [`src/web/theme.css`](https://github.com/n8n-io/nod/blob/main/src/web/theme.css). Page styles use its variables. Don't add page-specific colors.

| Role                 | Variable                 | Light                    | Dark                  |
| -------------------- | ------------------------ | ------------------------ | --------------------- |
| Canvas               | `--background`           | `--white` (#fafafa)      | `--black` (#191919)   |
| Sidebar              | `--sidebar`              | #f5f5f5                  | #1f1f1f               |
| Raised surface       | `--surface`              | `--gray-0` (#fff)        | `--gray-90` (#242424) |
| Inset surface        | `--surface-inset`        | `--gray-20` (#eaeaea)    | `--gray-85` (#353535) |
| Main text            | `--foreground`           | `--black`                | `--white`             |
| Secondary text       | `--text-secondary`       | `--gray-80` (#464646)    | `--gray-30` (#d6d6d6) |
| Muted text           | `--muted-foreground`     | `--gray-70` (#676767)    | `--gray-40` (#bfbfbf) |
| Primary action       | `--primary`              | `--brand-pink` (#ff91ac) | `--brand-pink`        |
| Text on primary      | `--primary-foreground`   | `--black`                | `--black`             |
| Selected surface     | `--accent-soft`          | `--pink-10` (#ffe8ec)    | `--pink-80` (#5a0026) |
| Link and focus       | `--link`, `--ring`       | `--pink-70` (#87003c)    | `--brand-pink`        |
| Sent message         | `--chat-sent`            | `--pink-20` (#ffd0d9)    | `--pink-80`           |
| Text on sent message | `--chat-sent-foreground` | `--black`                | `--white`             |

In a bot's chat, `.app-shell` carries `data-tone` with its 3D avatar's color, and `theme.css` derives the accent, link, primary, sent-bubble, selection, focus and pink chart variables from it, while the canvas and surfaces stay neutral. So a chat element follows the bot's color only if it uses these variables: never write `--brand-pink`, a `--pink-*` step or a pink hex in chat UI. Color text and icons with `--accent` or `--link`, not `--primary`, which is a fill and is too light for text in several avatar colors.

Use black text on brand pink. Brand pink text doesn't have enough contrast on a light surface, so light-theme links and keyboard focus use deep pink, `--pink-70`.

| Element                                         | Minimum contrast |
| ----------------------------------------------- | ---------------- |
| Body text                                       | 7:1              |
| Small text, placeholders, links and status text | 4.5:1            |
| Essential control boundaries and focus          | 3:1              |
| Dividers                                        | Can be softer    |

Success (`--success`), warning (`--warning`), error (`--error`) and information (`--info`) are product states, each with a `-soft` background. Always pair them with an icon or text.

Native charts use the [brand's pink and neutral palette](https://guidelines.n8n.design/colors) through `--chart-1` to `--chart-12`. Use `--chart-line-1` to `--chart-line-3` for lines and bar outlines so marks stay readable on light and dark surfaces. Keep category names, values and line styles available; color alone must not identify a series. Maps, diagrams and other native visuals use the same pink selection and neutral surface tokens as the rest of the interface. Reserve success, warning, error and information colors for actual states, not chart categories.

## Type

The interface uses Geist, and code uses Geist Mono, the same fonts as the n8n editor. Both use the SIL Open Font License and are served locally from `public/fonts`. Use regular weight for body text and medium for headings.

Let the operating system control font smoothing in the desktop app and its launcher. Check text at the display's native resolution and at the user's zoom level. On small screens, let the welcome page and its footer scroll together so all actions stay in reach.

| Use                         | Size                   | Line height            |
| --------------------------- | ---------------------- | ---------------------- |
| Page title                  | 32 px; 28 px on phones | 36 px; 32 px on phones |
| Sign-in story title         | 40 px                  | 42 px                  |
| Message and long text       | 16 px                  | 1.6                    |
| Control and supporting text | 14 px                  | At least 18 px         |
| Small graphic detail        | 10 px                  | At least 14 px         |

Turn on standard ligatures, balance short headings, and let paragraphs wrap naturally. Keep code, passwords, URLs and user content in their original case. Don't apply the brand's uppercase capsule style to technical data.

## Spacing and shape

| Rule           | Value                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------- |
| Layout spacing | 8 px steps; 4 px and 12 px for small controls and details                                           |
| Corners        | 8 px for controls, 12 px for content, 16 px for dialogs; fully round for dots, avatars and switches |
| Content width  | Pages up to 1184 px, chat up to 880 px                                                              |
| Phone inset    | 16 px                                                                                               |
| Depth          | Borders and space for lists; shadows for menus, dialogs and the composer                            |

Page padding changes with the available width. Pages share one title size, and actions align with the page heading.

Leave 8 px before a file preview that follows reply text or an action card in the same message.

## Icons and brand details

| Item               | Rule                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Icon set           | [n8n icons](https://n8n-icons.vercel.app/) from `src/web/design/icons.tsx`; Lucide only where the set has no icon yet                 |
| Icon sizes         | The 12 px drawing at 14 px and below, the 16 px drawing up to 18 px, scaled to 28 px for sidebar navigation; page titles have no icon |
| Icon style         | Outline by default, Solid for the selected navigation item; neutral color, pink for selected navigation, state colors on status icons |
| Connected services | Logos keep their official colors                                                                                                      |
| Dot grid           | 24 px, only on the sign-in story and the empty conversation. Never in messages, tables, forms, app lists or Settings.                 |

Don't show a construction grid. Keep the existing reduced-motion behaviour. The brand guide doesn't define motion for product interfaces yet.

The sidebar is 96 px wide when collapsed and 224 px when expanded. Keep its 44 px Nod mark and navigation icons the same size and position through the width transition. Chat message actions and composer controls share 32 px targets and 4 px gaps.

The sidebar toggle sits at the middle of its divider. Its rounded panel outline has a wider sidebar pane when open and a narrow inset when closed. Keep a 44 × 44 px target around the 32 × 32 px circular face. Reveal it near the edge after 120 ms, wait 300 ms before hiding it, and keep it visible through the sidebar transition. Keyboard focus and touch keep it available; reduced motion removes the animation and delays.

In a landscape window up to 760 px wide, keep the navigation buttons in one row. Check that the chat and the message field stay visible at 200% zoom.

## Tooltips and shortcuts

Use `Button`'s `title` and `shortcut` props for action hints. Wrap other controls in `Tooltip` to share the same surface, spacing, and keyboard hint style.

If a control opens a menu or a popover, set the `disabled` prop on its `Tooltip` while the panel is open. Check that the hint does not cover an action at narrow widths.

Show hints after 100 ms of pointer hover or immediately on keyboard focus. Only show shortcuts that work on the current platform. Keep essential instructions visible without hovering.

Use `isPrimaryModifier` for Command on macOS and Control on Windows and Linux. Generate hints with `shortcutLabel` and accept only the modifiers the action supports.

## Shared tabs and action menus

Include the visible button label in its accessible name. For a menu with search, pass the search field to the `search` prop of `ActionMenuPopup`. This puts the field and the menu in one dialog. Only menu items go in the menu.

Use `Tabs` for switching between related panels. Apps and workbook sheets use pills; Settings and diagnostics use the underline variant. The component owns selection, focus and arrow-key navigation. Pages own the content and can refuse a tab change while an edit needs saving. Keep page-specific tab styles to layout and spacing.

Use `ActionMenu` for a button that opens a list of actions or choices. It shares menu spacing, selection, disabled states, keyboard navigation, dismissal and focus return. Menus that open from somewhere other than one button, such as the message, microphone and voice menus, build on `useActionMenu`, `ActionMenuPopup` and `ActionMenuItem` so they keep the same Tab, Escape and focus-return rules while adding their own context-click, recording, search and permission behavior.

Use `ToggleGroup` and `Toggle` from `ui.tsx` for a row of pressed buttons, such as view switches and filters. Tab lands on the pressed button and the arrow keys move along the row. Use the shared `RadioGroup` only when selection does not submit the form or go to the next step. The arrow keys change the selection.

Use `notifications` from `design/controls.tsx` for short confirmations, such as a saved schedule or sent feedback. F6 moves focus to the notice. The timer stops while the pointer or focus is on the notice. Use a status panel for a notice that stays until the person acts.

Confirm a delete, disconnect, reset or discard with `AlertDialog` and `DialogContent` from `ui.tsx`. A click outside doesn't dismiss it, so the person answers with a button or Escape.

Use `Select` from `ui.tsx` for a short list where one option is picked, and place it in a `Field` so its label and hint reach the trigger. Keep searchable selection in `SearchPicker`. Form popovers, editor tools, emoji pickers and native system menus retain their own interaction rules.

<details>
<summary>Rules for each surface</summary>

| Surface                   | Rule                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Shell                     | Neutral sidebar, pink selection, quiet utility controls                                                            |
| Chat                      | Neutral received bubbles, pink sent bubbles, readable tables and files                                             |
| Composer                  | Clear boundary, visible focus, one primary send action                                                             |
| Scheduled work            | Shared title, row spacing and action height; each schedule contains its details and run history                    |
| Apps and channels         | Neutral cards, visible connection state, consistent controls                                                       |
| Vault                     | Clear selection, fields and error states; secure forms preserved; one summary line and the ways to add while empty |
| Usage                     | One summary line, one cost card, a quiet statement list                                                            |
| Sign-in                   | Plain capability text, pink sign-in action, one inset story panel                                                  |
| Onboarding                | Clear connection steps, no decorative grid behind fields                                                           |
| Credentials and approvals | Clear action hierarchy; origin and expiry preserved                                                                |
| File previews             | One panel beside the chat; quiet header actions; local scrolling                                                   |
| Native desktop setup      | Same palette and type scale as the web app                                                                         |

</details>

## Check your change in the running app

The test suite doesn't cover how the interface looks. Run Nod with synthetic data and look at the change yourself.

```mermaid
flowchart TD
  change([Your UI change]):::accent --> data[Load synthetic data]
  data --> sizes[Light and dark,<br/>desktop and phone]
  sizes --> states[Menus, focus, errors,<br/>empty and full]
  states --> checks[Run the checks]
  checks --> report[Report UI and live<br/>checks separately]:::go
```

- Check light and dark themes at desktop and phone sizes.
- Open menus and dialogs. Check selected tabs, keyboard focus, disabled controls, long text, tables and errors.
- Check empty and populated states.
- Confirm the fonts load, text contrast holds and the page doesn't scroll sideways.
- Run `pnpm run check`, `pnpm run test:integration` and `pnpm run build`. Add screenshots with synthetic data to your pull request.

## Related resources

- [Contribute to Nod](/contribute/)
- [Checks and tests](/contribute/checks-and-tests/)
- [Pull requests](/contribute/pull-requests/)
- [Write docs](/contribute/write-docs/)
