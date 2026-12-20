import { defineCatalog } from "./catalog/defineCatalog.js";
import { NewSessionDialog, NewSessionForm } from "./NewSessionForm.js";

export default defineCatalog<{
  disabled: boolean;
  dialog: boolean;
  initialCwd: string;
}>({
  title: "New session form",
  description:
    "Opens as a dialog from + New session, Option + N (Alt + N), or a group's + button, which fills in the directory. The first message is optional. Without a chosen mode, Claude Code uses permissions.defaultMode from the settings. ⌘ + Enter starts.",
  render: ({ disabled, dialog, initialCwd }) =>
    dialog ? (
      // transform を付けた枠の中では、固定の位置の背景が枠に収まる
      <div className="catalog-dialog-frame">
        <NewSessionDialog
          inline
          initialCwd={initialCwd}
          disabled={disabled}
          onStart={() => {}}
          onClose={() => {}}
        />
      </div>
    ) : (
      <NewSessionForm disabled={disabled} onStart={() => {}} />
    ),
  stories: [
    {
      name: "Ready",
      args: { disabled: false, dialog: false, initialCwd: "" },
    },
    {
      name: "Not connected",
      note: "Disabled while tako is disconnected or claude is missing.",
      args: { disabled: true, dialog: false, initialCwd: "" },
    },
    {
      name: "Dialog from a group",
      note: "The directory is filled in, so the first message box has focus.",
      args: { disabled: false, dialog: true, initialCwd: "/srv/projects/app" },
    },
  ],
});
