import { defineCatalog } from "./catalog/defineCatalog.js";
import { NewSessionForm } from "./NewSessionForm.js";

export default defineCatalog<{ disabled: boolean }>({
  title: "New session form",
  description:
    "The first message is optional. Without a chosen mode, Claude Code uses permissions.defaultMode from the settings. ⌘ + Enter starts.",
  render: ({ disabled }) => (
    <NewSessionForm disabled={disabled} onStart={() => {}} />
  ),
  stories: [
    { name: "Ready", args: { disabled: false } },
    {
      name: "Not connected",
      note: "Disabled while tako is disconnected or claude is missing.",
      args: { disabled: true },
    },
  ],
});
