import { defineCatalog } from "./catalog/defineCatalog.js";
import { SetupNotice } from "./SetupNotice.js";

type Reason = "missing-claude" | "unauthenticated";

export default defineCatalog<{ reason: Reason }>({
  title: "Setup notice",
  description: "Shown when claude is missing or not signed in.",
  render: ({ reason }) => <SetupNotice reason={reason} />,
  choices: { reason: ["missing-claude", "unauthenticated"] },
  stories: [
    { name: "claude not found", args: { reason: "missing-claude" } },
    { name: "Not signed in", args: { reason: "unauthenticated" } },
  ],
});
